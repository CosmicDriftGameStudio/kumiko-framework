import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { pbkdf2Sync, randomBytes } from "node:crypto";
import { configureBlindIndexKey } from "@cosmicdrift/kumiko-framework/crypto";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  expectErrorIncludes,
  getSetCookieRaw,
  getSetCookieValue,
  resetBlindIndexKeyForTests,
  storedEvents,
  subjectKeysForEachTest,
} from "@cosmicdrift/kumiko-testing/helpers";
import { type Account, PASSWORD, storedAccount } from "../../__tests__/account-stage.ts";
import { hashPassword } from "../../shared/index.ts";
import { softDeleteUserViaEventStore } from "../../user/testing.ts";
import { AuthErrors, AuthHandlers, AuthQueries } from "../web/constants.ts";
import { answerOf, authStackForSuite, bearer, REFUSED, unusedEmail } from "./auth-stage.ts";

const NEW_PASSWORD = "another-horse-battery-2026";
const { stack, login, signIn } = authStackForSuite();

const queryMe = (headers?: Record<string, string>) =>
  stack.http.raw("POST", "/api/query", { type: "user:query:user:me", payload: {} }, headers);

describe("signing in with a password", () => {
  test("gives a working token with user, tenant and roles, without a locale", async () => {
    const account = await storedAccount(stack, { emailVerified: false });
    const { token, user, claims } = await signIn(account);

    const { id, tenantId } = account;
    expect(user).toMatchObject({ id, tenantId, roles: ["User"] });
    expect((await queryMe(bearer(token))).status).toBe(200);
    expect(claims.locale).toBeUndefined();
  });

  test("puts the stored locale into the token", async () => {
    const account = await storedAccount(stack, { locale: "de-DE" });
    expect((await signIn(account)).claims).toMatchObject({ locale: "de-DE", sub: account.id });
  });

  test("accepts another letter case of the stored email", async () => {
    const { id } = await storedAccount(stack, { email: "case@example.com" });
    expect((await signIn({ email: "Case@Example.COM" })).user.id).toBe(id);
  });

  test("answers a wrong password and an unknown email the same", async () => {
    const { email } = await storedAccount(stack);
    expect(await answerOf(await login(email, "nope"))).toBe(REFUSED);
    expect(await answerOf(await login(unusedEmail()))).toBe(REFUSED);
  });

  test("refuses an account without a membership", async () => {
    const { email } = await storedAccount(stack, { tenants: [] });
    expect(await answerOf(await login(email))).toBe(`403 ${AuthErrors.noMembership}`);
  });

  test("works with a migrated ASP.NET Identity V3 hash", async () => {
    const salt = randomBytes(16);
    const header = Buffer.alloc(13);
    header.writeUInt8(0x01, 0); // V3 format marker
    header.writeUInt32BE(1, 1); // PRF = HMACSHA256
    header.writeUInt32BE(10_000, 5); // iterations
    header.writeUInt32BE(salt.length, 9);
    const subkey = pbkdf2Sync(PASSWORD, salt, 10_000, 32, "sha256");
    const passwordHash = Buffer.concat([header, salt, subkey]).toString("base64");
    const { id, tenantId, email } = await storedAccount(stack, { passwordHash });

    expect((await signIn({ email })).user).toMatchObject({ id, tenantId });
    expect(await answerOf(await login(email, "wrong-password"))).toBe(REFUSED);
  });

  describe("with an email that a deleted account had before", () => {
    // Only the blind index lets a deleted and a live row share an email.
    subjectKeysForEachTest();
    beforeAll(() => configureBlindIndexKey(Buffer.alloc(32, 7).toString("base64")));
    afterAll(() => resetBlindIndexKeyForTests());

    test("reaches the new account", async () => {
      const email = unusedEmail();
      const passwordHash = await hashPassword(NEW_PASSWORD);
      const original = await storedAccount(stack, { email, passwordHash });
      await softDeleteUserViaEventStore(stack.db, original.id);
      const recreated = await storedAccount(stack, { email });

      expect(recreated.id).not.toBe(original.id);
      expect((await signIn(recreated)).user.id).toBe(recreated.id);
    });
  });
});

describe("changing the password and signing out", () => {
  const passwords = { oldPassword: PASSWORD, newPassword: NEW_PASSWORD };
  const changeError = (account: Account, change: Partial<typeof passwords>) =>
    stack.http.writeErr(AuthHandlers.changePassword, { ...passwords, ...change }, account);

  // The user stream lives in the system tenant, the session in another one: the write must find it.
  test.each(["User", "TenantAdmin", "PropertyManager"])(
    "works for a member with only the role %s",
    async (role) => {
      const account = await storedAccount(stack, { roles: [role] });
      const [created] = await storedEvents(stack.db, { aggregateId: account.id });
      expect(created).toMatchObject({ tenantId: SYSTEM_TENANT_ID });
      expect(account.tenantId).not.toBe(SYSTEM_TENANT_ID);

      await stack.http.writeOk(AuthHandlers.changePassword, passwords, account);

      expect(await answerOf(await login(account.email))).toBe(REFUSED);
      expect((await signIn(account, NEW_PASSWORD)).user.id).toBe(account.id);
      const signedOut = await stack.http.writeOk(AuthHandlers.logout, {}, account);
      expect(signedOut).toMatchObject({ kind: "logged-out" });
    },
  );

  test("keeps the old password when the given one is wrong", async () => {
    const account = await storedAccount(stack);
    const error = await changeError(account, { oldPassword: "wrong" });
    expectErrorIncludes(error, AuthErrors.invalidCredentials);
    await signIn(account);
  });

  test("keeps the old password when the new one is a common password", async () => {
    const account = await storedAccount(stack);
    const error = await changeError(account, { newPassword: "password1" });
    expect(error.httpStatus).toBe(400);
    expectErrorIncludes(error, "errors.validation.custom");
    expectErrorIncludes(error, "newPassword");
    await signIn(account);
  });

  // Logout is openToAll, which still refuses callers without a signed-in identity.
  test.each([
    [AuthHandlers.logout, {}],
    [AuthHandlers.changePassword, passwords],
  ])("%s refuses a caller who is not signed in", async (handler, payload) => {
    const guest = createTestUser({ id: 0, tenantId: SYSTEM_TENANT_ID, roles: ["anonymous"] });
    const error = await stack.http.writeErr(handler, payload, guest);
    expectErrorIncludes(error, "unauthenticated");
  });
});

test("claims of a session survive signing and verifying, and are absent without any", async () => {
  const session = { id: crypto.randomUUID(), tenantId: testTenantId(5), roles: ["User"] };
  const claims = { customerId: 99, scopes: ["read", "write"] };
  const verified = await stack.jwt.verify(await stack.jwt.sign({ ...session, claims }));
  const { id: sub, tenantId, roles } = session;
  expect(verified).toMatchObject({ sub, tenantId, roles });
  expect(verified.claims).toEqual(claims);
  expect((await stack.jwt.verify(await stack.jwt.sign(session))).claims).toBeUndefined();
});

describe("the cookie session of a browser", () => {
  async function cookieLogin() {
    const response = await login((await storedAccount(stack)).email);
    expect(response.status).toBe(200);
    const csrf = getSetCookieValue(response, "kumiko_csrf") ?? "";
    const auth = `kumiko_auth=${getSetCookieValue(response, "kumiko_auth")}`;
    const Cookie = `${auth}; kumiko_csrf=${csrf}`;
    const { token } = await response.json();
    return { token, auth, Cookie, withCsrf: { Cookie, "X-CSRF-Token": csrf } };
  }

  test("reads the profile until the logout clears both cookies", async () => {
    const { withCsrf } = await cookieLogin();
    expect((await queryMe(withCsrf)).status).toBe(200);

    const logout = await stack.http.raw("POST", "/api/auth/logout", {}, withCsrf);
    expect(logout.status).toBe(200);
    expect(getSetCookieRaw(logout, "kumiko_auth")).toMatch(/Max-Age=0/);
    expect(getSetCookieRaw(logout, "kumiko_csrf")).toMatch(/Max-Age=0/);
    expect((await queryMe()).status).toBe(401);
  });

  test("writes nothing without the CSRF token", async () => {
    const { Cookie } = await cookieLogin();
    const write = { type: "user:write:user:create", payload: {} };
    const response = await stack.http.raw("POST", "/api/write", write, { Cookie });
    expect(await answerOf(response)).toBe("403 csrf_token_mismatch");
  });

  test("is refused next to a bearer token", async () => {
    const { auth, token } = await cookieLogin();
    const response = await queryMe({ Cookie: auth, ...bearer(token) });
    expect(await answerOf(response)).toBe("400 ambiguous_auth");
  });
});

describe("the login page of an app without anonymousAccess", () => {
  const { stack: closed } = authStackForSuite({
    mails: true,
    auth: {
      passwordReset: {
        hmacSecret: "login-options-test-secret-at-least-32-bytes",
        tokenTtlMinutes: 15,
        appUrl: "https://app.example.com/reset-password",
      },
    },
  });
  const loginOptions = { type: AuthQueries.loginOptions, payload: {} };

  test.each([
    ["without a session", undefined],
    ["with a dead session cookie", { Cookie: "kumiko_auth=not-a-real-jwt" }],
  ])("learns that a password reset is offered, %s", async (_label, headers) => {
    const response = await closed.http.raw("POST", "/api/query", loginOptions, headers);
    expect(response.status).toBe(200);
    expect((await response.json()).data).toMatchObject({ passwordReset: true });
  });
});

describe("the login page on a host that resolves no tenant", () => {
  const { stack: apex } = authStackForSuite({
    mails: true,
    auth: { loginMethods: ["password", "code"] },
    anonymousAccess: {},
    trustedProxyHops: 1,
  });

  test("learns the login methods without signing in", async () => {
    const query = { type: AuthQueries.loginOptions, payload: {} };
    const visitor = { "X-Forwarded-For": "10.9.0.1" };
    const response = await apex.http.raw("POST", "/api/query", query, visitor);

    expect(response.status).toBe(200);
    const { data } = await response.json();
    expect(data).toMatchObject({ loginMethods: ["password", "code"], passkey: false });
  });
});
