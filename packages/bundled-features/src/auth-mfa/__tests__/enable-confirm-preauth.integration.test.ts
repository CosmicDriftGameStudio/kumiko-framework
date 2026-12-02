// Completes both the enrollment and the login that
// mfa-setup-required blocked. Real HTTP through setupTestStack, exercising
// the full chain: login → preauthSetupToken → preauth-enable-start →
// preauth-confirm → the minted JWT actually authenticates a follow-up
// request. That end-to-end seam is the thing a mocked test would fake.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { configureEntityFieldEncryption, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, type TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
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
import {
  AuthErrors as AuthEmailPasswordErrors,
  AuthHandlers as AuthEmailPasswordHandlers,
  createAuthEmailPasswordFeature,
} from "../../auth-email-password/index.ts";
import { revokeAllUserCredentials } from "../../auth-foundation/index.ts";
import { ConfigHandlers, createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { createSessionsFeature } from "../../sessions/feature.ts";
import { userSessionEntity, userSessionTable } from "../../sessions/schema/user-session.ts";
import { createSessionCallbacks } from "../../sessions/session-callbacks.ts";
import { hashPassword } from "../../shared/index.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { seedTenantMembership } from "../../tenant/testing.ts";
import { createUserFeature } from "../../user/feature.ts";
import { USER_STATUS, UserHandlers } from "../../user/index.ts";
import { userEntity, userTable } from "../../user/schema/user.ts";
import { updateUserViaEventStore } from "../../user/testing.ts";
import { base32Decode } from "../base32.ts";
import { mfaRequiredConfigHandle } from "../config.ts";
import { createAuthMfaFeature } from "../feature.ts";
import { mfaStatusCheckerFromFeature } from "../feature-exports.ts";
import { userMfaEntity, userMfaTable } from "../schema/user-mfa.ts";
import { userMfaEmailEntity } from "../schema/user-mfa-email.ts";
import { currentTotpCode } from "../totp.ts";
import { AuthMfaHandlers } from "../web/constants.ts";

let stack: TestStack;

const CHALLENGE_TOKEN_SECRET = "integration-test-challenge-token-secret-not-real-0001";
const SETUP_TOKEN_SECRET = "integration-test-setup-token-secret-not-real-0002";
const TENANT_ID: TenantId = testTenantId(420);

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  configureEntityFieldEncryption(encryption);
  const resolver = createConfigResolver({ cipher: encryption });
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
      createAuthFoundationFeature(),
      createSessionsFeature(),
      authMfaFeature,
      createAuthEmailPasswordFeature({
        mfaStatusChecker: mfaStatusCheckerFromFeature(authMfaFeature),
      }),
    ],
    extraContext: { configResolver: resolver, configEncryption: encryption },
    authConfig: {
      membershipQuery: "tenant:query:memberships",
      loginHandler: AuthEmailPasswordHandlers.login,
      loginErrorStatusMap: {
        [AuthEmailPasswordErrors.invalidCredentials]: 401,
        [AuthEmailPasswordErrors.noMembership]: 403,
      },
      mfaPreauthEnableStartHandler: AuthMfaHandlers.enableStartPreauth,
      mfaPreauthConfirmHandler: AuthMfaHandlers.enableConfirmPreauth,
    },
  });

  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, userMfaEntity);
  await unsafeCreateEntityTable(stack.db, userMfaEmailEntity);
  await unsafeCreateEntityTable(stack.db, userSessionEntity);
  await unsafePushTables(stack.db, { configValuesTable, tenantMembershipsTable });
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  await resetTestTables(stack.db, [
    userTable,
    tenantMembershipsTable,
    userSessionTable,
    eventsTable,
  ]);
});

async function createLiveSession(userId: string): Promise<string> {
  const { sessionCreator } = createSessionCallbacks({ db: stack.db });
  return sessionCreator(
    { id: userId, tenantId: TENANT_ID, roles: ["User"] },
    { ip: "127.0.0.1", userAgent: "test" },
  );
}

async function sessionStatus(sid: string, userId: string): Promise<string> {
  const result = await createSessionCallbacks({ db: stack.db }).sessionChecker(sid, userId);
  return typeof result === "string" ? result : result.status;
}

async function loginBlockedByEnforcement(
  email = "unenrolled@example.com",
): Promise<{ preauthSetupToken: string; userId: string; password: string }> {
  const password = "correct-horse-battery-2026";
  const hash = await hashPassword(password);
  const created = await stack.http.writeOk<{ id: string }>(
    UserHandlers.create,
    { email, passwordHash: hash, displayName: "Unenrolled" },
    createTestUser({ id: 421, tenantId: TENANT_ID, roles: ["SystemAdmin"] }),
  );
  await seedTenantMembership(stack.db, {
    userId: created.id,
    tenantId: TENANT_ID,
    roles: ["User"],
  });
  expectSuccess(
    await stack.dispatcher.write(
      ConfigHandlers.set,
      { key: mfaRequiredConfigHandle.name, value: "all" },
      createSystemUser(TENANT_ID),
    ),
  );

  const loginRes = await stack.http.raw("POST", "/api/auth/login", { email, password });
  const loginBody = await loginRes.json();
  return { preauthSetupToken: loginBody.preauthSetupToken as string, userId: created.id, password };
}

async function startEnrollment(
  preauthSetupToken: string,
  accountLabel: string,
): Promise<{ setupToken: string; secret: Buffer }> {
  const startRes = await stack.http.raw("POST", "/api/auth/mfa/preauth-enable-start", {
    preauthSetupToken,
    accountLabel,
  });
  const startBody = await startRes.json();
  const secretParam = new URLSearchParams(startBody.otpauthUri.split("?")[1]).get("secret") ?? "";
  return { setupToken: startBody.setupToken as string, secret: base32Decode(secretParam) };
}

describe("POST /auth/mfa/preauth-confirm", () => {
  test("completes enrollment + login: full chain, minted JWT authenticates a follow-up request", async () => {
    const email = "chain@example.com";
    const { preauthSetupToken, userId } = await loginBlockedByEnforcement(email);
    const existingSid = await createLiveSession(userId);
    const { setupToken, secret } = await startEnrollment(preauthSetupToken, email);

    const res = await stack.http.raw("POST", "/api/auth/mfa/preauth-confirm", {
      setupToken,
      code: currentTotpCode(secret),
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.isSuccess).toBe(true);
    expect(typeof body.token).toBe("string");
    expect(body.user.tenantId).toBe(TENANT_ID);

    // The proof that matters: the minted JWT actually authenticates.
    const meRes = await stack.http.raw(
      "POST",
      "/api/query",
      { type: "user:query:user:me", payload: {} },
      { Authorization: `Bearer ${body.token}` },
    );
    expect(meRes.status).toBe(200);

    // Positive control for the regression below — proves the credentialRevoker
    // really revokes the user's existing session.
    expect(await sessionStatus(existingSid, userId)).toBe("revoked");
  });

  test("a stored user timezone survives the preauth-confirm login", async () => {
    const email = "tz-preauth@example.com";
    const { preauthSetupToken, userId } = await loginBlockedByEnforcement(email);
    await updateUserViaEventStore(stack.db, userId, { timezone: "Asia/Tokyo" });
    const { setupToken, secret } = await startEnrollment(preauthSetupToken, email);

    const res = await stack.http.raw("POST", "/api/auth/mfa/preauth-confirm", {
      setupToken,
      code: currentTotpCode(secret),
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    const payload = JSON.parse(Buffer.from(body.token.split(".")[1], "base64url").toString());
    expect(payload.timezone).toBe("Asia/Tokyo");
  });

  test("wrong TOTP code → invalid_totp_code, no enrollment persisted", async () => {
    const email = "wrongcode@example.com";
    const { preauthSetupToken, userId } = await loginBlockedByEnforcement(email);
    const { setupToken } = await startEnrollment(preauthSetupToken, email);

    const res = await stack.http.raw("POST", "/api/auth/mfa/preauth-confirm", {
      setupToken,
      code: "000000",
    });

    expect(res.status).not.toBe(200);
    const body = await res.json();
    expect(body.isSuccess).toBe(false);
    expect(body.error.details.reason).toBe("invalid_totp_code");
    expect(body.token).toBeUndefined();
    // "no enrollment persisted" is the actual claim in the test name — the
    // reason string alone doesn't prove it. Scoped to this test's own user:
    // the table isn't truncated between tests in this file.
    const rows = await selectMany(stack.db, userMfaTable, { userId });
    expect(rows).toHaveLength(0);
  });

  test("replaying the same setupToken after a successful confirm → invalid_setup_token (burned), not a second enrollment", async () => {
    const email = "race@example.com";
    const { preauthSetupToken, userId } = await loginBlockedByEnforcement(email);
    const { setupToken, secret } = await startEnrollment(preauthSetupToken, email);
    const code = currentTotpCode(secret);

    const first = await stack.http.raw("POST", "/api/auth/mfa/preauth-confirm", {
      setupToken,
      code,
    });
    expect(first.status).toBe(200);

    // Same setupToken again — this integration stack wires real Redis, so
    // the single-use burn from the first call rejects the replay before it
    // ever reaches the already-enrolled DB check.
    const second = await stack.http.raw("POST", "/api/auth/mfa/preauth-confirm", {
      setupToken,
      code,
    });
    expect(second.status).not.toBe(200);
    const secondBody = await second.json();
    expect(secondBody.error.details.reason).toBe("invalid_setup_token");
    // "not a second enrollment" — pin the row count, not just the error reason.
    const rows = await selectMany(stack.db, userMfaTable, { userId });
    expect(rows).toHaveLength(1);
  });

  test("a session-issued setupToken (no tenantId) is rejected, not silently accepted", async () => {
    const email = "sessionissued@example.com";
    const password = "correct-horse-battery-2026";
    const hash = await hashPassword(password);
    const created = await stack.http.writeOk<{ id: string }>(
      UserHandlers.create,
      { email, passwordHash: hash, displayName: "Session Issued" },
      createTestUser({ id: 423, tenantId: TENANT_ID, roles: ["SystemAdmin"] }),
    );
    await seedTenantMembership(stack.db, {
      userId: created.id,
      tenantId: TENANT_ID,
      roles: ["User"],
    });
    const sessionUser = createTestUser({ id: created.id, tenantId: TENANT_ID, roles: ["User"] });

    // The session-authed enable-start signs a setupToken with the SAME
    // secret + format, but never carries tenantId (see mfa-setup-token.ts).
    // A malicious or confused client resubmitting it to the pre-auth
    // endpoint must not be able to piggyback on tenantId inference.
    const start = await stack.http.writeOk<{ setupToken: string }>(
      AuthMfaHandlers.enableStart,
      { accountLabel: email },
      sessionUser,
    );

    const res = await stack.http.raw("POST", "/api/auth/mfa/preauth-confirm", {
      setupToken: start.setupToken,
      code: "123456",
    });

    expect(res.status).not.toBe(200);
    const body = await res.json();
    expect(body.isSuccess).toBe(false);
    expect(body.error.details.reason).toBe("invalid_setup_token");
  });

  // findForAuth's status check + membership lookup used to run AFTER
  // the entity-write and the revokeAllOtherSessions call — an admin
  // restricting/deleting the account between preauth-enable-start and
  // preauth-confirm still got invalid_setup_token back correctly (the
  // handler's whole DB transaction rolls back on a non-success return, so
  // the MFA row itself never actually persisted), but revokeAllOtherSessions
  // is an external side effect outside that transaction — it fired
  // regardless, logging the user's other devices out over an enrollment
  // attempt that was rejected. Regression: with status/membership checked
  // BEFORE the write, the revoke call must not fire at all for this case.
  test("user restricted between start and confirm → invalid_setup_token, no session revoked", async () => {
    const email = "restricted-midflight@example.com";
    const { preauthSetupToken, userId } = await loginBlockedByEnforcement(email);
    const existingSid = await createLiveSession(userId);
    const { setupToken, secret } = await startEnrollment(preauthSetupToken, email);

    await updateUserViaEventStore(stack.db, userId, { status: USER_STATUS.Restricted });

    const res = await stack.http.raw("POST", "/api/auth/mfa/preauth-confirm", {
      setupToken,
      code: currentTotpCode(secret),
    });

    expect(res.status).not.toBe(200);
    const body = await res.json();
    expect(body.error.details.reason).toBe("invalid_setup_token");
    // The rejected confirm must not have revoked the session (a restricted user reads as blocked, not revoked).
    expect(await sessionStatus(existingSid, userId)).not.toBe("revoked");
    // Enrollment write itself rolls back with the handler's failure return —
    // pinned here too so a future change to that transactional behavior
    // doesn't silently reintroduce the original "row persists" half of the bug.
    const rows = await selectMany(stack.db, userMfaTable, { userId });
    expect(rows).toHaveLength(0);
  });

  test("expired/garbage setupToken → invalid_setup_token, no session minted", async () => {
    const res = await stack.http.raw("POST", "/api/auth/mfa/preauth-confirm", {
      setupToken: "not-a-real-token",
      code: "123456",
    });

    expect(res.status).not.toBe(200);
    const body = await res.json();
    expect(body.isSuccess).toBe(false);
    expect(body.token).toBeUndefined();
  });

  describe("tokens that predate a credentials change", () => {
    // What claiming an unconfirmed address or a password change does to a user's credentials.
    async function revokeEverything(userId: string): Promise<void> {
      await revokeAllUserCredentials(stack.registry, stack.db, userId, {
        redis: stack.redis.redis,
      });
    }

    test("a setupToken minted before the revoke cannot finish the enrollment", async () => {
      const email = "predated-setup@example.com";
      const { preauthSetupToken, userId } = await loginBlockedByEnforcement(email);
      const { setupToken, secret } = await startEnrollment(preauthSetupToken, email);

      await revokeEverything(userId);

      const res = await stack.http.raw("POST", "/api/auth/mfa/preauth-confirm", {
        setupToken,
        code: currentTotpCode(secret),
      });
      expect(res.status).not.toBe(200);
      const body = await res.json();
      expect(body.error.details.reason).toBe("invalid_setup_token");
      expect(body.token).toBeUndefined();
      expect(await selectMany(stack.db, userMfaTable, { userId })).toHaveLength(0);
    });

    test("a preauthSetupToken minted before the revoke cannot start an enrollment", async () => {
      const email = "predated-preauth@example.com";
      const { preauthSetupToken, userId } = await loginBlockedByEnforcement(email);

      await revokeEverything(userId);

      const res = await stack.http.raw("POST", "/api/auth/mfa/preauth-enable-start", {
        preauthSetupToken,
        accountLabel: email,
      });
      expect(res.status).not.toBe(200);
      expect((await res.json()).setupToken).toBeUndefined();
    });

    test("a fresh login after the revoke gets working tokens again", async () => {
      const email = "fresh-after-revoke@example.com";
      const { userId, password } = await loginBlockedByEnforcement(email);
      await revokeEverything(userId);

      const loginRes = await stack.http.raw("POST", "/api/auth/login", { email, password });
      const { preauthSetupToken } = await loginRes.json();
      const { setupToken, secret } = await startEnrollment(preauthSetupToken, email);
      const res = await stack.http.raw("POST", "/api/auth/mfa/preauth-confirm", {
        setupToken,
        code: currentTotpCode(secret),
      });
      expect(res.status).toBe(200);
    });
  });
});
