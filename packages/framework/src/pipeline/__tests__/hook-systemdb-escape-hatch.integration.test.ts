// A hook's own escapeHatch, not the enclosing systemScope() handler's, gates ctx.systemDb.unsafeRaw.

import { describe, expect, test } from "bun:test";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import type { EscapeHatchUseEvent } from "@cosmicdrift/kumiko-types/handlers";
import { defineUnmanagedTable } from "../../db/entity-table-meta.ts";
import { selectMany } from "../../db/query.ts";
import { createTenantDb } from "../../db/tenant-db.ts";
import {
  createEntity,
  createTextField,
  defineEntityCreateHandler,
  defineFeature,
  HookPhases,
} from "../../engine/index.ts";

import { TestUsers, testTenantId } from "../../seeding/seed-users.ts";

const OTHER_TENANT_ID = testTenantId(2);
const HOOK_ESCAPE_HATCH_REASON = "integration test — hook's own cross-tenant audit write";
const NO_HOOK_ESCAPE_HATCH_REASON = "integration test — hook declared no escapeHatch";

const auditTable = defineUnmanagedTable({
  tableName: "store_fw3198_hook_systemdb_audit",
  columns: [
    {
      name: "id",
      pgType: "uuid",
      notNull: true,
      primaryKey: true,
      defaultSql: "gen_random_uuid()",
    },
    { name: "tenant_id", pgType: "uuid", notNull: true },
    { name: "note", pgType: "text", notNull: true },
  ],
});

type ThingMode =
  | "escapeHatch-unsafe-raw"
  | "escapeHatch-ack-unsafe-raw"
  | "no-escapeHatch-unsafe-raw"
  | "no-escapeHatch-ack-unsafe-raw"
  | "no-escapeHatch-ack-crud";

const thingEntity = createEntity({
  name: "thing",
  table: "hooksys3198_things",
  fields: {
    label: createTextField({ required: true, personal: false, reason: "test_fixture" }),
    mode: createTextField({ required: true, personal: false, reason: "test_fixture" }),
  },
  access: { write: { Admin: "all" } },
});

// Feature A: r.systemScope() handler whose postSave fires with ctx.systemDb present —
// mirrors tenant/feature.ts (r.systemScope() + entity + create handler).
const featureA = defineFeature("hooksys3198-a", (r) => {
  r.systemScope();
  r.entity(thingEntity);
  r.writeHandler(defineEntityCreateHandler("thing", thingEntity, { access: { roles: ["Admin"] } }));
});

function modeOf(result: unknown): ThingMode | undefined {
  const saveResult = result as { isNew?: unknown; data?: unknown };
  if (saveResult.isNew !== true) return undefined;
  const data = saveResult.data as { mode?: unknown };
  return typeof data.mode === "string" ? (data.mode as ThingMode) : undefined;
}

function labelOf(result: unknown): string {
  const saveResult = result as { data?: unknown };
  const data = saveResult.data as { label?: unknown };
  return typeof data.label === "string" ? data.label : "";
}

async function insertIntoOtherTenant(
  rawDb: Parameters<typeof createTenantDb>[0]["db"],
  note: string,
): Promise<void> {
  const otherTenantDb = createTenantDb({
    db: rawDb,
    tenantId: OTHER_TENANT_ID,
    mode: "system",
    reason: "test builds the system-mode source of a hook's system db",
  });
  await otherTenantDb.insertOne(auditTable, { note });
}

// Feature B: NOT systemScope, hooks cross-feature onto A's "thing" entity — same
// shape as tier-engine's hook on the "tenant" feature's entity.
const featureB = defineFeature("hooksys3198-b", (r) => {
  r.storeTable(auditTable, {
    reason: "integration test — cross-tenant audit row written from a hook's own escapeHatch",
  });

  r.hook({
    type: "postSave",
    target: { allOf: "thing" },
    handler: async (result, ctx) => {
      const mode = modeOf(result);
      if (mode !== "escapeHatch-unsafe-raw" && mode !== "escapeHatch-ack-unsafe-raw") return;
      if (!ctx.systemDb) return;
      const rawDb =
        mode === "escapeHatch-unsafe-raw"
          ? ctx.systemDb.unsafeRaw(HOOK_ESCAPE_HATCH_REASON)
          : ctx.systemDb.acknowledgeCrossTenant(HOOK_ESCAPE_HATCH_REASON).unsafeRawAllTenants();
      await insertIntoOtherTenant(rawDb, `${mode}:${labelOf(result)}`);
    },
    escapeHatch: { reason: HOOK_ESCAPE_HATCH_REASON, grants: ["unsafeRaw"] },
  });

  r.hook({
    type: "postSave",
    target: { allOf: "thing" },
    handler: async (result, ctx) => {
      const mode = modeOf(result);
      if (!ctx.systemDb) return;
      if (mode === "no-escapeHatch-unsafe-raw") {
        const rawDb = ctx.systemDb.unsafeRaw(NO_HOOK_ESCAPE_HATCH_REASON);
        await insertIntoOtherTenant(rawDb, `${mode}:${labelOf(result)}`);
      } else if (mode === "no-escapeHatch-ack-unsafe-raw") {
        const rawDb = ctx.systemDb
          .acknowledgeCrossTenant(NO_HOOK_ESCAPE_HATCH_REASON)
          .unsafeRawAllTenants();
        await insertIntoOtherTenant(rawDb, `${mode}:${labelOf(result)}`);
      } else if (mode === "no-escapeHatch-ack-crud") {
        const db = ctx.systemDb.acknowledgeCrossTenant(NO_HOOK_ESCAPE_HATCH_REASON);
        await db.insertOne(auditTable, {
          tenantId: OTHER_TENANT_ID,
          note: `${mode}:${labelOf(result)}`,
        });
      }
    },
    phase: HookPhases.inTransaction,
  });
});

function recordingSink(events: EscapeHatchUseEvent[]) {
  return async (event: EscapeHatchUseEvent) => {
    events.push(event);
  };
}

async function auditNotesFor(
  label: string,
): Promise<ReadonlyArray<{ tenantId: string; note: string }>> {
  const rows = await selectMany<{ tenantId: string; note: string }>(stack.db, auditTable, {});
  return rows.filter((r) => r.note.endsWith(`:${label}`));
}

const escapeHatchAuditEvents: EscapeHatchUseEvent[] = [];

const stack = setupTestStackForSuite(() => ({
  features: [featureA, featureB],
  extraContext: { _escapeHatchAuditSink: recordingSink(escapeHatchAuditEvents) },
}));

function thingPayload(mode: ThingMode) {
  return { label: `label-${crypto.randomUUID()}`, mode };
}

async function expectAuditRowInOtherTenant(label: string): Promise<void> {
  const rows = await auditNotesFor(label);
  expect(rows).toHaveLength(1);
  expect(rows[0]?.tenantId).toBe(OTHER_TENANT_ID);
}

const CREATE_THING = "hooksys3198-a:write:thing:create";

describe("a postSave hook's own escapeHatch gates ctx.systemDb.unsafeRaw", () => {
  test("afterCommit, WITH escapeHatch, ctx.systemDb.unsafeRaw: cross-tenant audit row lands, reported as unsafe-raw", async () => {
    escapeHatchAuditEvents.length = 0;
    const payload = thingPayload("escapeHatch-unsafe-raw");
    await stack.http.writeOk(CREATE_THING, payload, TestUsers.admin);

    await expectAuditRowInOtherTenant(payload.label);
    const matches = escapeHatchAuditEvents.filter((e) => e.kind === "unsafe-raw");
    expect(matches).toEqual([
      {
        handler: CREATE_THING,
        kind: "unsafe-raw",
        reason: HOOK_ESCAPE_HATCH_REASON,
        tenantId: TestUsers.admin.tenantId,
        actor: TestUsers.admin.id,
        target: undefined,
      },
    ]);
  });

  test("afterCommit, WITH escapeHatch, ctx.systemDb.acknowledgeCrossTenant(...).unsafeRaw: cross-tenant audit row lands (the reported issue path)", async () => {
    const payload = thingPayload("escapeHatch-ack-unsafe-raw");
    await stack.http.writeOk(CREATE_THING, payload, TestUsers.admin);
    await expectAuditRowInOtherTenant(payload.label);
  });

  test.each<[string, ThingMode]>([
    ["unsafeRaw", "no-escapeHatch-unsafe-raw"],
    ["acknowledgeCrossTenant(...).unsafeRaw", "no-escapeHatch-ack-unsafe-raw"],
  ])(
    "inTransaction, WITHOUT escapeHatch, ctx.systemDb.%s: denied, no audit row",
    async (_, mode) => {
      const payload = thingPayload(mode);
      const err = await stack.http.writeErr(CREATE_THING, payload, TestUsers.admin);
      expect(err.code).toBe("access_denied");
      expect(await auditNotesFor(payload.label)).toHaveLength(0);
    },
  );

  test("inTransaction, WITHOUT escapeHatch, ctx.systemDb.acknowledgeCrossTenant(...) typed CRUD: still works (regression)", async () => {
    const payload = thingPayload("no-escapeHatch-ack-crud");
    await stack.http.writeOk(CREATE_THING, payload, TestUsers.admin);
    await expectAuditRowInOtherTenant(payload.label);
  });
});
