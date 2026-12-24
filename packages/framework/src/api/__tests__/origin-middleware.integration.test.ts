// The Origin guard inside the real server. Requests that pass every guard end at an unknown query,
// so a 404 proves that none of them refused.

import { describe, expect, test } from "bun:test";
import { probeWriteHandler, setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { defineFeature, type SessionUser } from "../../engine/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { getUser } from "../auth-middleware.ts";
import { AUTH_COOKIE_BASE } from "../session-cookies.ts";
import {
  type ApiCall,
  newClientIp,
  okBody,
  probeQueryHandler,
  refusalOf,
  send,
  sessionCookie,
  TENANT,
  withCsrf,
} from "./api-stage.ts";

const { user } = TestUsers;
const ALLOWED = { Origin: "https://admin.example.eu" };
const FOREIGN = { Origin: "https://tenant.example.eu" };
const CROSS_SITE = { "Sec-Fetch-Site": "cross-site" };
const SAME_SITE = { "Sec-Fetch-Site": "same-site" };
// A form of a foreign page can send this type without a preflight.
const FOREIGN_FORM = { ...FOREIGN, "content-type": "text/plain" };

const ORIGIN_REFUSED = "403 origin_not_allowed auth.errors.originNotAllowed";
const CSRF_REFUSED = "403 csrf_token_mismatch auth.errors.csrfTokenMismatch";
const PASSED_ALL_GUARDS = "404 not_found errors.notFound (handler_not_found)";

// The server has no loginHandler, so these routes do not exist behind the guards.
const NO_GUARD_REFUSED = "404 Not Found";

const BODIES: Readonly<Record<string, object>> = {
  "/api/query": { type: "noop:query:noop", payload: {} },
  "/api/write": { type: "origin:write:whoami", payload: {} },
  "/api/auth/login": { email: "a@example.eu", password: "x" },
  "/api/auth/session-exchange": { method: "code", payload: {} },
  "/api/auth/request-password-reset": { email: "a@example.eu" },
};

const post = (stack: TestStack, path: string, headers: ApiCall["headers"], call: ApiCall = {}) =>
  send(stack, `POST ${path}`, {
    body: BODIES[path] ?? {},
    forwardedFor: newClientIp(),
    headers,
    ...call,
  });

const withCookie = async (stack: TestStack, headers: ApiCall["headers"]) => ({
  Cookie: await sessionCookie(stack, user),
  ...headers,
});

// Only switch-tenant would run membershipQuery; it is here so that the server has auth at all.
const auth = { membershipQuery: "tenant:query:memberships", cookieDomain: "example.eu" };
const guardedAuth = { ...auth, allowedOrigins: [ALLOWED.Origin] };

describe("a server with allowedOrigins", () => {
  const stack = setupTestStackForSuite(() => ({ features: [], authConfig: guardedAuth }));

  test.each([
    // The CSRF token is missing too, so the Origin guard comes first.
    ["a foreign form", FOREIGN_FORM, ORIGIN_REFUSED],
    ["a cross-site request without Origin", CROSS_SITE, ORIGIN_REFUSED],
    ["an allowed origin without CSRF token", ALLOWED, CSRF_REFUSED],
  ])("session cookie from %s", async (_case, headers, refusal) => {
    const answer = await post(stack, "/api/query", await withCookie(stack, headers));
    expect(await refusalOf(answer)).toBe(refusal);
  });

  // Safari sends no Origin on a POST to its own page.
  test("session cookie with CSRF token and no Origin passes", async () => {
    const headers = withCsrf(await sessionCookie(stack, user));
    expect(await refusalOf(await post(stack, "/api/query", headers))).toBe(PASSED_ALL_GUARDS);
  });

  test("a bearer token passes both guards from any origin", async () => {
    const answer = await post(stack, "/api/query", FOREIGN, { as: user });
    expect(await refusalOf(answer)).toBe(PASSED_ALL_GUARDS);
  });

  test.each([
    // A foreign page must not sign its visitor in to somebody else's account.
    ["/api/auth/login", "a foreign form", FOREIGN_FORM, ORIGIN_REFUSED],
    ["/api/auth/session-exchange", "a foreign form", FOREIGN_FORM, ORIGIN_REFUSED],
    ["/api/auth/login", "an allowed origin", ALLOWED, NO_GUARD_REFUSED],
    ["/api/auth/login", "a native client without Origin", {}, NO_GUARD_REFUSED],
    // It signs nobody in, so it stays open.
    ["/api/auth/request-password-reset", "a foreign origin", FOREIGN, NO_GUARD_REFUSED],
  ])("%s from %s", async (path, _from, headers, refusal) => {
    expect(await refusalOf(await post(stack, path, headers))).toBe(refusal);
  });
});

// cookieDomain without allowedOrigins stops the boot unless the check is skipped on purpose.
describe("a server with unsafeSkipOriginCheck", () => {
  const stack = setupTestStackForSuite(() => ({
    features: [],
    authConfig: { ...auth, unsafeSkipOriginCheck: true },
  }));

  test("has no Origin guard, for a session cookie and for login", async () => {
    const answer = await post(stack, "/api/query", await withCookie(stack, FOREIGN));
    expect(await refusalOf(answer)).toBe(CSRF_REFUSED);
    expect(await refusalOf(await post(stack, "/api/auth/login", FOREIGN))).toBe(NO_GUARD_REFUSED);
  });
});

const whoIs = ({ id, roles }: SessionUser) => ({ id, roles });

const feature = defineFeature("origin", (r) => {
  r.queryHandler(probeQueryHandler("whoami", ["anonymous"], whoIs));
  const empty = z.object({});
  const whoami = async (_ctx: unknown, _payload: unknown, caller: SessionUser) => whoIs(caller);
  r.writeHandler(probeWriteHandler("whoami", empty, whoami, ["User"]));
  r.httpRoute({
    method: "POST",
    path: "/origin-session-route",
    anonymous: false,
    handler: async (c) => c.json({ id: getUser(c).id }),
  });
});

describe("a server with allowedOrigins that also serves visitors", () => {
  const stack = setupTestStackForSuite(() => ({
    features: [feature],
    authConfig: guardedAuth,
    anonymousAccess: { defaultTenantId: TENANT },
  }));
  const asVisitor = { body: { type: "origin:query:whoami", payload: {} } };

  test.each([
    // No CSRF token is asked for either.
    ["from a foreign origin", FOREIGN],
    ["of a cross-site request without Origin", CROSS_SITE],
    // Reading this one would answer 401 invalid_token.
    ["that is garbage", { Cookie: `${AUTH_COOKIE_BASE}=not-a-valid-jwt`, ...FOREIGN }],
  ])("a session cookie %s is ignored: the caller is a visitor", async (_case, headers) => {
    const answer = await post(stack, "/api/query", await withCookie(stack, headers), asVisitor);
    expect(await okBody(answer)).toEqual({ data: { id: "anonymous", roles: ["anonymous"] } });
  });

  test.each([
    ["/api/auth/logout", "a foreign origin", FOREIGN, ORIGIN_REFUSED],
    ["/api/write", "a same-site page without Origin", SAME_SITE, CSRF_REFUSED],
    ["/api/write", "an allowed origin", ALLOWED, CSRF_REFUSED],
    // Outside /api nobody becomes a visitor: the cookie stays the user, so the guard refuses.
    ["/origin-session-route", "a foreign origin", FOREIGN, ORIGIN_REFUSED],
  ])("%s keeps the session cookie from %s", async (path, _from, headers, refusal) => {
    const answer = await post(stack, path, await withCookie(stack, headers));
    expect(await refusalOf(answer)).toBe(refusal);
  });

  test("an allowed origin with CSRF token is the real user", async () => {
    const headers = { ...withCsrf(await sessionCookie(stack, user)), ...ALLOWED };
    const answer = await post(stack, "/api/write", headers);
    expect(await okBody(answer)).toMatchObject({ data: { id: user.id, roles: user.roles } });
  });
});
