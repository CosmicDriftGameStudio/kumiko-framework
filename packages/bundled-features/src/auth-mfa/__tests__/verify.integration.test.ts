import { describe, expect, test } from "bun:test";
import { asRawClient, configureEntityFieldEncryption } from "@cosmicdrift/kumiko-framework/db";
import {
  createAnonymousUser,
  type SessionUser,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createTestEnvelopeCipher,
  deleteRowViaEventStore,
  expectErrorIncludes,
  seedRowViaEventStore,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { tenantLifecycleFeatures } from "../../__tests__/feature-bundles.ts";
import { createAuthEmailPasswordFeature } from "../../auth-email-password/feature.ts";
import { AuthHandlers as AuthEmailPasswordHandlers } from "../../auth-email-password/web/constants.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { hashPassword } from "../../shared/index.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity, tenantTable } from "../../tenant/schema/tenant.ts";
import { resetTenantLifecycleGateCacheForTests } from "../../tenant-lifecycle/lifecycle-gate.ts";
import { createUserFeature } from "../../user/feature.ts";
import { USER_STATUS } from "../../user/index.ts";
import { userTable } from "../../user/schema/user.ts";
import { base32Decode } from "../base32.ts";
import { createAuthMfaFeature } from "../feature.ts";
import { mfaStatusCheckerFromFeature } from "../feature-exports.ts";
import { signMfaChallengeToken } from "../mfa-challenge-token.ts";
import { currentTotpCode } from "../totp.ts";
import { AuthMfaHandlers } from "../web/constants.ts";

const SETUP_TOKEN_SECRET = "test-mfa-setup-secret-at-least-32-bytes-long!!";
const CHALLENGE_TOKEN_SECRET = "test-mfa-challenge-secret-at-least-32-bytes!!";

// Handler access is `{ roles: ["anonymous"] }`, matching how the framework
// route dispatches with the anonymous identity — a literal here is enough
// since the handler derives everything from the challenge-token payload,
// not from event.user.
const GUEST: SessionUser = createAnonymousUser("00000000-0000-4000-8000-000000000001" as TenantId);

const stack = setupTestStackForSuite(() => {
  const encryption = createTestEnvelopeCipher();
  configureEntityFieldEncryption(encryption);
  const resolver = createConfigResolver({ cipher: encryption });
  const authMfaFeature = createAuthMfaFeature({
    setupTokenSecret: SETUP_TOKEN_SECRET,
    issuer: "Kumiko Test",
    challengeTokenSecret: CHALLENGE_TOKEN_SECRET,
  });

  return {
    features: [
      ...tenantLifecycleFeatures(),
      createUserFeature(),
      authMfaFeature,
      createAuthEmailPasswordFeature({
        mfaStatusChecker: mfaStatusCheckerFromFeature(authMfaFeature),
      }),
    ],
    extraContext: { configResolver: resolver, configEncryption: encryption },
    authConfig: {
      membershipQuery: "tenant:query:memberships",
      loginHandler: AuthEmailPasswordHandlers.login,
    },
  };
});

async function enableMfaFor(
  idSeed: number,
  userRowOverrides: Record<string, unknown> = {},
): Promise<{
  user: ReturnType<typeof createTestUser>;
  secret: Buffer;
  recoveryCodes: string[];
  password: string;
}> {
  const user = createTestUser({ id: idSeed, roles: ["User"] });
  const password = `password-${idSeed}-long-enough`;
  const start = await stack.http.writeOk<{
    setupToken: string;
    otpauthUri: string;
    recoveryCodes: string[];
  }>(AuthMfaHandlers.enableStart, { accountLabel: `user-${idSeed}@example.com` }, user);
  const secretParam = new URLSearchParams(start.otpauthUri.split("?")[1]).get("secret") ?? "";
  const secret = base32Decode(secretParam);
  await stack.http.writeOk(
    AuthMfaHandlers.enableConfirm,
    { setupToken: start.setupToken, code: currentTotpCode(secret) },
    user,
  );
  // verify.write.ts re-checks tenant membership AND the user's own row
  // (status gate) the way login.write.ts does — auth-mfa never writes a
  // read_users row itself (enableStart/enableConfirm only touch user-mfa),
  // so both need seeding here, not just per-test where a scenario cares.
  await seedRowViaEventStore(stack.db, tenantMembershipsTable, {
    userId: user.id,
    tenantId: user.tenantId,
    roles: JSON.stringify(["User"]),
  });
  await seedRowViaEventStore(stack.db, userTable, {
    id: user.id,
    email: `user-${user.id}@example.com`,
    passwordHash: await hashPassword(password),
    displayName: `Test User ${idSeed}`,
    locale: "de",
    emailVerified: true,
    roles: "[]",
    status: USER_STATUS.Active,
    ...userRowOverrides,
  });
  return { user, secret, recoveryCodes: start.recoveryCodes, password };
}

function challengeFor(userId: string, tenantId: TenantId): string {
  return signMfaChallengeToken({ userId, tenantId }, 10, CHALLENGE_TOKEN_SECRET).token;
}

type Verified = { session: SessionUser };

function verify(challengeToken: string, code: string) {
  return stack.http.writeOk<Verified>(AuthMfaHandlers.verify, { challengeToken, code }, GUEST);
}

async function expectRejected(challengeToken: string, code: string, reason: string) {
  const err = await stack.http.writeErr(AuthMfaHandlers.verify, { challengeToken, code }, GUEST);
  expectErrorIncludes(err, reason);
}

async function loginThenVerify(idSeed: number, userRowOverrides: Record<string, unknown> = {}) {
  const { user, password, secret } = await enableMfaFor(idSeed, userRowOverrides);
  const loginRes = await stack.http.raw("POST", "/api/auth/login", {
    email: `user-${user.id}@example.com`,
    password,
  });
  expect(loginRes.status).toBe(200);
  const login = (await loginRes.json()) as { challengeToken?: string };
  expect(login.challengeToken).toBeTypeOf("string");
  if (!login.challengeToken) throw new Error("MFA login did not return a challenge token");
  return verify(login.challengeToken, currentTotpCode(secret));
}

describe("mfa verify — completes a two-step login", () => {
  test("a valid TOTP code succeeds and returns the full session", async () => {
    const { user, secret } = await enableMfaFor(1);
    const res = await verify(challengeFor(user.id, user.tenantId), currentTotpCode(secret));
    expect(res.session.id).toBe(user.id);
    expect(res.session.tenantId).toBe(user.tenantId);
  });

  test("a password login followed by MFA verify retains the user's timezone", async () => {
    const verified = await loginThenVerify(9, { timezone: "Europe/Berlin" });
    expect(verified.session.timezone).toBe("Europe/Berlin");
  });

  test("a password login followed by MFA verify omits an unset timezone", async () => {
    const verified = await loginThenVerify(10);
    expect(verified.session.timezone).toBeUndefined();
  });

  test("a wrong TOTP code is rejected", async () => {
    const { user } = await enableMfaFor(2);
    await expectRejected(challengeFor(user.id, user.tenantId), "000000", "invalid_totp_code");
  });

  test("a valid recovery code succeeds, and the SAME code is rejected on replay", async () => {
    const { user, recoveryCodes } = await enableMfaFor(3);
    const code = recoveryCodes[0];
    if (code === undefined) throw new Error("no recovery code minted");

    const res = await verify(challengeFor(user.id, user.tenantId), code);
    expect(res.session.id).toBe(user.id);

    // Single-use: a FRESH challenge token (an attacker would just re-login) with the SAME
    // recovery code must be rejected, which relies on remainingHashes being persisted.
    await expectRejected(challengeFor(user.id, user.tenantId), code, "invalid_totp_code");
  });

  test("an exact-duplicate verify (same challenge token, same code) is rejected", async () => {
    const { user, secret } = await enableMfaFor(4);
    const challengeToken = challengeFor(user.id, user.tenantId);
    await verify(challengeToken, currentTotpCode(secret));

    // Rejected by the TOTP-counter burn, before the challenge-token burn is even reached.
    await expectRejected(challengeToken, currentTotpCode(secret), "invalid_totp_code");
  });

  test("a TOTP code cannot be replayed across a FRESH challenge token (RFC 6238 §5.2)", async () => {
    const { user, secret } = await enableMfaFor(105);
    const code = currentTotpCode(secret);
    await verify(challengeFor(user.id, user.tenantId), code);

    // The actual attack: a phished, still time-window-valid code used for a parallel login.
    await expectRejected(challengeFor(user.id, user.tenantId), code, "invalid_totp_code");
  });

  test("a malformed challenge token is rejected without leaking account state", async () => {
    await expectRejected("not-a-real-token", "123456", "invalid_challenge_token");
  });

  test("a challenge token for a user without MFA enabled is rejected", async () => {
    const challengeToken = challengeFor("verify-never-enabled-1", GUEST.tenantId);
    await expectRejected(challengeToken, "123456", "invalid_challenge_token");
  });
});

describe("mfa verify — re-checks account state the way login.write.ts does", () => {
  test("membership revoked between login and verify → rejected, no global-role fallback", async () => {
    const { user, secret } = await enableMfaFor(5);
    const challengeToken = challengeFor(user.id, user.tenantId);
    await asRawClient(stack.db).unsafe(
      `DELETE FROM "${tenantMembershipsTable.tableName}" WHERE user_id = $1 AND tenant_id = $2`,
      [user.id, user.tenantId],
    );
    await expectRejected(challengeToken, currentTotpCode(secret), "invalid_challenge_token");
  });

  test("account restricted between login and verify → challenge rejected", async () => {
    const { user, secret } = await enableMfaFor(6, { status: USER_STATUS.Restricted });
    const challengeToken = challengeFor(user.id, user.tenantId);
    await expectRejected(challengeToken, currentTotpCode(secret), "invalid_challenge_token");
  });

  test("user row deleted between login and verify → rejected (the !userRow gate)", async () => {
    const { user, secret } = await enableMfaFor(7);
    const challengeToken = challengeFor(user.id, user.tenantId);
    await asRawClient(stack.db).unsafe(`DELETE FROM "${userTable.tableName}" WHERE id = $1`, [
      user.id,
    ]);
    await expectRejected(challengeToken, currentTotpCode(secret), "invalid_challenge_token");
  });

  test("tenant enters teardown between login and verify → challenge rejected", async () => {
    const { user, secret } = await enableMfaFor(11);
    const challengeToken = challengeFor(user.id, user.tenantId);

    // user.tenantId is the shared default test tenant (TestUsers.admin) —
    // restore it to "active" afterwards so later tests reusing it aren't affected.
    await seedRowViaEventStore(stack.db, tenantTable, {
      id: user.tenantId,
      tenantId: user.tenantId,
      key: `t-${user.tenantId.slice(-8)}`,
      name: "Tenant",
      status: "destroying",
    });
    resetTenantLifecycleGateCacheForTests();

    try {
      // Via the dispatcher, not HTTP: the request-level teardown gate answers
      // 410 before /api/write reaches the handler, and this test asserts the
      // handler's own challenge-token gate.
      const result = await stack.dispatcher.write(
        AuthMfaHandlers.verify,
        { challengeToken, code: currentTotpCode(secret) },
        GUEST,
      );
      if (result.isSuccess) throw new Error("expected mfa verify to fail");
      expectErrorIncludes(result.error, "invalid_challenge_token");
    } finally {
      await deleteRowViaEventStore(
        stack.db,
        { table: tenantTable, entity: tenantEntity, entityName: "tenant" },
        { id: user.tenantId },
        { tenantId: user.tenantId },
      );
      resetTenantLifecycleGateCacheForTests();
    }
  });

  // The user entity is tenant-agnostic (systemStream): its row's tenant_id need not match the
  // tenant being logged into, so the lookup must be unscoped.
  test("user row homed in a DIFFERENT tenant than the challenge → verify succeeds", async () => {
    const { user, secret } = await enableMfaFor(8);
    await asRawClient(stack.db).unsafe(
      `UPDATE "${userTable.tableName}" SET tenant_id = $1 WHERE id = $2`,
      ["00000000-0000-4000-8000-0000000000fe", user.id],
    );

    const res = await verify(challengeFor(user.id, user.tenantId), currentTotpCode(secret));
    expect(res.session.id).toBe(user.id);
    expect(res.session.tenantId).toBe(user.tenantId);
  });
});
