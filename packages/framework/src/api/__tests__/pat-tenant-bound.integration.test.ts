// PAT sessions are bound to their tenant: every cross-tenant door answers 403 for a token, over real HTTP,
// while a cookie/JWT session and in-app agents keep working. Also: every event carries the write channel
// (and patId for tokens), stamped by the framework, never by the caller.
// Real HTTP calls + setupTestStack, never createTestDispatcher.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { resetTestTables } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { createEventStoreExecutor } from "../../db/event-store-executor.ts";
import { selectMany } from "../../db/query.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import {
  createEntity,
  createSystemUser,
  createTextField,
  defineEntityCreateHandler,
  defineEntityListHandler,
  defineEntityUpdateHandler,
  defineFeature,
  defineQueryHandler,
  type HandlerContext,
  type SessionUser,
  type TenantId,
} from "../../engine/index.ts";
import { AccessDeniedError } from "../../errors/index.ts";
import { eventsTable } from "../../event-store/index.ts";
import { createTestUser, testTenantId } from "../../seeding/seed-users.ts";
import type { TokenVerifier } from "../auth-middleware.ts";
import { runAsAgentToolCallEntry } from "../request-context.ts";

const FEATURE = "pat-bound";
const CATALOG_FEATURE = "pat-bound-catalog";
const SYSTEM_FEATURE = "pat-bound-system";
const CONVENTION_FEATURE = "pat-bound-convention";
const HOOK_FEATURE = "pat-bound-hook";

const noteEntity = createEntity({
  name: "note",
  table: "pat_bound_notes",
  fields: { title: createTextField({ required: true, personal: false, reason: "test_fixture" }) },
});
const noteTable = buildEntityTable(noteEntity);
const noteExecutor = createEventStoreExecutor(noteTable, noteEntity, { entityName: "note" });

const catalogEntity = createEntity({
  name: "catalog",
  table: "pat_bound_catalog",
  tenancy: "global",
  systemStream: true,
  fields: { label: createTextField({ required: true, personal: false, reason: "test_fixture" }) },
});
const catalogTable = buildEntityTable(catalogEntity);

const gadgetEntity = createEntity({
  name: "gadget",
  table: "pat_bound_gadget",
  fields: { title: createTextField({ required: true, personal: false, reason: "test_fixture" }) },
});
const gadgetTable = buildEntityTable(gadgetEntity);

const hookedEntity = createEntity({
  name: "hooked",
  table: "pat_bound_hooked",
  fields: { title: createTextField({ required: true, personal: false, reason: "test_fixture" }) },
});
const hookedTable = buildEntityTable(hookedEntity);

const ESCAPE_REASON = "token-session probe for a cross-tenant door";

const grantedCount = defineQueryHandler({
  name: "granted-count",
  schema: z.object({}),
  access: { roles: ["Admin"] },
  escapeHatch: { reason: ESCAPE_REASON, grants: ["crossTenantReads"] },
  handler: async (_query, ctx) => ({ count: await ctx.crossTenantReads.count(noteTable) }),
});

const probeFeature = defineFeature(FEATURE, (r) => {
  r.entity(noteEntity);

  r.writeHandler({
    name: "add-note",
    schema: z.object({ title: z.string() }),
    access: { roles: ["Admin"] },
    handler: async (event, ctx) => {
      const created = await noteExecutor.create({ title: event.payload.title }, ctx.user, ctx.db);
      return created.isSuccess ? { isSuccess: true as const, data: {} } : created;
    },
  });

  r.queryHandler(grantedCount);

  r.queryHandler({
    name: "raw-sql",
    schema: z.object({}),
    access: { roles: ["Admin"] },
    escapeHatch: { reason: ESCAPE_REASON, grants: ["unsafeRaw"] },
    handler: async (_query, ctx) => {
      ctx.db.unsafeRawAllTenants();
      return { reachedRaw: true };
    },
  });

  r.writeHandler({
    name: "raw-write",
    schema: z.object({}),
    access: { roles: ["Admin"] },
    escapeHatch: { reason: ESCAPE_REASON, grants: ["unsafeRaw"] },
    handler: async (_event, ctx) => {
      ctx.db.unsafeRawAllTenants();
      return { isSuccess: true as const, data: { reachedRaw: true } };
    },
  });

  // Inline handler shaped like a report that reads its own tenant unless a SystemAdmin
  // names another one via tenantIdOverride.
  r.queryHandler({
    name: "own-tenant-report",
    schema: z.object({ tenantIdOverride: z.string().optional() }),
    access: { roles: ["Admin", "SystemAdmin"] },
    escapeHatch: { reason: ESCAPE_REASON, grants: ["crossTenantReads"] },
    handler: async (_query, ctx) => {
      const own = await ctx.db.selectMany<{ title: string }>(noteTable, {});
      return { titles: own.map((n) => n.title).sort() };
    },
  });

  r.queryHandler({
    name: "plain",
    schema: z.object({}),
    access: { openToAll: { reason: "probe target of the identity switch" } },
    handler: async () => ({ plain: true }),
  });

  // Identity switch as an app handler would use it: the grant opens the switch, the token still stays in its tenant.
  r.queryHandler({
    name: "switch-identity",
    schema: z.object({ tenantId: z.string() }),
    access: { roles: ["Admin"] },
    escapeHatch: { reason: ESCAPE_REASON, grants: ["systemIdentity"] },
    handler: async (query, ctx) => {
      await ctx.dispatch.queryAs(
        createSystemUser(query.payload.tenantId as TenantId), // @cast-boundary test payload
        `${FEATURE}:query:plain`,
        {},
      );
      return { switched: true };
    },
  });

  r.queryHandler({
    name: "read-projection-all-tenants",
    schema: z.object({}),
    access: { roles: ["Admin"] },
    escapeHatch: { reason: ESCAPE_REASON, grants: ["systemIdentity"] },
    handler: async (_query, ctx) => ({
      rows: await ctx.dispatch.queryProjection(`${FEATURE}:projection:none`, {
        unsafeAllTenants: true,
      }),
    }),
  });

  r.writeHandler({
    name: "override-write",
    schema: z.object({ tenantIdOverride: z.string().optional() }),
    access: { roles: ["Admin", "SystemAdmin"] },
    handler: async () => ({ isSuccess: true as const, data: { ran: true } }),
  });
});

const systemFeature = defineFeature(SYSTEM_FEATURE, (r) => {
  r.systemScope();
  r.queryHandler({
    name: "ping",
    schema: z.object({}),
    access: { roles: ["Admin"] },
    handler: async () => ({ ran: true }),
  });
});

const catalogFeature = defineFeature(CATALOG_FEATURE, (r) => {
  r.systemScope();
  r.entity(catalogEntity);
  r.writeHandler(
    defineEntityCreateHandler("catalog", catalogEntity, { access: { roles: ["Admin"] } }),
  );
  r.queryHandler(
    defineEntityListHandler("catalog", catalogEntity, { access: { roles: ["Admin"] } }),
  );
});

// Convention handlers with escapeHatch reach across every tenant, so only an operator may call them.
const operatorAccess = { access: { roles: ["SystemAdmin"] } };

const conventionFeature = defineFeature(CONVENTION_FEATURE, (r) => {
  r.entity(gadgetEntity);
  r.writeHandler(
    defineEntityCreateHandler("gadget", gadgetEntity, { access: { roles: ["Admin"] } }),
  );
  r.writeHandler(
    defineEntityUpdateHandler("gadget", gadgetEntity, {
      ...operatorAccess,
      escapeHatch: { reason: ESCAPE_REASON },
    }),
  );
  r.queryHandler(
    defineEntityListHandler("gadget", gadgetEntity, {
      ...operatorAccess,
      escapeHatch: { reason: ESCAPE_REASON },
    }),
  );
});

// A hook that declares unsafeRaw: a token session must not get raw access back through it.
const hookFeature = defineFeature(HOOK_FEATURE, (r) => {
  r.entity(hookedEntity);
  r.writeHandler(
    defineEntityCreateHandler("hooked", hookedEntity, { access: { roles: ["Admin"] } }),
  );
  r.hook({
    type: "postSave",
    target: "hooked:create",
    phase: "inTransaction",
    escapeHatch: { reason: ESCAPE_REASON, grants: ["unsafeRaw"] },
    handler: async (_result, ctx) => {
      // Hooks are typed against AppContext; the runtime object is the full HandlerContext. @cast-boundary
      (ctx as unknown as HandlerContext).db.unsafeRawAllTenants();
    },
  });
});

const QNS = [
  `${CONVENTION_FEATURE}:write:gadget:update`,
  `${CONVENTION_FEATURE}:query:gadget:list`,
  `${HOOK_FEATURE}:write:hooked:create`,
  `${FEATURE}:write:add-note`,
  `${FEATURE}:query:granted-count`,
  `${FEATURE}:query:raw-sql`,
  `${FEATURE}:write:raw-write`,
  `${FEATURE}:query:own-tenant-report`,
  `${FEATURE}:write:override-write`,
  `${FEATURE}:query:switch-identity`,
  `${FEATURE}:query:read-projection-all-tenants`,
  `${FEATURE}:query:plain`,
  `${SYSTEM_FEATURE}:query:ping`,
  `${CATALOG_FEATURE}:query:catalog:list`,
];

const tenant = testTenantId(9701);
const ADMIN_TOKEN = "kpat_tenant-bound-admin";
const SYSADMIN_TOKEN = "kpat_tenant-bound-sysadmin";
const ADMIN_TOKEN_ID = "00000000-0000-4000-8000-0000000000a1";

function tokenUser(id: number, roles: readonly string[], tokenId: string): SessionUser {
  return {
    ...createTestUser({ id, tenantId: tenant, roles: [...roles] }),
    pat: { tokenId, scopes: [], allowedQns: QNS },
  };
}

const tokenUsers: Record<string, SessionUser> = {
  [ADMIN_TOKEN]: tokenUser(1, ["Admin"], ADMIN_TOKEN_ID),
  [SYSADMIN_TOKEN]: tokenUser(2, ["Admin", "SystemAdmin"], "00000000-0000-4000-8000-0000000000a2"),
};
const verifyToken: TokenVerifier = async (raw) => tokenUsers[raw] ?? null;

const cookieAdmin = createTestUser({ id: 1, tenantId: tenant, roles: ["Admin"] });
const cookieSysAdmin = createTestUser({
  id: 2,
  tenantId: tenant,
  roles: ["Admin", "SystemAdmin"],
});

let stack: TestStack;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [probeFeature, systemFeature, catalogFeature, conventionFeature, hookFeature],
    authConfig: { membershipQuery: `${FEATURE}:query:nonexistent`, tokenVerifier: verifyToken },
  });
  await unsafeCreateEntityTable(stack.db, noteEntity, "note");
  await unsafeCreateEntityTable(stack.db, catalogEntity, "catalog");
  await unsafeCreateEntityTable(stack.db, gadgetEntity, "gadget");
  await unsafeCreateEntityTable(stack.db, hookedEntity, "hooked");
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  await resetTestTables(stack.db, [noteTable, catalogTable, gadgetTable, hookedTable, eventsTable]);
});

async function asToken(
  path: "/api/query" | "/api/write",
  token: string,
  type: string,
  payload: unknown = {},
): Promise<Response> {
  return stack.app.request(path, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ type, payload }),
  });
}

async function asCookie(
  path: "/api/query" | "/api/write",
  user: SessionUser,
  type: string,
  payload: unknown = {},
): Promise<Response> {
  const jwt = await stack.jwt.sign(user);
  return stack.app.request(path, {
    method: "POST",
    headers: { Authorization: `Bearer ${jwt}`, "Content-Type": "application/json" },
    body: JSON.stringify({ type, payload }),
  });
}

async function expectTenantBound(res: Response): Promise<void> {
  expect(res.status).toBe(403);
  const body = (await res.json()) as { error: { code: string } };
  expect(body.error.code).toBe("access_denied");
}

describe("token sessions: the cross-tenant doors answer 403, cookie sessions still pass", () => {
  const doors: ReadonlyArray<{
    door: string;
    path: "/api/query" | "/api/write";
    qn: string;
    payload?: unknown;
  }> = [
    { door: "crossTenantReads", path: "/api/query", qn: `${FEATURE}:query:granted-count` },
    { door: "unsafeRaw (query)", path: "/api/query", qn: `${FEATURE}:query:raw-sql` },
    { door: "unsafeRaw (write)", path: "/api/write", qn: `${FEATURE}:write:raw-write` },
    { door: "system scope", path: "/api/query", qn: `${SYSTEM_FEATURE}:query:ping` },
  ];

  for (const { door, path, qn, payload } of doors) {
    test(`${door}: token 403, cookie 200`, async () => {
      await expectTenantBound(await asToken(path, ADMIN_TOKEN, qn, payload));
      expect((await asCookie(path, cookieAdmin, qn, payload)).status).toBe(200);
    });
  }

  test("tenantIdOverride: a SystemAdmin token gets 403 on query and write, a SystemAdmin cookie passes", async () => {
    const override = { tenantIdOverride: testTenantId(9702) };
    const query = `${FEATURE}:query:own-tenant-report`;
    const write = `${FEATURE}:write:override-write`;

    await expectTenantBound(await asToken("/api/query", SYSADMIN_TOKEN, query, override));
    await expectTenantBound(await asToken("/api/write", SYSADMIN_TOKEN, write, override));
    expect((await asCookie("/api/query", cookieSysAdmin, query, override)).status).toBe(200);
    expect((await asCookie("/api/write", cookieSysAdmin, write, override)).status).toBe(200);
  });

  test("a report handler that reads its own tenant: override 403, no override 200", async () => {
    await stack.http.writeOk(`${FEATURE}:write:add-note`, { title: "own-note" }, cookieAdmin);
    const query = `${FEATURE}:query:own-tenant-report`;

    await expectTenantBound(
      await asToken("/api/query", ADMIN_TOKEN, query, { tenantIdOverride: testTenantId(9702) }),
    );
    const res = await asToken("/api/query", ADMIN_TOKEN, query);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { titles: string[] } };
    expect(body.data.titles).toEqual(["own-note"]);
  });

  test("an identity switch into another tenant is refused for a token, into its own tenant it passes", async () => {
    const query = `${FEATURE}:query:switch-identity`;

    await expectTenantBound(
      await asToken("/api/query", ADMIN_TOKEN, query, { tenantId: testTenantId(9702) }),
    );
    expect((await asToken("/api/query", ADMIN_TOKEN, query, { tenantId: tenant })).status).toBe(
      200,
    );
    expect(
      (await asCookie("/api/query", cookieAdmin, query, { tenantId: testTenantId(9702) })).status,
    ).toBe(200);
  });

  test("a convention list and update handler with escapeHatch: SystemAdmin token 403, SystemAdmin cookie 200", async () => {
    const created = await stack.http.writeOk(
      `${CONVENTION_FEATURE}:write:gadget:create`,
      { title: "gadget" },
      cookieAdmin,
    );
    const list = `${CONVENTION_FEATURE}:query:gadget:list`;
    const update = `${CONVENTION_FEATURE}:write:gadget:update`;
    const patch = { id: created["id"], version: 1, changes: { title: "renamed" } };

    await expectTenantBound(await asToken("/api/query", SYSADMIN_TOKEN, list));
    await expectTenantBound(await asToken("/api/write", SYSADMIN_TOKEN, update, patch));
    expect((await asCookie("/api/query", cookieSysAdmin, list)).status).toBe(200);
    expect((await asCookie("/api/write", cookieSysAdmin, update, patch)).status).toBe(200);
  });

  test("a hook with an unsafeRaw grant gets no raw access in a token session: token 403 and no row, cookie 200", async () => {
    const create = `${HOOK_FEATURE}:write:hooked:create`;

    await expectTenantBound(await asToken("/api/write", ADMIN_TOKEN, create, { title: "t" }));
    expect(await selectMany(stack.db, hookedTable, {})).toHaveLength(0);

    expect((await asCookie("/api/write", cookieAdmin, create, { title: "c" })).status).toBe(200);
    expect(await selectMany(stack.db, hookedTable, {})).toHaveLength(1);
  });

  test("a list on a global catalog of a system-scope feature is refused for a token, not for a cookie session", async () => {
    await stack.http.writeOk(
      `${CATALOG_FEATURE}:write:catalog:create`,
      { label: "shared" },
      cookieAdmin,
    );
    const qn = `${CATALOG_FEATURE}:query:catalog:list`;
    await expectTenantBound(await asToken("/api/query", ADMIN_TOKEN, qn));
    expect((await asCookie("/api/query", cookieAdmin, qn)).status).toBe(200);
  });
});

describe("a token user dispatched without a request store", () => {
  // No ALS marker exists here, so only the user's own pat can keep the doors shut.
  const tokenAdmin = tokenUsers[ADMIN_TOKEN] as SessionUser;

  test("a system-scope handler is refused", async () => {
    await expect(
      stack.dispatcher.query(`${SYSTEM_FEATURE}:query:ping`, {}, tokenAdmin),
    ).rejects.toBeInstanceOf(AccessDeniedError);
  });

  test("a crossTenantReads grant is not handed out", async () => {
    await expect(
      stack.dispatcher.query(`${FEATURE}:query:granted-count`, {}, tokenAdmin),
    ).rejects.toThrow();
  });

  test("an unsafeRaw grant is not handed out", async () => {
    await expect(
      stack.dispatcher.query(`${FEATURE}:query:raw-sql`, {}, tokenAdmin),
    ).rejects.toThrow();
  });

  test("an identity switch into another tenant is refused", async () => {
    await expect(
      stack.dispatcher.query(
        `${FEATURE}:query:switch-identity`,
        { tenantId: testTenantId(9702) },
        tokenAdmin,
      ),
    ).rejects.toBeInstanceOf(AccessDeniedError);
  });

  test("a cross-tenant projection read is refused", async () => {
    await expect(
      stack.dispatcher.query(`${FEATURE}:query:read-projection-all-tenants`, {}, tokenAdmin),
    ).rejects.toBeInstanceOf(AccessDeniedError);
  });

  test("a hook with an unsafeRaw grant gets no raw access", async () => {
    const result = await stack.dispatcher.write(
      `${HOOK_FEATURE}:write:hooked:create`,
      { title: "x" },
      tokenAdmin,
    );
    expect(result).toMatchObject({ isSuccess: false, error: { code: "access_denied" } });
    expect(await selectMany(stack.db, hookedTable, {})).toHaveLength(0);
  });

  test("the same calls work for a session user", async () => {
    await expect(
      stack.dispatcher.query(`${SYSTEM_FEATURE}:query:ping`, {}, cookieAdmin),
    ).resolves.toBeDefined();
    await expect(
      stack.dispatcher.query(`${FEATURE}:query:granted-count`, {}, cookieAdmin),
    ).resolves.toBeDefined();
  });
});

describe("events carry the write channel, stamped by the framework", () => {
  async function lastNoteMetadata(): Promise<{ channel?: string; patId?: string }> {
    const rows = await selectMany(stack.db, eventsTable, { aggregateType: "note" });
    // No ORDER BY guarantee on a plain select: the highest event id is the latest write.
    const last = rows.reduce<(typeof rows)[number] | undefined>(
      (latest, row) =>
        latest === undefined || BigInt(String(row["id"])) > BigInt(String(latest["id"]))
          ? row
          : latest,
      undefined,
    );
    return (last?.["metadata"] ?? {}) as { channel?: string; patId?: string };
  }

  test("ui session, token write and mcp call record three different channels", async () => {
    await asCookie("/api/write", cookieAdmin, `${FEATURE}:write:add-note`, { title: "ui" });
    expect(await lastNoteMetadata()).toMatchObject({ channel: "ui" });
    expect((await lastNoteMetadata()).patId).toBeUndefined();

    const res = await asToken("/api/write", ADMIN_TOKEN, `${FEATURE}:write:add-note`, {
      title: "api",
    });
    expect(res.status).toBe(200);
    expect(await lastNoteMetadata()).toMatchObject({ channel: "api", patId: ADMIN_TOKEN_ID });

    await runAsAgentToolCallEntry(
      () => stack.dispatcher.write(`${FEATURE}:write:add-note`, { title: "mcp" }, cookieAdmin),
      "mcp",
    );
    expect(await lastNoteMetadata()).toMatchObject({ channel: "mcp" });

    await runAsAgentToolCallEntry(() =>
      stack.dispatcher.write(`${FEATURE}:write:add-note`, { title: "agent" }, cookieAdmin),
    );
    expect(await lastNoteMetadata()).toMatchObject({ channel: "agent" });
  });

  test("a caller-supplied channel or patId in the metadata is overwritten", async () => {
    const { append } = await import("../../event-store/index.ts");
    const stored = await append(stack.db, {
      aggregateId: "00000000-0000-4000-8000-0000000000c1",
      aggregateType: "forged",
      tenantId: tenant,
      expectedVersion: 0,
      type: "forged.created",
      payload: {},
      metadata: { userId: cookieAdmin.id, channel: "mcp", patId: "forged-token" },
    });
    expect(stored.metadata.channel).toBeUndefined();
    expect(stored.metadata.patId).toBeUndefined();

    const res = await asToken("/api/write", ADMIN_TOKEN, `${FEATURE}:write:add-note`, {
      title: "api",
    });
    expect(res.status).toBe(200);
    expect(await lastNoteMetadata()).toMatchObject({ channel: "api", patId: ADMIN_TOKEN_ID });
  });
});
