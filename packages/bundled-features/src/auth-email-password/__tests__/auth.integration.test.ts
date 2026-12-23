import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  createInMemoryLoginRateLimiter,
  UNKNOWN_CLIENT_IP,
} from "@cosmicdrift/kumiko-framework/api";
import {
  configureBlindIndexKey,
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
} from "@cosmicdrift/kumiko-framework/crypto";
import { asRawClient } from "@cosmicdrift/kumiko-framework/db";
import { SYSTEM_TENANT_ID, type TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createTestUser, TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createTestEnvelopeCipher,
  expectErrorIncludes,
  getSetCookieRaw,
  getSetCookieValue,
  resetBlindIndexKeyForTests,
  resetPiiSubjectKmsForTests,
  resetTestTables,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { identityFeatures } from "../../__tests__/feature-bundles.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { hashPassword } from "../../shared/index.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { seedTenantMembership } from "../../tenant/testing.ts";
import { UserHandlers } from "../../user/index.ts";
import { userTable } from "../../user/schema/user.ts";
import { softDeleteUserViaEventStore } from "../../user/testing.ts";
import { createAuthEmailPasswordFeature } from "../feature.ts";
import { AuthErrors, AuthHandlers } from "../web/constants.ts";

const systemAdmin = TestUsers.systemAdmin;
const encryptionKey = randomBytes(32).toString("base64");
const DEFAULT_TENANT_ID = "00000000-0000-4000-8000-000000000001";

type StackOptions = Awaited<ReturnType<Parameters<typeof setupTestStackForSuite>[0]>>;

function loginStackOptions(
  loginRateLimit?: ReturnType<typeof createInMemoryLoginRateLimiter>,
): StackOptions {
  const encryption = createTestEnvelopeCipher(encryptionKey);
  const resolver = createConfigResolver({ cipher: encryption });
  return {
    features: [...identityFeatures(), createAuthEmailPasswordFeature()],
    extraContext: { configResolver: resolver, configEncryption: encryption },
    authConfig: {
      membershipQuery: "tenant:query:memberships",
      loginHandler: AuthHandlers.login,
      loginErrorStatusMap: {
        [AuthErrors.invalidCredentials]: 401,
        [AuthErrors.noMembership]: 403,
      },
      loginRateLimit,
    },
  };
}

const stack = setupTestStackForSuite(() => loginStackOptions());

beforeEach(async () => {
  await resetTestTables(stack.db, [userTable, tenantMembershipsTable, eventsTable]);
  // stack.http.raw has no socket address, so every login shares the "unknown" IP bucket.
  await stack.redis.redis.del(`kumiko:rl:ip+handler:${UNKNOWN_CLIENT_IP}:${AuthHandlers.login}`);
});

async function createUser(
  email: string,
  password: string,
  locale?: string,
  target = stack,
): Promise<string> {
  const passwordHash = await hashPassword(password);
  const displayName = email.split("@")[0] ?? "user";
  const created = await target.http.writeOk<{ id: string }>(
    UserHandlers.create,
    { email, passwordHash, displayName, locale },
    systemAdmin,
  );
  return created.id;
}

// A login-ready user: user row plus one membership.
async function seedLoginUser(
  opts: {
    email: string;
    password: string;
    tenantId?: TenantId;
    roles?: string[];
    locale?: string;
  },
  target = stack,
): Promise<{ id: string; tenantId: TenantId }> {
  const id = await createUser(opts.email, opts.password, opts.locale, target);
  const tenantId = opts.tenantId ?? DEFAULT_TENANT_ID;
  await seedTenantMembership(target.db, { userId: id, tenantId, roles: opts.roles ?? ["User"] });
  return { id, tenantId };
}

function signedInAs(seed: { id: string; tenantId: TenantId }, role = "User") {
  return createTestUser({ id: seed.id, tenantId: seed.tenantId, roles: [role] });
}

function login(email: string, password: string, target = stack) {
  return target.http.raw("POST", "/api/auth/login", { email, password });
}

async function expectLoginError(res: Response, status: number, reason: string): Promise<void> {
  expect(res.status).toBe(status);
  const body = await res.json();
  expect(body.error?.details?.reason).toBe(reason);
}

function queryMe(headers?: Record<string, string>) {
  return stack.http.raw("POST", "/api/query", { type: "user:query:user:me", payload: {} }, headers);
}

// --- Scenario 1 + 2: login with right / wrong password ---

describe("scenario 1: login success", () => {
  test("correct credentials → JWT containing id + tenantId + roles", async () => {
    const seed = await seedLoginUser({
      email: "good@example.com",
      password: "correct-horse-battery",
    });

    const res = await login("good@example.com", "correct-horse-battery");

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.isSuccess).toBe(true);
    expect(body.token).toBeTypeOf("string");
    expect(body.user).toMatchObject({ id: seed.id, tenantId: seed.tenantId, roles: ["User"] });

    // The JWT must actually work on an authenticated endpoint.
    expect((await queryMe({ Authorization: `Bearer ${body.token}` })).status).toBe(200);

    // A user without a stored locale must not carry a locale claim at all (not null, not "").
    const payload = await stack.jwt.verify(body.token as string);
    expect(payload.locale).toBeUndefined();
  });

  test("login with another letter case of the stored email → session", async () => {
    const seed = await seedLoginUser({
      email: "case@example.com",
      password: "correct-horse-battery",
    });

    const res = await login("Case@Example.COM", "correct-horse-battery");

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.user).toMatchObject({ id: seed.id });
  });

  test("correct credentials with a stored locale → JWT carries the locale claim", async () => {
    const seed = await seedLoginUser({
      email: "good-locale@example.com",
      password: "correct-horse-battery",
      locale: "de-DE",
    });

    const res = await login("good-locale@example.com", "correct-horse-battery");

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.token).toBeTypeOf("string");

    const payload = await stack.jwt.verify(body.token as string);
    expect(payload.locale).toBe("de-DE");
    expect(payload.sub).toBe(seed.id);
  });
});

describe("scenario 2: login failure", () => {
  test.each<[string, string, string]>([
    ["wrong password", "wrong@example.com", "nope"],
    ["unknown email", "ghost@example.com", "whatever"],
  ])("%s → 401 invalid_credentials (no enumeration)", async (_case, email, password) => {
    await seedLoginUser({ email: "wrong@example.com", password: "correct" });

    await expectLoginError(await login(email, password), 401, AuthErrors.invalidCredentials);
  });
});

// --- Scenario 3: login without any membership ---

describe("scenario 3: login without membership", () => {
  test("valid user but no tenant membership → no_membership", async () => {
    await createUser("nomember@example.com", "pw");

    const res = await login("nomember@example.com", "pw");

    await expectLoginError(res, 403, AuthErrors.noMembership);
  });
});

describe("scenario 3b: login with an email shared by a soft-deleted row", () => {
  // The DB-level dedup that lets a soft-deleted row and a live row share an
  // email only exists on the blind-index column (see
  // email-unique-blind-index.integration.test.ts) — without a configured
  // key, email_bidx stays NULL and the plaintext-fallback unique index
  // blocks the second create outright, never reaching the login path.
  beforeAll(() => {
    configurePiiSubjectKms(new InMemoryKmsAdapter());
    configureBlindIndexKey(Buffer.alloc(32, 7).toString("base64"));
  });

  afterAll(() => {
    resetPiiSubjectKmsForTests();
    resetBlindIndexKeyForTests();
  });

  test("new account wins the login, not the soft-deleted original", async () => {
    const email = "reused-login@example.com";
    const original = await seedLoginUser({ email, password: "original-password-123" });
    await softDeleteUserViaEventStore(stack.db, original.id);

    const recreated = await seedLoginUser({ email, password: "new-account-password-123" });
    expect(recreated.id).not.toBe(original.id);

    const res = await login(email, "new-account-password-123");

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.isSuccess).toBe(true);
    expect(body.user.id).toBe(recreated.id);
  });
});

// --- Scenario 4 + 5: change-password flow ---

describe("scenario 4: change-password with wrong old password", () => {
  test("wrong old → invalid_credentials, DB unchanged", async () => {
    const seed = await seedLoginUser({ email: "cp@example.com", password: "good-old" });

    const error = await stack.http.writeErr(
      AuthHandlers.changePassword,
      { oldPassword: "wrong", newPassword: "new-long-password" },
      signedInAs(seed),
    );
    expectErrorIncludes(error, AuthErrors.invalidCredentials);

    // Old password still works
    expect((await login("cp@example.com", "good-old")).status).toBe(200);
  });
});

describe("scenario 5: change-password success", () => {
  test("correct old + new → old fails, new works", async () => {
    const seed = await seedLoginUser({ email: "flip@example.com", password: "before" });

    await stack.http.writeOk(
      AuthHandlers.changePassword,
      { oldPassword: "before", newPassword: "after-long-enough" },
      signedInAs(seed),
    );

    expect((await login("flip@example.com", "before")).status).toBe(401);
    expect((await login("flip@example.com", "after-long-enough")).status).toBe(200);
  });
});

describe("change-password common-password rejection", () => {
  test("common newPassword → 400 (schema rejects breach-list password)", async () => {
    const seed = await seedLoginUser({ email: "common-cp@example.com", password: "good-old-pw" });

    const error = await stack.http.writeErr(
      AuthHandlers.changePassword,
      { oldPassword: "good-old-pw", newPassword: "password1" },
      signedInAs(seed),
    );
    expect(error.httpStatus).toBe(400);
    // "errors.validation.custom" alone would match any .refine() failure, so
    // pin the field too.
    expectErrorIncludes(error, "errors.validation.custom");
    expectErrorIncludes(error, "newPassword");

    // Old password still works — the rejected change never landed.
    expect((await login("common-cp@example.com", "good-old-pw")).status).toBe(200);
  });
});

describe("scenario 5b: change-password when the aggregate stream tenant != session tenant (sysadmin pattern)", () => {
  test("user whose stream lives in a non-session tenant still changes password", async () => {
    // Sysadmin pattern: created via systemAdmin (stream = systemAdmin.tenantId),
    // only membership on a different tenant → the session/membership tenant
    // diverges from where the aggregate actually lives. change-password writes
    // as the session tenant; without recovering the real stream tenant it
    // version_conflicts against an empty stream and the operator is locked out
    // of rotating their own password.
    const membershipTenant = testTenantId(2);
    const seed = await seedLoginUser({
      email: "sysadmin-cp@example.com",
      password: "old-sysadmin-pw",
      tenantId: membershipTenant,
    });

    const streamRows = (await asRawClient(stack.db).unsafe(
      `SELECT "tenant_id" AS t FROM "kumiko_events" WHERE "aggregate_id" = $1 AND "aggregate_type" = $2 ORDER BY "version" LIMIT 1`,
      [seed.id, "user"],
    )) as ReadonlyArray<{ t: string }>;
    expect(streamRows[0]?.t).toBe(SYSTEM_TENANT_ID);
    expect(streamRows[0]?.t).not.toBe(membershipTenant);

    await stack.http.writeOk(
      AuthHandlers.changePassword,
      { oldPassword: "old-sysadmin-pw", newPassword: "new-sysadmin-pw-long" },
      signedInAs(seed),
    );

    expect((await login("sysadmin-cp@example.com", "new-sysadmin-pw-long")).status).toBe(200);
  });
});

// --- Scenario 6: logout is reachable for authenticated users ---

describe("scenario 6: logout", () => {
  test("authenticated user can call logout (returns success)", async () => {
    const seed = await seedLoginUser({ email: "bye@example.com", password: "pw12345678" });

    const data = await stack.http.writeOk<{ kind: string }>(
      AuthHandlers.logout,
      {},
      signedInAs(seed),
    );
    expect(data.kind).toBe("logged-out");
  });

  // logout is openToAll, which still rejects callers without a signed-in identity.
  test.each<[string, string, Record<string, string>]>([
    ["logout", AuthHandlers.logout, {}],
    [
      "change-password",
      AuthHandlers.changePassword,
      { oldPassword: "any-old-password", newPassword: "any-new-password" },
    ],
  ])("unauthenticated call to %s is rejected as unauthenticated", async (_name, qn, payload) => {
    const guest = createTestUser({
      id: 0,
      tenantId: "00000000-0000-4000-8000-000000000000",
      roles: ["anonymous"],
    });

    const error = await stack.http.writeErr(qn, payload, guest);

    expectErrorIncludes(error, "unauthenticated");
  });
});

// --- Scenario 7: multi-membership — lastActiveTenantId is honored ---

describe.each([
  ["TenantAdmin", "tenant-admin"],
  ["PropertyManager", "app-role"],
])("scenario 6b: self-service for a member with only the %s role", (role, slug) => {
  const email = `${slug}@example.com`;
  const oldPassword = "initial-pw-for-role-test";
  const newPassword = "rotated-pw-for-role-test";

  test("change-password succeeds, new password logs in, old does not; logout succeeds", async () => {
    const seed = await seedLoginUser({ email, password: oldPassword, roles: [role] });
    const member = signedInAs(seed, role);

    await stack.http.writeOk(AuthHandlers.changePassword, { oldPassword, newPassword }, member);

    expect((await login(email, oldPassword)).status).toBe(401);
    expect((await login(email, newPassword)).status).toBe(200);

    const data = await stack.http.writeOk<{ kind: string }>(AuthHandlers.logout, {}, member);
    expect(data.kind).toBe("logged-out");
  });
});

describe("scenario 7: multi-membership tenant resolution", () => {
  async function setLastActiveTenant(userId: string, tenantId: TenantId): Promise<void> {
    await stack.http.writeOk(
      UserHandlers.update,
      { id: userId, changes: { lastActiveTenantId: tenantId }, version: 1 },
      systemAdmin,
    );
  }

  test("login picks the tenant matching lastActiveTenantId, not the first", async () => {
    // Two memberships: tenant 1 (first) and tenant 7 (preferred, "last active").
    const seed = await seedLoginUser({
      email: "multi@example.com",
      password: "multi-pw-1234",
      tenantId: testTenantId(1),
    });
    await seedTenantMembership(stack.db, {
      userId: seed.id,
      tenantId: testTenantId(7),
      roles: ["Admin"],
    });
    await setLastActiveTenant(seed.id, testTenantId(7));

    const body = await (await login("multi@example.com", "multi-pw-1234")).json();

    expect(body.isSuccess).toBe(true);
    expect(body.user.tenantId).toBe(testTenantId(7));
    expect(body.user.roles).toEqual(["Admin"]);
  });

  test("login falls back to first membership when lastActiveTenantId is stale", async () => {
    // lastActiveTenantId points at a tenant the user is not a member of.
    const seed = await seedLoginUser({
      email: "stale@example.com",
      password: "stale-pw-1234",
      tenantId: testTenantId(3),
    });
    await setLastActiveTenant(seed.id, testTenantId(999));

    const body = await (await login("stale@example.com", "stale-pw-1234")).json();

    expect(body.isSuccess).toBe(true);
    expect(body.user.tenantId).toBe(testTenantId(3));
  });
});

// --- Scenario 7b: Login rate-limit / brute-force protection ---

describe("scenario 7b: login rate limiting", () => {
  // Tight limit so the test finishes fast: 3 attempts per small window
  const rlStack = setupTestStackForSuite(() =>
    loginStackOptions(createInMemoryLoginRateLimiter(3, 60_000)),
  );

  beforeAll(async () => {
    await seedLoginUser({ email: "brute@example.com", password: "right-password" }, rlStack);
  });

  test("repeated failed logins get 429 after threshold", async () => {
    // 3 wrong attempts — all 401, not yet blocked
    for (let i = 0; i < 3; i++) {
      expect((await login("brute@example.com", "wrong", rlStack)).status).toBe(401);
    }

    // 4th attempt is rate-limited
    const blocked = await login("brute@example.com", "wrong", rlStack);
    expect(blocked.status).toBe(429);
    const body = await blocked.json();
    expect(body.error).toBe("rate_limited");

    // Even the CORRECT password is blocked now (attacker can't slip in
    // during a lockout window).
    expect((await login("brute@example.com", "right-password", rlStack)).status).toBe(429);
  });

  test("successful login resets the counter for that bucket", async () => {
    // Different email → fresh bucket (key is ip+email)
    await seedLoginUser({ email: "reset@example.com", password: "ok-password" }, rlStack);

    for (let i = 0; i < 2; i++) {
      await login("reset@example.com", "wrong", rlStack);
    }

    // Correct login succeeds (counter still at 2, under the limit of 3)
    expect((await login("reset@example.com", "ok-password", rlStack)).status).toBe(200);

    // After reset, 3 more wrong attempts must still pass before lockout
    for (let i = 0; i < 3; i++) {
      expect((await login("reset@example.com", "wrong", rlStack)).status).toBe(401);
    }
  });
});

// --- Scenario 8: JWT claims roundtrip (reserved field works end-to-end) ---

describe("scenario 8: SessionUser.claims JWT roundtrip", () => {
  test("signing a session with claims and verifying carries them through", async () => {
    const signed = await stack.jwt.sign({
      id: "11111111-0000-4000-8000-000000000042",
      tenantId: testTenantId(5),
      roles: ["User"],
      claims: { customerId: 99, scopes: ["read", "write"] },
    });

    const payload = await stack.jwt.verify(signed);
    expect(payload.sub).toBe("11111111-0000-4000-8000-000000000042");
    expect(payload.tenantId).toBe(testTenantId(5));
    expect(payload.roles).toEqual(["User"]);
    expect(payload.claims).toEqual({ customerId: 99, scopes: ["read", "write"] });
  });

  test("session without claims produces a JWT without the claims field", async () => {
    const signed = await stack.jwt.sign({
      id: "11111111-0000-4000-8000-000000000001",
      tenantId: DEFAULT_TENANT_ID,
      roles: ["User"],
    });

    const payload = await stack.jwt.verify(signed);
    expect(payload.claims).toBeUndefined();
  });
});

describe("scenario 7: cookie-auth + CSRF end-to-end", () => {
  // Full-stack proof that the cookie path behaves correctly against a real
  // login handler + dispatcher. Unit tests cover the middleware in isolation;
  // this locks down the wiring.

  async function cookieLogin(email: string) {
    await seedLoginUser({ email, password: "correct-horse" });
    const res = await login(email, "correct-horse");
    expect(res.status).toBe(200);
    const authCookie = getSetCookieValue(res, "kumiko_auth");
    const csrfCookie = getSetCookieValue(res, "kumiko_csrf");
    expect(authCookie).toBeDefined();
    expect(csrfCookie).toBeDefined();
    const cookie = `kumiko_auth=${authCookie}; kumiko_csrf=${csrfCookie}`;
    const csrfHeader: Record<string, string> = csrfCookie ? { "X-CSRF-Token": csrfCookie } : {};
    return { res, authCookie, cookie, withCsrf: { Cookie: cookie, ...csrfHeader } };
  }

  // POST /query is state-changing from the middleware's POV (same convention as
  // /write), so the web client has to echo the csrf cookie on every POST.
  test("login sets both cookies and the token works via cookie transport", async () => {
    const { withCsrf } = await cookieLogin("cookie-user@example.com");

    expect((await queryMe(withCsrf)).status).toBe(200);
  });

  test("state-changing request via cookie without CSRF token → 403", async () => {
    const { cookie } = await cookieLogin("csrf-user@example.com");

    const writeRes = await stack.http.raw(
      "POST",
      "/api/write",
      { type: "user:write:user:create", payload: {} },
      { Cookie: cookie },
    );
    expect(writeRes.status).toBe(403);
    const body = await writeRes.json();
    expect(body.error?.code).toBe("csrf_token_mismatch");
  });

  // The web UI's path: SessionProvider calls refresh() (→ /auth/tenants + /me).
  test("browser auth flow: login → /me → logout → /me 401", async () => {
    const { withCsrf } = await cookieLogin("flow@example.com");

    expect((await queryMe(withCsrf)).status).toBe(200);

    // Logout: the server must clear the cookies (Set-Cookie with Max-Age=0)
    const logoutRes = await stack.http.raw("POST", "/api/auth/logout", {}, withCsrf);
    expect(logoutRes.status).toBe(200);
    expect(getSetCookieRaw(logoutRes, "kumiko_auth")).toMatch(/Max-Age=0/);
    expect(getSetCookieRaw(logoutRes, "kumiko_csrf")).toMatch(/Max-Age=0/);

    // After logout: /me without a cookie or bearer token returns 401
    expect((await queryMe()).status).toBe(401);
  });

  test("both cookie AND bearer present → 400 ambiguous_auth", async () => {
    const { res, authCookie } = await cookieLogin("ambig@example.com");
    const { token } = await res.json();

    const ambiguous = await queryMe({
      Cookie: `kumiko_auth=${authCookie}`,
      Authorization: `Bearer ${token}`,
    });
    expect(ambiguous.status).toBe(400);
    const errBody = await ambiguous.json();
    expect(errBody.error?.code).toBe("ambiguous_auth");
  });
});
