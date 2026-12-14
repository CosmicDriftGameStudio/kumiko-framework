// A failed projection rebuild after `schema apply` must not be lost:
// the queue persists the affected tables so a later run can rebuild them.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createTestDb,
  type TestDb,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { integer, table as pgTable, text, uuid } from "../../db/dialect.ts";
import { createEventStoreExecutor } from "../../db/event-store-executor.ts";
import { runMigrationsFromDir } from "../../db/migrate-runner.ts";
import { withEsMaintenance } from "../../db/queries/es-maintenance.ts";
import { asRawClient, selectMany } from "../../db/query.ts";
import { writeRebuildMarker } from "../../db/rebuild-marker.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import { createTenantDb, type TenantDb } from "../../db/tenant-db.ts";
import {
  createEntity,
  createRegistry,
  createTextField,
  defineApply,
  defineFeature,
  type ProjectionDefinition,
} from "../../engine/index.ts";
import type { JobRunner } from "../../jobs/job-runner.ts";
import {
  createEventConsumerStateTable,
  createProjectionStateTable,
  getConsumerState,
} from "../../pipeline/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import {
  assertNoOpenPendingRebuilds,
  clearPendingRebuilds,
  enqueueProjectionRebuild,
  listPendingRebuildRows,
  listPendingRebuilds,
  PROJECTION_REBUILD_JOB,
  queueRebuildsFromMarkers,
  rebuildProjectionOrMultiStream,
  runPendingRebuilds,
} from "../pending-rebuilds.ts";

const itemEntity = createEntity({
  name: "pending-item",
  table: "read_pending_items",
  fields: {
    groupId: createTextField({ personal: false, reason: "test_fixture", required: true }),
    name: createTextField({ personal: false, reason: "test_fixture", required: true }),
  },
});
const itemTable = buildEntityTable(itemEntity);

const countsTable = pgTable("read_pending_counts", {
  groupId: uuid("group_id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
  itemCount: integer("item_count").notNull().default(0),
});

const mspItemNamesTable = pgTable("read_pending_msp_names", {
  id: uuid("id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
  name: text("name"),
});

const xtTargetTenant = "00000000-0000-4000-8000-0000000000f0";
const xtNamesTable = pgTable("read_pending_xt_names", {
  id: uuid("id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
});

// Exists in the DB but has no registered projection — models an owning
// feature missing from the composition (distinct from a deliberately DROPped
// table, which is never pushed at all).
const orphanProjectionTable = pgTable("read_orphan_projection", {
  groupId: uuid("group_id").primaryKey(),
});

// Controllable failure simulating a transient rebuild error.
let failApply = false;
let failMspApply = false;
const MSP_PROJECTION_NAME = "pendingtest:projection:pending-item-names";

const countsProjection: ProjectionDefinition = {
  name: "pending-counts",
  source: "pending-item",
  table: countsTable,
  apply: {
    "pending-item.created": defineApply<{ groupId: string }>(async (event, tx) => {
      if (failApply) throw new Error("transient rebuild failure (test)");
      await asRawClient(tx).unsafe(
        `INSERT INTO "read_pending_counts" (group_id, tenant_id, item_count) VALUES ($1::uuid, $2::uuid, 1)
         ON CONFLICT (group_id) DO UPDATE SET item_count = read_pending_counts.item_count + 1`,
        [event.payload.groupId, event.tenantId],
      );
    }),
  },
};

const feature = defineFeature("pendingtest", (r) => {
  r.entity(itemEntity);
  r.projection(countsProjection);
  r.multiStreamProjection({
    name: "pending-item-names",
    table: mspItemNamesTable,
    apply: {
      "pending-item.created": async (event, tx) => {
        if (failMspApply) throw new Error("msp apply failure (test)");
        const payload = event.payload as { name: string };
        await asRawClient(tx).unsafe(
          `INSERT INTO "read_pending_msp_names" (id, tenant_id, name) VALUES ($1::uuid, $2::uuid, $3)
           ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
          [event.aggregateId, event.tenantId, payload.name],
        );
      },
    },
  });
});

const xtFeature = defineFeature("pendingxt", (r) => {
  r.multiStreamProjection({
    name: "pending-xt",
    table: xtNamesTable,
    crossTenant: { targetTenant: xtTargetTenant, reason: "operator figures over every tenant" },
    apply: {
      "pending-item.created": async (event, tx) => {
        await asRawClient(tx).unsafe(
          `INSERT INTO "read_pending_xt_names" (id, tenant_id) VALUES ($1::uuid, $2::uuid) ON CONFLICT (id) DO NOTHING`,
          [event.aggregateId, xtTargetTenant],
        );
      },
    },
  });
});

const admin = TestUsers.admin;
const registry = createRegistry([feature]);
const xtRegistry = createRegistry([feature, xtFeature]);
const executor = createEventStoreExecutor(itemTable, itemEntity, { entityName: "pending-item" });

let testDb: TestDb;
let tdb: TenantDb;
let markerDir: string;

beforeAll(async () => {
  testDb = await createTestDb();
  await unsafeCreateEntityTable(testDb.db, itemEntity, "pending-item");
  await createProjectionStateTable(testDb.db);
  await createEventConsumerStateTable(testDb.db);
  await unsafePushTables(testDb.db, {
    readPendingCounts: countsTable,
    readOrphanProjection: orphanProjectionTable,
    readPendingMspNames: mspItemNamesTable,
    readPendingXtNames: xtNamesTable,
  });
  tdb = createTenantDb({ db: testDb.db, tenantId: admin.tenantId });
  markerDir = mkdtempSync(join(tmpdir(), "pending-rebuilds-"));
});

afterAll(async () => {
  rmSync(markerDir, { recursive: true, force: true });
  await testDb.cleanup();
});

beforeEach(async () => {
  failApply = false;
  failMspApply = false;
  await withEsMaintenance(testDb.db, (tx) =>
    asRawClient(tx).unsafe(
      `TRUNCATE kumiko_events, read_pending_items, read_pending_counts, read_orphan_projection, read_pending_msp_names, read_pending_xt_names, kumiko_projections RESTART IDENTITY CASCADE`,
    ),
  );
  await asRawClient(testDb.db).unsafe(`DROP TABLE IF EXISTS kumiko_pending_rebuilds`);
});

const GROUP = "00000000-0000-4000-8000-000000000001";

async function getCount(): Promise<number | undefined> {
  const [row] = await selectMany<{ itemCount: number }>(testDb.db, countsTable, { groupId: GROUP });
  return row?.itemCount;
}

describe("pending-rebuilds queue", () => {
  test("failed rebuild stays queued — a later run without new migrations catches up", async () => {
    await executor.create({ groupId: GROUP, name: "a" }, admin, tdb);
    await executor.create({ groupId: GROUP, name: "b" }, admin, tdb);

    writeRebuildMarker(markerDir, "0001_add_counts.sql", ["read_pending_counts"]);
    const queued = await queueRebuildsFromMarkers(testDb.db, {
      migrationsDir: markerDir,
      appliedIds: ["0001_add_counts"],
    });
    expect(queued).toEqual(["read_pending_counts"]);

    failApply = true;
    const firstRun = await runPendingRebuilds(testDb.db, registry);
    expect(firstRun.failed).toEqual([
      {
        projection: "pendingtest:projection:pending-counts",
        error: expect.stringContaining("transient rebuild failure"),
      },
    ]);
    // The table remains pending.
    expect(await listPendingRebuilds(testDb.db)).toEqual(["read_pending_counts"]);

    // Re-run WITHOUT new applied migrations (`appliedIds` empty means "everything was
    // already applied") — the queue alone drives the catch-up rebuild.
    failApply = false;
    const secondRun = await runPendingRebuilds(testDb.db, registry);
    expect(secondRun.failed).toEqual([]);
    expect(secondRun.rebuilt).toEqual([
      { projection: "pendingtest:projection:pending-counts", eventsProcessed: 2 },
    ]);
    expect(await listPendingRebuilds(testDb.db)).toEqual([]);
    expect(await getCount()).toBe(2);
  });

  test("a recreate migration is queued with its tracking row: a later failing migration cannot lose the rebuild", async () => {
    await executor.create({ groupId: GROUP, name: "a" }, admin, tdb);
    await executor.create({ groupId: GROUP, name: "b" }, admin, tdb);

    const migrationsDir = mkdtempSync(join(tmpdir(), "pending-rebuilds-migrations-"));
    try {
      writeFileSync(
        join(migrationsDir, "0901_recreate_counts.sql"),
        `DROP TABLE IF EXISTS "read_pending_counts";
CREATE TABLE "read_pending_counts" ("group_id" uuid PRIMARY KEY, "tenant_id" uuid NOT NULL, "item_count" integer NOT NULL DEFAULT 0);`,
      );
      writeRebuildMarker(migrationsDir, "0901_recreate_counts.sql", ["read_pending_counts"]);
      writeFileSync(join(migrationsDir, "0902_fails.sql"), `SELECT 1 / 0;`);

      await expect(runMigrationsFromDir(testDb.db, migrationsDir)).rejects.toThrow();
      expect(await getCount()).toBeUndefined();
      expect(await listPendingRebuilds(testDb.db)).toEqual(["read_pending_counts"]);

      const run = await runPendingRebuilds(testDb.db, registry);
      expect(run.failed).toEqual([]);
      expect(await getCount()).toBe(2);
    } finally {
      rmSync(migrationsDir, { recursive: true, force: true });
      await asRawClient(testDb.db).unsafe(`DELETE FROM "_kumiko_migrations" WHERE id LIKE '090%'`);
    }
  });

  test("a migration without a marker file queues nothing", async () => {
    const migrationsDir = mkdtempSync(join(tmpdir(), "pending-rebuilds-migrations-"));
    try {
      writeFileSync(join(migrationsDir, "0903_noop.sql"), `SELECT 1;`);
      await runMigrationsFromDir(testDb.db, migrationsDir);
      expect(await listPendingRebuilds(testDb.db)).toEqual([]);
    } finally {
      rmSync(migrationsDir, { recursive: true, force: true });
      await asRawClient(testDb.db).unsafe(`DELETE FROM "_kumiko_migrations" WHERE id LIKE '090%'`);
    }
  });

  test("a queued multi-stream projection table is rebuilt through the multi-stream path", async () => {
    await executor.create({ groupId: GROUP, name: "a" }, admin, tdb);
    await executor.create({ groupId: GROUP, name: "b" }, admin, tdb);
    writeRebuildMarker(markerDir, "0003_msp.sql", ["read_pending_msp_names"]);
    await queueRebuildsFromMarkers(testDb.db, {
      migrationsDir: markerDir,
      appliedIds: ["0003_msp"],
    });

    const run = await runPendingRebuilds(testDb.db, registry);

    expect(run.failed).toEqual([]);
    expect(run.rebuilt).toEqual([
      { projection: "pendingtest:projection:pending-item-names", eventsProcessed: 2 },
    ]);
    expect(await listPendingRebuilds(testDb.db)).toEqual([]);
    const rows = await selectMany<{ name: string | null }>(testDb.db, mspItemNamesTable);
    expect(rows.map((r) => r.name).sort()).toEqual(["a", "b"]);
  });

  test("a failing multi-stream rebuild stays queued and leaves the consumer idle with its cursor", async () => {
    await executor.create({ groupId: GROUP, name: "a" }, admin, tdb);
    writeRebuildMarker(markerDir, "0004_msp_ok.sql", ["read_pending_msp_names"]);
    await queueRebuildsFromMarkers(testDb.db, {
      migrationsDir: markerDir,
      appliedIds: ["0004_msp_ok"],
    });
    expect((await runPendingRebuilds(testDb.db, registry)).failed).toEqual([]);
    const cursorBefore = (await getConsumerState(testDb.db, MSP_PROJECTION_NAME))
      ?.lastProcessedEventId;
    expect(cursorBefore).toBeGreaterThan(0n);

    await executor.create({ groupId: GROUP, name: "b" }, admin, tdb);
    writeRebuildMarker(markerDir, "0005_msp_fail.sql", ["read_pending_msp_names"]);
    await queueRebuildsFromMarkers(testDb.db, {
      migrationsDir: markerDir,
      appliedIds: ["0005_msp_fail"],
    });
    failMspApply = true;
    const run = await runPendingRebuilds(testDb.db, registry);

    expect(run.failed).toEqual([
      {
        projection: MSP_PROJECTION_NAME,
        error: expect.stringContaining("msp apply failure"),
      },
    ]);
    expect(await listPendingRebuilds(testDb.db)).toEqual(["read_pending_msp_names"]);
    const consumerAfter = await getConsumerState(testDb.db, MSP_PROJECTION_NAME);
    expect(consumerAfter?.status).toBe("idle");
    expect(consumerAfter?.lastProcessedEventId).toBe(cursorBefore);
  });

  test("a queued rebuild of a crossTenant projection writes the cross-tenant-read audit event", async () => {
    await executor.create({ groupId: GROUP, name: "a" }, admin, tdb);
    writeRebuildMarker(markerDir, "0006_xt.sql", ["read_pending_xt_names"]);
    await queueRebuildsFromMarkers(testDb.db, {
      migrationsDir: markerDir,
      appliedIds: ["0006_xt"],
    });
    const audited: { kind: string; handler: string; reason: string }[] = [];

    const run = await runPendingRebuilds(testDb.db, xtRegistry, {
      escapeHatchAuditSink: async (event) => {
        audited.push(event);
      },
    });

    expect(run.failed).toEqual([]);
    expect(audited).toEqual([
      expect.objectContaining({
        kind: "cross-tenant-read",
        handler: "pendingxt:projection:pending-xt",
        reason: "operator figures over every tenant",
      }),
    ]);
  });

  test("skipApplyErrors on a multi-stream projection is reported as ignored, not dropped silently", async () => {
    await executor.create({ groupId: GROUP, name: "a" }, admin, tdb);
    const warnings: string[] = [];
    const logger = {
      error: () => {},
      warn: (msg: string) => {
        warnings.push(msg);
      },
    };

    const result = await rebuildProjectionOrMultiStream(MSP_PROJECTION_NAME, {
      db: testDb.db,
      registry,
      errorPolicy: { skipApplyErrors: true },
      logger,
    });

    expect(result.eventsProcessed).toBe(1);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain(MSP_PROJECTION_NAME);
    expect(warnings[0]).toContain("skipApplyErrors ignored");

    warnings.length = 0;
    await rebuildProjectionOrMultiStream(MSP_PROJECTION_NAME, { db: testDb.db, registry, logger });
    expect(warnings).toEqual([]);
  });

  test("tables without a registered projection are drained, not stuck forever", async () => {
    writeRebuildMarker(markerDir, "0002_unmapped.sql", ["read_some_plain_table"]);
    await queueRebuildsFromMarkers(testDb.db, {
      migrationsDir: markerDir,
      appliedIds: ["0002_unmapped"],
    });

    const run = await runPendingRebuilds(testDb.db, registry);
    expect(run.unmapped).toEqual(["read_some_plain_table"]);
    expect(run.failed).toEqual([]);
    expect(await listPendingRebuilds(testDb.db)).toEqual([]);
  });

  test("clear is scoped to the snapshot migration_id — a concurrent re-queue survives", async () => {
    // Snapshot read: table queued for migration 0001.
    writeRebuildMarker(markerDir, "0001_counts.sql", ["read_pending_counts"]);
    await queueRebuildsFromMarkers(testDb.db, {
      migrationsDir: markerDir,
      appliedIds: ["0001_counts"],
    });
    const snapshot = await listPendingRebuildRows(testDb.db);
    expect(snapshot).toEqual([{ tableName: "read_pending_counts", migrationId: "0001_counts" }]);

    // A concurrent apply re-queues the SAME table for a NEWER migration between
    // the snapshot read and the clear (upsert bumps migration_id, keeps the slot).
    writeRebuildMarker(markerDir, "0002_counts.sql", ["read_pending_counts"]);
    await queueRebuildsFromMarkers(testDb.db, {
      migrationsDir: markerDir,
      appliedIds: ["0002_counts"],
    });

    // Clearing against the OLD snapshot must NOT drop the freshly re-queued entry.
    await clearPendingRebuilds(testDb.db, snapshot);
    expect(await listPendingRebuilds(testDb.db)).toEqual(["read_pending_counts"]);
    expect(await listPendingRebuildRows(testDb.db)).toEqual([
      { tableName: "read_pending_counts", migrationId: "0002_counts" },
    ]);

    // Clearing against the CURRENT snapshot does drain it.
    await clearPendingRebuilds(testDb.db, await listPendingRebuildRows(testDb.db));
    expect(await listPendingRebuilds(testDb.db)).toEqual([]);
  });

  test("no markers, no queue → noop", async () => {
    const run = await runPendingRebuilds(testDb.db, registry);
    expect(run).toEqual({ rebuilt: [], failed: [], unmapped: [], unresolvedManaged: [] });
  });

  test("boot gate: an open entry for a registry table aborts, one for an unknown table only warns", async () => {
    const warnings: string[] = [];
    const logger = { warn: (message: string) => void warnings.push(message) };
    await assertNoOpenPendingRebuilds(testDb.db, registry, logger);

    writeRebuildMarker(markerDir, "0001_gate_unknown.sql", ["read_orphan_projection"]);
    await queueRebuildsFromMarkers(testDb.db, {
      migrationsDir: markerDir,
      appliedIds: ["0001_gate_unknown"],
    });
    await assertNoOpenPendingRebuilds(testDb.db, registry, logger);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("read_orphan_projection");
    expect(warnings[0]).toContain("0001_gate_unknown");

    writeRebuildMarker(markerDir, "0002_gate_known.sql", ["read_pending_counts"]);
    await queueRebuildsFromMarkers(testDb.db, {
      migrationsDir: markerDir,
      appliedIds: ["0002_gate_known"],
    });
    await expect(assertNoOpenPendingRebuilds(testDb.db, registry, logger)).rejects.toThrow(
      /read_pending_counts/,
    );

    await runPendingRebuilds(testDb.db, registry);
    await assertNoOpenPendingRebuilds(testDb.db, registry, logger);
  });

  // Multiple applied migrations affecting the same table must queue it only ONCE
  // via the internal Set; otherwise one run would rebuild the same projection twice.
  test("two applied migrations touching the same table → deduplicated to one entry", async () => {
    writeRebuildMarker(markerDir, "0006_a.sql", ["read_pending_counts"]);
    writeRebuildMarker(markerDir, "0006_b.sql", ["read_pending_counts"]);
    const queued = await queueRebuildsFromMarkers(testDb.db, {
      migrationsDir: markerDir,
      appliedIds: ["0006_a", "0006_b"],
    });
    expect(queued).toEqual(["read_pending_counts"]);
  });

  // A managed table (markers identify only managed tables) emptied THIS run without
  // a resolving projection means the owning feature is missing from the composition:
  // report it as unresolvedManaged, but remain non-fatal and drain the entry.
  test("managed table emptied THIS run with no resolving projection → unresolvedManaged, still drained", async () => {
    writeRebuildMarker(markerDir, "0003_orphan_managed.sql", ["read_orphan_projection"]);
    const queued = await queueRebuildsFromMarkers(testDb.db, {
      migrationsDir: markerDir,
      appliedIds: ["0003_orphan_managed"],
    });
    expect(queued).toEqual(["read_orphan_projection"]);

    const run = await runPendingRebuilds(testDb.db, registry, { thisRunTables: queued });
    expect(run.unresolvedManaged).toEqual(["read_orphan_projection"]);
    expect(run.unmapped).toEqual([]);
    expect(run.rebuilt).toEqual([]);
    expect(run.failed).toEqual([]);
    // Despite the warning, drain it so the entry is not retried indefinitely.
    expect(await listPendingRebuilds(testDb.db)).toEqual([]);
  });

  // A later migration in the SAME run can deliberately DROP a table it just
  // emptied (e.g. after copying its rows elsewhere, phronexsis 0013/0025) —
  // that's not data loss, so it must drain as unmapped instead of firing
  // unresolvedManaged.
  test("table emptied THIS run then dropped by a later migration → unmapped, not flagged", async () => {
    await asRawClient(testDb.db).unsafe(
      `CREATE TABLE IF NOT EXISTS read_dropped_by_later_migration (group_id uuid PRIMARY KEY)`,
    );
    writeRebuildMarker(markerDir, "0007_dropped.sql", ["read_dropped_by_later_migration"]);
    const queued = await queueRebuildsFromMarkers(testDb.db, {
      migrationsDir: markerDir,
      appliedIds: ["0007_dropped"],
    });
    expect(queued).toEqual(["read_dropped_by_later_migration"]);

    // Migration 0008 in the same run migrates the data elsewhere and drops the table.
    await asRawClient(testDb.db).unsafe(`DROP TABLE read_dropped_by_later_migration`);

    const run = await runPendingRebuilds(testDb.db, registry, { thisRunTables: queued });
    expect(run.unresolvedManaged).toEqual([]);
    expect(run.unmapped).toEqual(["read_dropped_by_later_migration"]);
    expect(await listPendingRebuilds(testDb.db)).toEqual([]);
  });

  // The same unmapped table, but NOT in thisRunTables (pre-existing pending data from
  // an earlier run or possibly an old unmanaged marker), is benign: drain it without
  // flagging unresolvedManaged to avoid a false positive.
  test("pre-existing pending table not in thisRunTables → benign unmapped, not flagged", async () => {
    writeRebuildMarker(markerDir, "0004_legacy.sql", ["read_legacy_table"]);
    await queueRebuildsFromMarkers(testDb.db, {
      migrationsDir: markerDir,
      appliedIds: ["0004_legacy"],
    });

    // Re-run without freshly queued tables (thisRunTables is empty): the queue
    // contains only the pre-existing entry.
    const run = await runPendingRebuilds(testDb.db, registry, { thisRunTables: [] });
    expect(run.unmapped).toEqual(["read_legacy_table"]);
    expect(run.unresolvedManaged).toEqual([]);
    expect(await listPendingRebuilds(testDb.db)).toEqual([]);
  });

  // An unresolved managed entry must not block a resolvable rebuild in the same run.
  test("mixed run: resolvable projection rebuilt while an unresolved managed table is flagged", async () => {
    await executor.create({ groupId: GROUP, name: "a" }, admin, tdb);
    writeRebuildMarker(markerDir, "0005_mixed.sql", [
      "read_pending_counts",
      "read_orphan_projection",
    ]);
    const queued = await queueRebuildsFromMarkers(testDb.db, {
      migrationsDir: markerDir,
      appliedIds: ["0005_mixed"],
    });

    const run = await runPendingRebuilds(testDb.db, registry, { thisRunTables: queued });
    expect(run.rebuilt).toEqual([
      { projection: "pendingtest:projection:pending-counts", eventsProcessed: 1 },
    ]);
    expect(run.unresolvedManaged).toEqual(["read_orphan_projection"]);
    expect(run.failed).toEqual([]);
    expect(await listPendingRebuilds(testDb.db)).toEqual([]);
    expect(await getCount()).toBe(1);
  });
});

// The framework helper rebuilds synchronously inline without the jobs feature
// (no jobRunner), preserving framework-only behavior. The dispatch path with jobs
// is covered in jobs/__tests__/projection-rebuild-job.*.
describe("enqueueProjectionRebuild — inline fallback (no jobs feature)", () => {
  test("without a jobRunner, rebuilds the projection synchronously", async () => {
    await executor.create({ groupId: GROUP, name: "a" }, admin, tdb);
    await executor.create({ groupId: GROUP, name: "b" }, admin, tdb);

    const outcome = await enqueueProjectionRebuild("pendingtest:projection:pending-counts", {
      db: testDb.db,
      registry,
    });

    expect(outcome.mode).toBe("inline");
    if (outcome.mode === "inline") {
      expect(outcome.result.eventsProcessed).toBe(2);
    }
    expect(await getCount()).toBe(2);
  });
});

// jobRunner present but the projection-rebuild job not registered (a
// caller that wired a jobRunner yet forgot to compose createJobsFeature()). The
// getJob-capability guard must still fall to the inline rebuild — NOT dispatch
// onto a runner whose queue has no handler for the job (silent no-op forever).
describe("enqueueProjectionRebuild — inline fallback (jobRunner without the job)", () => {
  test("jobRunner present but job unregistered → inline, dispatch never called", async () => {
    await executor.create({ groupId: GROUP, name: "a" }, admin, tdb);
    await executor.create({ groupId: GROUP, name: "b" }, admin, tdb);
    await executor.create({ groupId: GROUP, name: "c" }, admin, tdb);

    // Sanity: this registry has no projection-rebuild job (no jobs feature).
    expect(registry.getJob(PROJECTION_REBUILD_JOB)).toBeUndefined();

    let dispatchCalls = 0;
    const stubJobRunner: JobRunner = {
      start: async () => {},
      stop: async () => {},
      handleEvent: async () => {},
      handleCatchUpEvent: async () => {},
      dispatch: async () => {
        dispatchCalls++;
        return "should-not-happen";
      },
      attachDispatcher: () => {},
      countPendingJobs: async () => 0,
    };

    const outcome = await enqueueProjectionRebuild("pendingtest:projection:pending-counts", {
      db: testDb.db,
      registry,
      jobRunner: stubJobRunner,
    });

    expect(outcome.mode).toBe("inline");
    if (outcome.mode === "inline") {
      expect(outcome.result.eventsProcessed).toBe(3);
    }
    expect(dispatchCalls).toBe(0); // routed to inline, not to a handler-less queue
    expect(await getCount()).toBe(3);
  });
});
