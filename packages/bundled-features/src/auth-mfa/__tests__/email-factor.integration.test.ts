// E-mail code as second factor: enroll by mailed code, sign in through a mailed
// challenge, lockout, resend, one-factor rule and credential revocation. Real
// HTTP through setupTestStack with the in-memory mail transport.

import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { asRawClient, configureEntityFieldEncryption } from "@cosmicdrift/kumiko-framework/db";
import {
  createAnonymousUser,
  createSystemUser,
  type SessionUser,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createTestUser, TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createTestEnvelopeCipher,
  expectErrorIncludes,
  expectSuccess,
  resetTestTables,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { identityFeatures } from "../../__tests__/feature-bundles.ts";
import { createAuthEmailPasswordFeature } from "../../auth-email-password/feature.ts";
import { AuthHandlers as AuthEmailPasswordHandlers } from "../../auth-email-password/web/constants.ts";
import { createChannelEmailFeature, createInMemoryTransport } from "../../channel-email/index.ts";
import { ConfigHandlers } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { createDeliveryFeature, createDeliveryTestContext } from "../../delivery/index.ts";
import { createRendererFoundationFeature } from "../../renderer-foundation/feature.ts";
import { createRendererMailHtmlFeature } from "../../renderer-mail-html/index.ts";
import { createSessionsFeature } from "../../sessions/feature.ts";
import { userSessionTable } from "../../sessions/schema/user-session.ts";
import { createSessionCallbacks } from "../../sessions/session-callbacks.ts";
import { hashPassword } from "../../shared/index.ts";
import { createTemplateResolverFeature } from "../../template-resolver/feature.ts";
import { seedNotificationTemplates } from "../../template-resolver/seeding.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { seedTenantMembership } from "../../tenant/testing.ts";
import { UserHandlers } from "../../user/index.ts";
import { userTable } from "../../user/schema/user.ts";
import { base32Decode } from "../base32.ts";
import { mfaRequiredConfigHandle } from "../config.ts";
import { createAuthMfaFeature } from "../feature.ts";
import { mfaStatusCheckerFromFeature } from "../feature-exports.ts";
import { userMfaEmailTable } from "../schema/user-mfa-email.ts";
import { currentTotpCode } from "../totp.ts";
import { AuthMfaHandlers, AuthMfaQueries } from "../web/constants.ts";

const SETUP_TOKEN_SECRET = "test-mfa-setup-token-secret-at-least-32-bytes!!";
const CHALLENGE_TOKEN_SECRET = "test-mfa-challenge-secret-at-least-32-bytes!!";
const TENANT_ID: TenantId = testTenantId(520);
const GUEST: SessionUser = createAnonymousUser(TENANT_ID);
const PASSWORD = "correct-horse-battery-2026"; // gitleaks:allow fake login password for the seeded test user

const mailTransport = createInMemoryTransport();
let clientIpCounter = 0;
let sessionCallbacks: ReturnType<typeof createSessionCallbacks>;

const stack = setupTestStackForSuite(() => {
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  configureEntityFieldEncryption(encryption);
  const resolver = createConfigResolver({ cipher: encryption });
  const authMfaFeature = createAuthMfaFeature({
    setupTokenSecret: SETUP_TOKEN_SECRET,
    challengeTokenSecret: CHALLENGE_TOKEN_SECRET,
    issuer: "Kumiko Test",
    factors: ["totp", "email"],
  });

  return {
    features: [
      ...identityFeatures(),
      createTemplateResolverFeature(),
      createRendererFoundationFeature(),
      createRendererMailHtmlFeature(),
      createDeliveryFeature(),
      createChannelEmailFeature({
        transport: mailTransport,
        resolveEmail: async () => "unused@test.local",
      }),
      createAuthFoundationFeature(),
      createSessionsFeature(),
      authMfaFeature,
      createAuthEmailPasswordFeature({
        mfaStatusChecker: mfaStatusCheckerFromFeature(authMfaFeature),
      }),
    ],
    anonymousAccess: { defaultTenantId: SYSTEM_TENANT_ID },
    extraContext: (deps) => ({
      ...createDeliveryTestContext(deps),
      configResolver: resolver,
      configEncryption: encryption,
    }),
    authConfig: {
      membershipQuery: "tenant:query:memberships",
      loginHandler: AuthEmailPasswordHandlers.login,
      mfaPreauthConfirmHandler: AuthMfaHandlers.enableConfirmPreauth,
    },
  };
});

beforeAll(async () => {
  sessionCallbacks = createSessionCallbacks({ db: stack.db });

  await seedNotificationTemplates(stack.db, stack.registry);
});

beforeEach(async () => {
  await resetTestTables(stack.db, [
    userTable,
    tenantMembershipsTable,
    userMfaEmailTable,
    configValuesTable,
    eventsTable,
  ]);
  await asRawClient(stack.db).unsafe(`DELETE FROM "${userSessionTable.tableName}"`);
  await stack.redis.flushNamespace();
  mailTransport.sent.length = 0;
});

async function seedUser(
  email: string,
  globalRoles: readonly string[] = [],
): Promise<{ id: string; session: SessionUser }> {
  const created = await stack.http.writeOk<{ id: string }>(
    UserHandlers.create,
    {
      email,
      passwordHash: await hashPassword(PASSWORD),
      displayName: "Mail Factor",
      roles: globalRoles,
    },
    TestUsers.systemAdmin,
  );
  await seedTenantMembership(stack.db, {
    userId: created.id,
    tenantId: TENANT_ID,
    roles: ["User"],
  });
  return {
    id: created.id,
    session: createTestUser({ id: created.id, tenantId: TENANT_ID, roles: ["User"] }),
  };
}

// The browser's path: no session, so the request runs as the anonymous user of the system tenant.
async function postAnonymousWrite(type: string, payload: unknown): Promise<Response> {
  clientIpCounter += 1;
  return stack.app.request(
    "/api/write",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type, payload }),
    },
    `10.9.0.${clientIpCounter}`,
  );
}

function lastMailedCode(): string {
  const sent = mailTransport.sent.at(-1);
  const match = /\b(\d{3}) (\d{3})\b/.exec(sent?.text ?? "");
  if (!match?.[1] || !match[2]) throw new Error("no mailed code found");
  return `${match[1]}${match[2]}`;
}

async function enableEmailFactor(session: SessionUser): Promise<void> {
  const start = await stack.http.writeOk<{ requestId: string; maskedEmail: string }>(
    AuthMfaHandlers.enableEmailStart,
    {},
    session,
  );
  await stack.http.writeOk(
    AuthMfaHandlers.enableEmailConfirm,
    { requestId: start.requestId, code: lastMailedCode() },
    session,
  );
}

async function loginForChallenge(email: string): Promise<string> {
  const res = await stack.http.raw("POST", "/api/auth/login", { email, password: PASSWORD });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { challengeToken?: string };
  if (!body.challengeToken) throw new Error("login did not return a challenge token");
  return body.challengeToken;
}

describe("enroll by mailed code", () => {
  test("start mails a code to the account address, confirm turns the factor on", async () => {
    const { session } = await seedUser("mailfactor@example.com");

    const start = await stack.http.writeOk<{ requestId: string; maskedEmail: string }>(
      AuthMfaHandlers.enableEmailStart,
      {},
      session,
    );
    expect(mailTransport.sent).toHaveLength(1);
    expect(mailTransport.sent[0]?.to).toBe("mailfactor@example.com");
    expect(start.maskedEmail).not.toContain("mailfactor");
    expect(start.maskedEmail.endsWith("@example.com")).toBe(true);

    const confirm = await stack.http.writeOk<{ enabled: boolean }>(
      AuthMfaHandlers.enableEmailConfirm,
      { requestId: start.requestId, code: lastMailedCode() },
      session,
    );
    expect(confirm.enabled).toBe(true);

    const status = await stack.http.queryOk<{ enabled: boolean; method: string | null }>(
      AuthMfaQueries.status,
      {},
      session,
    );
    expect(status).toEqual({ enabled: true, method: "email" });
  });

  test("a wrong code does not enable the factor", async () => {
    const { session } = await seedUser("wrongenroll@example.com");
    const start = await stack.http.writeOk<{ requestId: string }>(
      AuthMfaHandlers.enableEmailStart,
      {},
      session,
    );
    const real = lastMailedCode();
    const wrong = real === "000000" ? "111111" : "000000";

    const err = await stack.http.writeErr(
      AuthMfaHandlers.enableEmailConfirm,
      { requestId: start.requestId, code: wrong },
      session,
    );
    expectErrorIncludes(err, "invalid_email_code");

    const status = await stack.http.queryOk<{ enabled: boolean }>(
      AuthMfaQueries.status,
      {},
      session,
    );
    expect(status.enabled).toBe(false);
  });

  test("a code issued for another user is rejected", async () => {
    const alice = await seedUser("alice-enroll@example.com");
    const bob = await seedUser("bob-enroll@example.com");
    const start = await stack.http.writeOk<{ requestId: string }>(
      AuthMfaHandlers.enableEmailStart,
      {},
      alice.session,
    );
    const err = await stack.http.writeErr(
      AuthMfaHandlers.enableEmailConfirm,
      { requestId: start.requestId, code: lastMailedCode() },
      bob.session,
    );
    expectErrorIncludes(err, "invalid_email_code");
  });
});

describe("sign-in challenge", () => {
  test("login mails a code, challenge-info says email, verify returns a session", async () => {
    const { id, session } = await seedUser("signin@example.com");
    await enableEmailFactor(session);
    mailTransport.sent.length = 0;

    const challengeToken = await loginForChallenge("signin@example.com");
    expect(mailTransport.sent).toHaveLength(1);
    expect(mailTransport.sent[0]?.to).toBe("signin@example.com");

    const info = await stack.http.queryOk<{ method: string | null; maskedEmail?: string }>(
      AuthMfaQueries.challengeInfo,
      { challengeToken },
      GUEST,
    );
    expect(info.method).toBe("email");
    expect(info.maskedEmail?.endsWith("@example.com")).toBe(true);

    const verified = await stack.http.writeOk<{ session: SessionUser }>(
      AuthMfaHandlers.verify,
      { challengeToken, code: lastMailedCode() },
      GUEST,
    );
    expect(verified.session.id).toBe(id);
  });

  test("a wrong code is rejected and five failures lock the account", async () => {
    const { session } = await seedUser("lockout@example.com");
    await enableEmailFactor(session);
    const challengeToken = await loginForChallenge("lockout@example.com");
    const real = lastMailedCode();
    const wrong = real === "000000" ? "111111" : "000000";

    const first = await stack.http.writeErr(
      AuthMfaHandlers.verify,
      { challengeToken, code: wrong },
      GUEST,
    );
    expectErrorIncludes(first, "invalid_email_code");
    for (let attempt = 1; attempt < 5; attempt++) {
      await stack.http.writeErr(AuthMfaHandlers.verify, { challengeToken, code: wrong }, GUEST);
    }

    const locked = await stack.http.writeErr(
      AuthMfaHandlers.verify,
      { challengeToken, code: real },
      GUEST,
    );
    expectErrorIncludes(locked, "too_many_attempts");
  });

  test("resend invalidates the old code and returns a working new challenge token", async () => {
    const { session } = await seedUser("resend@example.com");
    await enableEmailFactor(session);
    mailTransport.sent.length = 0;
    const challengeToken = await loginForChallenge("resend@example.com");
    const oldCode = lastMailedCode();

    const resentRes = await postAnonymousWrite(AuthMfaHandlers.emailChallengeResend, {
      challengeToken,
    });
    expect(resentRes.status).toBe(200);
    const resent = ((await resentRes.json()) as { data: { challengeToken: string } }).data;
    expect(mailTransport.sent).toHaveLength(2);
    const newCode = lastMailedCode();

    const stale = await stack.http.writeErr(
      AuthMfaHandlers.verify,
      { challengeToken, code: oldCode },
      GUEST,
    );
    expectErrorIncludes(stale, "email_code_expired");
    const staleWithNewToken = await stack.http.writeErr(
      AuthMfaHandlers.verify,
      { challengeToken: resent.challengeToken, code: oldCode },
      GUEST,
    );
    expectErrorIncludes(staleWithNewToken, "invalid_email_code");

    await stack.http.writeOk(
      AuthMfaHandlers.verify,
      { challengeToken: resent.challengeToken, code: newCode },
      GUEST,
    );
  });

  test("a second resend inside the cooldown is refused", async () => {
    const { session } = await seedUser("cooldown@example.com");
    await enableEmailFactor(session);
    const challengeToken = await loginForChallenge("cooldown@example.com");
    const resentRes = await postAnonymousWrite(AuthMfaHandlers.emailChallengeResend, {
      challengeToken,
    });
    expect(resentRes.status).toBe(200);
    const resent = ((await resentRes.json()) as { data: { challengeToken: string } }).data;

    const again = await postAnonymousWrite(AuthMfaHandlers.emailChallengeResend, {
      challengeToken: resent.challengeToken,
    });
    expect(again.status).toBe(422);
    expect(JSON.stringify(await again.json())).toContain("resend_too_soon");
  });
});

describe("required two-factor enrollment by mailed code", () => {
  async function blockedLogin(email: string, globalRoles?: readonly string[]): Promise<string> {
    await seedUser(email, globalRoles);
    expectSuccess(
      await stack.dispatcher.write(
        ConfigHandlers.set,
        { key: mfaRequiredConfigHandle.name, value: "all" },
        createSystemUser(TENANT_ID),
      ),
    );
    const login = await stack.http.raw("POST", "/api/auth/login", { email, password: PASSWORD });
    const { preauthSetupToken } = (await login.json()) as { preauthSetupToken?: string };
    if (!preauthSetupToken) throw new Error("login did not return a preauth setup token");
    mailTransport.sent.length = 0;
    return preauthSetupToken;
  }

  const startPreauth = (preauthSetupToken: string) =>
    postAnonymousWrite(AuthMfaHandlers.enableEmailStartPreauth, { preauthSetupToken });

  test("a blocked login starts e-mail enrollment anonymously through /api/write and gets the mail", async () => {
    const res = await startPreauth(await blockedLogin("required@example.com"));

    expect(res.status).toBe(200);
    expect(mailTransport.sent).toHaveLength(1);
    expect(lastMailedCode()).toMatch(/^\d{6}$/);
  });

  test("two confirms at the same time store one factor, the loser gets mfa_already_enabled", async () => {
    const preauthSetupToken = await blockedLogin("concurrent@example.com");
    const started = async () => {
      const res = await startPreauth(preauthSetupToken);
      const { data } = (await res.json()) as { data: { setupToken: string } };
      return { setupToken: data.setupToken, code: lastMailedCode() };
    };
    const payloads = [await started(), await started()];

    const answers = await Promise.all(
      payloads.map(async (payload) => {
        const res = await stack.http.raw("POST", "/api/auth/mfa/preauth-confirm", payload);
        return (await res.json()) as {
          isSuccess?: boolean;
          error?: { code?: string; details?: { reason?: string } };
        };
      }),
    );

    const losers = answers.filter((answer) => answer.isSuccess !== true);
    expect(losers.map((answer) => answer.error?.details?.reason ?? answer.error)).toEqual([
      "mfa_already_enabled",
    ]);
  });

  test("a system admin keeps the global role through enrollment and through the next sign-in", async () => {
    const start = await startPreauth(await blockedLogin("root@example.com", ["SystemAdmin"]));
    const { data } = (await start.json()) as { data: { setupToken: string } };
    const confirm = await stack.http.raw("POST", "/api/auth/mfa/preauth-confirm", {
      setupToken: data.setupToken,
      code: lastMailedCode(),
    });
    const enrolled = (await confirm.json()) as { user: { roles: string[] } };
    expect(enrolled.user.roles.sort()).toEqual(["SystemAdmin", "User"]);

    const challengeToken = await loginForChallenge("root@example.com");
    const verified = await stack.http.writeOk<{ session: SessionUser }>(
      AuthMfaHandlers.verify,
      { challengeToken, code: lastMailedCode() },
      GUEST,
    );
    expect([...verified.session.roles].sort()).toEqual(["SystemAdmin", "User"]);
  });
});

describe("one active factor", () => {
  test("TOTP active: starting the e-mail factor is refused", async () => {
    const { session } = await seedUser("totpfirst@example.com");
    const start = await stack.http.writeOk<{ setupToken: string; otpauthUri: string }>(
      AuthMfaHandlers.enableStart,
      { accountLabel: "totpfirst@example.com" },
      session,
    );
    const secretParam = new URLSearchParams(start.otpauthUri.split("?")[1]).get("secret") ?? "";
    await stack.http.writeOk(
      AuthMfaHandlers.enableConfirm,
      { setupToken: start.setupToken, code: currentTotpCode(base32Decode(secretParam)) },
      session,
    );

    const err = await stack.http.writeErr(AuthMfaHandlers.enableEmailStart, {}, session);
    expectErrorIncludes(err, "mfa_other_factor_active");
  });

  test("e-mail active: starting TOTP is refused", async () => {
    const { session } = await seedUser("emailfirst@example.com");
    await enableEmailFactor(session);

    const err = await stack.http.writeErr(
      AuthMfaHandlers.enableStart,
      { accountLabel: "emailfirst@example.com" },
      session,
    );
    expectErrorIncludes(err, "mfa_other_factor_active");
  });
});

describe("disable", () => {
  test("disable needs a fresh mailed code and turns the factor off", async () => {
    const { session } = await seedUser("disable@example.com");
    await enableEmailFactor(session);

    const start = await stack.http.writeOk<{ requestId: string }>(
      AuthMfaHandlers.disableEmailStart,
      {},
      session,
    );
    const wrong = await stack.http.writeErr(
      AuthMfaHandlers.disableEmailConfirm,
      { requestId: start.requestId, code: lastMailedCode() === "000000" ? "111111" : "000000" },
      session,
    );
    expectErrorIncludes(wrong, "invalid_email_code");

    const fresh = await stack.http.writeOk<{ requestId: string }>(
      AuthMfaHandlers.disableEmailStart,
      {},
      session,
    );
    await stack.http.writeOk(
      AuthMfaHandlers.disableEmailConfirm,
      { requestId: fresh.requestId, code: lastMailedCode() },
      session,
    );

    const status = await stack.http.queryOk<{ enabled: boolean; method: string | null }>(
      AuthMfaQueries.status,
      {},
      session,
    );
    expect(status).toEqual({ enabled: false, method: null });
  });
});

describe("credential revocation", () => {
  test("enable and disable sign every other session out but keep the caller's", async () => {
    const { id } = await seedUser("revoke@example.com");
    const meta = { ip: "127.0.0.1", userAgent: "test" };
    const currentSid = await sessionCallbacks.sessionCreator(
      createTestUser({ id, tenantId: TENANT_ID }),
      meta,
    );
    const otherSid = await sessionCallbacks.sessionCreator(
      createTestUser({ id, tenantId: TENANT_ID }),
      meta,
    );
    const session = createTestUser({ id, tenantId: TENANT_ID, roles: ["User"], sid: currentSid });

    await enableEmailFactor(session);
    expect(await statusOf(currentSid, id)).toBe("live");
    expect(await statusOf(otherSid, id)).toBe("revoked");

    const secondOther = await sessionCallbacks.sessionCreator(
      createTestUser({ id, tenantId: TENANT_ID }),
      meta,
    );
    const start = await stack.http.writeOk<{ requestId: string }>(
      AuthMfaHandlers.disableEmailStart,
      {},
      session,
    );
    await stack.http.writeOk(
      AuthMfaHandlers.disableEmailConfirm,
      { requestId: start.requestId, code: lastMailedCode() },
      session,
    );
    expect(await statusOf(currentSid, id)).toBe("live");
    expect(await statusOf(secondOther, id)).toBe("revoked");
  });
});

async function statusOf(sid: string, userId: string): Promise<string> {
  const result = await sessionCallbacks.sessionChecker(sid, userId);
  return typeof result === "string" ? result : result.status;
}

describe("factors option", () => {
  const baseOptions = {
    setupTokenSecret: SETUP_TOKEN_SECRET,
    challengeTokenSecret: CHALLENGE_TOKEN_SECRET,
    issuer: "Kumiko Test",
  };

  test('default ["totp"] registers no e-mail handlers (entity and shared queries stay registered)', () => {
    const feature = createAuthMfaFeature(baseOptions);
    const writes = Object.keys(feature.writeHandlers);
    expect(writes).toContain("enable-start");
    expect(writes.some((name) => name.includes("email"))).toBe(false);
    expect(Object.keys(feature.queryHandlers)).toContain("challenge-info");
    expect(feature.entities).toHaveProperty("user-mfa-email");
  });

  test('["email"] drops the TOTP-only handlers and keeps verify', () => {
    const feature = createAuthMfaFeature({ ...baseOptions, factors: ["email"] });
    const writes = Object.keys(feature.writeHandlers);
    expect(writes).toContain("enable-email-start");
    expect(writes).toContain("verify");
    expect(writes).not.toContain("enable-start");
    expect(writes).not.toContain("regenerate-recovery");
  });

  test("an empty or duplicated list is rejected", () => {
    expect(() => createAuthMfaFeature({ ...baseOptions, factors: [] })).toThrow();
    expect(() => createAuthMfaFeature({ ...baseOptions, factors: ["totp", "totp"] })).toThrow();
  });
});
