// Full-stack proof for anonymousAccess: handlers that allow roles=["anonymous"]
// must be reachable WITHOUT a JWT, while the rest of /api/* still requires
// authentication. Covers the resolution chain (defaultTenantId, X-Tenant
// header, kumiko_tenant cookie, custom resolver) plus the rejection paths
// (no tenant, unknown tenant, openToAll-protected).

import { beforeEach, describe, expect, test } from "bun:test";
import {
  readSseFrames,
  resetTestTables,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import type { AnonymousAccessConfig } from "../api/auth-middleware.ts";
import { AUTH_COOKIE_BASE } from "../api/session-cookies.ts";
import { createEventStoreExecutor } from "../db/event-store-executor.ts";
import { selectMany } from "../db/query.ts";
import { buildEntityTable } from "../db/table-builder.ts";
import {
  ANONYMOUS_USER_ID,
  createEntity,
  createTextField,
  defineFeature,
  type TenantId,
} from "../engine/index.ts";
import { eventsTable } from "../event-store/index.ts";
import { TestUsers } from "../seeding/seed-users.ts";

const TENANT_ID = "00000000-0000-4000-8000-000000000001" as TenantId;
const OTHER_TENANT_ID = "00000000-0000-4000-8000-000000000002" as TenantId;

// --- Feature ---

const productEntity = createEntity({
  name: "product",
  table: "anon_products",
  fields: {
    name: createTextField({ personal: false, reason: "test_fixture", required: true }),
  },
});
const productTable = buildEntityTable(productEntity);

const orderEntity = createEntity({
  name: "order",
  table: "anon_orders",
  fields: {
    productName: createTextField({ personal: false, reason: "test_fixture", required: true }),
    placedBy: createTextField({ personal: false, reason: "test_fixture", default: "" }),
  },
});
const orderTable = buildEntityTable(orderEntity);

const anyRole = { roles: ["anonymous", "User", "Admin"] } as const;

const shopFeature = defineFeature("anonshop", (r) => {
  r.entity(productEntity);
  r.entity(orderEntity);

  // Public listing next to an authenticated-only one: openToAll must still reject anonymous.
  r.queryHandler({
    name: "product:list",
    schema: z.object({}),
    handler: async (_event, ctx) => selectMany(ctx.db, productTable),
    access: anyRole,
  });
  r.queryHandler({
    name: "product:list-auth-only",
    schema: z.object({}),
    handler: async (_event, ctx) => selectMany(ctx.db, productTable),
    access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
  });

  r.writeHandler({
    name: "order:guest-checkout",
    schema: z.object({ productName: z.string().min(1) }),
    handler: async (event, ctx) => {
      const crud = createEventStoreExecutor(orderTable, orderEntity, { entityName: "order" });
      return crud.create(
        { productName: event.payload.productName, placedBy: event.user.id },
        event.user,
        ctx.db,
      );
    },
    access: { roles: ["anonymous", "User"] },
  });
  r.writeHandler({
    name: "product:create",
    schema: z.object({ name: z.string().min(1) }),
    handler: async (event, ctx) => {
      const crud = createEventStoreExecutor(productTable, productEntity, {
        entityName: "product",
      });
      return crud.create({ name: event.payload.name }, event.user, ctx.db);
    },
    access: { roles: ["Admin"] },
  });
});

// --- Suite ---

type Headers = Record<string, string>;

const PRODUCT_LIST = { type: "anonshop:query:product:list", payload: {} };
const AUTH_ONLY_LIST = { type: "anonshop:query:product:list-auth-only", payload: {} };
const CREATE_TEA = { type: "anonshop:write:product:create", payload: { name: "Tea Set" } };
const STALE_COOKIE = { Cookie: `${AUTH_COOKIE_BASE}=not-a-valid-jwt` };
const tenantExists = async (id: TenantId) => id === TENANT_ID || id === OTHER_TENANT_ID;
const membershipQuery = "anonshop:query:memberships";

const shopStack = (options: Omit<Parameters<typeof setupTestStack>[0], "features">) =>
  setupTestStackForSuite(() => ({ features: [shopFeature], ...options }));
const listProducts = (stack: TestStack, headers?: Headers) =>
  stack.http.raw("POST", "/api/query", PRODUCT_LIST, headers);
const sseFrames = (res: Response) => readSseFrames(res, { skipPings: false, until: () => true });

async function expectError(res: Response, status: number, error: Record<string, string>) {
  expect(res.status).toBe(status);
  expect(await res.json()).toMatchObject({ error });
}

describe("anonymous access — single-tenant default", () => {
  const stack = shopStack({ anonymousAccess: { defaultTenantId: TENANT_ID } });

  beforeEach(async () => {
    await resetTestTables(stack.db, [productTable, orderTable, eventsTable]);
  });

  test("anonymous query succeeds without any auth headers", async () => {
    const product = { name: "Espresso Beans" };
    await stack.http.writeOk("anonshop:write:product:create", product, TestUsers.admin);

    const res = await listProducts(stack);

    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: Array<{ name: string }> };
    expect(body.data).toHaveLength(1);
    expect(body.data[0]?.name).toBe("Espresso Beans");
  });

  test("anonymous write succeeds and records actor=anonymous", async () => {
    const res = await stack.http.raw("POST", "/api/write", {
      type: "anonshop:write:order:guest-checkout",
      payload: { productName: "Espresso Beans" },
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ isSuccess: true });
    // The synthesised SessionUser must actually flow through to the handler.
    const rows = await selectMany(stack.db, orderTable);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.["placedBy"]).toBe(ANONYMOUS_USER_ID);
  });

  // 401 rather than 403: a browser drops the expired auth cookie, so this is how a lapsed
  // session reaches the server. anonymousAccess must not expose existing openToAll endpoints.
  test("openToAll handler rejects anonymous with 401 unauthenticated", async () => {
    const res = await stack.http.raw("POST", "/api/query", AUTH_ONLY_LIST);
    await expectError(res, 401, { code: "unauthenticated" });
  });

  test.each<[string, Headers | undefined]>([
    ["anonymous", undefined],
    ["a stale auth cookie", STALE_COOKIE],
  ])("role-gated write rejects %s with 401 unauthenticated", async (_name, headers) => {
    const res = await stack.http.raw("POST", "/api/write", CREATE_TEA, headers);
    await expectError(res, 401, { code: "unauthenticated" });
    expect(await selectMany(stack.db, productTable)).toHaveLength(0);
  });

  test("signed-in user without the role still gets 403 access_denied", async () => {
    const { type, payload } = CREATE_TEA;
    const res = await stack.http.write(type, payload, TestUsers.user);
    await expectError(res, 403, { code: "access_denied" });
  });

  // A redundant X-Tenant equal to the default is fine.
  test.each<[string, Headers]>([
    ["a stale auth cookie", STALE_COOKIE],
    ["an X-Tenant header matching the default", { "X-Tenant": TENANT_ID }],
  ])("anonymous handler stays reachable with %s", async (_name, headers) => {
    expect((await listProducts(stack, headers)).status).toBe(200);
  });

  // Single-tenant mode is locked: silently accepting another X-Tenant would let a confused
  // client write into the wrong tenant.
  test.each<[string, Headers, number, string]>([
    ["an invalid bearer token", { Authorization: "Bearer not-a-valid-jwt" }, 401, "invalid_token"],
    [
      "an X-Tenant that disagrees with the default",
      { "X-Tenant": OTHER_TENANT_ID },
      400,
      "tenant_mismatch",
    ],
  ])("anonymous handler rejects %s", async (_name, headers, status, code) => {
    await expectError(await listProducts(stack, headers), status, { code });
  });

  test("stale auth cookie on /api/sse: session-ended frame and expired cookie", async () => {
    const res = await stack.http.raw("GET", "/api/sse", undefined, STALE_COOKIE);
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toMatch(
      new RegExp(`${AUTH_COOKIE_BASE}=;[^,]*Max-Age=0`, "i"),
    );
    const frames = await sseFrames(res);
    expect(frames.map((frame) => frame.event)).toEqual(["session-ended"]);
    expect(frames.at(-1)?.data).toContain('"code":"invalid_token"');
  });

  test("anonymous /api/sse without a cookie carries no session-ended frame", async () => {
    const res = await stack.http.raw("GET", "/api/sse");
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toBeNull();
    expect((await sseFrames(res)).map((frame) => frame.event)).toEqual(["ping"]);
  });

  test("stale auth cookie on /api/auth/* keeps 401 invalid_token", async () => {
    const res = await stack.http.raw("GET", "/api/auth/tenants", undefined, STALE_COOKIE);
    await expectError(res, 401, { code: "invalid_token" });
  });

  test("authenticated user with JWT bypasses anonymous path entirely", async () => {
    const res = await stack.http.query(PRODUCT_LIST.type, {}, TestUsers.admin);
    expect(res.status).toBe(200);
  });
});

describe("anonymous access — header-supplied tenant", () => {
  // No defaultTenantId: every anonymous request must declare its tenant.
  const stack = shopStack({ anonymousAccess: { tenantExists } });

  test("X-Tenant header resolves the tenant", async () => {
    expect((await listProducts(stack, { "X-Tenant": TENANT_ID })).status).toBe(200);
  });

  // Junk (SQL fragments, traversals, typos) must never reach the pipeline as a TenantId.
  test("malformed X-Tenant header → 400 invalid_tenant_format", async () => {
    const res = await listProducts(stack, { "X-Tenant": "not-a-uuid" });
    expect(res.status).toBe(400);
    const text = await res.text();
    expect(text).not.toContain("not-a-uuid");
    const body = JSON.parse(text) as { error: { code: string; details: { source: string } } };
    expect(body.error.code).toBe("invalid_tenant_format");
    expect(body.error.details).toEqual({ source: "X-Tenant header" });
  });

  test("missing tenant → 400 tenant_required", async () => {
    await expectError(await listProducts(stack), 400, {
      code: "tenant_required",
      i18nKey: "auth.errors.tenantRequired",
    });
  });

  // Auth routes need a JWT but no tenant: tenant_required would misdiagnose an unauthenticated
  // caller.
  test("/api/auth/* without JWT → 401 missing_token (not 400 tenant_required)", async () => {
    const res = await stack.http.raw("GET", "/api/auth/tenants");
    await expectError(res, 401, { code: "missing_token", i18nKey: "auth.errors.missingToken" });
  });

  // The client must not believe it is hitting the other tenant while the JWT's one is used.
  test("authenticated request with conflicting X-Tenant → 400 tenant_mismatch", async () => {
    const token = await stack.jwt.sign(TestUsers.admin);
    const headers = { Authorization: `Bearer ${token}`, "X-Tenant": OTHER_TENANT_ID };
    await expectError(await listProducts(stack, headers), 400, { code: "tenant_mismatch" });
  });

  test("stale auth cookie without a resolvable tenant keeps 401 invalid_token", async () => {
    await expectError(await listProducts(stack, STALE_COOKIE), 401, { code: "invalid_token" });
  });

  test("unknown tenant → 404 tenant_not_found", async () => {
    const res = await listProducts(stack, { "X-Tenant": "00000000-0000-4000-8000-deadbeefdead" });
    await expectError(res, 404, { code: "tenant_not_found" });
  });
});

describe("anonymous access — revoked session cookie", () => {
  const REVOKED_SID = "revoked-session";
  const stack = shopStack({
    anonymousAccess: { defaultTenantId: TENANT_ID },
    authConfig: {
      membershipQuery,
      sessionChecker: async (sid) => (sid === REVOKED_SID ? "revoked" : "live"),
    },
  });

  const revokedToken = () => stack.jwt.sign({ ...TestUsers.admin, sid: REVOKED_SID });
  const revokedCookie = async () => ({ Cookie: `${AUTH_COOKIE_BASE}=${await revokedToken()}` });

  test("anonymous handler stays reachable", async () => {
    expect((await listProducts(stack, await revokedCookie())).status).toBe(200);
  });

  test("protected handler answers 401 instead of acting as the revoked user", async () => {
    const res = await stack.http.raw("POST", "/api/query", AUTH_ONLY_LIST, await revokedCookie());
    await expectError(res, 401, { code: "unauthenticated" });
  });

  test("/api/sse with the revoked cookie opens with session-ended / session_invalid", async () => {
    const res = await stack.http.raw("GET", "/api/sse", undefined, await revokedCookie());
    expect(res.status).toBe(200);
    const frames = await sseFrames(res);
    expect(frames.map((frame) => frame.event)).toEqual(["session-ended"]);
    expect(frames.at(-1)?.data).toContain('"code":"session_invalid"');
  });

  test("the same revoked token as bearer keeps 401 session_invalid", async () => {
    const headers = { Authorization: `Bearer ${await revokedToken()}` };
    await expectError(await listProducts(stack, headers), 401, { code: "session_invalid" });
  });
});

describe("anonymous access — stale cookie on a torn-down tenant", () => {
  const stack = shopStack({
    anonymousAccess: { defaultTenantId: TENANT_ID },
    authConfig: {
      membershipQuery,
      resolveTenantLifecycleStatus: async () => ({ status: "destroying" }),
    },
  });

  test("answers the credential's 401 so the client ends the session", async () => {
    await expectError(await listProducts(stack, STALE_COOKIE), 401, { code: "invalid_token" });
  });

  test("a caller without a cookie still gets 410 tenant_unavailable", async () => {
    await expectError(await listProducts(stack), 410, { code: "tenant_unavailable" });
  });
});

// Simulates a subdomain resolver that recognises TENANT_ID.
describe("anonymous access — resolverTrust: authoritative", () => {
  const stack = shopStack({
    anonymousAccess: {
      tenantResolver: () => TENANT_ID,
      resolverTrust: "authoritative",
      tenantExists,
    },
  });

  // An apex-scoped cookie left over from another tenant must not lock the visitor out.
  test.each<[string, Headers | undefined]>([
    ["no client tenant → resolver wins", undefined],
    ["an agreeing X-Tenant header → accepted", { "X-Tenant": TENANT_ID }],
    ["an agreeing kumiko_tenant cookie → accepted", { Cookie: `kumiko_tenant=${TENANT_ID}` }],
    [
      "a disagreeing kumiko_tenant cookie → ignored, no 400",
      { Cookie: `kumiko_tenant=${OTHER_TENANT_ID}` },
    ],
  ])("%s", async (_name, headers) => {
    expect((await listProducts(stack, headers)).status).toBe(200);
  });

  // #51: a header naming another real tenant must never win, else a guest on tenantA's
  // subdomain could write into tenantB.
  test("a disagreeing X-Tenant header → 400 tenant_mismatch, no override", async () => {
    const res = await listProducts(stack, { "X-Tenant": OTHER_TENANT_ID });
    await expectError(res, 400, { code: "tenant_mismatch" });
  });
});

// An unmapped host: falling back to the client header would be the override that
// "authoritative" exists to prevent.
describe("anonymous access — resolverTrust: authoritative, resolver returns null", () => {
  const stack = shopStack({
    anonymousAccess: {
      tenantResolver: () => null,
      resolverTrust: "authoritative",
      tenantExists,
    },
  });

  test.each<[string, Headers | undefined]>([
    ["an X-Tenant header does NOT pick the tenant", { "X-Tenant": TENANT_ID }],
    ["no client tenant", undefined],
  ])("resolver null + %s → 400 tenant_required", async (_name, headers) => {
    await expectError(await listProducts(stack, headers), 400, { code: "tenant_required" });
  });
});

describe("anonymous access — /api/schema without a session, resolver finds no tenant", () => {
  const revokedSessionIds = new Set<string>();
  const LIVE_SID = "schema-session";
  const stack = shopStack({
    anonymousAccess: {
      tenantResolver: () => null,
      resolverTrust: "authoritative",
      tenantExists: async (id: TenantId) => id === TENANT_ID,
    },
    authConfig: {
      membershipQuery,
      sessionCreator: async () => LIVE_SID,
      sessionChecker: async (sid) => (revokedSessionIds.has(sid) ? "revoked" : "live"),
      sessionRevoker: async (sid) => {
        revokedSessionIds.add(sid);
      },
    },
  });

  const sessionToken = () => stack.jwt.sign({ ...TestUsers.admin, sid: LIVE_SID });

  test("after logout the cookie is gone → 401, not 400 tenant_required", async () => {
    const logout = await stack.http.raw("POST", "/api/auth/logout", undefined, {
      Authorization: `Bearer ${await sessionToken()}`,
    });
    expect(logout.status).toBe(200);

    const res = await stack.http.raw("GET", "/api/schema");
    await expectError(res, 401, { code: "missing_token" });
  });

  test("revoked cookie still present → 401", async () => {
    revokedSessionIds.add(LIVE_SID);
    const res = await stack.http.raw("GET", "/api/schema", undefined, {
      Cookie: `${AUTH_COOKIE_BASE}=${await sessionToken()}`,
    });
    expect(res.status).toBe(401);
  });

  test("public anonymous handler without a tenant still answers 400 tenant_required", async () => {
    await expectError(await listProducts(stack), 400, { code: "tenant_required" });
  });
});

// The opposite of "authoritative": for resolvers that carry no more trust than the client claim.
describe("anonymous access — resolverTrust: fallback-only", () => {
  const stack = shopStack({
    anonymousAccess: {
      tenantResolver: () => TENANT_ID,
      resolverTrust: "fallback-only",
      tenantExists,
    },
  });

  test.each<[string, Headers | undefined]>([
    ["a disagreeing X-Tenant header wins over the resolver", { "X-Tenant": OTHER_TENANT_ID }],
    ["no client tenant → resolver runs as fallback", undefined],
  ])("%s", async (_name, headers) => {
    expect((await listProducts(stack, headers)).status).toBe(200);
  });
});

describe("anonymous access — tenantResolver without resolverTrust", () => {
  test("authMiddleware throws at boot, not silently at request time", async () => {
    await expect(
      setupTestStack({
        features: [shopFeature],
        // Simulates a caller that bypasses the compiler (JS consumer, an
        // `as any` cast) — the discriminated union stops well-typed callers,
        // this proves the runtime guard behind it also fires.
        anonymousAccess: {
          tenantResolver: () => TENANT_ID,
          resolverTrust: undefined,
        } as unknown as AnonymousAccessConfig,
      }),
    ).rejects.toThrow(/resolverTrust/);
  });
});

describe("anonymous access — disabled by default", () => {
  const stack = shopStack({});

  test("missing JWT → 401 (no anonymous fall-through)", async () => {
    expect((await listProducts(stack)).status).toBe(401);
  });

  // The web client's EventSource probe relies on this to end the session.
  test("SSE handshake with a stale auth cookie → 401 with a session-end code", async () => {
    const res = await stack.http.raw("GET", "/api/sse", undefined, STALE_COOKIE);
    await expectError(res, 401, { code: "invalid_token" });
  });
});
