// ctx.dispatch.queryProjection reads a projection by its qualified name. A table with a tenant_id
// column is filtered by tenant; { unsafeAllTenants: true } opts out but needs a grant:
// r.systemScope() or a declared escapeHatch on the handler.

import { beforeEach, describe, expect, test } from "bun:test";
import type { EscapeHatchUseEvent } from "@cosmicdrift/kumiko-types/handlers";
import type { ProjectionTable } from "@cosmicdrift/kumiko-types/projection";
import * as z from "zod";
import { table as pgTable, text, uuid } from "../../db/dialect.ts";
import { defineUnmanagedTable } from "../../db/entity-table-meta.ts";
import { insertOne } from "../../db/query.ts";
import {
  createEntity,
  defineApply,
  defineFeature,
  defineProjectionQueryHandler,
} from "../../engine/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { entityWriter, pipelineStage, plainText } from "./pipeline-stage.ts";

const { admin, otherTenant } = TestUsers;
const BY_TENANT = "qp:projection:by-tenant";
const WITHOUT_TENANT = "qp:projection:without-tenant";
const PLAIN_META = "qp:projection:plain-meta";
const HATCH_REASON = "fw#2913 test — cross-tenant widget sweep";
const OBJECT_FORM_REASON = "object-form unsafeAllTenants test — cross-tenant widget sweep";

const itemEntity = createEntity({
  name: "qp-item",
  table: "read_qp_items",
  fields: { label: plainText },
});
const byTenantTable = pgTable("read_qp_by_tenant", {
  itemId: uuid("item_id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
  label: text("label").notNull(),
});
const withoutTenantTable = pgTable("read_qp_without_tenant", {
  itemId: uuid("item_id").primaryKey(),
  label: text("label").notNull(),
});
// No SchemaTable symbols: reaches the fallback that looks for the tenant column in the meta.
const plainMetaTable = defineUnmanagedTable({
  tableName: "store_qp_plain_meta",
  columns: [
    { name: "item_id", pgType: "uuid", notNull: true, primaryKey: true },
    { name: "tenant_id", pgType: "uuid", notNull: true },
    { name: "label", pgType: "text", notNull: true },
  ],
});

const openAccess = { openToAll: { reason: "test handler callable by any signed-in test user" } };

const feature = defineFeature("qp", (r) => {
  r.entity(itemEntity);
  r.projection({
    name: "by-tenant",
    source: "qp-item",
    table: byTenantTable,
    apply: {
      "qp-item.created": defineApply<{ label: string }>(async (event, tx) => {
        const { aggregateId: itemId, tenantId, payload } = event;
        await insertOne(tx, byTenantTable, { itemId, tenantId, label: payload.label });
      }),
    },
  });
  r.projection({
    name: "without-tenant",
    source: "qp-item",
    table: withoutTenantTable,
    apply: {
      "qp-item.created": defineApply<{ label: string }>(async (event, tx) => {
        const { aggregateId: itemId, payload } = event;
        await insertOne(tx, withoutTenantTable, { itemId, label: payload.label });
      }),
    },
  });
  r.projection({
    name: "plain-meta",
    source: "qp-item",
    // @cast-boundary test-fixture — a plain EntityTableMeta lacks SchemaTable's
    // drizzle symbols; asEntityTableMeta()'s fallback branch reads it directly.
    table: plainMetaTable as unknown as ProjectionTable,
    apply: {
      "qp-item.created": defineApply<{ label: string }>(async (event, tx) => {
        const { aggregateId: itemId, tenantId, payload } = event;
        await insertOne(tx, plainMetaTable, { itemId, tenantId, label: payload.label });
      }),
    },
  });

  r.queryHandler({
    name: "list",
    schema: z.object({ projection: z.string() }),
    handler: async ({ payload }, ctx) => ctx.dispatch.queryProjection(payload.projection),
    access: openAccess,
  });
  r.queryHandler({
    name: "list-flagged",
    schema: z.object({ projection: z.string(), unsafeAllTenants: z.unknown() }),
    handler: async ({ payload }, ctx) =>
      ctx.dispatch.queryProjection(payload.projection, {
        // @cast-boundary test-fixture — deliberately not the literal boolean `true`,
        // proving a truthy-but-not-strictly-true value still tenant-filters.
        unsafeAllTenants: payload.unsafeAllTenants as boolean,
      }),
    access: openAccess,
  });
  r.queryHandler({
    name: "list-granted",
    schema: z.object({}),
    handler: async (_query, ctx) =>
      ctx.dispatch.queryProjection(BY_TENANT, { unsafeAllTenants: true }),
    access: openAccess,
    escapeHatch: { reason: HATCH_REASON, grants: ["systemIdentity"] },
  });
  r.queryHandler(
    defineProjectionQueryHandler("list-object-form", BY_TENANT, {
      access: openAccess,
      unsafeAllTenants: { reason: OBJECT_FORM_REASON },
    }),
  );
});

const systemFeature = defineFeature("qp-system", (r) => {
  r.systemScope();
  r.queryHandler({
    name: "list",
    schema: z.object({}),
    handler: async (_query, ctx) =>
      ctx.dispatch.queryProjection(BY_TENANT, { unsafeAllTenants: true }),
    access: openAccess,
  });
});

const audited: EscapeHatchUseEvent[] = [];
const stage = pipelineStage({
  features: [feature, systemFeature],
  extraTables: [plainMetaTable],
  extraContext: {
    _escapeHatchAuditSink: async (event: EscapeHatchUseEvent) => {
      audited.push(event);
    },
  },
});
const { stack } = stage;
const items = entityWriter(stage, itemEntity);

beforeEach(async () => {
  await items.create({ label: "own" }, admin);
  await items.create({ label: "foreign" }, otherTenant);
  audited.length = 0;
});

type Row = { label: string; tenantId?: string };
const list = async (query: string, payload: object = {}, user = admin) =>
  (await stack.http.queryOk<Row[]>(query, payload, user)).toSorted((a, b) =>
    b.label.localeCompare(a.label),
  );

describe("ctx.dispatch.queryProjection", () => {
  test.each([
    ["a projection table", BY_TENANT],
    ["a plain EntityTableMeta table", PLAIN_META],
  ])("%s with a tenant column answers with the caller's tenant only", async (_name, projection) => {
    for (const [user, label] of [
      [admin, "own"],
      [otherTenant, "foreign"],
    ] as const) {
      const rows = await list("qp:query:list", { projection }, user);
      expect(rows).toEqual([expect.objectContaining({ label })]);
      expect(Object.values(rows[0] ?? {})).toContain(user.tenantId);
    }
  });

  test("a table without a tenant column answers with every row, flag or not", async () => {
    const all = [{ label: "own" }, { label: "foreign" }];
    const projection = WITHOUT_TENANT;
    expect(await list("qp:query:list", { projection })).toMatchObject(all);
    for (const unsafeAllTenants of [false, true]) {
      const rows = await list("qp:query:list-flagged", { projection, unsafeAllTenants });
      expect(rows).toMatchObject(all);
    }
  });

  test("unsafeAllTenants without a grant is denied", async () => {
    const payload = { projection: BY_TENANT, unsafeAllTenants: true };
    expect(await stack.http.queryErr("qp:query:list-flagged", payload, admin)).toMatchObject({
      httpStatus: 403,
      code: "access_denied",
      details: { reason: "unsafe_all_tenants_denied" },
    });
  });

  test("a truthy flag that is not true still filters by tenant", async () => {
    const payload = { projection: BY_TENANT, unsafeAllTenants: "yes" };
    expect(await list("qp:query:list-flagged", payload)).toMatchObject([{ label: "own" }]);
  });

  test("an unknown projection is refused by name", async () => {
    const payload = { projection: "qp:projection:does-not-exist" };
    const error = await stack.http.queryErr("qp:query:list", payload, admin);
    expect(error.httpStatus).toBe(500);
    expect(error.message).toMatch(/projection not registered|does-not-exist/);
  });

  test.each([
    ["an escapeHatch", "qp:query:list-granted", HATCH_REASON],
    ["defineProjectionQueryHandler", "qp:query:list-object-form", OBJECT_FORM_REASON],
    ["r.systemScope()", "qp-system:query:list", 'r.systemScope() feature "qp-system"'],
  ])("%s grants the read across tenants and is audited once", async (_name, handler, reason) => {
    expect(await list(handler)).toMatchObject([{ label: "own" }, { label: "foreign" }]);
    expect(audited.filter(({ kind }) => kind === "unsafe-all-tenants")).toEqual([
      { handler, kind: "unsafe-all-tenants", reason, tenantId: admin.tenantId, actor: admin.id },
    ]);
  });
});
