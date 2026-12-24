// The session cookies end to end over HTTP: the exact Set-Cookie headers of login, switch-tenant and
// logout, and which cookie names the middlewares read back.

import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { TestUsers, testTenantId } from "../../seeding/seed-users.ts";
import { deleteTenantCookie, setTenantCookie } from "../anonymous-cookie.ts";
import { authMiddleware, CSRF_HEADER_NAME, getUser } from "../auth-middleware.ts";
import type { AuthRoutesConfig } from "../auth-routes.ts";
import { csrfMiddleware } from "../csrf-middleware.ts";
import { createJwtHelper } from "../jwt.ts";
import {
  clearSessionCookies,
  resolveSecureCookies,
  resolveSessionCookies,
  sessionCookiesMiddleware,
} from "../session-cookies.ts";
import {
  authApp,
  bearer,
  memberOf,
  post,
  recordingDispatcher,
  stubDispatcher,
  TEST_JWT_SECRET,
} from "./auth-stage.ts";

const jwt = createJwtHelper(TEST_JWT_SECRET);
const AUTH = "kumiko_auth";
const CSRF = "kumiko_csrf";
const HOST_AUTH = "__Host-kumiko_auth";
const HOST_CSRF = "__Host-kumiko_csrf";
const TENANT = "kumiko_tenant";
const HOST_TENANT = "__Host-kumiko_tenant";

const { tenantId: otherTenant, roles: otherRoles } = TestUsers.otherTenant;
const member = stubDispatcher(memberOf(otherTenant, otherRoles));

const login = (app: Hono) =>
  post(app, "/api/auth/login", { email: "a@b.c", password: "test-password" });
const switchToOtherTenant = (app: Hono, token: string) =>
  post(app, "/api/auth/switch-tenant", { tenantId: otherTenant }, bearer(token));
const logout = (app: Hono, headers: Record<string, string>) =>
  app.request("/api/auth/logout", { method: "POST", headers });

/** The Set-Cookie headers as sent, sorted, with a non-empty value shown as `*`. */
const cookiesOf = (res: Response) =>
  res.headers
    .getSetCookie()
    .map((header) => header.replace(/^([^=]+)=[^;]+/, "$1=*"))
    .sort();

// Variants a browser may still hold from an earlier config. Left alone, the server could read the
// stale one, so every login, switch and logout expires them.
const EXPIRE_PREFIXED = [
  `${HOST_AUTH}=; Max-Age=0; Path=/; Secure`,
  `${HOST_CSRF}=; Max-Age=0; Path=/; Secure`,
];
const EXPIRE_HOST_ONLY = [`${AUTH}=; Max-Age=0; Path=/`, `${CSRF}=; Max-Age=0; Path=/`];
const expireOn = (domain: string) => [
  `${AUTH}=; Max-Age=0; Domain=${domain}; Path=/`,
  `${CSRF}=; Max-Age=0; Domain=${domain}; Path=/`,
];
const PREFIXED_SESSION = [
  `${HOST_AUTH}=*; Max-Age=86400; Path=/; HttpOnly; Secure; SameSite=Lax`,
  `${HOST_CSRF}=*; Max-Age=86400; Path=/; Secure; SameSite=Lax`,
];
const DOMAIN_SESSION = [
  `${AUTH}=*; Max-Age=86400; Domain=example.eu; Path=/; HttpOnly; SameSite=Lax`,
  `${CSRF}=*; Max-Age=86400; Domain=example.eu; Path=/; SameSite=Lax`,
];

describe("session cookies over HTTP", () => {
  test.each<[string, Partial<AuthRoutesConfig>, string[][]]>([
    [
      "default: host-only, SameSite=Lax, only the auth cookie HttpOnly",
      {},
      [
        [`${AUTH}=*; Max-Age=86400; Path=/; HttpOnly; SameSite=Lax`],
        [`${CSRF}=*; Max-Age=86400; Path=/; SameSite=Lax`],
        EXPIRE_PREFIXED,
      ],
    ],
    [
      "cookieSameSite strict",
      { cookieSameSite: "strict" },
      [
        [`${AUTH}=*; Max-Age=86400; Path=/; HttpOnly; SameSite=Strict`],
        [`${CSRF}=*; Max-Age=86400; Path=/; SameSite=Strict`],
        EXPIRE_PREFIXED,
      ],
    ],
    [
      "cookieDomain: Domain on both, the host-only variant expires",
      { cookieDomain: "example.eu" },
      [DOMAIN_SESSION, EXPIRE_HOST_ONLY, EXPIRE_PREFIXED],
    ],
    [
      "secure: __Host- names without Domain, the unprefixed variant expires",
      { secureCookies: true },
      [PREFIXED_SESSION, EXPIRE_HOST_ONLY],
    ],
    [
      "secure with cookieDomain: names stay unprefixed",
      { secureCookies: true, cookieDomain: "example.eu" },
      [
        [`${AUTH}=*; Max-Age=86400; Domain=example.eu; Path=/; HttpOnly; Secure; SameSite=Lax`],
        [`${CSRF}=*; Max-Age=86400; Domain=example.eu; Path=/; Secure; SameSite=Lax`],
        EXPIRE_HOST_ONLY,
        EXPIRE_PREFIXED,
      ],
    ],
    [
      "a retired domain expires under the unprefixed names only",
      { secureCookies: true, retiredCookieDomains: ["old.example"] },
      [PREFIXED_SESSION, EXPIRE_HOST_ONLY, expireOn("old.example")],
    ],
  ])("login, %s", async (_label, config, expected) => {
    const res = await login(authApp(config));
    expect(res.status).toBe(200);
    expect(cookiesOf(res)).toEqual(expected.flat().sort());
  });

  test("Max-Age follows the jwt helper's ttlSeconds", async () => {
    const oneHour = createJwtHelper(TEST_JWT_SECRET, undefined, 3600);
    expect(cookiesOf(await login(authApp({}, undefined, oneHour)))).toEqual(
      expect.arrayContaining([
        `${AUTH}=*; Max-Age=3600; Path=/; HttpOnly; SameSite=Lax`,
        `${CSRF}=*; Max-Age=3600; Path=/; SameSite=Lax`,
      ]),
    );
  });

  test("login still returns the token in the body for native bearer clients", async () => {
    const body: { isSuccess: boolean; token: string } = await (await login(authApp())).json();
    expect(body.isSuccess).toBe(true);
    expect(body.token.length).toBeGreaterThan(20);
  });

  test("switch-tenant rotates both cookies with the same Domain", async () => {
    const token = await jwt.sign(TestUsers.user);
    const res = await switchToOtherTenant(authApp({ cookieDomain: "example.eu" }, member), token);
    expect(res.status).toBe(200);
    expect(cookiesOf(res)).toEqual(
      [DOMAIN_SESSION, EXPIRE_HOST_ONLY, EXPIRE_PREFIXED].flat().sort(),
    );
    expect(res.headers.getSetCookie().join()).not.toContain(token);
  });

  test.each<[string, Partial<AuthRoutesConfig>, string, string[]]>([
    ["default", {}, AUTH, []],
    [
      "cookieDomain: the Domain variant too",
      { cookieDomain: "example.eu" },
      AUTH,
      expireOn("example.eu"),
    ],
    ["secure", { secureCookies: true }, HOST_AUTH, []],
  ])("logout expires every variant, %s", async (_label, config, name, alsoExpired) => {
    const token = await jwt.sign(TestUsers.user);
    const viaCookie = await logout(authApp(config), { Cookie: `${name}=${token}` });
    const viaBearer = await logout(authApp(config), bearer(token));
    const expected = [EXPIRE_HOST_ONLY, EXPIRE_PREFIXED, alsoExpired].flat().sort();
    expect([viaCookie.status, viaBearer.status]).toEqual([200, 200]);
    expect(cookiesOf(viaCookie)).toEqual(expected);
    expect(cookiesOf(viaBearer)).toEqual(expected);
  });

  test("secure: a request carrying only the unprefixed auth cookie is not authenticated", async () => {
    const token = await jwt.sign(TestUsers.user);
    const res = await logout(authApp({ secureCookies: true }), { Cookie: `${AUTH}=${token}` });
    expect(res.status).toBe(401);
  });

  test("secureCookies false: clearing still expires leftover __Host- cookies", async () => {
    const app = new Hono().get("/clear", (c) => {
      clearSessionCookies(c, resolveSessionCookies({ secureCookies: false }));
      return c.json({ ok: true });
    });
    expect(cookiesOf(await app.request("/clear"))).toEqual(expect.arrayContaining(EXPIRE_PREFIXED));
  });
});

describe("POST /api/auth/switch-tenant", () => {
  test.each([
    ["missing", {}],
    ["null", { tenantId: null }],
    ["an object", { tenantId: { x: 1 } }],
    ["empty", { tenantId: "" }],
    ["not a uuid", { tenantId: "not-a-uuid" }],
    ["SQL", { tenantId: "'; select 1 --" }],
  ])("a tenantId that is %s is 400 invalid_tenant", async (_label, body) => {
    const token = await jwt.sign(TestUsers.user);
    const res = await post(authApp(), "/api/auth/switch-tenant", body, bearer(token));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_tenant" });
  });
});

describe("signedInAt (JWT auth_time)", () => {
  const nowSeconds = () => Math.floor(Date.now() / 1000);
  const claimsOf = async (res: Response) => {
    const { token }: { token: string } = await res.json();
    return jwt.verify(token);
  };

  test("login stamps now, ignoring the one a handler put on the session", async () => {
    const session = { ...TestUsers.user, signedInAt: 1000 };
    const { dispatcher } = recordingDispatcher({
      isSuccess: true,
      data: { kind: "auth-session", session },
    });
    const before = nowSeconds();
    const claims = await claimsOf(await login(authApp({}, dispatcher)));
    expect(claims.auth_time).toBeGreaterThanOrEqual(before);
    expect(claims.auth_time).toBeLessThanOrEqual(nowSeconds());
    expect(claims.sign_in_method).toBe("password");
  });

  test("switch-tenant carries the caller's old sign-in over unchanged", async () => {
    const signedInAt = nowSeconds() - 3600;
    const token = await jwt.sign({ ...TestUsers.user, signedInAt, signInMethod: "passkey" });
    const claims = await claimsOf(await switchToOtherTenant(authApp({}, member), token));
    expect(claims).toMatchObject({ auth_time: signedInAt, sign_in_method: "passkey" });
  });

  test("switch-tenant of a session without signedInAt stays without one", async () => {
    const token = await jwt.sign(TestUsers.user);
    const claims = await claimsOf(await switchToOtherTenant(authApp({}, member), token));
    expect(claims.auth_time).toBeUndefined();
  });
});

describe("retiredCookieDomains validation", () => {
  test.each([
    ["empty", ""],
    ["lone dot", "."],
    ["semicolon", "a.com; Path=/"],
    ["comma", "a.com,b.com"],
    ["space", "a .com"],
    ["tab", "a\t.com"],
    ["CR", "a.com\r"],
    ["LF", "a.com\nSet-Cookie: x=y"],
  ])("rejects an entry that is %s", (_label, entry) => {
    expect(() => authApp({ retiredCookieDomains: [entry] })).toThrow(/retiredCookieDomains/);
  });

  test("rejects cookieDomain itself, ignoring case and a leading dot", () => {
    const config = { cookieDomain: "example.eu", retiredCookieDomains: [".Example.EU"] };
    expect(() => authApp(config)).toThrow(/equals cookieDomain/);
  });

  test("accepts entries that differ from cookieDomain", () => {
    const retiredCookieDomains = ["old.example.eu", ".other.eu"];
    expect(() => authApp({ cookieDomain: "example.eu", retiredCookieDomains })).not.toThrow();
  });
});

describe("resolveSessionCookies", () => {
  test.each([
    [
      "secure: all three names are prefixed",
      { secureCookies: true },
      { auth: HOST_AUTH, csrf: HOST_CSRF, tenant: HOST_TENANT },
    ],
    ["insecure: plain names", { secureCookies: false }, { auth: AUTH, csrf: CSRF, tenant: TENANT }],
    [
      "cookieDomain: the always host-only tenant cookie stays prefixed",
      { secureCookies: true, cookieDomain: "example.eu" },
      { auth: AUTH, csrf: CSRF, tenant: HOST_TENANT },
    ],
  ])("%s", (_label, options, names) => {
    expect(resolveSessionCookies(options)).toMatchObject({ secure: options.secureCookies, names });
  });

  test("unset secureCookies is off outside production", () => {
    expect(process.env["NODE_ENV"]).not.toBe("production");
    expect(resolveSecureCookies()).toBe(false);
  });
});

describe("tenant cookie", () => {
  const COOKIE_TENANT = testTenantId(7);

  function tenantApp(secureCookies: boolean): Hono {
    const app = new Hono();
    app.use("*", sessionCookiesMiddleware(resolveSessionCookies({ secureCookies })));
    app.get("/set", (c) => {
      setTenantCookie(c, COOKIE_TENANT);
      return c.json({ ok: true });
    });
    app.get("/delete", (c) => {
      deleteTenantCookie(c);
      return c.json({ ok: true });
    });
    app.use("/api/*", authMiddleware(jwt, { anonymousAccess: { tenantExists: () => true } }));
    app.get("/api/who", (c) => c.json({ tenantId: getUser(c).tenantId }));
    return app;
  }

  test.each([
    [
      "secure: set under the prefixed name",
      true,
      "/set",
      [`${HOST_TENANT}=${COOKIE_TENANT}; Max-Age=2592000; Path=/; HttpOnly; Secure; SameSite=Lax`],
    ],
    [
      "insecure: set under the plain name",
      false,
      "/set",
      [`${TENANT}=${COOKIE_TENANT}; Max-Age=2592000; Path=/; HttpOnly; SameSite=Lax`],
    ],
    [
      "secure: deleting expires both names",
      true,
      "/delete",
      [`${HOST_TENANT}=; Max-Age=0; Path=/; Secure`, `${TENANT}=; Max-Age=0; Path=/`],
    ],
  ])("%s", async (_label, secureCookies, path, expected) => {
    const res = await tenantApp(secureCookies).request(path);
    expect(res.headers.getSetCookie().sort()).toEqual(expected);
  });

  const READ = { status: 200, body: { tenantId: COOKIE_TENANT } };
  const IGNORED = { status: 400, body: { error: { code: "tenant_required" } } };

  test.each([
    ["secure: the prefixed cookie is read", true, HOST_TENANT, READ],
    ["secure: the unprefixed cookie is ignored", true, TENANT, IGNORED],
    ["insecure: the plain cookie is read", false, TENANT, READ],
  ])("%s", async (_label, secureCookies, name, expected) => {
    const headers = { Cookie: `${name}=${COOKIE_TENANT}` };
    const res = await tenantApp(secureCookies).request("/api/who", { headers });
    expect({ status: res.status, body: await res.json() }).toMatchObject(expected);
  });
});

describe("auth and CSRF middleware read only the resolved names", () => {
  test.each([
    ["secure: prefixed auth and csrf cookies pass", true, HOST_AUTH, HOST_CSRF, 200],
    ["secure: unprefixed cookies are not authenticated", true, AUTH, CSRF, 401],
    ["secure: an unprefixed csrf cookie fails the double submit", true, HOST_AUTH, CSRF, 403],
    ["insecure: the prefixed auth cookie is not read", false, HOST_AUTH, HOST_CSRF, 401],
  ])("%s", async (_label, secureCookies, authName, csrfName, status) => {
    const app = new Hono();
    app.use("*", sessionCookiesMiddleware(resolveSessionCookies({ secureCookies })));
    app.use("/api/*", authMiddleware(jwt));
    app.use("/api/*", csrfMiddleware());
    app.post("/api/ping", (c) => c.json({ ok: true }));
    const token = await jwt.sign(TestUsers.user);
    const csrf = "csrf-token-fixed-for-test";
    const Cookie = `${authName}=${token}; ${csrfName}=${csrf}`;
    const res = await post(app, "/api/ping", {}, { Cookie, [CSRF_HEADER_NAME]: csrf });
    expect(res.status).toBe(status);
  });
});
