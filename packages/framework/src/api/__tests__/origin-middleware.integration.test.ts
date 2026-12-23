// origin-middleware wired into the real buildServer pipeline. Proves that the
// registration fires when authConfig.allowedOrigins is set, that the guard sits
// BEFORE the CSRF guard (a disallowed cross-site POST surfaces as
// `origin_not_allowed`, not `csrf_token_mismatch`), that cookie-vs-bearer
// transport detection works end-to-end, and that the explicit opt-out disables
// the guard without breaking boot. Cookie-auth is forged with a minted JWT — no
// full login flow needed to exercise the guard. Passing requests hit the
// dispatcher and 404 on the unknown query, which positively proves no guard
// rejected them (guards return 403).

import { beforeAll, describe, expect, test } from "bun:test";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStackOptions } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { defineFeature } from "../../engine/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { CSRF_HEADER_NAME, getUser } from "../auth-middleware.ts";
import { AUTH_COOKIE_BASE, CSRF_COOKIE_BASE } from "../session-cookies.ts";

const ALLOWED = "https://admin.example.eu";
const DISALLOWED = "https://tenant.example.eu";
const QUERY_BODY = { type: "noop:query:noop", payload: {} };
const LOGIN_BODY = { email: "a@example.eu", password: "x" };

// membershipQuery is never dispatched here — present only so options.auth is wired and the
// Origin guard registers. switch-tenant is the only consumer.
const authConfig = { membershipQuery: "tenant:query:memberships", cookieDomain: "example.eu" };

type Headers = Record<string, string>;

function originSuite(options: TestStackOptions) {
  const stack = setupTestStackForSuite(() => options);
  let cookie = "";
  beforeAll(async () => {
    cookie = `${AUTH_COOKIE_BASE}=${await stack.jwt.sign(TestUsers.user)}`;
  });
  return {
    stack,
    authCookie: () => cookie,
    post: (path: string, body: unknown, headers?: Headers) =>
      stack.http.raw("POST", path, body, headers),
  };
}

const withCsrf = (cookie: string, csrf: string): Headers => ({
  Cookie: `${cookie}; ${CSRF_COOKIE_BASE}=${csrf}`,
  [CSRF_HEADER_NAME]: csrf,
});

async function errorCode(res: Response): Promise<string | undefined> {
  const body = (await res.json().catch(() => ({}))) as { error?: { code?: string } };
  return body.error?.code;
}

async function expectError(res: Response, status: number, code: string) {
  expect(res.status).toBe(status);
  expect(await errorCode(res)).toBe(code);
}

describe("origin-middleware (integration)", () => {
  const { stack, authCookie, post } = originSuite({
    features: [],
    authConfig: { ...authConfig, allowedOrigins: [ALLOWED] },
  });

  test.each([
    // No CSRF token sent — origin_not_allowed proves the Origin guard runs FIRST.
    [
      "disallowed origin + simple text/plain POST (before CSRF)",
      "/api/query",
      QUERY_BODY,
      (): Headers => ({
        Cookie: authCookie(),
        Origin: DISALLOWED,
        "Content-Type": "text/plain",
      }),
      "origin_not_allowed",
    ],
    [
      "allowed origin without CSRF token falls through to the CSRF guard",
      "/api/query",
      QUERY_BODY,
      (): Headers => ({ Cookie: authCookie(), Origin: ALLOWED }),
      "csrf_token_mismatch",
    ],
    [
      "no Origin + Sec-Fetch-Site: cross-site",
      "/api/query",
      QUERY_BODY,
      (): Headers => ({ Cookie: authCookie(), "Sec-Fetch-Site": "cross-site" }),
      "origin_not_allowed",
    ],
    [
      "foreign origin POST to /api/auth/login (login CSRF)",
      "/api/auth/login",
      LOGIN_BODY,
      (): Headers => ({ Origin: DISALLOWED, "Content-Type": "text/plain" }),
      "origin_not_allowed",
    ],
    [
      "foreign origin POST to /api/auth/session-exchange (login CSRF)",
      "/api/auth/session-exchange",
      { method: "code", payload: {} },
      (): Headers => ({ Origin: DISALLOWED, "Content-Type": "text/plain" }),
      "origin_not_allowed",
    ],
  ])("%s → 403", async (_case, path, body, headers, code) => {
    await expectError(await post(path, body, headers()), 403, code);
  });

  // Both guards passed → the dispatcher 404s the unknown query. A positive
  // assertion proves no guard (403) rejected the request.
  test("no Origin + valid CSRF token → reaches dispatcher (Safari same-origin POST)", async () => {
    const headers = withCsrf(authCookie(), "csrf-fixed-integration-token");
    await expectError(await post("/api/query", QUERY_BODY, headers), 404, "not_found");
  });

  test("bearer transport + disallowed origin → skips both guards, reaches dispatcher", async () => {
    const token = await stack.jwt.sign(TestUsers.user);
    const headers = { Authorization: `Bearer ${token}`, Origin: DISALLOWED };
    await expectError(await post("/api/query", QUERY_BODY, headers), 404, "not_found");
  });

  test.each([
    ["allowed origin", { Origin: ALLOWED }],
    ["no Origin (native client)", undefined],
  ])("%s POST to /api/auth/login is not origin-blocked", async (_case, headers) => {
    const res = await post("/api/auth/login", LOGIN_BODY, headers);
    expect(res.status).not.toBe(403);
    expect(await errorCode(res)).not.toBe("origin_not_allowed");
  });

  test("foreign origin on a public non-minting path stays open", async () => {
    const body = { email: "a@example.eu" };
    const res = await post("/api/auth/request-password-reset", body, { Origin: DISALLOWED });
    expect(await errorCode(res)).not.toBe("origin_not_allowed");
  });
});

describe("origin-middleware opt-out (unsafeSkipOriginCheck)", () => {
  // cookieDomain set WITHOUT allowedOrigins would normally fail-closed; the
  // explicit opt-out must let it boot AND leave the guard unregistered.
  const { authCookie, post } = originSuite({
    features: [],
    authConfig: { ...authConfig, unsafeSkipOriginCheck: true },
  });

  test("guard not registered → disallowed origin falls through to CSRF", async () => {
    const headers = { Cookie: authCookie(), Origin: DISALLOWED };
    // CSRF fires (no token) — NOT the origin guard. Proves the opt-out disabled it.
    await expectError(await post("/api/query", QUERY_BODY, headers), 403, "csrf_token_mismatch");
  });

  test("opt-out leaves /api/auth/login without origin guard", async () => {
    const res = await post("/api/auth/login", LOGIN_BODY, { Origin: DISALLOWED });
    expect(await errorCode(res)).not.toBe("origin_not_allowed");
  });
});

// The "without anonymousAccess" case (disallowed origin → 403) is already
// covered above by the first describe block's server config, minus
// anonymousAccess — not repeated here.
const anonEchoQuery = { type: "origin-anon-probe:query:anon-echo", payload: {} };
const userOnlyRoute = { type: "origin-anon-probe:write:user-only", payload: {} };
const probeFeature = defineFeature("origin-anon-probe", (r) => {
  r.queryHandler({
    name: "anon-echo",
    schema: z.object({}),
    access: { roles: ["anonymous"] },
    handler: async (event) => ({ userId: event.user.id, roles: event.user.roles }),
  });
  r.writeHandler({
    name: "user-only",
    schema: z.object({}),
    access: { roles: ["User"] },
    handler: async (event) => ({
      isSuccess: true as const,
      data: { userId: event.user.id, roles: event.user.roles },
    }),
  });
  // anonymous:false httpRoutes can't live under /api/* — the boot validator
  // (feature-ui-extensions.ts) hard-blocks that path prefix for every
  // feature route, so this is mounted outside /api/* and guarded by
  // sessionOnlyHttpRouteGuards (sessionOnlyGuard, no foreignCookieOrigins
  // downgrade) instead of the /api/* jwtGuard used above.
  r.httpRoute({
    method: "POST",
    path: "/origin-anon-probe-http",
    anonymous: false,
    handler: async (c) => c.json({ id: getUser(c).id }),
  });
});

describe("origin-middleware + anonymousAccess: foreign-origin cookie becomes anonymous", () => {
  const { authCookie, post } = originSuite({
    features: [probeFeature],
    authConfig: { ...authConfig, allowedOrigins: [ALLOWED] },
    anonymousAccess: { defaultTenantId: TestUsers.user.tenantId },
  });

  async function expectAnonymous(headers: Headers) {
    const res = await post("/api/query", anonEchoQuery, headers);
    expect(res.status).toBe(200);
    const { data } = (await res.json()) as { data: { userId: string; roles: string[] } };
    expect(data).toEqual({ userId: "anonymous", roles: ["anonymous"] });
  }

  test.each([
    // 200 (not csrf_token_mismatch) proves CSRF wasn't required — authTransport stayed unset.
    [
      "foreign origin + cookie, no CSRF token",
      (): Headers => ({ Cookie: authCookie(), Origin: DISALLOWED }),
    ],
    // jwt.verify on this token would 401 invalid_token, so 200 means it was dropped unread.
    [
      "foreign origin + garbage cookie value (jwt.verify never runs)",
      (): Headers => ({ Cookie: `${AUTH_COOKIE_BASE}=not-a-valid-jwt`, Origin: DISALLOWED }),
    ],
    [
      "no Origin + Sec-Fetch-Site: cross-site + cookie",
      (): Headers => ({ Cookie: authCookie(), "Sec-Fetch-Site": "cross-site" }),
    ],
  ])("%s → handler runs as the anonymous user", async (_case, headers) => {
    await expectAnonymous(headers());
  });

  test.each([
    [
      "/api/auth/logout from a foreign origin is not silently anonymous",
      "/api/auth/logout",
      {},
      (): Headers => ({ Cookie: authCookie(), Origin: DISALLOWED }),
      "origin_not_allowed",
    ],
    [
      "no Origin + Sec-Fetch-Site: same-site + cookie still requires CSRF",
      "/api/write",
      userOnlyRoute,
      (): Headers => ({ Cookie: authCookie(), "Sec-Fetch-Site": "same-site" }),
      "csrf_token_mismatch",
    ],
    [
      "allowed origin + cookie, no CSRF token still requires CSRF",
      "/api/write",
      userOnlyRoute,
      (): Headers => ({ Cookie: authCookie(), Origin: ALLOWED }),
      "csrf_token_mismatch",
    ],
    // /api/* would downgrade a foreign-origin cookie to anonymous because jwtGuard carries
    // foreignCookieOrigins. r.httpRoute anonymous:false runs behind sessionOnlyGuard, built
    // WITHOUT it, so the real cookie stays the real user and the Origin guard rejects.
    [
      "anonymous:false r.httpRoute, foreign origin + cookie (no downgrade)",
      "/origin-anon-probe-http",
      {},
      (): Headers => ({ Cookie: authCookie(), Origin: DISALLOWED }),
      "origin_not_allowed",
    ],
  ])("%s → 403", async (_case, path, body, headers, code) => {
    await expectError(await post(path, body, headers()), 403, code);
  });

  test("allowed origin + cookie + valid CSRF → authenticated as the real user", async () => {
    const csrf = "csrf-fixed-anon-fallthrough-token";
    const headers = { ...withCsrf(authCookie(), csrf), Origin: ALLOWED };
    const res = await post("/api/write", userOnlyRoute, headers);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { userId: string; roles: readonly string[] } };
    expect(body.data.userId).toBe(TestUsers.user.id);
    expect(body.data.roles).toEqual(TestUsers.user.roles);
  });
});
