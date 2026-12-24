// anonymousAccess: a visitor without a session reaches the handlers open to "anonymous", in the
// tenant the request resolves to (default, X-Tenant header, cookie or resolver), and no others.

import { beforeAll, describe, expect, test } from "bun:test";
import {
  outcomeOf,
  readSseFrames,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import type { AnonymousAccessConfig } from "../api/auth-middleware.ts";
import { AUTH_COOKIE_BASE } from "../api/session-cookies.ts";
import { entityStore, requiredText } from "../db/__tests__/db-stage.ts";
import { createEventStoreExecutor } from "../db/event-store-executor.ts";
import { buildEntityTable } from "../db/table-builder.ts";
import { ANONYMOUS_USER_ID, createEntity, defineFeature, type TenantId } from "../engine/index.ts";
import { TestUsers } from "../seeding/seed-users.ts";

type Headers = Record<string, string>;

const { admin, otherTenant } = TestUsers;
const productEntity = createEntity({
  name: "product",
  table: "anon_products",
  fields: { name: requiredText },
});
const orderEntity = createEntity({
  name: "order",
  table: "anon_orders",
  fields: { productName: requiredText, placedBy: requiredText },
});
const orders = createEventStoreExecutor(buildEntityTable(orderEntity), orderEntity, {
  entityName: "order",
});
const CASE_LIMIT = 3;

const shop = defineFeature("anonshop", (r) => {
  r.entity(orderEntity);
  r.crud(productEntity, {
    write: { access: { roles: ["Admin"] } },
    read: { access: { roles: ["anonymous", "User", "Admin"] } },
    // openToAll means every signed-in user; it must not open the handler to visitors.
    verbAccess: {
      detail: { openToAll: { reason: "test handler callable by any signed-in test user" } },
    },
  });
  r.writeHandler({
    name: "order:guest-checkout",
    schema: z.object({ productName: z.string().min(1) }),
    handler: ({ payload, user }, ctx) =>
      orders.create({ productName: payload.productName, placedBy: user.id }, user, ctx.db),
    access: { roles: ["anonymous", "User"] },
  });
  r.queryHandler({
    name: "case:status",
    schema: z.object({ caseId: z.string() }),
    handler: async ({ payload }) => payload,
    access: { roles: ["anonymous"] },
    rateLimit: { per: "ip", limit: 1000, windowSeconds: 60 },
    additionalRateLimits: [
      { per: { payloadField: "caseId" }, scope: "ip", limit: CASE_LIMIT, windowSeconds: 86400 },
    ],
  });
});

const TENANT = admin.tenantId;
const OTHER_TENANT = otherTenant.tenantId;
const OWN_SHOP = "200 Tea";
const OTHER_SHOP = "200 Coffee";
const STALE_COOKIE = { Cookie: `${AUTH_COOKIE_BASE}=not-a-valid-jwt` };
const membershipQuery = "anonshop:query:memberships";
const tenantExists = async (id: TenantId) => id === TENANT || id === OTHER_TENANT;

/** A shop where TENANT sells tea and OTHER_TENANT coffee, so a list tells whose shop it is. */
function shopStack(options: Omit<Parameters<typeof setupTestStack>[0], "features">) {
  const stack = setupTestStackForSuite(() => ({ features: [shop], ...options }));
  beforeAll(async () => {
    const products = entityStore(stack, productEntity);
    await products.add({ name: "Tea" }, admin);
    await products.add({ name: "Coffee" }, otherTenant);
  });
  return stack;
}

const query = (stack: TestStack, type: string, payload: object, headers?: Headers) =>
  stack.http.raw("POST", "/api/query", { type: `anonshop:query:${type}`, payload }, headers);
const list = (stack: TestStack, headers?: Headers) => query(stack, "product:list", {}, headers);
const detail = (stack: TestStack, headers?: Headers) =>
  query(stack, "product:detail", { id: crypto.randomUUID() }, headers);

/** "200 Tea" for the products a visitor sees, or the refusal: "401 invalid_token". */
async function visit(stack: TestStack, headers?: Headers): Promise<string> {
  const response = await list(stack, headers);
  if (response.status !== 200) return outcomeOf(response);
  const { data } = await response.json();
  return `200 ${data.rows.map(({ name }: { name: string }) => name).join()}`;
}

async function liveUpdates(stack: TestStack, headers?: Headers) {
  const response = await stack.http.raw("GET", "/api/sse", undefined, headers);
  expect(response.status).toBe(200);
  const frames = await readSseFrames(response, { skipPings: false, until: () => true });
  return { cookie: response.headers.get("set-cookie"), frames };
}

describe("a default tenant", () => {
  const stack = shopStack({ anonymousAccess: { defaultTenantId: TENANT } });
  const products = entityStore(stack, productEntity);

  test.each<[string, Headers | undefined, string]>([
    ["nothing", undefined, OWN_SHOP],
    ["a stale auth cookie", STALE_COOKIE, OWN_SHOP],
    ["an X-Tenant that names the default", { "X-Tenant": TENANT }, OWN_SHOP],
    ["an invalid bearer token", { Authorization: "Bearer not-a-valid-jwt" }, "401 invalid_token"],
    // Accepting another tenant would let a confused client write into the wrong one.
    ["an X-Tenant of another tenant", { "X-Tenant": OTHER_TENANT }, "400 tenant_mismatch"],
  ])("a visitor with %s", async (_name, headers, outcome) => {
    expect(await visit(stack, headers)).toBe(outcome);
  });

  test("a visitor writes as the anonymous user", async () => {
    const order = { type: "anonshop:write:order:guest-checkout", payload: { productName: "Tea" } };
    const response = await stack.http.raw("POST", "/api/write", order);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ isSuccess: true });
    expect(await entityStore(stack, orderEntity).rows()).toMatchObject([
      { productName: "Tea", placedBy: ANONYMOUS_USER_ID, tenantId: TENANT },
    ]);
  });

  // 401 rather than 403: a browser drops the expired auth cookie, so this is how a lapsed
  // session reaches the server.
  test.each<[string, Headers | undefined]>([
    ["nothing", undefined],
    ["a stale auth cookie", STALE_COOKIE],
  ])("closed handlers ask a visitor with %s to sign in", async (_name, headers) => {
    expect(await outcomeOf(await detail(stack, headers))).toBe("401 unauthenticated");
    const create = { type: "anonshop:write:product:create", payload: { name: "Tea Set" } };
    const refused = await stack.http.raw("POST", "/api/write", create, headers);
    expect(await outcomeOf(refused)).toBe("401 unauthenticated");
    expect(await products.rows({ name: "Tea Set" })).toEqual([]);
  });

  test("a signed-in user keeps the own rights", async () => {
    const read = await stack.http.query("anonshop:query:product:list", {}, admin);
    expect(read.status).toBe(200);
    const payload = { name: "Tea Set" };
    const write = await stack.http.write("anonshop:write:product:create", payload, TestUsers.user);
    expect(await outcomeOf(write)).toBe("403 access_denied");
    expect(await products.rows(payload)).toEqual([]);
  });

  test("a stale cookie ends the session on /api/sse and expires", async () => {
    const stale = await liveUpdates(stack, STALE_COOKIE);
    expect(stale.cookie).toMatch(new RegExp(`${AUTH_COOKIE_BASE}=;[^,]*Max-Age=0`, "i"));
    expect(stale.frames).toMatchObject([
      { event: "session-ended", data: expect.stringContaining('"code":"invalid_token"') },
    ]);
    const visitor = await liveUpdates(stack);
    expect(visitor.cookie).toBeNull();
    expect(visitor.frames.map(({ event }) => event)).toStrictEqual(["ping"]);
  });

  test("a stale cookie on /api/auth/* stays an invalid session", async () => {
    const response = await stack.http.raw("GET", "/api/auth/tenants", undefined, STALE_COOKIE);
    expect(await outcomeOf(response)).toBe("401 invalid_token");
  });
});

describe("no default: the request names the tenant", () => {
  const stack = shopStack({ anonymousAccess: { tenantExists } });
  const unknownTenant = "00000000-0000-4000-8000-deadbeefdead";

  test.each<[string, Headers | undefined, string]>([
    ["an X-Tenant", { "X-Tenant": TENANT }, OWN_SHOP],
    ["the X-Tenant of another shop", { "X-Tenant": OTHER_TENANT }, OTHER_SHOP],
    ["an unknown X-Tenant", { "X-Tenant": unknownTenant }, "404 tenant_not_found"],
    ["a stale auth cookie only", STALE_COOKIE, "401 invalid_token"],
  ])("a visitor with %s", async (_name, headers, outcome) => {
    expect(await visit(stack, headers)).toBe(outcome);
  });

  // Junk (SQL fragments, traversals, typos) must never reach the pipeline as a TenantId.
  test("a malformed X-Tenant is refused without repeating it", async () => {
    const response = await list(stack, { "X-Tenant": "not-a-uuid" });
    expect(response.status).toBe(400);
    const body = await response.text();
    expect(body).not.toContain("not-a-uuid");
    const { error } = JSON.parse(body);
    expect(error.code).toBe("invalid_tenant_format");
    expect(error.details).toEqual({ source: "X-Tenant header" });
  });

  // Auth routes need a session but no tenant: tenant_required would misdiagnose the caller.
  test("without a tenant a handler asks for it, an auth route for the session", async () => {
    const handler = await list(stack);
    expect(handler.status).toBe(400);
    expect(await handler.json()).toMatchObject({
      error: { code: "tenant_required", i18nKey: "auth.errors.tenantRequired" },
    });
    const authRoute = await stack.http.raw("GET", "/api/auth/tenants");
    expect(authRoute.status).toBe(401);
    expect(await authRoute.json()).toMatchObject({
      error: { code: "missing_token", i18nKey: "auth.errors.missingToken" },
    });
  });

  // The client must not believe it is in the other tenant while the one of the session is used.
  test("a signed-in user cannot name another tenant", async () => {
    const Authorization = `Bearer ${await stack.jwt.sign(admin)}`;
    const headers = { Authorization, "X-Tenant": OTHER_TENANT };
    expect(await visit(stack, headers)).toBe("400 tenant_mismatch");
  });
});

describe("a revoked session", () => {
  const stack = shopStack({
    anonymousAccess: { defaultTenantId: TENANT },
    authConfig: {
      membershipQuery,
      sessionChecker: async (sid) => (sid === "revoked-session" ? "revoked" : "live"),
    },
  });
  const revokedToken = () => stack.jwt.sign({ ...admin, sid: "revoked-session" });
  const revokedCookie = async () => ({ Cookie: `${AUTH_COOKIE_BASE}=${await revokedToken()}` });

  test("as a cookie it leaves a visitor, not the user", async () => {
    expect(await visit(stack, await revokedCookie())).toBe(OWN_SHOP);
    expect(await outcomeOf(await detail(stack, await revokedCookie()))).toBe("401 unauthenticated");
    const { frames } = await liveUpdates(stack, await revokedCookie());
    expect(frames).toMatchObject([
      { event: "session-ended", data: expect.stringContaining('"code":"session_invalid"') },
    ]);
  });

  test("as a bearer token it is refused", async () => {
    const headers = { Authorization: `Bearer ${await revokedToken()}` };
    const response = await list(stack, headers);
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({
      error: { code: "session_invalid", details: { reason: "revoked" } },
    });
  });
});

describe("a tenant being torn down", () => {
  const stack = shopStack({
    anonymousAccess: { defaultTenantId: TENANT },
    authConfig: {
      membershipQuery,
      resolveTenantLifecycleStatus: async () => ({ status: "destroying" }),
    },
  });

  test("a stale cookie gets the 401 that ends the session, a visitor 410", async () => {
    expect(await visit(stack, STALE_COOKIE)).toBe("401 invalid_token");
    expect(await visit(stack)).toBe("410 tenant_unavailable");
  });
});

// Like a subdomain that belongs to TENANT.
describe("an authoritative resolver", () => {
  const stack = shopStack({
    anonymousAccess: {
      tenantResolver: () => TENANT,
      resolverTrust: "authoritative",
      tenantExists,
    },
  });

  test.each<[string, Headers | undefined, string]>([
    ["no tenant", undefined, OWN_SHOP],
    ["an agreeing X-Tenant", { "X-Tenant": TENANT }, OWN_SHOP],
    ["an agreeing kumiko_tenant cookie", { Cookie: `kumiko_tenant=${TENANT}` }, OWN_SHOP],
    // An apex-scoped cookie left over from another tenant must not lock the visitor out.
    ["a disagreeing kumiko_tenant cookie", { Cookie: `kumiko_tenant=${OTHER_TENANT}` }, OWN_SHOP],
    // #51: else a guest on the subdomain of one tenant could write into another one.
    ["a disagreeing X-Tenant", { "X-Tenant": OTHER_TENANT }, "400 tenant_mismatch"],
  ])("a visitor with %s", async (_name, headers, outcome) => {
    expect(await visit(stack, headers)).toBe(outcome);
  });
});

// An unmapped host: falling back to the client header would be the override that
// "authoritative" exists to prevent.
describe("an authoritative resolver that finds no tenant", () => {
  const revoked = new Set<string>();
  const stack = shopStack({
    anonymousAccess: {
      tenantResolver: () => null,
      resolverTrust: "authoritative",
      tenantExists,
    },
    authConfig: {
      membershipQuery,
      sessionCreator: async () => "created-session",
      sessionChecker: async (sid) => (revoked.has(sid) ? "revoked" : "live"),
      sessionRevoker: async (sid) => void revoked.add(sid),
    },
  });
  const tokenOf = (sid: string) => stack.jwt.sign({ ...admin, sid });

  test.each<[string, Headers | undefined]>([
    ["an X-Tenant", { "X-Tenant": TENANT }],
    ["no tenant", undefined],
  ])("a visitor with %s has no tenant", async (_name, headers) => {
    expect(await visit(stack, headers)).toBe("400 tenant_required");
  });

  test("/api/schema asks for a session after logout and with a revoked cookie", async () => {
    const Authorization = `Bearer ${await tokenOf("logged-out")}`;
    const logout = await stack.http.raw("POST", "/api/auth/logout", undefined, { Authorization });
    expect(logout.status).toBe(200);
    // The browser dropped the cookie: 401, not 400 tenant_required.
    const loggedOut = await stack.http.raw("GET", "/api/schema");
    expect(await outcomeOf(loggedOut)).toBe("401 missing_token");

    revoked.add("revoked-elsewhere");
    const Cookie = `${AUTH_COOKIE_BASE}=${await tokenOf("revoked-elsewhere")}`;
    const withCookie = await stack.http.raw("GET", "/api/schema", undefined, { Cookie });
    expect(withCookie.status).toBe(401);
  });
});

// For resolvers that carry no more trust than what the client claims.
describe("a fallback-only resolver", () => {
  const stack = shopStack({
    anonymousAccess: {
      tenantResolver: () => TENANT,
      resolverTrust: "fallback-only",
      tenantExists,
    },
  });

  test("the X-Tenant wins, the resolver fills in when it is missing", async () => {
    expect(await visit(stack, { "X-Tenant": OTHER_TENANT })).toBe(OTHER_SHOP);
    expect(await visit(stack)).toBe(OWN_SHOP);
  });
});

test("a resolver without resolverTrust fails at boot, not at the first request", async () => {
  await expect(
    setupTestStack({
      features: [shop],
      // A JS consumer or an `as any` cast gets past the compiler; the check at boot must not
      // let it through.
      anonymousAccess: {
        tenantResolver: () => TENANT,
        resolverTrust: undefined,
      } as unknown as AnonymousAccessConfig,
    }),
  ).rejects.toThrow(/resolverTrust/);
});

describe("without anonymousAccess", () => {
  const stack = shopStack({});

  test("a visitor is refused, and a stale cookie on /api/sse ends the session", async () => {
    expect((await list(stack)).status).toBe(401);
    // The EventSource probe of the web client relies on this code.
    const response = await stack.http.raw("GET", "/api/sse", undefined, STALE_COOKIE);
    expect(await outcomeOf(response)).toBe("401 invalid_token");
  });
});

// One caller who used up a case id must not lock it for everybody else.
describe("a rate limit per value and IP", () => {
  const stack = shopStack({
    anonymousAccess: { defaultTenantId: TENANT },
    trustedProxyHops: 1,
  });
  const lookUp = async (caseId: string, ip: string) =>
    (await query(stack, "case:status", { caseId }, { "x-forwarded-for": ip })).status;
  async function useUp(caseId: string, ip: string): Promise<void> {
    for (let attempt = 0; attempt < CASE_LIMIT; attempt += 1) {
      expect(await lookUp(caseId, ip)).toBe(200);
    }
  }

  test("a used-up value stays open to another IP, and the IP to another value", async () => {
    await useUp("case-a", "10.91.0.1");
    expect(await lookUp("case-a", "10.91.0.1")).toBe(429);
    expect(await lookUp("case-a", "10.91.0.2")).toBe(200);
    expect(await lookUp("case-b", "10.91.0.1")).toBe(200);
  });

  test("two IPs and two values keep four separate counters", async () => {
    await useUp("case-x", "10.92.0.1");
    await useUp("case-y", "10.92.0.1");
    await useUp("case-x", "10.92.0.2");
    await useUp("case-y", "10.92.0.2");
    expect(await lookUp("case-x", "10.92.0.1")).toBe(429);
    expect(await lookUp("case-y", "10.92.0.2")).toBe(429);
  });
});
