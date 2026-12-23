// Full-stack proof for the declarative extraRoutes API:
// each `entry` tier gets the matching guard + deps from buildServer, driven
// via real HTTP (setupTestStack + app.request), never createTestDispatcher.

import { beforeEach, describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  type TestStackOptions,
} from "@cosmicdrift/kumiko-testing/stack";
import { errorCodeOf } from "@cosmicdrift/kumiko-types/type-guards";
import * as z from "zod";
import {
  createRegistry,
  defineFeature,
  type SessionUser,
  type TenantId,
} from "../../engine/index.ts";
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

type Headers = Record<string, string>;

const post = (stack: TestStack, path: string, headers?: Headers, body?: string) =>
  stack.app.request(path, { method: "POST", headers, body });
const bearer = async (stack: TestStack, user: SessionUser) => ({
  Authorization: `Bearer ${await stack.jwt.sign(user)}`,
});

async function expectError(res: Response, status: number, code: string) {
  expect(res.status).toBe(status);
  expect(await res.json()).toMatchObject({ error: { code } });
}

async function withStack(options: TestStackOptions, run: (stack: TestStack) => Promise<void>) {
  const stack = await setupTestStack(options);
  try {
    await run(stack);
  } finally {
    await stack.cleanup();
  }
}

function anonymousRoute(
  method: AnonymousExtraRoute["method"],
  path: string,
  handler: AnonymousExtraRoute["handler"],
): AnonymousExtraRoute {
  return { method, path, entry: "anonymous", handler };
}

describe("extraRoutes: entry:anonymous", () => {
  const pingRoute = anonymousRoute("GET", "/public/ping", async (c, deps) => {
    try {
      const result = await deps.systemQuery("extra-route-probe:query:ping", {}, TENANT_ID);
      return c.json(result as { pong: boolean }); // @cast-boundary engine-payload
    } catch (e) {
      if (e instanceof RateLimitError) {
        return c.json({ error: { code: e.code } }, e.httpStatus);
      }
      throw e;
    }
  });
  const formRoute = anonymousRoute("POST", "/public/form", async (c) =>
    c.json({ received: (await c.req.text()).length }),
  );

  // trustedProxyHops: 1 — the default hops=0 ignores x-forwarded-for and would collapse the
  // tests onto one shared "unknown" per-ip bucket, bleeding rate-limit state between them.
  const stack = setupTestStackForSuite(() => ({
    features: [probeFeature],
    extraRoutes: [pingRoute, formRoute],
    trustedProxyHops: 1,
  }));

  const ping = (ip: string) =>
    stack.app.request("/public/ping", { headers: { "x-forwarded-for": ip } });

  test("reachable without any session, outside /api", async () => {
    const res = await ping("203.0.113.10");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ pong: true });
  });

  test("an oversized body on an anonymous route outside /api is rejected with 413", async () => {
    const rawBody = "x".repeat(2_000_000);
    const headers = {
      "x-forwarded-for": "203.0.113.30",
      "content-type": "text/plain",
      "content-length": String(rawBody.length),
    };
    expect((await post(stack, "/public/form", headers, rawBody)).status).toBe(413);
  });

  test("systemQuery wraps requestContext so a handler's per-ip rateLimit actually fires", async () => {
    const ip = "203.0.113.20";
    expect((await ping(ip)).status).toBe(200);
    expect((await ping(ip)).status).toBe(200);
    await expectError(await ping(ip), 429, "rate_limited");
  });
});

describe("extraRoutes: entry:anonymous under /api/*", () => {
  const apiPingRoute = anonymousRoute("GET", "/api/public-ping", async (c) =>
    c.json({ pong: true }),
  );
  const wired = { anonymousAccess: { defaultTenantId: TENANT_ID } };

  // Without anonymousAccess wired, anonymous does NOT bypass /api/*.
  test.each<[string, Partial<TestStackOptions>, number]>([
    ["without anonymousAccess wired, the jwtGuard still 401s", {}, 401],
    ["with anonymousAccess wired, the request clears the guard", wired, 200],
  ])("%s", async (_name, options, status) => {
    const setup = { features: [probeFeature], extraRoutes: [apiPingRoute], ...options };
    await withStack(setup, async (stack) => {
      expect((await stack.app.request("/api/public-ping")).status).toBe(status);
    });
  });

  test("without the mcp-server feature, an app's own POST /api/mcp is reachable without a token", async () => {
    const ownMcpRoute = anonymousRoute("POST", "/api/mcp", async (c) =>
      c.json({ servedBy: "app" }),
    );
    const setup = { features: [probeFeature], extraRoutes: [ownMcpRoute], ...wired };
    await withStack(setup, async (stack) => {
      const headers = { "content-type": "application/json" };
      const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" });
      const res = await post(stack, "/api/mcp", headers, body);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ servedBy: "app" });
    });
  });
});

describe("extraRoutes: entry:anonymous deps.write", () => {
  const writeRoute = anonymousRoute("POST", "/api/anon-write-probe", async (c, deps) => {
    const note = { note: "from-anon" };
    return c.json(await deps.write("anonymous-write-probe:write:anon-write", note));
  });
  const gatedWriteRoute = anonymousRoute("POST", "/api/anon-gated-write-probe", async (c, deps) =>
    c.json(await deps.write("anonymous-write-probe:write:anon-gated-write", {})),
  );
  // Surfaces the thrown message: proves what deps.write throws, not just that something threw.
  const outsideApiWriteRoute = anonymousRoute(
    "POST",
    "/public/anon-write-probe",
    async (c, deps) => {
      try {
        const result = await deps.write("anonymous-write-probe:write:anon-write", {
          note: "should-not-persist",
        });
        return c.json(result);
      } catch (e) {
        return c.json({ error: { message: e instanceof Error ? e.message : String(e) } }, 500);
      }
    },
  );

  const OTHER_TENANT_ID = "00000000-0000-4000-8000-000000000099" as TenantId;
  // No defaultTenantId: X-Tenant picks the tenant per request, so the cross-tenant test is real.
  const stack = setupTestStackForSuite(() => ({
    features: [anonymousWriteFeature],
    extraRoutes: [writeRoute, gatedWriteRoute, outsideApiWriteRoute],
    anonymousAccess: {
      tenantExists: async (id) => id === TENANT_ID || id === OTHER_TENANT_ID,
    },
  }));

  beforeEach(() => anonymousWriteStore.clear());

  test("under /api/ with anonymousAccess wired, deps.write runs against a handler allowing roles:['anonymous'] and actually persists", async () => {
    const res = await post(stack, "/api/anon-write-probe", { "X-Tenant": TENANT_ID });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ isSuccess: true, data: { tenantSeen: TENANT_ID } });

    const headers = { "content-type": "application/json", "X-Tenant": TENANT_ID };
    const query = { type: "anonymous-write-probe:query:anon-notes", payload: {} };
    const notesRes = await post(stack, "/api/query", headers, JSON.stringify(query));
    expect(notesRes.status).toBe(200);
    const notesBody = (await notesRes.json()) as { data: { notes: readonly string[] } };
    expect(notesBody.data.notes).toContain("from-anon");
  });

  test("deps.write is access-checked as the anonymous session — a role-gated handler is denied, nothing written", async () => {
    const res = await post(stack, "/api/anon-gated-write-probe", { "X-Tenant": TENANT_ID });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      isSuccess: false,
      error: { code: "unauthenticated" },
    });
    expect(anonymousWriteStore.get(TENANT_ID)).toBeUndefined();
  });

  test("deps.write parity: a Bearer token whose role clears the gate succeeds, same as calling /api/write directly", async () => {
    const headers = await bearer(stack, TestUsers.admin);
    const res = await post(stack, "/api/anon-gated-write-probe", headers);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ isSuccess: true });
  });

  test("deps.write lands in the request-resolved tenant, not a different one", async () => {
    const res = await post(stack, "/api/anon-write-probe", { "X-Tenant": OTHER_TENANT_ID });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ data: { tenantSeen: OTHER_TENANT_ID } });
    expect(anonymousWriteStore.get(OTHER_TENANT_ID)).toContain("from-anon");
    expect(anonymousWriteStore.has(TENANT_ID)).toBe(false);
  });

  test("outside /api/, deps.write throws with a message naming the /api/ + anonymousAccess requirement, nothing written", async () => {
    const res = await post(stack, "/public/anon-write-probe");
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
  // Response.json, not c.json: deps.query yields unknown and KumikoError.httpStatus is a plain
  // number, neither of which Hono's typed c.json accepts.
  const queryRoute = (path: string, qn: string) =>
    anonymousRoute("POST", path, async (_c, deps) => {
      try {
        return Response.json(await deps.query(qn, {}));
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        return Response.json(
          { error: { code: errorCodeOf(e), message } },
          { status: isKumikoError(e) ? e.httpStatus : 500 },
        );
      }
    });

  const stack = setupTestStackForSuite(() => ({
    features: [anonymousQueryFeature],
    extraRoutes: [
      queryRoute("/api/anon-query-caller", "anonymous-query-probe:query:anon-caller"),
      queryRoute("/api/anon-query-gated", "anonymous-query-probe:query:anon-gated-query"),
      queryRoute("/public/anon-query-probe", "anonymous-query-probe:query:anon-caller"),
    ],
    anonymousAccess: { tenantExists: async (id) => id === TENANT_ID },
  }));

  test("without a token, deps.query runs as the anonymous session on the request-resolved tenant", async () => {
    const res = await post(stack, "/api/anon-query-caller", { "X-Tenant": TENANT_ID });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ tenantSeen: TENANT_ID });
  });

  test("without a token, a role-gated query handler is denied as unauthenticated", async () => {
    const res = await post(stack, "/api/anon-query-gated", { "X-Tenant": TENANT_ID });
    await expectError(res, 401, "unauthenticated");
  });

  test("with a Bearer admin token, the role-gated query handler succeeds", async () => {
    const res = await post(stack, "/api/anon-query-gated", await bearer(stack, TestUsers.admin));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  test("outside /api/, deps.query throws with a message naming the /api/ + anonymousAccess requirement", async () => {
    const res = await post(stack, "/public/anon-query-probe");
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
    handler: async (c, deps) =>
      c.json(await deps.write("extra-route-probe:write:admin-only-write", {})),
  };

  const stack = setupTestStackForSuite(() => ({
    features: [probeFeature],
    extraRoutes: [selfWriteRoute, adminOnlyRoute],
  }));

  test("without a session → 401 (jwtGuard rejects before the route ever runs)", async () => {
    await expectError(await post(stack, "/api/user-probe"), 401, "missing_token");
  });

  test("with a real session → 200, deps.user.id matches the JWT subject", async () => {
    const res = await post(stack, "/api/user-probe", await bearer(stack, TestUsers.user));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { userId: string; result: { isSuccess: boolean } };
    expect(body.userId).toBe(TestUsers.user.id);
    expect(body.result.isSuccess).toBe(true);
  });

  test("deps.write runs access-checked as the calling user — 'User' role denied on an Admin-only handler", async () => {
    const res = await post(stack, "/api/user-admin-probe", await bearer(stack, TestUsers.user));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      isSuccess: false,
      error: { code: "access_denied" },
    });
  });

  test("deps.write succeeds for a user whose role clears the handler's access check", async () => {
    const res = await post(stack, "/api/user-admin-probe", await bearer(stack, TestUsers.admin));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ isSuccess: true });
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
    const setup = {
      features: [probeFeature],
      extraRoutes: [selfWriteRoute],
      anonymousAccess: { defaultTenantId: TENANT_ID },
    };
    await withStack(setup, async (stack) => {
      await expectError(await post(stack, "/api/user-probe"), 401, "unauthenticated");
    });
  });
});

const boot =
  (...extraRoutes: ExtraRouteDefinition[]) =>
  () =>
    buildServer({
      registry: createRegistry([probeFeature]),
      context: {},
      jwtSecret: JWT_SECRET,
      extraRoutes,
    });

const signature = (method: "GET" | "POST", path: string) =>
  signatureRoute({
    method,
    path,
    entry: "signature",
    verify: async () => true,
    handler: async (c) => c.json({}),
  });

const hooksUserRoute: UserExtraRoute = {
  method: "GET",
  path: "/api/hooks/me",
  entry: "user",
  handler: async (c) => c.json({}),
};

test("extraRoutes: entry:user route mounted outside /api throws at boot", () => {
  const route: UserExtraRoute = { ...hooksUserRoute, path: "/user-outside-api" };
  expect(boot(route)).toThrow(/must be\s+mounted under "\/api\/"/);
});

const FRAMEWORK_PATH = /must not\s+match the framework path "\/api\/[a-z/-]+"/;

test.each<[string, RegExp]>([
  ["/api/*", /must not\s+use a wildcard under "\/api\/"/],
  ["/api/:hook", FRAMEWORK_PATH],
  ["/:seg/write", FRAMEWORK_PATH],
  ["/*", FRAMEWORK_PATH],
])("extraRoutes: entry:signature route %s throws at boot", (path, message) => {
  expect(boot(signature("POST", path))).toThrow(message);
});

test("extraRoutes: entry:signature route with a static prefix before :param still boots", () => {
  expect(boot(signature("POST", "/api/webhooks/:provider"))).not.toThrow();
});

test("extraRoutes: an unknown entry value throws at boot", () => {
  // A JS caller without the ExtraRouteDefinition type can construct this at
  // runtime — buildServer must reject it at boot, not at first request.
  const badRoute = {
    method: "GET",
    path: "/whatever",
    entry: "admin",
    handler: async () => new Response(),
  } as unknown as ExtraRouteDefinition; // @cast-boundary simulates an untyped JS caller passing an unknown entry
  expect(boot(badRoute)).toThrow(/unknown entry/);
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

  const stack = setupTestStackForSuite(() => ({
    features: [probeFeature],
    extraRoutes: [
      signatureRoute(webhookRoute),
      signatureRoute(webhookParamRoute),
      signatureRoute(rawUrlRoute),
    ],
  }));

  const hook = (headers: Headers, body = JSON.stringify({ note: "x" }), path = "/webhooks/probe") =>
    post(stack, path, { ...headers, "content-type": "application/json" }, body);
  const signed = (body: string, path?: string) => hook({ "x-hmac": signHmac(body) }, body, path);

  test("an oversized body on a signature route outside /api is rejected with 413 before verify() runs", async () => {
    const rawBody = JSON.stringify({ note: "x".repeat(2_000_000) });
    const headers = { "x-hmac": signHmac(rawBody), "content-length": String(rawBody.length) };
    expect((await hook(headers, rawBody)).status).toBe(413);
  });

  test("wrong signature → 401 extra_route_signature_invalid", async () => {
    await expectError(await hook({ "x-hmac": "wrong" }), 401, "extra_route_signature_invalid");
  });

  test("verify() receives the request URL with the query exactly as sent", async () => {
    const query = "z=1&a=%3A%20b&custom_data=t%3Ac&signature=abc&key_id=1";
    const res = await stack.app.request(`/webhooks/raw-url?${query}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { rawUrl: string };
    expect(new URL(body.rawUrl).search).toBe(`?${query}`);
  });

  test("an infrastructure error thrown by verify() is not leaked in the 401 body", async () => {
    const res = await hook({ "x-force-internal": "1" });
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({
      error: { code: "extra_route_signature_invalid", message: "signature verification failed" },
    });
  });

  test("right signature → 200, dispatchSystemWrite's SystemAdmin write is visible in the response", async () => {
    const res = await signed(JSON.stringify({ note: "from-webhook" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      isSuccess: true,
      data: { tenantSeen: TENANT_ID, note: "from-webhook" },
    });
  });

  // Retry-After only when the rejection carries retryAfterSeconds.
  test.each<[string, Headers, number, string, string | null]>([
    ["404", { "x-force-404": "1" }, 404, "unknown-provider", null],
    ["503 with options", { "x-force-503": "retry" }, 503, "not-ready", "30"],
    ["503 without options", { "x-force-503": "plain" }, 503, "not-ready", null],
  ])(
    "verify() throwing ExtraRouteRejection (%s) surfaces exactly that body",
    async (_name, headers, status, error, retryAfter) => {
      const res = await hook(headers);
      expect(res.status).toBe(status);
      expect(await res.json()).toEqual({ error });
      expect(res.headers.get("retry-after")).toBe(retryAfter);
    },
  );

  test("mounted under /api/:provider — no session needed, honoPathToRegex matches the :param, rawBody arrives intact through /api/*", async () => {
    const rawBody = JSON.stringify({ event: "payment.succeeded" });
    const res = await signed(rawBody, "/api/webhooks/stripe");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ provider: "stripe" });
  });
});

describe("extraRoutes: entry:anonymous deps.clientIp", () => {
  const clientIpRoute = anonymousRoute("GET", "/public/client-ip-probe", async (c, deps) =>
    c.json({ clientIp: deps.clientIp }),
  );

  // Third column: the socket address handed to app.request.
  test.each<[string, Partial<TestStackOptions>, string | undefined, string]>([
    [
      "default trustedProxyHops (0): a spoofed X-Forwarded-For is ignored, socket address wins",
      {},
      "198.51.100.9",
      "198.51.100.9",
    ],
    [
      "trustedProxyHops: 1 — the rightmost X-Forwarded-For entry is trusted",
      { trustedProxyHops: 1 },
      undefined,
      "203.0.113.10",
    ],
  ])("%s", async (_name, options, socketIp, clientIp) => {
    const setup = { features: [probeFeature], extraRoutes: [clientIpRoute], ...options };
    await withStack(setup, async (stack) => {
      const init = { headers: { "x-forwarded-for": "203.0.113.10" } };
      const res = await stack.app.request("/public/client-ip-probe", init, socketIp);
      expect(await res.json()).toEqual({ clientIp });
    });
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

test("extraRoutes: entry:signature route overlapping a user extraRoute throws at boot", () => {
  const overlapMessage = /must not\s+overlap the route "GET \/api\/hooks\/me"/;
  const hook = signature("GET", "/api/hooks/:id");
  expect(boot(hooksUserRoute, hook)).toThrow(overlapMessage);
  expect(boot(hook, hooksUserRoute)).toThrow(overlapMessage);
});

test("extraRoutes: entry:signature route overlapping a mounted framework sub-route throws at boot", async () => {
  await expect(
    setupTestStack({
      features: [probeFeature],
      files: { storageProvider: createInMemoryFileProvider() },
      extraRoutes: [signature("GET", "/api/files/:id")],
    }),
  ).rejects.toThrow(
    /route "GET \/api\/files\/:id" must not overlap the route "GET \/api\/files\/meta"/,
  );
});

test("extraRoutes: a signature route with a different method than the user route boots", () => {
  expect(boot(hooksUserRoute, signature("POST", "/api/hooks/:id"))).not.toThrow();
});
