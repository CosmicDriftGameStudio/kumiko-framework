// A code login that claims an unconfirmed account drops the account's factors; with MFA enforced
// the same login must still be able to set up its new factor. The claim stamps the credentials
// epoch again after the commit, so the setup tokens of that request carry the claimId instead of
// relying on their issue time. A login that began before the claim carries none and stays refused.

import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { configureEntityFieldEncryption } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import {
  createTestEnvelopeCipher,
  expectSuccess,
  resetTestTables,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { createAuthFoundationFeature } from "../../auth-foundation/index.ts";
import { base32Decode } from "../../auth-mfa/base32.ts";
import { mfaRequiredConfigHandle } from "../../auth-mfa/config.ts";
import { createAuthMfaFeature } from "../../auth-mfa/feature.ts";
import { mfaStatusCheckerFromFeature } from "../../auth-mfa/feature-exports.ts";
import { signMfaPreauthSetupToken } from "../../auth-mfa/mfa-preauth-setup-token.ts";
import { userMfaEntity, userMfaTable } from "../../auth-mfa/schema/user-mfa.ts";
import { userMfaEmailEntity } from "../../auth-mfa/schema/user-mfa-email.ts";
import { currentTotpCode } from "../../auth-mfa/totp.ts";
import { AuthMfaHandlers } from "../../auth-mfa/web/constants.ts";
import { createChannelEmailFeature, createInMemoryTransport } from "../../channel-email/index.ts";
import { ConfigHandlers, createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { createDeliveryFeature, createDeliveryTestContext } from "../../delivery/index.ts";
import { notificationPreferencesTable } from "../../delivery/tables.ts";
import { createSessionsFeature } from "../../sessions/feature.ts";
import { userSessionEntity, userSessionTable } from "../../sessions/schema/user-session.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { seedTenantMembership } from "../../tenant/testing.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity, userTable } from "../../user/schema/user.ts";
import { createAuthEmailPasswordFeature } from "../feature.ts";
import { seedUserWithPassword } from "../seeding.ts";
import { AuthErrors, AuthHandlers } from "../web/constants.ts";
import { authMailRendererFeatures, seedAuthMailTemplates } from "./auth-mail-stack.ts";

const emailTransport = createInMemoryTransport();
const TENANT_ID = "00000000-0000-4000-8000-000000000001";
const SETUP_TOKEN_SECRET = "test-mfa-setup-token-secret-at-least-32-bytes!!";
const CHALLENGE_TOKEN_SECRET = "test-mfa-challenge-secret-at-least-32-bytes!!";
const EMAIL = "claimed@example.com";

let stack: TestStack;

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  configureEntityFieldEncryption(encryption);
  const authMfaFeature = createAuthMfaFeature({
    setupTokenSecret: SETUP_TOKEN_SECRET,
    issuer: "Kumiko Test",
    challengeTokenSecret: CHALLENGE_TOKEN_SECRET,
  });
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      ...authMailRendererFeatures(),
      createDeliveryFeature(),
      createChannelEmailFeature({
        transport: emailTransport,
        resolveEmail: async () => "unused@test.local",
      }),
      createAuthFoundationFeature(),
      createSessionsFeature(),
      authMfaFeature,
      createAuthEmailPasswordFeature({
        loginMethods: ["password", "code"],
        loginCode: { appUrl: "https://app.example.com/login" },
        mfaStatusChecker: mfaStatusCheckerFromFeature(authMfaFeature),
      }),
    ],
    extraContext: (deps) => ({
      ...createDeliveryTestContext(deps),
      configResolver: createConfigResolver({ cipher: encryption }),
      configEncryption: encryption,
    }),
    authConfig: {
      membershipQuery: "tenant:query:memberships",
      loginHandler: AuthHandlers.login,
      mfaPreauthEnableStartHandler: AuthMfaHandlers.enableStartPreauth,
      mfaPreauthConfirmHandler: AuthMfaHandlers.enableConfirmPreauth,
      loginErrorStatusMap: { [AuthErrors.invalidLoginCode]: 422 },
      loginCode: {
        requestHandler: AuthHandlers.requestLoginCode,
        loginHandler: AuthHandlers.loginWithCode,
      },
    },
  });
  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, userMfaEntity);
  await unsafeCreateEntityTable(stack.db, userMfaEmailEntity);
  await unsafeCreateEntityTable(stack.db, userSessionEntity);
  await unsafePushTables(stack.db, {
    configValuesTable,
    tenantMembershipsTable,
    notificationPreferencesTable,
  });
  await seedAuthMailTemplates(stack);
});

afterAll(async () => {
  await stack.cleanup();
  configureEntityFieldEncryption(undefined);
});

beforeEach(async () => {
  await resetTestTables(stack.db, [
    userTable,
    tenantMembershipsTable,
    userMfaTable,
    userSessionTable,
    eventsTable,
  ]);
  await stack.redis.flushNamespace();
  emailTransport.sent.length = 0;
  expectSuccess(
    await stack.dispatcher.write(
      ConfigHandlers.set,
      { key: mfaRequiredConfigHandle.name, value: "all" },
      createSystemUser(TENANT_ID),
    ),
  );
});

async function seedUnconfirmedAccount(): Promise<string> {
  const { id } = await seedUserWithPassword(stack.db, {
    email: EMAIL,
    displayName: "Claimed",
    password: "attacker-password-1234",
    emailVerified: false,
  });
  await seedTenantMembership(stack.db, { userId: id, tenantId: TENANT_ID, roles: ["User"] });
  return id;
}

async function claimingLogin(): Promise<{ preauthSetupToken: string }> {
  const requested = await stack.http.raw("POST", "/api/auth/request-login-code", { email: EMAIL });
  const { requestId } = (await requested.json()) as { requestId: string };
  const code = /\b(\d{6})\b/.exec(emailTransport.sent[0]?.text ?? "")?.[1];
  if (!code) throw new Error("no 6-digit code in the mail");
  const login = await stack.http.raw("POST", "/api/auth/login-with-code", { requestId, code });
  expect(login.status).toBe(200);
  const body = (await login.json()) as { preauthSetupToken?: string };
  if (body.preauthSetupToken === undefined) throw new Error("no preauthSetupToken");
  return { preauthSetupToken: body.preauthSetupToken };
}

async function startPreauthEnrollment(preauthSetupToken: string): Promise<Response> {
  return stack.http.raw("POST", "/api/auth/mfa/preauth-enable-start", {
    preauthSetupToken,
    accountLabel: EMAIL,
  });
}

test("the claiming login sets up its new factor in the same sign-in", async () => {
  await seedUnconfirmedAccount();

  const { preauthSetupToken } = await claimingLogin();
  const start = await startPreauthEnrollment(preauthSetupToken);
  expect(start.status).toBe(200);
  const startBody = (await start.json()) as { setupToken: string; otpauthUri: string };
  const secret = new URLSearchParams(startBody.otpauthUri.split("?")[1]).get("secret") ?? "";

  const confirm = await stack.http.raw("POST", "/api/auth/mfa/preauth-confirm", {
    setupToken: startBody.setupToken,
    code: currentTotpCode(base32Decode(secret)),
  });

  expect(confirm.status).toBe(200);
  expect(((await confirm.json()) as { token?: string }).token).toBeTypeOf("string");
});

test("a setup token from a login that began before the claim carries no claimId and is refused", async () => {
  const userId = await seedUnconfirmedAccount();
  const beganBeforeClaim = Temporal.Instant.fromEpochMilliseconds(Date.now() - 1);
  const { preauthSetupToken } = await claimingLogin();
  const foreign = signMfaPreauthSetupToken(
    { userId, tenantId: TENANT_ID },
    15,
    CHALLENGE_TOKEN_SECRET,
    beganBeforeClaim,
  ).token;

  expect((await startPreauthEnrollment(foreign)).status).not.toBe(200);
  expect((await startPreauthEnrollment(preauthSetupToken)).status).toBe(200);
});
