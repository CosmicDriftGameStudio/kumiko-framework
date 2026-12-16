// Account whose second factor is the e-mail code: the create form mails a code, create checks it
// once, for the requesting user only.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { configureEntityFieldEncryption } from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createTestEnvelopeCipher,
  expectErrorIncludes,
  seedRowViaEventStore,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import {
  authMailRendererFeatures,
  seedAuthMailTemplates,
} from "../../auth-email-password/__tests__/auth-mail-stack.ts";
import { createAuthEmailPasswordFeature } from "../../auth-email-password/feature.ts";
import { createAuthMfaFeature } from "../../auth-mfa/feature.ts";
import { mfaVerifierFromFeature } from "../../auth-mfa/feature-exports.ts";
import { userMfaEntity } from "../../auth-mfa/schema/user-mfa.ts";
import { userMfaEmailEntity, userMfaEmailTable } from "../../auth-mfa/schema/user-mfa-email.ts";
import { createChannelEmailFeature, createInMemoryTransport } from "../../channel-email/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { createDeliveryFeature, createDeliveryTestContext } from "../../delivery/index.ts";
import { notificationPreferencesTable } from "../../delivery/tables.ts";
import { makeSessionHelpers } from "../../sessions/__tests__/test-helpers.ts";
import { createSessionsFeature } from "../../sessions/feature.ts";
import { userSessionEntity } from "../../sessions/schema/user-session.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity } from "../../user/schema/user.ts";
import { updateUserViaEventStore } from "../../user/testing.ts";
import { createPersonalAccessTokensFeature } from "../feature.ts";
import { apiTokenEntity } from "../schema/api-token.ts";
import {
  MCP_TOKEN_MAX_DAYS_CEILING,
  PatErrors,
  PatHandlers,
  PatQueries,
} from "../web/constants.ts";

const TENANT = testTenantId(1);
const emailTransport = createInMemoryTransport();
const TOKEN_REQUEST = { name: "test", scopes: ["tokens:read"], currentPassword: "pw" };

let stack: TestStack;
let sessions: ReturnType<typeof makeSessionHelpers>;

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher();
  configureEntityFieldEncryption(encryption);
  const resolver = createConfigResolver({ cipher: encryption });
  const authMfa = createAuthMfaFeature({
    setupTokenSecret: "test-setup-token-secret-do-not-use-in-prod",
    issuer: "Kumiko Test",
    challengeTokenSecret: "test-mfa-challenge-secret-at-least-32-bytes!!",
    factors: ["totp", "email"],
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
      createAuthEmailPasswordFeature(),
      createSessionsFeature(),
      authMfa,
      createPersonalAccessTokensFeature({
        scopes: { tokens: { label: "Tokens", read: [PatQueries.mine] } },
        mfaVerifier: mfaVerifierFromFeature(authMfa),
      }),
      createAuthFoundationFeature(),
    ],
    extraContext: (deps) => ({
      ...createDeliveryTestContext(deps),
      configResolver: resolver,
      configEncryption: encryption,
    }),
  });
  sessions = makeSessionHelpers(stack, TENANT);
  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, userSessionEntity);
  await unsafeCreateEntityTable(stack.db, userMfaEntity);
  await unsafeCreateEntityTable(stack.db, userMfaEmailEntity);
  await unsafeCreateEntityTable(stack.db, apiTokenEntity);
  await unsafePushTables(stack.db, {
    configValuesTable,
    tenantMembershipsTable,
    notificationPreferencesTable,
  });
  await seedAuthMailTemplates(stack);
});

afterAll(async () => {
  await stack.cleanup();
});

async function emailFactorActor(email: string): Promise<SessionUser> {
  const { userId } = await sessions.seedUser(email, "pw");
  await updateUserViaEventStore(stack.db, userId, { emailVerified: true });
  await seedRowViaEventStore(stack.db, userMfaEmailTable, {
    userId,
    tenantId: TENANT,
    enabledAt: Temporal.Now.instant(),
  });
  return { id: userId, tenantId: TENANT, roles: ["User"] };
}

async function mailedCode(actor: SessionUser): Promise<{ requestId: string; code: string }> {
  emailTransport.sent.length = 0;
  const { requestId } = await stack.http.writeOk<{ requestId: string }>(
    PatHandlers.createCodeRequest,
    {},
    actor,
  );
  const match = /\b(\d{3}) (\d{3})\b/.exec(emailTransport.sent[0]?.text ?? "");
  if (!match?.[1] || !match[2]) throw new Error("no grouped 6-digit code in the mail");
  return { requestId, code: `${match[1]}${match[2]}` };
}

describe("PAT create with a code mailed to the account", () => {
  test("the form asks for the mailed code, not for an app code", async () => {
    const actor = await emailFactorActor("pat-mail-form@example.com");
    const form = await stack.http.queryOk<{ asksMfaCode: boolean; asksMailCode: boolean }>(
      PatQueries.createForm,
      {},
      actor,
    );
    expect(form).toMatchObject({ asksMfaCode: false, asksMailCode: true });
  });

  test("the mailed code mints a token, once", async () => {
    const actor = await emailFactorActor("pat-mail-ok@example.com");
    const { requestId, code } = await mailedCode(actor);
    const request = { ...TOKEN_REQUEST, emailRequestId: requestId, emailCode: code };

    const minted = await stack.http.writeOk<{ token: string }>(PatHandlers.create, request, actor);
    expect(minted.token.length).toBeGreaterThan(20);

    const replay = await stack.http.writeErr(PatHandlers.create, request, actor);
    expect(replay.details).toMatchObject({ reason: PatErrors.codeInvalid });
  });

  test("a refused lifetime does not use up the mailed code", async () => {
    const actor = await emailFactorActor("pat-mail-lifetime@example.com");
    const { requestId, code } = await mailedCode(actor);
    const request = {
      ...TOKEN_REQUEST,
      kind: "mcp",
      emailRequestId: requestId,
      emailCode: code,
    };

    const tooLong = await stack.http.writeErr(
      PatHandlers.create,
      { ...request, expiresInDays: MCP_TOKEN_MAX_DAYS_CEILING + 1 },
      actor,
    );
    expect(tooLong.details).toMatchObject({ reason: PatErrors.mcpLifetimeTooLong });

    const minted = await stack.http.writeOk<{ token: string }>(
      PatHandlers.create,
      { ...request, expiresInDays: 30 },
      actor,
    );
    expect(minted.token).toStartWith("kmcp_");
  });

  test("no code, a wrong code, or somebody else's code is refused", async () => {
    const actor = await emailFactorActor("pat-mail-bad@example.com");
    const other = await emailFactorActor("pat-mail-other@example.com");
    const { requestId, code } = await mailedCode(actor);
    const wrong = code === "000000" ? "000001" : "000000";
    const foreign = await mailedCode(other);

    const attempts = [
      TOKEN_REQUEST,
      { ...TOKEN_REQUEST, emailRequestId: requestId, emailCode: wrong },
      { ...TOKEN_REQUEST, emailRequestId: foreign.requestId, emailCode: foreign.code },
    ];
    for (const attempt of attempts) {
      const err = await stack.http.writeErr(PatHandlers.create, attempt, actor);
      expectErrorIncludes(err, PatErrors.codeInvalid);
    }
  });

  test("a changed, not yet confirmed address gets no code", async () => {
    const actor = await emailFactorActor("pat-mail-old@example.com");
    // What change-email leaves behind after a password check alone.
    await updateUserViaEventStore(stack.db, actor.id, {
      email: "pat-mail-attacker@example.com",
      emailVerified: false,
    });
    emailTransport.sent.length = 0;
    const err = await stack.http.writeErr(PatHandlers.createCodeRequest, {}, actor);
    expect(err.details).toMatchObject({ reason: PatErrors.emailNotVerified });
    expect(emailTransport.sent).toHaveLength(0);
  });

  test("an account without an e-mail factor gets no code", async () => {
    const { userId } = await sessions.seedUser("pat-mail-none@example.com", "pw");
    const actor: SessionUser = { id: userId, tenantId: TENANT, roles: ["User"] };
    const err = await stack.http.writeErr(PatHandlers.createCodeRequest, {}, actor);
    expect(err.details).toMatchObject({ reason: PatErrors.reauthRequired });
  });
});
