// `schema apply` rebuilds the projections a freshly applied migration touched —
// the projection-rebuild step the per-app bin/kumiko.ts files duplicate today,
// folded into runSchemaCli behind the optional `features` option.
//
// Honest wiring test: seed one event, apply a migration carrying a hand-written
// .rebuild.json marker, assert the projection was actually replayed (the row
// reconstructed from the event log — not just a log line).

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createTestDb,
  type TestDb,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import type { ProjectionDefinition } from "@cosmicdrift/kumiko-types/projection";
import { integer, table as pgTable, uuid } from "../db/dialect.ts";
import { createEventStoreExecutor } from "../db/event-store-executor.ts";
import { withEsMaintenance } from "../db/queries/es-maintenance.ts";

import { asRawClient, selectMany } from "../db/query.ts";
import { writeRebuildMarker } from "../db/rebuild-marker.ts";
import { buildEntityTable } from "../db/table-builder.ts";
import { createTenantDb, type TenantDb } from "../db/tenant-db.ts";
import { createEntity, createTextField, defineApply, defineFeature } from "../engine/index.ts";

import { createProjectionStateTable } from "../pipeline/index.ts";
import type { SchemaCliOut } from "../schema-cli/shared.ts";
import { runSchemaCli } from "../schema-cli.ts";

import { TestUsers } from "../seeding/seed-users.ts";
import { ensureTemporalPolyfill } from "../time/polyfill.ts";

const itemEntity = createEntity({
  name: "apply-item",
  table: "read_apply_items",
  fields: {
    groupId: createTextField({ personal: false, reason: "test_fixture", required: true }),
    name: createTextField({ personal: false, reason: "test_fixture", required: true }),
  },
  softDelete: true,
});
const itemTable = buildEntityTable(itemEntity);

const COUNTER_TABLE = "read_apply_items_per_group";
const counterTable = pgTable(COUNTER_TABLE, {
  groupId: uuid("group_id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
  itemCount: integer("item_count").notNull().default(0),
});

type ItemCreated = { groupId: string };
const counterProjection: ProjectionDefinition = {
  name: "items-per-group",
  source: "apply-item",
  table: counterTable,
  apply: {
    "apply-item.created": defineApply<ItemCreated>(async (event, tx) => {
      await asRawClient(tx).unsafe(
        `INSERT INTO "${COUNTER_TABLE}" (group_id, tenant_id, item_count) VALUES ($1::uuid, $2::uuid, 1) ON CONFLICT (group_id) DO UPDATE SET item_count = ${COUNTER_TABLE}.item_count + 1`,
        [event.payload.groupId, event.tenantId],
      );
    }),
  },
};

const feature = defineFeature("applyrebuildtest", (r) => {
  r.entity(itemEntity);
  r.projection(counterProjection);
});

const admin = TestUsers.admin;
const executor = createEventStoreExecutor(itemTable, itemEntity, { entityName: "apply-item" });

function captureOut(): { out: SchemaCliOut; log: string[]; err: string[] } {
  const log: string[] = [];
  const err: string[] = [];
  return { out: { log: (l) => log.push(l), err: (l) => err.push(l) }, log, err };
}

// Writes an app workspace with a single trivial migration + an optional
// hand-written rebuild marker, bypassing the generate→managed-diff machinery
// (tested elsewhere) to exercise only the apply→marker→rebuild wiring.
function writeMigration(migrationId: string, rebuildTables: readonly string[] | null): string {
  const appCwd = join(
    tmpdir(),
    `kumiko-apply-rebuild-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  );
  const migrationsDir = join(appCwd, "kumiko/migrations");
  mkdirSync(migrationsDir, { recursive: true });
  writeFileSync(join(migrationsDir, `${migrationId}.sql`), "SELECT 1;\n");
  if (rebuildTables) {
    writeRebuildMarker(migrationsDir, `${migrationId}.sql`, rebuildTables);
  }
  return appCwd;
}

let testDb: TestDb;
let tdb: TenantDb;
let prevDbUrl: string | undefined;

beforeAll(async () => {
  await ensureTemporalPolyfill();
  testDb = await createTestDb();
  await unsafeCreateEntityTable(testDb.db, itemEntity, "apply-item");
  await createProjectionStateTable(testDb.db);
  await unsafePushTables(testDb.db, { applyItemsPerGroup: counterTable });
  tdb = createTenantDb({ db: testDb.db, tenantId: admin.tenantId });
  prevDbUrl = process.env["DATABASE_URL"];
  const baseUrl =
    process.env["TEST_DATABASE_URL"] ??
    process.env["DATABASE_URL"] ??
    "postgresql://kumiko:kumiko@localhost:15432/kumiko_test";
  process.env["DATABASE_URL"] = baseUrl.replace(/\/[^/]+$/, `/${testDb.dbName}`);
});

afterAll(async () => {
  if (prevDbUrl !== undefined) process.env["DATABASE_URL"] = prevDbUrl;
  else delete process.env["DATABASE_URL"];
  await testDb?.cleanup();
});

beforeEach(async () => {
  await withEsMaintenance(testDb.db, (tx) =>
    asRawClient(tx).unsafe(
      `TRUNCATE kumiko_events, read_apply_items, ${COUNTER_TABLE}, kumiko_projections RESTART IDENTITY CASCADE`,
    ),
  );
  // The queue is persistent by design: the "without features" case leaves its entry open, and the
  // next apply with features would drain it. The table only exists after the first apply.
  await asRawClient(testDb.db).unsafe(
    "DO $q$ BEGIN IF to_regclass('public.kumiko_pending_rebuilds') IS NOT NULL THEN DELETE FROM kumiko_pending_rebuilds; END IF; END $q$",
  );
});

async function counterFor(groupId: string): Promise<number | undefined> {
  const [row] = await selectMany<{ itemCount: number }>(testDb.db, counterTable, { groupId });
  return row?.itemCount;
}

describe("runSchemaCli apply — projection rebuild", () => {
  const group = "00000000-0000-4000-8000-0000000000a1";

  test("with features: applied migration's marker triggers a real rebuild", async () => {
    await executor.create({ groupId: group, name: "x" }, admin, tdb);
    // Pipeline not wired on this append → projection is empty until rebuild.
    expect(await counterFor(group)).toBeUndefined();

    const appCwd = writeMigration("0001_touch_counter", [COUNTER_TABLE]);
    const cap = captureOut();
    const code = await runSchemaCli(["apply"], appCwd, cap.out, {
      features: [feature],
      kmsSlots: [],
    });

    expect(code).toBe(0);
    expect(cap.log.join("\n")).toContain("Rebuild 1 Projection");
    expect(cap.log.join("\n")).toContain("(1 events");
    // The row was reconstructed from the seeded event — not a no-op loop.
    expect(await counterFor(group)).toBe(1);
  });

  test("without features: marker present but no rebuild (dev path)", async () => {
    await executor.create({ groupId: group, name: "x" }, admin, tdb);

    const appCwd = writeMigration("0002_touch_counter", [COUNTER_TABLE]);
    const cap = captureOut();
    const code = await runSchemaCli(["apply"], appCwd, cap.out);

    expect(code).toBe(0);
    expect(cap.log.join("\n")).not.toContain("Rebuild");
    // No rebuild ran → projection stays empty.
    expect(await counterFor(group)).toBeUndefined();
  });

  test("with features but no marker: apply succeeds, no rebuild", async () => {
    await executor.create({ groupId: group, name: "x" }, admin, tdb);

    const appCwd = writeMigration("0003_no_marker", null);
    const cap = captureOut();
    const code = await runSchemaCli(["apply"], appCwd, cap.out, {
      features: [feature],
      kmsSlots: [],
    });

    expect(code).toBe(0);
    expect(cap.log.join("\n")).not.toContain("Rebuild");
    expect(await counterFor(group)).toBeUndefined();
  });

  // A marker can target a table with no registered projection: projections.size === 0
  // causes an early return before rebuilding, without throwing and with exit 0.
  // This covers the no-marker and no-features cases separately.
  test("with features: marker for a table with no registered projection → no rebuild, exit 0", async () => {
    await executor.create({ groupId: group, name: "x" }, admin, tdb);

    const appCwd = writeMigration("0004_unknown_table", ["read_nonexistent_table"]);
    const cap = captureOut();
    const code = await runSchemaCli(["apply"], appCwd, cap.out, {
      features: [feature],
      kmsSlots: [],
    });

    expect(code).toBe(0);
    expect(cap.log.join("\n")).not.toContain("Rebuild");
    expect(await counterFor(group)).toBeUndefined();
  });
});
