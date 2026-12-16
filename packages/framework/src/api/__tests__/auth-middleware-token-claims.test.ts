// A verified bearer token carries no JWT, so tokenClaimsMiddleware resolves the auth claims itself,
// after the guards that can still reject the request.

import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import type { SessionUser } from "../../engine/types/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import {
  type AuthClaimsResolver,
  authMiddleware,
  getUser,
  tokenClaimsMiddleware,
} from "../auth-middleware.ts";
import { createJwtHelper } from "../jwt.ts";
import { patRouteGuard } from "../pat-route-guard.ts";
import { buildPatRateLimitGuard } from "../server-pat-rate-limit-guard.ts";

const TOKEN = "kpat_test-token";
const RESOLVED_CLAIMS = { "groups:groupId": "north" };

const PAT = { tokenId: "claims-test-token", scopes: [], allowedQns: [] };

function buildApp(options: {
  readonly verifiedUser?: SessionUser;
  readonly resolveAuthClaims?: AuthClaimsResolver;
  readonly tenantStatus?: string;
  readonly rateLimited?: boolean;
  readonly sessionUser?: SessionUser;
}): Hono {
  const verifiedUser = options.verifiedUser ?? TestUsers.user;
  const status = options.tenantStatus;
  const jwt = createJwtHelper("claims-test-secret-claims-test-secret");
  const app = new Hono();
  app.use(
    "/api/*",
    authMiddleware(jwt, {
      tokenVerifier: async (raw) => (raw === TOKEN ? verifiedUser : null),
      ...(status ? { resolveTenantLifecycleStatus: async () => ({ status }) } : {}),
    }),
  );
  // Same order as installAuthGuardChain: route scoping, rate limit, then claims.
  app.use("/api/*", patRouteGuard());
  app.use(
    "/api/*",
    buildPatRateLimitGuard({ check: async () => !options.rateLimited, reset: async () => {} }),
  );
  if (options.resolveAuthClaims)
    app.use("/api/*", tokenClaimsMiddleware(options.resolveAuthClaims));
  app.get("/api/query", (c) => c.json({ claims: getUser(c).claims ?? null }));
  app.get("/api/other", (c) => c.json({ claims: getUser(c).claims ?? null }));
  return app;
}

async function ping(app: Hono, path = "/api/query"): Promise<Response> {
  return await app.request(path, { headers: { Authorization: `Bearer ${TOKEN}` } });
}

describe("auth-middleware: claims for verified bearer tokens", () => {
  test("resolved claims are attached to the user", async () => {
    const app = buildApp({
      verifiedUser: { ...TestUsers.user, pat: PAT },
      resolveAuthClaims: async () => RESOLVED_CLAIMS,
    });
    const res = await ping(app);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ claims: RESOLVED_CLAIMS });
  });

  test("claims are resolved on every request, not cached", async () => {
    let group = "north";
    const app = buildApp({ resolveAuthClaims: async () => ({ "groups:groupId": group }) });
    expect(await (await ping(app)).json()).toEqual({ claims: { "groups:groupId": "north" } });
    group = "south";
    expect(await (await ping(app)).json()).toEqual({ claims: { "groups:groupId": "south" } });
  });

  test("a verifier without pat still gets claims", async () => {
    const app = buildApp({ resolveAuthClaims: async () => RESOLVED_CLAIMS });
    expect(await (await ping(app)).json()).toEqual({ claims: RESOLVED_CLAIMS });
  });

  test("a token over the rate limit answers 429 and resolves nothing", async () => {
    let resolved = 0;
    const app = buildApp({
      verifiedUser: { ...TestUsers.user, pat: PAT },
      rateLimited: true,
      resolveAuthClaims: async () => {
        resolved++;
        return RESOLVED_CLAIMS;
      },
    });
    expect((await ping(app)).status).toBe(429);
    expect(resolved).toBe(0);
  });

  test("an MCP token on /api/query answers 403 and resolves nothing", async () => {
    let resolved = 0;
    const app = buildApp({
      verifiedUser: { ...TestUsers.user, pat: { ...PAT, kind: "mcp" } },
      resolveAuthClaims: async () => {
        resolved++;
        return RESOLVED_CLAIMS;
      },
    });
    expect((await ping(app)).status).toBe(403);
    expect(resolved).toBe(0);
  });

  test("a request without a token never resolves claims", async () => {
    let resolved = 0;
    const app = buildApp({
      resolveAuthClaims: async () => {
        resolved++;
        return RESOLVED_CLAIMS;
      },
    });
    const res = await app.request("/api/query");
    expect(res.status).toBe(401);
    expect(resolved).toBe(0);
  });

  test("claims the verifier already set stay and nothing is resolved", async () => {
    const ownClaims = { "groups:groupId": "own" };
    let resolved = 0;
    const app = buildApp({
      verifiedUser: { ...TestUsers.user, claims: ownClaims },
      resolveAuthClaims: async () => {
        resolved++;
        return RESOLVED_CLAIMS;
      },
    });
    expect(await (await ping(app)).json()).toEqual({ claims: ownClaims });
    expect(resolved).toBe(0);
  });

  test("an empty resolution leaves the user without claims", async () => {
    const app = buildApp({ resolveAuthClaims: async () => ({}) });
    expect(await (await ping(app)).json()).toEqual({ claims: null });
  });

  test("without the middleware the user has no claims", async () => {
    const res = await ping(buildApp({}));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ claims: null });
  });

  test("a tenant in teardown still answers 410 and resolves nothing", async () => {
    let resolved = 0;
    const app = buildApp({
      tenantStatus: "destroyed",
      resolveAuthClaims: async () => {
        resolved++;
        return RESOLVED_CLAIMS;
      },
    });
    const res = await ping(app);
    expect(res.status).toBe(410);
    expect(resolved).toBe(0);
  });
});
