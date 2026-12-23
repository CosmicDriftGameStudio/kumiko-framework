// ctx.dispatch.queryProjection: read projection tables by qualified name.
// Framework-level read surface so features don't have to import projection
// drizzle-tables directly. Auto-filters by tenant_id when the projection
// table carries that column; { unsafeAllTenants: true } opts out but needs a
// grant — r.systemScope() or a declared escapeHatch on the handler.

import { afterEach, describe, expect, test } from "bun:test";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { resetEventStore } from "@cosmicdrift/kumiko-testing/stack";
import type { EscapeHatchUseEvent } from "@cosmicdrift/kumiko-types/handlers";
import type { ProjectionTable } from "@cosmicdrift/kumiko-types/projection";
import * as z from "zod";
import {
  integer as pgInteger,
  table as pgTable,
  text as pgText,
  uuid as pgUuid,
} from "../../db/dialect.ts";
import { defineUnmanagedTable } from "../../db/entity-table-meta.ts";
import { createEventStoreExecutor } from "../../db/event-store-executor.ts";
import { insertOne } from "../../db/query.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import {
  createEntity,
  createTextField,
  defineFeature,
  defineProjectionQueryHandler,
} from "../../engine/index.ts";

import { TestUsers } from "../../seeding/seed-users.ts";

const widgetEntity = createEntity({
  name: "qp-widget",
  table: "read_qp_widgets",
  fields: { name: createTextField({ personal: false, reason: "test_fixture", required: true }) },
});
const widgetTable = buildEntityTable(widgetEntity);

// Tenant-scoped projection — auto-filter by tenant_id.
const tenantScopedTable = pgTable("read_qp_widget_count_tenant", {
  widgetId: pgUuid("widget_id").primaryKey(),
  tenantId: pgUuid("tenant_id").notNull(),
  label: pgText("label").notNull(),
  count: pgInteger("count").notNull().default(1),
});

// System-scoped projection (no tenant_id column) — every caller sees every row.
const systemScopedTable = pgTable("read_qp_widget_audit", {
  widgetId: pgUuid("widget_id").primaryKey(),
  label: pgText("label").notNull(),
});

// Plain EntityTableMeta table (no SchemaTable symbols) — exercises
// hasTenantColumn's meta-fallback branch instead of the drizzle-symbol path.
const entityMetaWidgetTable = defineUnmanagedTable({
  tableName: "store_qp_widget_meta",
  columns: [
    { name: "widget_id", pgType: "uuid", notNull: true, primaryKey: true },
    { name: "tenant_id", pgType: "uuid", notNull: true },
    { name: "label", pgType: "text", notNull: true },
  ],
});

const UNSAFE_ALL_TENANTS_REASON = "fw#2913 test — cross-tenant widget sweep";
const OBJECT_FORM_REASON = "object-form unsafeAllTenants test — cross-tenant widget sweep";

const openAccess = { openToAll: { reason: "test handler callable by any signed-in test user" } };
const openQuery = { schema: z.object({}), access: openAccess };
const TENANT_COUNT = "qp:projection:widget-count-tenant";

const labelOf = (event: { payload: unknown }) => (event.payload as { name?: string }).name ?? "?";

const qpFeature = defineFeature("qp", (r) => {
  r.entity(widgetEntity);

  r.projection({
    name: "widget-count-tenant",
    source: "qp-widget",
    table: tenantScopedTable,
    apply: {
      "qp-widget.created": async (event, tx) => {
        const { aggregateId: widgetId, tenantId } = event;
        await insertOne(tx, tenantScopedTable, { widgetId, tenantId, label: labelOf(event) });
      },
    },
  });

  r.projection({
    name: "widget-audit",
    source: "qp-widget",
    table: systemScopedTable,
    apply: {
      "qp-widget.created": async (event, tx) => {
        const row = { widgetId: event.aggregateId, label: labelOf(event) };
        await insertOne(tx, systemScopedTable, row);
      },
    },
  });

  r.projection({
    name: "widget-count-entitymeta",
    source: "qp-widget",
    // @cast-boundary test-fixture — a plain EntityTableMeta lacks SchemaTable's
    // drizzle symbols; asEntityTableMeta()'s fallback branch reads it directly.
    table: entityMetaWidgetTable as unknown as ProjectionTable,
    apply: {
      "qp-widget.created": async (event, tx) => {
        const { aggregateId: widgetId, tenantId } = event;
        await insertOne(tx, entityMetaWidgetTable, { widgetId, tenantId, label: labelOf(event) });
      },
    },
  });

  const executor = createEventStoreExecutor(widgetTable, widgetEntity, {
    entityName: "qp-widget",
  });

  r.writeHandler({
    name: "widget:create",
    schema: z.object({ name: z.string() }),
    handler: async (event, ctx) => executor.create(event.payload, event.user, ctx.db),
    access: { roles: ["Admin"] },
  });

  r.queryHandler({
    name: "widget:list-tenant",
    ...openQuery,
    handler: async (_query, ctx) => ctx.dispatch.queryProjection(TENANT_COUNT),
  });

  r.queryHandler({
    name: "widget:list-system",
    schema: z.object({ unsafeAllTenants: z.boolean().optional() }),
    handler: async (query, ctx) =>
      ctx.dispatch.queryProjection("qp:projection:widget-audit", {
        unsafeAllTenants: query.payload.unsafeAllTenants ?? false,
      }),
    access: openAccess,
  });

  r.queryHandler({
    name: "widget:list-ghost",
    ...openQuery,
    handler: async (_query, ctx) => ctx.dispatch.queryProjection("qp:projection:does-not-exist"),
  });

  r.queryHandler({
    name: "widget:list-tenant-escape-hatch",
    ...openQuery,
    handler: async (_query, ctx) =>
      ctx.dispatch.queryProjection(TENANT_COUNT, { unsafeAllTenants: true }),
    escapeHatch: { reason: UNSAFE_ALL_TENANTS_REASON, grants: ["systemIdentity"] },
  });

  r.queryHandler(
    defineProjectionQueryHandler("widget:list-object-form", TENANT_COUNT, {
      access: openAccess,
      unsafeAllTenants: { reason: OBJECT_FORM_REASON },
    }),
  );

  r.queryHandler({
    name: "widget:list-entitymeta",
    ...openQuery,
    handler: async (_query, ctx) =>
      ctx.dispatch.queryProjection("qp:projection:widget-count-entitymeta"),
  });

  r.queryHandler({
    name: "widget:list-tenant-untyped-payload",
    schema: z.object({ unsafeAllTenants: z.unknown() }),
    handler: async (query, ctx) =>
      ctx.dispatch.queryProjection(TENANT_COUNT, {
        // @cast-boundary test-fixture — deliberately not the literal boolean `true`,
        // proving a truthy-but-not-strictly-true value still tenant-filters.
        unsafeAllTenants: query.payload.unsafeAllTenants as boolean,
      }),
    access: openAccess,
  });
});

const qpSystemFeature = defineFeature("qp-system", (r) => {
  r.systemScope();

  r.queryHandler({
    name: "widget:list-tenant-systemscope",
    ...openQuery,
    handler: async (_query, ctx) =>
      ctx.dispatch.queryProjection(TENANT_COUNT, { unsafeAllTenants: true }),
  });
});

const admin = TestUsers.admin;
const otherTenantAdmin = {
  ...admin,
  tenantId: "00000000-0000-4000-8000-0000000000b0" as const,
};

function errorReason(details: unknown): string | undefined {
  if (!details || typeof details !== "object" || !("reason" in details)) return undefined;
  return typeof details.reason === "string" ? details.reason : undefined;
}

const escapeHatchEvents: EscapeHatchUseEvent[] = [];

const stack = setupTestStackForSuite(() => ({
  features: [qpFeature, qpSystemFeature],
  systemHooks: [],
  extraContext: {
    _escapeHatchAuditSink: async (event: EscapeHatchUseEvent) => {
      escapeHatchEvents.push(event);
    },
  },
}));

afterEach(async () => {
  escapeHatchEvents.length = 0;
  await resetEventStore(stack, [
    "read_qp_widgets",
    "read_qp_widget_count_tenant",
    "read_qp_widget_audit",
    "store_qp_widget_meta",
  ]);
});

// One widget in the admin's tenant, one in the other tenant.
async function createInBothTenants(own: string, foreign: string): Promise<void> {
  await stack.http.writeOk("qp:write:widget:create", { name: own }, admin);
  await stack.http.writeOk("qp:write:widget:create", { name: foreign }, otherTenantAdmin);
}

type Row = { label: string; tenantId: string };
const list = (name: string, payload: object = {}, user = admin) =>
  stack.http.queryOk<Row[]>(`qp:query:widget:${name}`, payload, user);
const labels = (rows: Row[]) => rows.map((r) => r.label).sort();
const allTenantsAudit = () => escapeHatchEvents.filter((e) => e.kind === "unsafe-all-tenants");
const auditRecord = (handler: string, reason: string) => ({
  handler,
  kind: "unsafe-all-tenants" as const,
  reason,
  tenantId: admin.tenantId,
  actor: admin.id,
});

describe("ctx.dispatch.queryProjection", () => {
  test("auto-filters by tenant_id on tenant-scoped projection", async () => {
    await createInBothTenants("A-widget", "B-widget");

    const forAdmin = await list("list-tenant");
    expect(forAdmin).toHaveLength(1);
    expect(forAdmin[0]).toMatchObject({ label: "A-widget", tenantId: admin.tenantId });

    expect(labels(await list("list-tenant", {}, otherTenantAdmin))).toEqual(["B-widget"]);
  });

  test("projection without tenant_id column returns all rows", async () => {
    await createInBothTenants("X", "Y");

    expect(labels(await list("list-system"))).toEqual(["X", "Y"]);
  });

  test("unsafeAllTenants=true without a grant is denied — no cross-tenant read", async () => {
    await createInBothTenants("AA", "BB");

    const query = "qp:query:widget:list-tenant-untyped-payload";
    const err = await stack.http.queryErr(query, { unsafeAllTenants: true }, admin);
    expect(err.httpStatus).toBe(403);
    expect(err.code).toBe("access_denied");
    expect(errorReason(err.details)).toBe("unsafe_all_tenants_denied");
  });

  test("unsafeAllTenants=true on a tenant-less projection needs no grant (flag is a no-op)", async () => {
    await createInBothTenants("AA", "BB");

    const rows = await list("list-system", { unsafeAllTenants: true });
    expect(labels(rows)).toEqual(["AA", "BB"]);
  });

  test("unknown projection name throws with a helpful error", async () => {
    const res = await stack.http.query("qp:query:widget:list-ghost", {}, admin);
    expect(res.status).toBe(500);
    const body = (await res.json()) as { error?: { message?: string } };
    expect(body.error?.message).toMatch(/projection not registered|does-not-exist/);
  });

  test("escapeHatch grant lets unsafeAllTenants=true read cross-tenant, reporting exactly one unsafe-all-tenants event", async () => {
    await createInBothTenants("AA", "BB");

    expect(labels(await list("list-tenant-escape-hatch"))).toEqual(["AA", "BB"]);

    const handler = "qp:query:widget:list-tenant-escape-hatch";
    expect(allTenantsAudit()).toEqual([auditRecord(handler, UNSAFE_ALL_TENANTS_REASON)]);
  });

  test("defineProjectionQueryHandler unsafeAllTenants: { reason } grants the read and audits that reason", async () => {
    await createInBothTenants("AA", "BB");

    expect(labels(await list("list-object-form"))).toEqual(["AA", "BB"]);
    expect(allTenantsAudit().map((e) => e.reason)).toEqual([OBJECT_FORM_REASON]);
  });

  test("r.systemScope() grants unsafeAllTenants=true without a declared escapeHatch", async () => {
    await createInBothTenants("CC", "DD");

    const query = "qp-system:query:widget:list-tenant-systemscope";
    expect(labels(await stack.http.queryOk<Row[]>(query, {}, admin))).toEqual(["CC", "DD"]);

    const reason = 'r.systemScope() feature "qp-system"';
    expect(allTenantsAudit()).toEqual([auditRecord(query, reason)]);
  });

  test("a plain EntityTableMeta projection table is tenant-filtered without unsafeAllTenants", async () => {
    await createInBothTenants("EE", "FF");

    expect(labels(await list("list-entitymeta"))).toEqual(["EE"]);
    expect(labels(await list("list-entitymeta", {}, otherTenantAdmin))).toEqual(["FF"]);
  });

  test("a truthy-but-not-true unsafeAllTenants payload still tenant-filters (no bypass, no grant)", async () => {
    await createInBothTenants("GG", "HH");

    const rows = await list("list-tenant-untyped-payload", { unsafeAllTenants: "yes" });
    expect(labels(rows)).toEqual(["GG"]);
  });
});
