// authMiddleware on its own: which transport authenticates, when claims are resolved for verified
// bearer tokens, and the boot guard on the anonymous tenant resolver.

import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { SYSTEM_TENANT_ID } from "../../engine/types/identifiers.ts";
import type { SessionUser } from "../../engine/types/index.ts";
import { TestUsers, testTenantId } from "../../seeding/seed-users.ts";
import { LOGIN_OPTIONS_QUERY, TENANT_HEADER_NAME } from "../api-constants.ts";
import {
  type AuthClaimsResolver,
  authMiddleware,
  getAuthTokenExpiry,
  getAuthTransport,
  getUser,
  tokenClaimsMiddleware,
} from "../auth-middleware.ts";
import { createJwtHelper } from "../jwt.ts";
import { requestIdMiddleware } from "../request-id-middleware.ts";
import { AUTH_COOKIE_BASE } from "../session-cookies.ts";
import { bearer, TEST_JWT_SECRET } from "./auth-stage.ts";

const TTL = 600;
const jwt = createJwtHelper(TEST_JWT_SECRET, "kumiko", TTL);

describe("transport selection", () => {
  const app = new Hono();
  app.use("/api/*", authMiddleware(jwt));
  app.get("/api/ping", (c) =>
    c.json({
      userId: getUser(c).id,
      transport: getAuthTransport(c),
      exp: getAuthTokenExpiry(c),
    }),
  );
  const cookie = (token: string) => ({ Cookie: `${AUTH_COOKIE_BASE}=${token}` });

  test.each([
    ["bearer", bearer],
    ["cookie", cookie],
  ])("%s authenticates and exposes the token's expiry in epoch seconds", async (transport, by) => {
    const now = Math.floor(Date.now() / 1000);
    const res = await app.request("/api/ping", {
      headers: by(await jwt.sign(TestUsers.user)),
    });
    expect(res.status).toBe(200);
    const { exp, ...identity }: { exp: number } = await res.json();
    expect(identity).toEqual({ userId: TestUsers.user.id, transport });
    expect(exp).toBeGreaterThanOrEqual(now + TTL);
    expect(exp).toBeLessThanOrEqual(now + TTL + 5);
  });

  test.each([
    ["both cookie and bearer", bearer, cookie, 400, "ambiguous_auth"],
    ["neither cookie nor bearer", () => ({}), () => ({}), 401, "missing_token"],
    ["a cookie that is no JWT", () => ({}), () => cookie("not-a-real-jwt"), 401, "invalid_token"],
  ])("%s is refused", async (_label, header, cookies, httpStatus, code) => {
    const token = await jwt.sign(TestUsers.user);
    const headers = { ...header(token), ...cookies(token) };
    const res = await app.request("/api/ping", { headers });
    expect(res.status).toBe(httpStatus);
    expect(await res.json()).toMatchObject({ error: { code, httpStatus } });
  });
});

describe("the login options of an app without anonymousAccess", () => {
  const app = new Hono();
  app.use("/api/*", authMiddleware(jwt, { isTenantlessAnonymousHandler: () => true }));
  app.post("/api/*", (c) => c.json({ userId: getUser(c).id, tenantId: getUser(c).tenantId }));
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    app.request(path, { method: "POST", body: JSON.stringify(body), headers });
  const loginOptions = { type: LOGIN_OPTIONS_QUERY, payload: {} };

  test("are answered as a visitor of the system tenant, whatever tenant the request names", async () => {
    const res = await post("/api/query", loginOptions, { [TENANT_HEADER_NAME]: testTenantId(3) });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ userId: "anonymous", tenantId: SYSTEM_TENANT_ID });
  });

  test.each([
    ["another flagged query", "/api/query", { type: "shop:query:lookup", payload: {} }],
    ["a flagged write", "/api/write", { type: "shop:write:intake", payload: {} }],
    ["a write under the name of the query", "/api/write", loginOptions],
    ["the query inside a batch", "/api/query-batch", { queries: [loginOptions] }],
  ])("open nothing else: %s stays closed", async (_label, path, body) => {
    const res = await post(path, body);
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: { code: "missing_token" } });
  });

  test("still refuse an invalid bearer token", async () => {
    expect((await post("/api/query", loginOptions, bearer("not-a-real-jwt"))).status).toBe(401);
  });
});

// A verified bearer token carries no JWT, so tokenClaimsMiddleware resolves the auth claims itself,
// after the guards that can still reject the request.
describe("claims for verified bearer tokens", () => {
  const TOKEN = "kpat_test-token";
  const CLAIMS = { "groups:groupId": "north" };
  const PAT = { tokenId: "claims-test-token", scopes: [], allowedQns: [] };

  type ClaimsApp = {
    readonly verifiedUser?: SessionUser;
    readonly resolve?: AuthClaimsResolver;
    readonly status?: string;
    readonly guards?: number;
  };

  /** `seen` holds the user of every resolver call. */
  function claimsApp(options: ClaimsApp = {}) {
    const { verifiedUser = TestUsers.user, resolve = async () => CLAIMS, status } = options;
    const seen: SessionUser[] = [];
    const guard = tokenClaimsMiddleware(async (user) => {
      seen.push(user);
      return resolve(user);
    });
    const app = new Hono();
    app.use("/api/*", requestIdMiddleware());
    app.use(
      "/api/*",
      authMiddleware(jwt, {
        tokenVerifier: async (raw) => (raw === TOKEN ? verifiedUser : null),
        ...(status && { resolveTenantLifecycleStatus: async () => ({ status }) }),
      }),
    );
    for (let mounted = 0; mounted < (options.guards ?? 1); mounted++) app.use("/api/*", guard);
    app.get("/api/query", (c) => c.json({ claims: getUser(c).claims ?? null }));
    const ask = (headers: Record<string, string> = bearer(TOKEN)) =>
      app.request("/api/query", { headers });
    return { ask, seen };
  }

  const ownClaims = { "groups:groupId": "own" };

  test.each<[string, ClaimsApp, Record<string, unknown> | null, number]>([
    [
      "a token with pat gets the resolved claims",
      { verifiedUser: { ...TestUsers.user, pat: PAT } },
      CLAIMS,
      1,
    ],
    ["a verifier without pat gets them too", {}, CLAIMS, 1],
    ["an empty resolution leaves no claims", { resolve: async () => ({}) }, null, 1],
    ["a guard mounted twice resolves once", { resolve: async () => ({}), guards: 2 }, null, 1],
    [
      "claims the verifier already set stay",
      { verifiedUser: { ...TestUsers.user, claims: ownClaims } },
      ownClaims,
      0,
    ],
    ["without the middleware there are none", { guards: 0 }, null, 0],
  ])("%s", async (_label, options, claims, resolutions) => {
    const { ask, seen } = claimsApp(options);
    const res = await ask();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ claims });
    expect(seen).toHaveLength(resolutions);
  });

  test("the resolver answers for the owner: the token's own pat never reaches it", async () => {
    const { ask, seen } = claimsApp({ verifiedUser: { ...TestUsers.user, pat: PAT } });
    await ask();
    expect(seen.map((user) => "pat" in user)).toEqual([false]);
  });

  test("claims are resolved on every request, not cached", async () => {
    const groups = ["north", "south"];
    const { ask } = claimsApp({ resolve: async () => ({ "groups:groupId": groups.shift() }) });
    expect(await (await ask()).json()).toEqual({ claims: { "groups:groupId": "north" } });
    expect(await (await ask()).json()).toEqual({ claims: { "groups:groupId": "south" } });
  });

  test("a resolver that throws ends the request with 503 and no internal message", async () => {
    const { ask } = claimsApp({
      resolve: async () => {
        throw new Error("secret internal detail");
      },
    });
    const res = await ask();
    expect(res.status).toBe(503);
    const body = await res.text();
    expect(body).toContain("claims_unavailable");
    expect(body).not.toContain("secret internal detail");
  });

  test("a request without a token is 401 and resolves nothing", async () => {
    const { ask, seen } = claimsApp();
    expect((await ask({})).status).toBe(401);
    expect(seen).toEqual([]);
  });

  test("a tenant in teardown still answers 410 and resolves nothing", async () => {
    const { ask, seen } = claimsApp({ status: "destroyed" });
    expect((await ask()).status).toBe(410);
    expect(seen).toEqual([]);
  });
});

// A resolver without a declared trust could let a client-set tenant header override it unnoticed.
describe("anonymousAccess boot guard", () => {
  const tenantResolver = () => testTenantId(1);

  test("a tenantResolver without resolverTrust fails at construction", () => {
    const anonymousAccess = { tenantResolver };
    expect(() => authMiddleware(jwt, { anonymousAccess })).toThrow(/resolverTrust/);
  });

  test("a declared trust, or no resolver at all, is accepted", () => {
    const anonymousAccess = { tenantResolver, resolverTrust: "authoritative" as const };
    expect(() => authMiddleware(jwt, { anonymousAccess })).not.toThrow();
    expect(() => authMiddleware(jwt, {})).not.toThrow();
  });
});
