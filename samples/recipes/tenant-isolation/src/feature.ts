import {
  defineUnmanagedTable,
  deleteMany,
  insertOne,
  table as pgTable,
  text,
  uuid,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createTextField,
  defineApply,
  defineFeature,
} from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";

export const noteEntity = createEntity({
  name: "note",
  table: "read_sample_notes",
  fields: {
    title: createTextField({ personal: false, reason: "is_business_data", required: true }),
    content: createTextField({ personal: false, reason: "is_business_data" }),
  },
});

// Not event-sourced: ctx.db.upsert rejects executor-managed tables.
export const preferenceTable = defineUnmanagedTable({
  tableName: "sample_tenant_preferences",
  columns: [
    {
      name: "id",
      pgType: "uuid",
      notNull: true,
      primaryKey: true,
      defaultSql: "gen_random_uuid()",
    },
    { name: "tenant_id", pgType: "uuid", notNull: true },
    { name: "key", pgType: "text", notNull: true },
    { name: "value", pgType: "text", notNull: true },
    { name: "changes", pgType: "integer", notNull: true, defaultSql: "0" },
  ],
  indexes: [
    { name: "sample_tenant_preferences_tenant_key", columns: ["tenant_id", "key"], unique: true },
  ],
});

const adminWrite = { access: { roles: ["Admin"] } } as const;
const openRead = {
  access: {
    openToAll: {
      reason:
        "any signed-in user may list and view notes in their own tenant (tenant " +
        "isolation, not per-user); writes are still gated by adminWrite",
    },
  },
} as const;

export const noteFeature = defineFeature("notes", (r) => {
  r.crud(noteEntity, {
    write: adminWrite,
    read: openRead,
    verbs: { update: false, delete: false, restore: false },
  });

  r.storeTable(preferenceTable, { reason: "settings.tenant_preferences" });

  r.writeHandler({
    name: "preference:set",
    schema: z.object({ key: z.string().min(1), value: z.string() }),
    handler: async (event, ctx) => {
      const row = await ctx.db.upsert<{ value: string; changes: number }>(
        preferenceTable,
        event.payload,
        { conflictTarget: ["tenantId", "key"], increment: { changes: 1 } },
      );
      return { isSuccess: true, data: { value: row?.value, changes: row?.changes } };
    },
    ...adminWrite,
  });
});

// Rows of this table are keyed by the tenant that owns them (`tenantId`) and point at another
// tenant (`dealerTenantId`). The tenant filter does not cover that second column.
export const importedDealersTable = pgTable("read_sample_imported_dealers", {
  id: uuid("id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
  dealerTenantId: text("dealer_tenant_id").notNull(),
});

// An event-sourced entity can declare `tenantRef` instead: its rows live under the operator tenant and
// hold personal data of another tenant's dealer. On destruction the row is forgotten and the record key
// of the personal field is erased, so the event history is unreadable too. The `tenantRef` field is
// `personal: false`; other personal fields must be `personal: { of: "id" }`. Self-, tenant- and
// user-keyed fields, files and an entity blockDelete fail at boot.
export const knownDealerEntity = createEntity({
  name: "known-dealer",
  table: "read_sample_known_dealers",
  tenantRef: "dealerTenantId",
  fields: {
    dealerTenantId: createTextField({
      personal: false,
      reason: "technical_reference",
      required: true,
    }),
    email: createTextField({ personal: { of: "id" }, find: "none" }),
  },
});

const tenantUpdatePayload = z.object({ changes: z.object({ status: z.string().optional() }) });

// A row leaves a read table only through an event: the last destruction stage marks the tenant
// destroyed with a `tenant.updated` event, and this apply deletes the rows about it. A rebuild replays
// the same event, so the row stays gone after it.
export const dealerLinkFeature = defineFeature("dealer-links", (r) => {
  r.entity(knownDealerEntity);
  r.projection({
    name: "imported-dealers",
    source: "tenant",
    table: importedDealersTable,
    apply: {
      "tenant.created": defineApply(async (event, tx, table) => {
        await insertOne(tx, table, {
          id: crypto.randomUUID(),
          tenantId: event.tenantId,
          dealerTenantId: event.aggregateId,
        });
      }),
      "tenant.updated": defineApply(async (event, tx, table) => {
        if (tenantUpdatePayload.parse(event.payload).changes.status !== "destroyed") return;
        await deleteMany(tx, table, { dealerTenantId: event.aggregateId });
      }),
    },
  });
});
