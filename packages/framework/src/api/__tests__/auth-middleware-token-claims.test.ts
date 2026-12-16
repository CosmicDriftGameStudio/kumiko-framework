// A verified bearer token (PAT) carries no JWT, so the middleware resolves the auth claims itself.

import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import type { SessionUser } from "../../engine/types/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { type AuthClaimsResolver, authMiddleware, getUser } from "../auth-middleware.ts";
import { createJwtHelper } from "../jwt.ts";

const TOKEN = "kpat_test-token";
const RESOLVED_CLAIMS = { "groups:groupId": "north" };

function buildApp(options: {
  readonly verifiedUser?: SessionUser;
  readonly resolveAuthClaims?: AuthClaimsResolver;
  readonly tenantStatus?: string;
}): Hono {
  const verifiedUser = options.verifiedUser ?? TestUsers.user;
  const status = options.tenantStatus;
  const app = new Hono();
  app.use(
    "/api/*",
    authMiddleware(createJwtHelper("claims-test-secret-claims-test-secret"), {
      tokenVerifier: async (raw) => (raw === TOKEN ? verifiedUser : null),
      ...(options.resolveAuthClaims ? { resolveAuthClaims: options.resolveAuthClaims } : {}),
      ...(status ? { resolveTenantLifecycleStatus: async () => ({ status }) } : {}),
    }),
  );
  app.get("/api/ping", (c) => c.json({ claims: getUser(c).claims ?? null }));
  return app;
}

async function ping(app: Hono): Promise<Response> {
  return await app.request("/api/ping", { headers: { Authorization: `Bearer ${TOKEN}` } });
}

describe("auth-middleware: claims for verified bearer tokens", () => {
  test("resolved claims are attached to the user", async () => {
    const app = buildApp({ resolveAuthClaims: async () => RESOLVED_CLAIMS });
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

  test("without the option the user has no claims", async () => {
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
