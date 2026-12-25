// The two guards behind authMiddleware for cookie sessions: the Origin allowlist and the
// double-submit CSRF token. Plus the Origin guard of the login routes and of WebSockets.

import { describe, expect, test } from "bun:test";
import { Hono, type MiddlewareHandler } from "hono";
import { TestUsers } from "../../seeding/seed-users.ts";
import { authMiddleware, CSRF_HEADER_NAME, getUser } from "../auth-middleware.ts";
import { csrfMiddleware } from "../csrf-middleware.ts";
import { createJwtHelper } from "../jwt.ts";
import {
  assertOriginGuardConfig,
  isOriginAllowed,
  isWebSocketOriginAllowed,
  normalizeOrigin,
  originMiddleware,
  sessionMintingOriginMiddleware,
} from "../origin-middleware.ts";
import { AUTH_COOKIE_BASE, CSRF_COOKIE_BASE } from "../session-cookies.ts";
import { answerOf, bearer, TEST_JWT_SECRET } from "./auth-stage.ts";

type Headers = Record<string, string>;

const ALLOWED = "https://admin.example.eu";
const FOREIGN = "https://tenant.example.eu";
const allowlist: ReadonlySet<string> = new Set([normalizeOrigin(ALLOWED)]);

const jwt = createJwtHelper(TEST_JWT_SECRET);
const token = await jwt.sign(TestUsers.user);
const BEARER = bearer(token);
const COOKIE = { Cookie: `${AUTH_COOKIE_BASE}=${token}` };

/** Answers "200", or the status with the error code, for one request against the guards. */
async function askThrough(guards: MiddlewareHandler[], method: string, headers: Headers) {
  const app = new Hono();
  app.use("/api/*", ...guards);
  app.get("/api/ping", (c) => c.json({ ok: true }));
  app.post("/api/ping", (c) => c.json({ ok: true }));
  return answerOf(await app.request("/api/ping", { method, headers }));
}

describe("normalizeOrigin", () => {
  test.each([
    ["case and a trailing slash", "HTTPS://Admin.Example.EU/"],
    ["surrounding whitespace", "  https://admin.example.eu  "],
    ["nothing to change", "https://admin.example.eu"],
    ["several trailing slashes", "https://admin.example.eu///"],
    ["thousands of trailing slashes", `https://admin.example.eu${"/".repeat(5000)}`],
  ])("%s", (_case, origin) => {
    expect(normalizeOrigin(origin)).toBe("https://admin.example.eu");
  });
});

describe("isOriginAllowed", () => {
  test.each([
    ["a listed origin", "https://admin.example.eu", true],
    ["a listed origin in capitals with a slash", "HTTPS://ADMIN.EXAMPLE.EU/", true],
    ["a foreign origin", FOREIGN, false],
    ["the opaque 'null' origin", "null", false],
  ])("%s", (_case, origin, allowed) => {
    expect(isOriginAllowed(origin, allowlist)).toBe(allowed);
  });
});

describe("assertOriginGuardConfig", () => {
  const cookieDomain = "example.eu";
  const allowedOrigins = [ALLOWED];
  type Config = Parameters<typeof assertOriginGuardConfig>[0];

  // A contradictory opt-out would be ignored silently, with or without a cookieDomain.
  test.each<[string, Config, RegExp]>([
    ["cookieDomain without allowedOrigins or opt-out", { cookieDomain }, /allowedOrigins/],
    ["an empty allowedOrigins", { cookieDomain, allowedOrigins: [] }, /allowedOrigins/],
    [
      "opt-out plus allowedOrigins",
      { allowedOrigins, unsafeSkipOriginCheck: true },
      /unsafeSkipOriginCheck/,
    ],
    [
      "opt-out plus allowedOrigins plus cookieDomain",
      { cookieDomain, allowedOrigins, unsafeSkipOriginCheck: true },
      /unsafeSkipOriginCheck/,
    ],
  ])("throws on %s", (_case, config, message) => {
    expect(() => assertOriginGuardConfig(config)).toThrow(message);
  });

  test.each<[string, Config]>([
    ["allowedOrigins is set", { cookieDomain, allowedOrigins }],
    ["explicitly opted out", { cookieDomain, unsafeSkipOriginCheck: true }],
    ["the cookie is host-only", {}],
    ["there is no auth at all", undefined],
  ])("passes when %s", (_case, config) => {
    expect(() => assertOriginGuardConfig(config)).not.toThrow();
  });
});

describe("originMiddleware", () => {
  const guards = [authMiddleware(jwt), originMiddleware([ALLOWED])];
  const REJECTED = "403 origin_not_allowed";

  // text/plain skips the CORS preflight, so only this check stands between it and the handler.
  // PUT, PATCH and DELETE have no route here: the guard answers before routing.
  // same-site passes by design: the CSRF token is the next layer, and a real same-site XSS
  // sends an Origin header, which the allowlist rejects.
  test.each<[string, string, Headers, string]>([
    ["bearer + POST + foreign origin", "POST", { ...BEARER, Origin: FOREIGN }, "200"],
    ["cookie + GET + foreign origin", "GET", { ...COOKIE, Origin: FOREIGN }, "200"],
    ["cookie + POST + allowed origin", "POST", { ...COOKIE, Origin: ALLOWED }, "200"],
    ["cookie + POST + foreign origin", "POST", { ...COOKIE, Origin: FOREIGN }, REJECTED],
    ["cookie + PUT + foreign origin", "PUT", { ...COOKIE, Origin: FOREIGN }, REJECTED],
    ["cookie + PATCH + foreign origin", "PATCH", { ...COOKIE, Origin: FOREIGN }, REJECTED],
    ["cookie + DELETE + foreign origin", "DELETE", { ...COOKIE, Origin: FOREIGN }, REJECTED],
    [
      "cookie + POST + foreign origin as a simple text/plain request",
      "POST",
      { ...COOKIE, Origin: FOREIGN, "Content-Type": "text/plain" },
      REJECTED,
    ],
    ["cookie + POST + no origin", "POST", COOKIE, "200"],
    ["no origin, same-origin fetch", "POST", { ...COOKIE, "Sec-Fetch-Site": "same-origin" }, "200"],
    ["no origin, same-site fetch", "POST", { ...COOKIE, "Sec-Fetch-Site": "same-site" }, "200"],
    ["no origin, cross-site", "POST", { ...COOKIE, "Sec-Fetch-Site": "cross-site" }, REJECTED],
  ])("%s", async (_case, method, headers, answer) => {
    expect(await askThrough(guards, method, headers)).toBe(answer);
  });
});

describe("csrfMiddleware", () => {
  const guards = [authMiddleware(jwt), csrfMiddleware()];
  const CSRF = "csrf-token-fixed-for-test";
  const BOTH_COOKIES = { Cookie: `${COOKIE.Cookie}; ${CSRF_COOKIE_BASE}=${CSRF}` };
  const sameLength = CSRF.replace("fixed", "wrong");
  const REJECTED = "403 csrf_token_mismatch";

  test.each<[string, string, Headers, string]>([
    ["bearer + POST needs no token", "POST", BEARER, "200"],
    ["cookie + GET needs no token", "GET", COOKIE, "200"],
    ["matching token", "POST", { ...BOTH_COOKIES, [CSRF_HEADER_NAME]: CSRF }, "200"],
    ["missing header", "POST", BOTH_COOKIES, REJECTED],
    ["wrong header", "POST", { ...BOTH_COOKIES, [CSRF_HEADER_NAME]: "wrong-value" }, REJECTED],
    [
      "wrong header of the same length",
      "POST",
      { ...BOTH_COOKIES, [CSRF_HEADER_NAME]: sameLength },
      REJECTED,
    ],
    ["missing csrf cookie", "POST", { ...COOKIE, [CSRF_HEADER_NAME]: CSRF }, REJECTED],
  ])("%s", async (_case, method, headers, answer) => {
    expect(await askThrough(guards, method, headers)).toBe(answer);
  });
});

describe("sessionMintingOriginMiddleware", () => {
  const strict = sessionMintingOriginMiddleware([ALLOWED]);
  const ownHost = sessionMintingOriginMiddleware([ALLOWED], { allowRequestHost: true });
  const sameHost = { Origin: "http://localhost", Host: "localhost" };
  const REJECTED = "403 origin_not_allowed";

  test.each<[string, MiddlewareHandler, string, Headers, string]>([
    ["foreign origin", strict, "POST", { Origin: FOREIGN }, REJECTED],
    ["allowed origin", strict, "POST", { Origin: ALLOWED }, "200"],
    ["native client without origin", strict, "POST", {}, "200"],
    ["no origin, cross-site fetch", strict, "POST", { "Sec-Fetch-Site": "cross-site" }, REJECTED],
    ["GET with a foreign origin", strict, "GET", { Origin: FOREIGN }, "200"],
    ["the request's own host with allowRequestHost", ownHost, "POST", sameHost, "200"],
    ["the request's own host without it", strict, "POST", sameHost, REJECTED],
  ])("%s", async (_case, guard, method, headers, answer) => {
    expect(await askThrough([guard], method, headers)).toBe(answer);
  });
});

describe("isWebSocketOriginAllowed", () => {
  const HOST = "app.example.eu";
  const OWN = `https://${HOST}`;
  const SHOUTED = `https://${HOST.toUpperCase()}`;
  const NONE = undefined;

  test.each<[string, Headers, ReadonlySet<string> | undefined, boolean]>([
    ["bearer with a foreign origin", { ...BEARER, Origin: FOREIGN }, allowlist, true],
    ["bearer without origin", BEARER, NONE, true],
    ["cookie without origin, no allowlist", COOKIE, NONE, false],
    ["cookie without origin, allowlist", COOKIE, allowlist, false],
    ["origin 'null'", { ...COOKIE, Origin: "null" }, NONE, false],
    ["an unparsable origin", { ...COOKIE, Origin: "not a url" }, NONE, false],
    ["a listed origin", { ...COOKIE, Origin: ALLOWED }, allowlist, true],
    [
      "a listed origin in capitals with a slash",
      { ...COOKIE, Origin: `${ALLOWED.toUpperCase()}/` },
      allowlist,
      true,
    ],
    ["an origin not on the allowlist", { ...COOKIE, Origin: FOREIGN }, allowlist, false],
    ["the own host is no way around an allowlist", { ...COOKIE, Origin: OWN }, allowlist, false],
    ["the own host without allowlist", { ...COOKIE, Origin: OWN }, NONE, true],
    ["the own host with an empty allowlist", { ...COOKIE, Origin: OWN }, new Set(), true],
    ["the own host in capitals", { ...COOKIE, Origin: SHOUTED }, NONE, true],
    ["another host without allowlist", { ...COOKIE, Origin: FOREIGN }, NONE, false],
    ["the own host on another port", { ...COOKIE, Origin: `${OWN}:8443` }, NONE, false],
  ])("%s", async (_case, headers, list, allowed) => {
    const app = new Hono();
    app.use("/api/*", authMiddleware(jwt));
    app.get("/api/ws", (c) => c.json({ allowed: isWebSocketOriginAllowed(c, list) }));

    const res = await app.request("/api/ws", { headers: { Host: HOST, ...headers } });

    expect(await res.json()).toEqual({ allowed });
  });
});

describe("a session cookie on the event stream of a server with visitors", () => {
  const app = new Hono();
  const anonymousAccess = { defaultTenantId: TestUsers.user.tenantId };
  app.use("/api/*", authMiddleware(jwt, { anonymousAccess, foreignCookieOrigins: allowlist }));
  app.get("/api/sse", (c) => c.json({ id: getUser(c).id }));
  app.get("/api/ping", (c) => c.json({ id: getUser(c).id }));
  const callerOf = async (path: string, headers: Headers) => {
    const { id }: { id: string } = await (await app.request(path, { headers })).json();
    return id;
  };
  const OWN_HOST = new URL(ALLOWED).host;
  const FOREIGN_HOST = new URL(FOREIGN).host;

  test.each([
    ["its own address, no Origin", { ...COOKIE, Host: OWN_HOST }, TestUsers.user.id],
    ["its own host in capitals", { ...COOKIE, Host: OWN_HOST.toUpperCase() }, TestUsers.user.id],
    ["an allowed Origin", { ...COOKIE, Host: FOREIGN_HOST, Origin: ALLOWED }, TestUsers.user.id],
    ["a foreign address, no Origin", { ...COOKIE, Host: FOREIGN_HOST }, "anonymous"],
    ["its own host on another port", { ...COOKIE, Host: `${OWN_HOST}:8443` }, "anonymous"],
    ["a foreign Origin", { ...COOKIE, Host: OWN_HOST, Origin: FOREIGN }, "anonymous"],
    ["a bearer token from a foreign address", { ...BEARER, Host: FOREIGN_HOST }, TestUsers.user.id],
  ])("%s", async (_from, headers, id) => {
    expect(await callerOf("/api/sse", headers)).toBe(id);
  });

  test("an allowed address with a port keeps it in the comparison", async () => {
    const local = new Hono();
    const origins = new Set(["http://localhost:3000"]);
    local.use("/api/*", authMiddleware(jwt, { anonymousAccess, foreignCookieOrigins: origins }));
    local.get("/api/sse", (c) => c.json({ id: getUser(c).id }));
    const res = await local.request("/api/sse", { headers: { ...COOKIE, Host: "LocalHost:3000" } });
    expect(await res.json()).toEqual({ id: TestUsers.user.id });
  });

  test("other GET paths keep the cookie on a foreign address", async () => {
    expect(await callerOf("/api/ping", { ...COOKIE, Host: FOREIGN_HOST })).toBe(TestUsers.user.id);
  });
});
