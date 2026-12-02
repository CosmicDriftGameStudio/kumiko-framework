// A mailed code proves the mailbox. For an account whose address was never confirmed that means
// the account is claimed: whatever the earlier holder (an attacker who registered the victim's
// address with a password of his own) set up is removed. Confirmed accounts are left alone.
// Also covers the per-account cap on wrong codes.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { configureEntityFieldEncryption, selectMany } from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { createTestEnvelopeCipher, resetTestTables } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createAuthFoundationFeature } from "../../auth-foundation/index.ts";
import { base32Decode } from "../../auth-mfa/base32.ts";
import { createAuthMfaFeature } from "../../auth-mfa/feature.ts";
import { mfaStatusCheckerFromFeature } from "../../auth-mfa/feature-exports.ts";
import { userMfaEntity, userMfaTable } from "../../auth-mfa/schema/user-mfa.ts";
import { userMfaEmailEntity } from "../../auth-mfa/schema/user-mfa-email.ts";
import { currentTotpCode } from "../../auth-mfa/totp.ts";
import { AuthMfaHandlers } from "../../auth-mfa/web/constants.ts";
import { createAuthPasskeyFeature } from "../../auth-passkey/feature.ts";
import { userPasskeyEntity, userPasskeyTable } from "../../auth-passkey/schema/user-passkey.ts";
import { createSoftAuthenticator } from "../../auth-passkey/testing.ts";
import { AuthPasskeyHandlers } from "../../auth-passkey/web/constants.ts";
import { createChannelEmailFeature, createInMemoryTransport } from "../../channel-email/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { createDeliveryFeature, createDeliveryTestContext } from "../../delivery/index.ts";
import { notificationPreferencesTable } from "../../delivery/tables.ts";
import { createSessionsFeature } from "../../sessions/feature.ts";
import { userSessionEntity, userSessionTable } from "../../sessions/schema/user-session.ts";
import { createSessionCallbacks } from "../../sessions/session-callbacks.ts";
import { credentialsChangedSince } from "../../shared/index.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { seedTenantMembership } from "../../tenant/testing.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity, userTable } from "../../user/schema/user.ts";
import { updateUserViaEventStore } from "../../user/testing.ts";
import { createAuthEmailPasswordFeature } from "../feature.ts";
import { LOGIN_CODE_ATTACK_FAILURES, loginCodeStore } from "../login-code-store.ts";
import { seedUserWithPassword } from "../seeding.ts";
import { AuthErrors, AuthHandlers } from "../web/constants.ts";
import { authMailRendererFeatures, seedAuthMailTemplates } from "./auth-mail-stack.ts";

const emailTransport = createInMemoryTransport();
const TENANT_ID = "00000000-0000-4000-8000-000000000001";
const RP_ID = "example.test";
const ORIGIN = "https://login.example.test";
const ATTACKER_PASSWORD = "attacker-password-1234";

let stack: TestStack;
let sessionCallbacks: ReturnType<typeof createSessionCallbacks>;

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  configureEntityFieldEncryption(encryption);
  const authMfaFeature = createAuthMfaFeature({
    setupTokenSecret: "test-mfa-setup-token-secret-at-least-32-bytes!!",
    issuer: "Kumiko Test",
    challengeTokenSecret: "test-mfa-challenge-secret-at-least-32-bytes!!",
  });
  const mfaStatusChecker = mfaStatusCheckerFromFeature(authMfaFeature);
  if (!mfaStatusChecker) throw new Error("auth-mfa feature exposes no status checker");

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
      createAuthPasskeyFeature({ rpId: RP_ID, rpName: "Kumiko Test", origins: [ORIGIN] }),
      createAuthEmailPasswordFeature({
        loginMethods: ["password", "code"],
        loginCode: { appUrl: "https://app.example.com/login" },
        mfaStatusChecker,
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
      mfaVerifyHandler: AuthMfaHandlers.verify,
      switchTenantMfaGateHandler: AuthHandlers.switchTenantMfaGate,
      loginErrorStatusMap: {
        [AuthErrors.invalidCredentials]: 401,
        [AuthErrors.invalidLoginCode]: 422,
      },
      loginCode: {
        requestHandler: AuthHandlers.requestLoginCode,
        loginHandler: AuthHandlers.loginWithCode,
      },
    },
  });
  sessionCallbacks = createSessionCallbacks({ db: stack.db });

  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, userMfaEntity);
  await unsafeCreateEntityTable(stack.db, userMfaEmailEntity);
  await unsafeCreateEntityTable(stack.db, userPasskeyEntity);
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
    userPasskeyTable,
    userSessionTable,
    eventsTable,
  ]);
  await stack.redis.flushNamespace();
  emailTransport.sent.length = 0;
});

async function seedAccount(email: string, emailVerified: boolean): Promise<string> {
  const { id } = await seedUserWithPassword(stack.db, {
    email,
    displayName: email.split("@")[0] ?? "user",
    password: ATTACKER_PASSWORD,
    emailVerified,
  });
  await seedTenantMembership(stack.db, { userId: id, tenantId: TENANT_ID, roles: ["User"] });
  return id;
}

async function openSession(userId: string): Promise<SessionUser> {
  const base = createTestUser({ id: userId, tenantId: TENANT_ID });
  const sid = await sessionCallbacks.sessionCreator(base, { ip: "127.0.0.1", userAgent: "test" });
  return createTestUser({ id: userId, tenantId: TENANT_ID, sid });
}

async function sessionStatus(user: SessionUser): Promise<string> {
  const result = await sessionCallbacks.sessionChecker(user.sid ?? "", user.id);
  return typeof result === "string" ? result : result.status;
}

async function enrollTotp(user: SessionUser): Promise<void> {
  const start = await stack.http.writeOk<{ setupToken: string; otpauthUri: string }>(
    AuthMfaHandlers.enableStart,
    { accountLabel: `${user.id}@example.com` },
    user,
  );
  const secretParam = new URLSearchParams(start.otpauthUri.split("?")[1]).get("secret") ?? "";
  await stack.http.writeOk(
    AuthMfaHandlers.enableConfirm,
    { setupToken: start.setupToken, code: currentTotpCode(base32Decode(secretParam)) },
    user,
  );
}

async function enrollPasskey(user: SessionUser): Promise<void> {
  const authenticator = createSoftAuthenticator(RP_ID);
  const start = await stack.http.writeOk<{ options: { challenge: string } }>(
    AuthPasskeyHandlers.registerOptions,
    {},
    user,
  );
  await stack.http.writeOk(
    AuthPasskeyHandlers.registerVerify,
    {
      response: authenticator.register(start.options, ORIGIN),
      name: "Laptop",
      currentPassword: ATTACKER_PASSWORD,
    },
    user,
  );
}

async function mailedLoginCode(email: string): Promise<{ requestId: string; code: string }> {
  emailTransport.sent.length = 0;
  const requested = await stack.http.raw("POST", "/api/auth/request-login-code", { email });
  const { requestId } = (await requested.json()) as { requestId: string };
  const match = /\b(\d{6})\b/.exec(emailTransport.sent[0]?.text ?? "");
  if (!match?.[1]) throw new Error("no 6-digit code in the mail");
  return { requestId, code: match[1] };
}

async function loginWithCode(requestId: string, code: string): Promise<Response> {
  return stack.http.raw("POST", "/api/auth/login-with-code", { requestId, code });
}

async function rowCount(table: typeof userMfaTable | typeof userPasskeyTable, userId: string) {
  return (await selectMany<{ id: string }>(stack.db, table, { userId })).length;
}

async function userRow(userId: string) {
  const [row] = await selectMany<{ emailVerified: boolean | null; passwordHash: string | null }>(
    stack.db,
    userTable,
    { id: userId },
  );
  if (!row) throw new Error("user row missing");
  return row;
}

describe("code login on an account with an unconfirmed address", () => {
  test("claims the account: attacker password, sessions, TOTP and passkey are gone", async () => {
    const email = "victim@example.com";
    // A passkey needs a confirmed address, so the account is unconfirmed only after the attacker enrolled.
    const userId = await seedAccount(email, true);
    const attackerSession = await openSession(userId);
    await enrollTotp(attackerSession);
    await enrollPasskey(attackerSession);
    await updateUserViaEventStore(stack.db, userId, { emailVerified: false });
    const survivingAttackerSession = await openSession(userId);
    expect(await rowCount(userMfaTable, userId)).toBe(1);
    expect(await rowCount(userPasskeyTable, userId)).toBe(1);

    const { requestId, code } = await mailedLoginCode(email);
    const login = await loginWithCode(requestId, code);

    expect(login.status).toBe(200);
    const body = (await login.json()) as {
      mfaRequired?: boolean;
      token?: string;
      user?: { id: string };
    };
    expect(body.mfaRequired).toBeUndefined();
    expect(body.token).toBeTypeOf("string");
    expect(body.user?.id).toBe(userId);

    expect(await sessionStatus(survivingAttackerSession)).toBe("revoked");
    expect(await rowCount(userMfaTable, userId)).toBe(0);
    expect(await rowCount(userPasskeyTable, userId)).toBe(0);
    const row = await userRow(userId);
    expect(row.emailVerified).toBe(true);
    expect(row.passwordHash).toBeNull();

    const attackerLogin = await stack.http.raw("POST", "/api/auth/login", {
      email,
      password: ATTACKER_PASSWORD,
    });
    expect(attackerLogin.status).toBe(401);
  });

  test("a confirmed account keeps its password, factors and sessions", async () => {
    const email = "owner@example.com";
    const userId = await seedAccount(email, true);
    const session = await openSession(userId);
    await enrollTotp(session);
    const otherSession = await openSession(userId);

    const { requestId, code } = await mailedLoginCode(email);
    const login = await loginWithCode(requestId, code);

    expect(login.status).toBe(200);
    const body = (await login.json()) as { mfaRequired?: boolean; token?: string };
    expect(body.mfaRequired).toBe(true);
    expect(body.token).toBeUndefined();
    expect(await rowCount(userMfaTable, userId)).toBe(1);
    expect(await sessionStatus(otherSession)).toBe("live");
    expect((await userRow(userId)).passwordHash).not.toBeNull();
  });
});

describe("a claim ends everything that began before it", () => {
  test("the claim marks the credentials epoch for the claimed user only", async () => {
    const email = "claimed@example.com";
    const userId = await seedAccount(email, false);
    const bystanderId = await seedAccount("bystander@example.com", true);
    const beganBeforeClaim = Date.now() - 1;

    const { requestId, code } = await mailedLoginCode(email);
    expect((await loginWithCode(requestId, code)).status).toBe(200);

    const redis = stack.redis.redis;
    expect(await credentialsChangedSince(redis, userId, beganBeforeClaim)).toBe(true);
    expect(await credentialsChangedSince(redis, userId, Date.now() + 1_000)).toBe(false);
    expect(await credentialsChangedSince(redis, bystanderId, beganBeforeClaim)).toBe(false);
  });
});

describe("an account under attack gets one guess per requestId, never a lock", () => {
  async function pushIntoAttackMode(userId: string): Promise<void> {
    const redis = stack.redis.redis;
    for (let attempt = 0; attempt < LOGIN_CODE_ATTACK_FAILURES; attempt++) {
      const issued = await loginCodeStore.issue(redis, userId);
      const guess = issued.code === "000000" ? "000001" : "000000";
      expect((await loginWithCode(issued.requestId, guess)).status).toBe(422);
    }
  }

  test("the owner's fresh code works on the first try despite 10 wrong codes", async () => {
    const userId = await seedAccount("attacked@example.com", true);
    await pushIntoAttackMode(userId);

    const fresh = await loginCodeStore.issue(stack.redis.redis, userId);
    expect((await loginWithCode(fresh.requestId, fresh.code)).status).toBe(200);
  });

  test("the attacker has a single attempt per requestId, even with the right code afterwards", async () => {
    const userId = await seedAccount("one-guess@example.com", true);
    await pushIntoAttackMode(userId);

    const attacked = await loginCodeStore.issue(stack.redis.redis, userId);
    const wrong = attacked.code === "000000" ? "000001" : "000000";
    expect((await loginWithCode(attacked.requestId, wrong)).status).toBe(422);
    const retry = await loginWithCode(attacked.requestId, attacked.code);
    expect(retry.status).toBe(422);
    expect((await retry.json()).error?.details?.reason).toBe(AuthErrors.invalidLoginCode);
  });

  test("below the threshold a requestId still allows several attempts", async () => {
    const userId = await seedAccount("few-misses@example.com", true);
    const issued = await loginCodeStore.issue(stack.redis.redis, userId);
    const wrong = issued.code === "000000" ? "000001" : "000000";
    expect((await loginWithCode(issued.requestId, wrong)).status).toBe(422);
    expect((await loginWithCode(issued.requestId, issued.code)).status).toBe(200);
  });

  test("a successful login ends the attack mode", async () => {
    const userId = await seedAccount("streak@example.com", true);
    await pushIntoAttackMode(userId);
    const good = await loginCodeStore.issue(stack.redis.redis, userId);
    expect((await loginWithCode(good.requestId, good.code)).status).toBe(200);

    const next = await loginCodeStore.issue(stack.redis.redis, userId);
    const wrong = next.code === "000000" ? "000001" : "000000";
    expect((await loginWithCode(next.requestId, wrong)).status).toBe(422);
    expect((await loginWithCode(next.requestId, next.code)).status).toBe(200);
  });
});
