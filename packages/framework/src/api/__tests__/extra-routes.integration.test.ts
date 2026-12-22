// Full-stack proof for the declarative extraRoutes API:
// each `entry` tier gets the matching guard + deps from buildServer, driven
// via real HTTP (setupTestStack + app.request), never createTestDispatcher.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { errorCodeOf } from "@cosmicdrift/kumiko-types/type-guards";
import * as z from "zod";
import { createRegistry, defineFeature, type TenantId } from "../../engine/index.ts";
import { isKumikoError, RateLimitError } from "../../errors/index.ts";
import { createInMemoryFileProvider } from "../../files/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import {
  type AnonymousExtraRoute,
  type ExtraRouteDefinition,
  ExtraRouteRejection,
  type SignatureExtraRoute,
  signatureRoute,
  type UserExtraRoute,
} from "../extra-route.ts";
import { buildServer } from "../server.ts";

const TENANT_ID = "00000000-0000-4000-8000-000000000001" as TenantId;
const JWT_SECRET = "test-extra-routes-secret-32-chars-min!!";

const probeFeature = defineFeature("extra-route-probe", (r) => {
  r.queryHandler({
    name: "ping",
    schema: z.object({}),
    access: { roles: ["anonymous"] },
    rateLimit: { per: "ip", limit: 2, windowSeconds: 60 },
    handler: async () => ({ pong: true }),
  });
  r.writeHandler({
    name: "self-write",
    schema: z.object({ note: z.string() }),
    access: { roles: ["User", "Admin"] },
    handler: async (event) => ({
      isSuccess: true as const,
      data: { userId: event.user.id, note: event.payload.note },
    }),
  });
  r.writeHandler({
    name: "admin-only-write",
    schema: z.object({}),
    access: { roles: ["Admin"] },
    handler: async () => ({ isSuccess: true as const, data: { ok: true as const } }),
  });
  r.writeHandler({
    name: "hmac-write",
    schema: z.object({ note: z.string() }),
    access: { roles: ["SystemAdmin"] },
    handler: async (event) => ({
      isSuccess: true as const,
      data: { tenantSeen: event.user.tenantId, note: event.payload.note },
    }),
  });
});

// Module-level store — proves deps.write ran via a follow-up query, no DB needed.
const anonymousWriteStore = new Map<string, string[]>();

const anonymousWriteFeature = defineFeature("anonymous-write-probe", (r) => {
  r.writeHandler({
    name: "anon-write",
    schema: z.object({ note: z.string() }),
    access: { roles: ["anonymous"] },
    handler: async (event) => {
      const notes = anonymousWriteStore.get(event.user.tenantId) ?? [];
      notes.push(event.payload.note);
      anonymousWriteStore.set(event.user.tenantId, notes);
      return { isSuccess: true as const, data: { tenantSeen: event.user.tenantId } };
    },
  });
  r.writeHandler({
    name: "anon-gated-write",
    schema: z.object({}),
    access: { roles: ["Admin"] },
    handler: async () => ({ isSuccess: true as const, data: { ok: true as const } }),
  });
  r.queryHandler({
    name: "anon-notes",
    schema: z.object({}),
    access: { roles: ["anonymous"] },
    handler: async (event) => ({ notes: anonymousWriteStore.get(event.user.tenantId) ?? [] }),
  });
});

describe("extraRoutes: entry:anonymous", () => {
  const pingRoute: AnonymousExtraRoute = {
    method: "GET",
    path: "/public/ping",
    entry: "anonymous",
    handler: async (c, deps) => {
      try {
        const result = await deps.systemQuery("extra-route-probe:query:ping", {}, TENANT_ID);
        return c.json(result as { pong: boolean }); // @cast-boundary engine-payload
      } catch (e) {
        if (e instanceof RateLimitError) {
          return c.json({ error: { code: e.code } }, e.httpStatus);
        }
        throw e;
      }
    },
  };

  const formRoute: AnonymousExtraRoute = {
    method: "POST",
    path: "/public/form",
    entry: "anonymous",
    handler: async (c) => c.json({ received: (await c.req.text()).length }),
  };

  let stack: TestStack;

  beforeAll(async () => {
    // trustedProxyHops: 1 — the default hops=0 ignores x-forwarded-for and
    // would collapse both tests below onto one
    // shared "unknown" per-ip bucket, bleeding rate-limit state between them.
    stack = await setupTestStack({
      features: [probeFeature],
      extraRoutes: [pingRoute, formRoute],
      trustedProxyHops: 1,
    });
  });

  afterAll(() => stack.cleanup());

  test("reachable without any session, outside /api", async () => {
    const res = await stack.app.request("/public/ping", {
      headers: { "x-forwarded-for": "203.0.113.10" },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ pong: true });
  });

  test("an oversized body on an anonymous route outside /api is rejected with 413", async () => {
    const rawBody = "x".repeat(2_000_000);
    const res = await stack.app.request("/public/form", {
      method: "POST",
      headers: {
        "x-forwarded-for": "203.0.113.30",
        "content-type": "text/plain",
        "content-length": String(rawBody.length),
      },
      body: rawBody,
    });
    expect(res.status).toBe(413);
  });

  test("systemQuery wraps requestContext so a handler's per-ip rateLimit actually fires", async () => {
    const ip = "203.0.113.20";
    for (let i = 0; i < 2; i++) {
      const res = await stack.app.request("/public/ping", { headers: { "x-forwarded-for": ip } });
      expect(res.status).toBe(200);
    }
    const limited = await stack.app.request("/public/ping", { headers: { "x-forwarded-for": ip } });
    expect(limited.status).toBe(429);
    const body = (await limited.json()) as { error: { code: string } };
    expect(body.error.code).toBe("rate_limited");
  });
});

describe("extraRoutes: entry:anonymous under /api/*", () => {
  const apiPingRoute: AnonymousExtraRoute = {
    method: "GET",
    path: "/api/public-ping",
    entry: "anonymous",
    handler: async (c) => c.json({ pong: true }),
  };

  test("without anonymousAccess wired, the jwtGuard still 401s — anonymous does NOT bypass /api/*", async () => {
    const stack = await setupTestStack({ features: [probeFeature], extraRoutes: [apiPingRoute] });
    try {
      const res = await stack.app.request("/api/public-ping");
      expect(res.status).toBe(401);
    } finally {
      await stack.cleanup();
    }
  });

  test("with anonymousAccess wired, the request clears the guard exactly like any other anonymous /api/* call", async () => {
    const stack = await setupTestStack({
      features: [probeFeature],
      extraRoutes: [apiPingRoute],
      anonymousAccess: { defaultTenantId: TENANT_ID },
    });
    try {
      const res = await stack.app.request("/api/public-ping");
      expect(res.status).toBe(200);
    } finally {
      await stack.cleanup();
    }
  });

  test("without the mcp-server feature, an app's own POST /api/mcp is reachable without a token", async () => {
    const ownMcpRoute: AnonymousExtraRoute = {
      method: "POST",
      path: "/api/mcp",
      entry: "anonymous",
      handler: async (c) => c.json({ servedBy: "app" }),
    };
    const stack = await setupTestStack({
      features: [probeFeature],
      extraRoutes: [ownMcpRoute],
      anonymousAccess: { defaultTenantId: TENANT_ID },
    });
    try {
      const res = await stack.app.request("/api/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
      });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ servedBy: "app" });
    } finally {
      await stack.cleanup();
    }
  });
});

describe("extraRoutes: entry:anonymous deps.write", () => {
  const writeRoute: AnonymousExtraRoute = {
    method: "POST",
    path: "/api/anon-write-probe",
    entry: "anonymous",
    handler: async (c, deps) => {
      const result = await deps.write("anonymous-write-probe:write:anon-write", {
        note: "from-anon",
      });
      return c.json(result);
    },
  };
  const gatedWriteRoute: AnonymousExtraRoute = {
    method: "POST",
    path: "/api/anon-gated-write-probe",
    entry: "anonymous",
    handler: async (c, deps) => {
      const result = await deps.write("anonymous-write-probe:write:anon-gated-write", {});
      return c.json(result);
    },
  };
  // Catches the thrown error itself and surfaces its message — proves what
  // deps.write actually throws, not just that *something* threw.
  const outsideApiWriteRoute: AnonymousExtraRoute = {
    method: "POST",
    path: "/public/anon-write-probe",
    entry: "anonymous",
    handler: async (c, deps) => {
      try {
        const result = await deps.write("anonymous-write-probe:write:anon-write", {
          note: "should-not-persist",
        });
        return c.json(result);
      } catch (e) {
        return c.json({ error: { message: e instanceof Error ? e.message : String(e) } }, 500);
      }
    },
  };

  const OTHER_TENANT_ID = "00000000-0000-4000-8000-000000000099" as TenantId;
  let stack: TestStack;

  beforeAll(async () => {
    stack = await setupTestStack({
      features: [anonymousWriteFeature],
      extraRoutes: [writeRoute, gatedWriteRoute, outsideApiWriteRoute],
      // No defaultTenantId: X-Tenant picks the tenant per request, so the cross-tenant test below is real.
      anonymousAccess: {
        tenantExists: async (id) => id === TENANT_ID || id === OTHER_TENANT_ID,
      },
    });
  });

  beforeEach(() => anonymousWriteStore.clear());

  afterAll(() => stack.cleanup());

  test("under /api/ with anonymousAccess wired, deps.write runs against a handler allowing roles:['anonymous'] and actually persists", async () => {
    const res = await stack.app.request("/api/anon-write-probe", {
      method: "POST",
      headers: { "X-Tenant": TENANT_ID },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { isSuccess: boolean; data: { tenantSeen: string } };
    expect(body.isSuccess).toBe(true);
    expect(body.data.tenantSeen).toBe(TENANT_ID);

    const notesRes = await stack.app.request("/api/query", {
      method: "POST",
      headers: { "content-type": "application/json", "X-Tenant": TENANT_ID },
      body: JSON.stringify({ type: "anonymous-write-probe:query:anon-notes", payload: {} }),
    });
    expect(notesRes.status).toBe(200);
    const notesBody = (await notesRes.json()) as { data: { notes: readonly string[] } };
    expect(notesBody.data.notes).toContain("from-anon");
  });

  test("deps.write is access-checked as the anonymous session — a role-gated handler is denied, nothing written", async () => {
    const res = await stack.app.request("/api/anon-gated-write-probe", {
      method: "POST",
      headers: { "X-Tenant": TENANT_ID },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { isSuccess: boolean; error?: { code: string } };
    expect(body.isSuccess).toBe(false);
    expect(body.error?.code).toBe("unauthenticated");
    expect(anonymousWriteStore.get(TENANT_ID)).toBeUndefined();
  });

  test("deps.write parity: a Bearer token whose role clears the gate succeeds — same as calling /api/write directly (see the no-token case above, which is denied with access_denied)", async () => {
    const token = await stack.jwt.sign(TestUsers.admin);
    const res = await stack.app.request("/api/anon-gated-write-probe", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { isSuccess: boolean };
    expect(body.isSuccess).toBe(true);
  });

  test("deps.write lands in the request-resolved tenant, not a different one", async () => {
    const res = await stack.app.request("/api/anon-write-probe", {
      method: "POST",
      headers: { "X-Tenant": OTHER_TENANT_ID },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { tenantSeen: string } };
    expect(body.data.tenantSeen).toBe(OTHER_TENANT_ID);
    expect(anonymousWriteStore.get(OTHER_TENANT_ID)).toContain("from-anon");
    expect(anonymousWriteStore.has(TENANT_ID)).toBe(false);
  });

  test("outside /api/, deps.write throws with a message naming the /api/ + anonymousAccess requirement, nothing written", async () => {
    const res = await stack.app.request("/public/anon-write-probe", { method: "POST" });
    expect(res.status).toBe(500);
    const body = (await res.json()) as { error: { message: string } };
    expect(body.error.message).toMatch(/mounted\s+under\s+"\/api\/"\s+with\s+anonymousAccess/);
    expect(anonymousWriteStore.get(TENANT_ID)).toBeUndefined();
  });
});

const anonymousQueryFeature = defineFeature("anonymous-query-probe", (r) => {
  r.queryHandler({
    name: "anon-caller",
    schema: z.object({}),
    access: { roles: ["anonymous"] },
    handler: async (event) => ({ tenantSeen: event.user.tenantId }),
  });
  r.queryHandler({
    name: "anon-gated-query",
    schema: z.object({}),
    access: { roles: ["Admin"] },
    handler: async () => ({ ok: true as const }),
  });
});

describe("extraRoutes: entry:anonymous deps.query", () => {
  const queryAs = (qn: string): AnonymousExtraRoute["handler"] => {
    // Response.json, not c.json: deps.query yields unknown and KumikoError.httpStatus is a plain
    // number, neither of which Hono's typed c.json accepts.
    return async (_c, deps) => {
      try {
        return Response.json(await deps.query(qn, {}));
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        return Response.json(
          { error: { code: errorCodeOf(e), message } },
          { status: isKumikoError(e) ? e.httpStatus : 500 },
        );
      }
    };
  };
  const callerRoute: AnonymousExtraRoute = {
    method: "POST",
    path: "/api/anon-query-caller",
    entry: "anonymous",
    handler: queryAs("anonymous-query-probe:query:anon-caller"),
  };
  const gatedRoute: AnonymousExtraRoute = {
    method: "POST",
    path: "/api/anon-query-gated",
    entry: "anonymous",
    handler: queryAs("anonymous-query-probe:query:anon-gated-query"),
  };
  const outsideApiRoute: AnonymousExtraRoute = {
    method: "POST",
    path: "/public/anon-query-probe",
    entry: "anonymous",
    handler: queryAs("anonymous-query-probe:query:anon-caller"),
  };

  let stack: TestStack;

  beforeAll(async () => {
    stack = await setupTestStack({
      features: [anonymousQueryFeature],
      extraRoutes: [callerRoute, gatedRoute, outsideApiRoute],
      anonymousAccess: { tenantExists: async (id) => id === TENANT_ID },
    });
  });

  afterAll(() => stack.cleanup());

  test("without a token, deps.query runs as the anonymous session on the request-resolved tenant", async () => {
    const res = await stack.app.request("/api/anon-query-caller", {
      method: "POST",
      headers: { "X-Tenant": TENANT_ID },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { tenantSeen: string };
    expect(body.tenantSeen).toBe(TENANT_ID);
  });

  test("without a token, a role-gated query handler is denied as unauthenticated", async () => {
    const res = await stack.app.request("/api/anon-query-gated", {
      method: "POST",
      headers: { "X-Tenant": TENANT_ID },
    });
    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("unauthenticated");
  });

  test("with a Bearer admin token, the role-gated query handler succeeds", async () => {
    const token = await stack.jwt.sign(TestUsers.admin);
    const res = await stack.app.request("/api/anon-query-gated", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  test("outside /api/, deps.query throws with a message naming the /api/ + anonymousAccess requirement", async () => {
    const res = await stack.app.request("/public/anon-query-probe", { method: "POST" });
    expect(res.status).toBe(500);
    const body = (await res.json()) as { error: { message: string } };
    expect(body.error.message).toContain("deps.query");
    expect(body.error.message).toContain('"/api/"');
    expect(body.error.message).toContain("anonymousAccess");
  });
});

describe("extraRoutes: entry:user", () => {
  const selfWriteRoute: UserExtraRoute = {
    method: "POST",
    path: "/api/user-probe",
    entry: "user",
    handler: async (c, deps) => {
      const result = await deps.write("extra-route-probe:write:self-write", { note: "hi" });
      return c.json({ userId: deps.user.id, result });
    },
  };
  const adminOnlyRoute: UserExtraRoute = {
    method: "POST",
    path: "/api/user-admin-probe",
    entry: "user",
    handler: async (c, deps) => {
      const result = await deps.write("extra-route-probe:write:admin-only-write", {});
      return c.json(result);
    },
  };

  let stack: TestStack;

  beforeAll(async () => {
    stack = await setupTestStack({
      features: [probeFeature],
      extraRoutes: [selfWriteRoute, adminOnlyRoute],
    });
  });

  afterAll(() => stack.cleanup());

  test("without a session → 401 (jwtGuard rejects before the route ever runs)", async () => {
    const res = await stack.app.request("/api/user-probe", { method: "POST" });
    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("missing_token");
  });

  test("with a real session → 200, deps.user.id matches the JWT subject", async () => {
    const token = await stack.jwt.sign(TestUsers.user);
    const res = await stack.app.request("/api/user-probe", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { userId: string; result: { isSuccess: boolean } };
    expect(body.userId).toBe(TestUsers.user.id);
    expect(body.result.isSuccess).toBe(true);
  });

  test("deps.write runs access-checked as the calling user — 'User' role denied on an Admin-only handler", async () => {
    const token = await stack.jwt.sign(TestUsers.user);
    const res = await stack.app.request("/api/user-admin-probe", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { isSuccess: boolean; error?: { code: string } };
    expect(body.isSuccess).toBe(false);
    expect(body.error?.code).toBe("access_denied");
  });

  test("deps.write succeeds for a user whose role clears the handler's access check", async () => {
    const token = await stack.jwt.sign(TestUsers.admin);
    const res = await stack.app.request("/api/user-admin-probe", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { isSuccess: boolean };
    expect(body.isSuccess).toBe(true);
  });
});

describe("extraRoutes: entry:user under an anonymousAccess-wired server", () => {
  const selfWriteRoute: UserExtraRoute = {
    method: "POST",
    path: "/api/user-probe",
    entry: "user",
    handler: async (c, deps) => c.json({ userId: deps.user.id }),
  };

  test("no JWT: jwtGuard synthesises an anonymous user, buildExtraRouteHonoHandler's own ANONYMOUS_ROLE check still 401s", async () => {
    const stack = await setupTestStack({
      features: [probeFeature],
      extraRoutes: [selfWriteRoute],
      anonymousAccess: { defaultTenantId: TENANT_ID },
    });
    try {
      const res = await stack.app.request("/api/user-probe", { method: "POST" });
      expect(res.status).toBe(401);
      const body = (await res.json()) as { error: { code: string } };
      expect(body.error.code).toBe("unauthenticated");
    } finally {
      await stack.cleanup();
    }
  });
});

test("extraRoutes: entry:user route mounted outside /api throws at boot", () => {
  const registry = createRegistry([probeFeature]);
  expect(() =>
    buildServer({
      registry,
      context: {},
      jwtSecret: JWT_SECRET,
      extraRoutes: [
        {
          method: "GET",
          path: "/user-outside-api",
          entry: "user",
          handler: async (c) => c.json({}),
        },
      ],
    }),
  ).toThrow(/must be\s+mounted under "\/api\/"/);
});

test("extraRoutes: entry:signature wildcard under /api throws at boot", () => {
  const registry = createRegistry([probeFeature]);
  expect(() =>
    buildServer({
      registry,
      context: {},
      jwtSecret: JWT_SECRET,
      extraRoutes: [
        signatureRoute({
          method: "POST",
          path: "/api/*",
          entry: "signature",
          verify: async () => true,
          handler: async (c) => c.json({}),
        }),
      ],
    }),
  ).toThrow(/must not\s+use a wildcard under "\/api\/"/);
});

test("extraRoutes: entry:signature :param segment matching a framework path throws at boot", () => {
  const registry = createRegistry([probeFeature]);
  expect(() =>
    buildServer({
      registry,
      context: {},
      jwtSecret: JWT_SECRET,
      extraRoutes: [
        signatureRoute({
          method: "POST",
          path: "/api/:hook",
          entry: "signature",
          verify: async () => true,
          handler: async (c) => c.json({}),
        }),
      ],
    }),
  ).toThrow(/must not\s+match the framework path "\/api\/[a-z/-]+"/);
});

test.each(["/:seg/write", "/*"])(
  "extraRoutes: entry:signature route %s matching a framework path outside the /api prefix throws at boot",
  (path) => {
    const registry = createRegistry([probeFeature]);
    expect(() =>
      buildServer({
        registry,
        context: {},
        jwtSecret: JWT_SECRET,
        extraRoutes: [
          signatureRoute({
            method: "POST",
            path,
            entry: "signature",
            verify: async () => true,
            handler: async (c) => c.json({}),
          }),
        ],
      }),
    ).toThrow(/must not\s+match the framework path "\/api\/[a-z/-]+"/);
  },
);

test("extraRoutes: entry:signature route with a static prefix before :param still boots", () => {
  const registry = createRegistry([probeFeature]);
  expect(() =>
    buildServer({
      registry,
      context: {},
      jwtSecret: JWT_SECRET,
      extraRoutes: [
        signatureRoute({
          method: "POST",
          path: "/api/webhooks/:provider",
          entry: "signature",
          verify: async () => true,
          handler: async (c) => c.json({}),
        }),
      ],
    }),
  ).not.toThrow();
});

test("extraRoutes: an unknown entry value throws at boot", () => {
  const registry = createRegistry([probeFeature]);
  // A JS caller without the ExtraRouteDefinition type can construct this at
  // runtime — buildServer must reject it at boot, not at first request.
  const badRoute = {
    method: "GET",
    path: "/whatever",
    entry: "admin",
    handler: async () => new Response(),
  } as unknown as ExtraRouteDefinition; // @cast-boundary simulates an untyped JS caller passing an unknown entry
  expect(() =>
    buildServer({
      registry,
      context: {},
      jwtSecret: JWT_SECRET,
      extraRoutes: [badRoute],
    }),
  ).toThrow(/unknown entry/);
});

describe("extraRoutes: entry:signature", () => {
  const HMAC_KEY = "shared-hmac-key";

  function signHmac(rawBody: string): string {
    return createHmac("sha256", HMAC_KEY).update(rawBody).digest("hex");
  }

  const webhookRoute: SignatureExtraRoute<{ note: string }> = {
    method: "POST",
    path: "/webhooks/probe",
    entry: "signature",
    verify: async (req) => {
      if (req.headers["x-force-404"] === "1") {
        throw new ExtraRouteRejection(404, { error: "unknown-provider" });
      }
      if (req.headers["x-force-503"] === "retry") {
        throw new ExtraRouteRejection(503, { error: "not-ready" }, undefined, {
          retryAfterSeconds: 30,
        });
      }
      if (req.headers["x-force-503"] === "plain") {
        throw new ExtraRouteRejection(503, { error: "not-ready" });
      }
      if (req.headers["x-force-internal"] === "1") {
        throw new Error("connect ECONNREFUSED secrets-db.internal:5432");
      }
      if (req.headers["x-hmac"] !== signHmac(req.rawBody)) {
        throw new Error("signature mismatch");
      }
      return { note: (JSON.parse(req.rawBody) as { note: string }).note };
    },
    handler: async (c, verified, deps) => {
      const result = await deps.dispatchSystemWrite({
        handlerQn: "extra-route-probe:write:hmac-write",
        payload: { note: verified.note },
        tenantId: TENANT_ID,
      });
      return c.json(result);
    },
  };

  const webhookParamRoute: SignatureExtraRoute<{ provider: string }> = {
    method: "POST",
    path: "/api/webhooks/:provider",
    entry: "signature",
    verify: async (req) => {
      if (req.headers["x-hmac"] !== signHmac(req.rawBody)) throw new Error("signature mismatch");
      return { provider: req.params["provider"] ?? "" };
    },
    handler: async (c, verified) => c.json({ provider: verified.provider }),
  };

  const rawUrlRoute: SignatureExtraRoute<{ rawUrl: string }> = {
    method: "GET",
    path: "/webhooks/raw-url",
    entry: "signature",
    verify: async (req) => ({ rawUrl: req.rawUrl }),
    handler: async (c, verified) => c.json({ rawUrl: verified.rawUrl }),
  };

  let stack: TestStack;

  beforeAll(async () => {
    stack = await setupTestStack({
      features: [probeFeature],
      extraRoutes: [
        signatureRoute(webhookRoute),
        signatureRoute(webhookParamRoute),
        signatureRoute(rawUrlRoute),
      ],
    });
  });

  afterAll(() => stack.cleanup());

  test("an oversized body on a signature route outside /api is rejected with 413 before verify() runs", async () => {
    const rawBody = JSON.stringify({ note: "x".repeat(2_000_000) });
    const res = await stack.app.request("/webhooks/probe", {
      method: "POST",
      headers: {
        "x-hmac": signHmac(rawBody),
        "content-type": "application/json",
        "content-length": String(rawBody.length),
      },
      body: rawBody,
    });
    expect(res.status).toBe(413);
  });

  test("wrong signature → 401 extra_route_signature_invalid", async () => {
    const res = await stack.app.request("/webhooks/probe", {
      method: "POST",
      headers: { "x-hmac": "wrong", "content-type": "application/json" },
      body: JSON.stringify({ note: "x" }),
    });
    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("extra_route_signature_invalid");
  });

  test("verify() receives the request URL with the query exactly as sent", async () => {
    const query = "z=1&a=%3A%20b&custom_data=t%3Ac&signature=abc&key_id=1";
    const res = await stack.app.request(`/webhooks/raw-url?${query}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { rawUrl: string };
    expect(new URL(body.rawUrl).search).toBe(`?${query}`);
  });

  test("an infrastructure error thrown by verify() is not leaked in the 401 body", async () => {
    const res = await stack.app.request("/webhooks/probe", {
      method: "POST",
      headers: { "x-force-internal": "1", "content-type": "application/json" },
      body: JSON.stringify({ note: "x" }),
    });
    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("extra_route_signature_invalid");
    expect(body.error.message).toBe("signature verification failed");
  });

  test("right signature → 200, dispatchSystemWrite's SystemAdmin write is visible in the response", async () => {
    const rawBody = JSON.stringify({ note: "from-webhook" });
    const res = await stack.app.request("/webhooks/probe", {
      method: "POST",
      headers: { "x-hmac": signHmac(rawBody), "content-type": "application/json" },
      body: rawBody,
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      isSuccess: boolean;
      data?: { tenantSeen: string; note: string };
    };
    expect(body.isSuccess).toBe(true);
    expect(body.data?.tenantSeen).toBe(TENANT_ID);
    expect(body.data?.note).toBe("from-webhook");
  });

  test("verify() throwing ExtraRouteRejection(404, body) surfaces exactly that body", async () => {
    const res = await stack.app.request("/webhooks/probe", {
      method: "POST",
      headers: { "x-force-404": "1", "content-type": "application/json" },
      body: JSON.stringify({ note: "x" }),
    });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "unknown-provider" });
  });

  test("verify() throwing ExtraRouteRejection(503, body, options) surfaces the body and Retry-After header", async () => {
    const res = await stack.app.request("/webhooks/probe", {
      method: "POST",
      headers: { "x-force-503": "retry", "content-type": "application/json" },
      body: JSON.stringify({ note: "x" }),
    });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "not-ready" });
    expect(res.headers.get("retry-after")).toBe("30");
  });

  test("verify() throwing ExtraRouteRejection(503, body) without options omits the Retry-After header", async () => {
    const res = await stack.app.request("/webhooks/probe", {
      method: "POST",
      headers: { "x-force-503": "plain", "content-type": "application/json" },
      body: JSON.stringify({ note: "x" }),
    });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "not-ready" });
    expect(res.headers.get("retry-after")).toBeNull();
  });

  test("mounted under /api/:provider — no session needed, honoPathToRegex matches the :param, rawBody arrives intact through /api/*", async () => {
    const rawBody = JSON.stringify({ event: "payment.succeeded" });
    const res = await stack.app.request("/api/webhooks/stripe", {
      method: "POST",
      headers: { "x-hmac": signHmac(rawBody), "content-type": "application/json" },
      body: rawBody,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ provider: "stripe" });
  });
});

describe("extraRoutes: entry:anonymous deps.clientIp", () => {
  const clientIpRoute: AnonymousExtraRoute = {
    method: "GET",
    path: "/public/client-ip-probe",
    entry: "anonymous",
    handler: async (c, deps) => c.json({ clientIp: deps.clientIp }),
  };

  test("default trustedProxyHops (0): a spoofed X-Forwarded-For is ignored, socket address wins", async () => {
    const stack = await setupTestStack({
      features: [probeFeature],
      extraRoutes: [clientIpRoute],
    });
    try {
      const res = await stack.app.request(
        "/public/client-ip-probe",
        { headers: { "x-forwarded-for": "203.0.113.10" } },
        "198.51.100.9",
      );
      expect(await res.json()).toEqual({ clientIp: "198.51.100.9" });
    } finally {
      await stack.cleanup();
    }
  });

  test("trustedProxyHops: 1 — the rightmost X-Forwarded-For entry is trusted", async () => {
    const stack = await setupTestStack({
      features: [probeFeature],
      extraRoutes: [clientIpRoute],
      trustedProxyHops: 1,
    });
    try {
      const res = await stack.app.request("/public/client-ip-probe", {
        headers: { "x-forwarded-for": "203.0.113.10" },
      });
      expect(await res.json()).toEqual({ clientIp: "203.0.113.10" });
    } finally {
      await stack.cleanup();
    }
  });
});

// Type-level contract for ExtraRouteDefinition: the
// bodies below are never invoked — tsc checks them, bun:test does not run
// them. Each `@ts-expect-error` turns into an "unused directive" compile
// error if the constraint ever stops firing.
function _requiresEntry(): ExtraRouteDefinition {
  // @ts-expect-error — entry is required; a def without it must not satisfy ExtraRouteDefinition.
  return { method: "GET", path: "/probe", handler: () => new Response() };
}

function _anonymousDepsHaveNoDispatchSystemWrite(): AnonymousExtraRoute {
  return {
    method: "GET",
    path: "/probe",
    entry: "anonymous",
    handler: (c, deps) => {
      // @ts-expect-error — anonymous deps expose systemQuery only, no dispatchSystemWrite.
      void deps.dispatchSystemWrite;
      return c.json({});
    },
  };
}

function _userDepsHaveNoDispatchSystemWrite(): UserExtraRoute {
  return {
    method: "GET",
    path: "/api/probe",
    entry: "user",
    handler: (c, deps) => {
      // @ts-expect-error — user deps expose query/write only, no dispatchSystemWrite.
      void deps.dispatchSystemWrite;
      return c.json({});
    },
  };
}

function hooksUserRoute(): UserExtraRoute {
  return {
    method: "GET",
    path: "/api/hooks/me",
    entry: "user",
    handler: async (c) => c.json({}),
  };
}

function hooksSignatureRoute(method: "GET" | "POST") {
  return signatureRoute({
    method,
    path: "/api/hooks/:id",
    entry: "signature",
    verify: async () => true,
    handler: async (c) => c.json({}),
  });
}

test("extraRoutes: entry:signature route overlapping a user extraRoute throws at boot", () => {
  const registry = createRegistry([probeFeature]);
  const overlapMessage = /must not\s+overlap the route "GET \/api\/hooks\/me"/;
  expect(() =>
    buildServer({
      registry,
      context: {},
      jwtSecret: JWT_SECRET,
      extraRoutes: [hooksUserRoute(), hooksSignatureRoute("GET")],
    }),
  ).toThrow(overlapMessage);
  expect(() =>
    buildServer({
      registry,
      context: {},
      jwtSecret: JWT_SECRET,
      extraRoutes: [hooksSignatureRoute("GET"), hooksUserRoute()],
    }),
  ).toThrow(overlapMessage);
});

test("extraRoutes: entry:signature route overlapping a mounted framework sub-route throws at boot", async () => {
  await expect(
    setupTestStack({
      features: [probeFeature],
      files: { storageProvider: createInMemoryFileProvider() },
      extraRoutes: [
        signatureRoute({
          method: "GET",
          path: "/api/files/:id",
          entry: "signature",
          verify: async () => true,
          handler: async (c) => c.json({}),
        }),
      ],
    }),
  ).rejects.toThrow(
    /route "GET \/api\/files\/:id" must not overlap the route "GET \/api\/files\/meta"/,
  );
});

test("extraRoutes: a signature route with a different method than the user route boots", () => {
  const registry = createRegistry([probeFeature]);
  expect(() =>
    buildServer({
      registry,
      context: {},
      jwtSecret: JWT_SECRET,
      extraRoutes: [hooksUserRoute(), hooksSignatureRoute("POST")],
    }),
  ).not.toThrow();
});
