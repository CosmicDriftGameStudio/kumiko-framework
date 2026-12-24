// A failed projection rebuild after `schema apply` must not be lost:
// the queue persists the affected tables so a later run can rebuild them.

import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  emptyStackBeforeEachTest,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { unsafePushTables } from "@cosmicdrift/kumiko-testing/stack";
import { integer, table as pgTable, text, uuid } from "../../db/dialect.ts";
import { createEventStoreExecutor } from "../../db/event-store-executor.ts";
import { runMigrationsFromDir } from "../../db/migrate-runner.ts";
import { asRawClient, selectMany } from "../../db/query.ts";
import { writeRebuildMarker } from "../../db/rebuild-marker.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import { createTenantDb } from "../../db/tenant-db.ts";
import {
  createEntity,
  createTextField,
  defineApply,
  defineFeature,
  type ProjectionDefinition,
} from "../../engine/index.ts";
import type { JobRunner } from "../../jobs/job-runner.ts";
import { getConsumerState } from "../../pipeline/index.ts";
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

const GROUP = "00000000-0000-4000-8000-000000000001";
const COUNTS = "pendingtest:projection:pending-counts";
const ITEM_NAMES = "pendingtest:projection:pending-item-names";
const NOTHING_DONE = { rebuilt: [], failed: [], unmapped: [], unresolvedManaged: [] };
const { admin } = TestUsers;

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

const countsProjection: ProjectionDefinition = {
  name: "pending-counts",
  source: "pending-item",
  table: countsTable,
  apply: {
    "pending-item.created": defineApply<{ groupId: string }>(async (event, tx) => {
      if (failApply) throw new Error("transient rebuild failure (test)");
      await asRawClient(tx).unsafe(
        `INSERT INTO "read_pending_counts" (group_id, tenant_id, item_count)
         VALUES ($1::uuid, $2::uuid, 1)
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
          `INSERT INTO "read_pending_msp_names" (id, tenant_id, name)
           VALUES ($1::uuid, $2::uuid, $3)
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
          `INSERT INTO "read_pending_xt_names" (id, tenant_id)
           VALUES ($1::uuid, $2::uuid) ON CONFLICT (id) DO NOTHING`,
          [event.aggregateId, xtTargetTenant],
        );
      },
    },
  });
});

const stack = setupTestStackForSuite(() => ({ features: [feature, xtFeature] }));
emptyStackBeforeEachTest(stack);

let migrationsDir: string;

beforeAll(() => unsafePushTables(stack.db, { readOrphanProjection: orphanProjectionTable }));
beforeEach(async () => {
  failApply = false;
  failMspApply = false;
  migrationsDir = mkdtempSync(join(tmpdir(), "pending-rebuilds-"));
  await asRawClient(stack.db).unsafe(
    `DROP TABLE IF EXISTS "kumiko_pending_rebuilds", "_kumiko_migrations"`,
  );
});
afterEach(() => rmSync(migrationsDir, { recursive: true, force: true }));

/** Only appends events and item rows: past the handlers no projection runs, so counts and names
 *  can come from a rebuild alone. */
async function createItems(...names: string[]): Promise<void> {
  const executor = createEventStoreExecutor(itemTable, itemEntity, { entityName: "pending-item" });
  const db = createTenantDb({ db: stack.db, tenantId: admin.tenantId });
  for (const name of names) await executor.create({ groupId: GROUP, name }, admin, db);
}

/** Queues `tables` the way an applied migration with a rebuild marker does. */
function queue(migrationId: string, ...tables: string[]): Promise<readonly string[]> {
  writeRebuildMarker(migrationsDir, `${migrationId}.sql`, tables);
  return queueRebuildsFromMarkers(stack.db, { migrationsDir, appliedIds: [migrationId] });
}

const run = (options?: Parameters<typeof runPendingRebuilds>[2]) =>
  runPendingRebuilds(stack.db, stack.registry, options);

const pending = () => listPendingRebuilds(stack.db);

async function getCount(): Promise<number | undefined> {
  const [row] = await selectMany<{ itemCount: number }>(stack.db, countsTable, { groupId: GROUP });
  return row?.itemCount;
}

function recordedWarnings() {
  const warnings: string[] = [];
  const logger = { error: () => {}, warn: (message: string) => void warnings.push(message) };
  return { warnings, logger };
}

describe("runPendingRebuilds", () => {
  test("failed rebuild stays queued, a later run without new migrations catches up", async () => {
    await createItems("a", "b");
    expect(await queue("0001_add_counts", "read_pending_counts")).toEqual(["read_pending_counts"]);

    failApply = true;
    const error = expect.stringContaining("transient rebuild failure");
    expect(await run()).toEqual({ ...NOTHING_DONE, failed: [{ projection: COUNTS, error }] });
    expect(await pending()).toEqual(["read_pending_counts"]);

    failApply = false;
    expect(await run()).toEqual({
      ...NOTHING_DONE,
      rebuilt: [{ projection: COUNTS, eventsProcessed: 2 }],
    });
    expect(await pending()).toEqual([]);
    expect(await getCount()).toBe(2);
  });

  test("a queued multi-stream table is rebuilt through the multi-stream path", async () => {
    await createItems("a", "b");
    await queue("0003_msp", "read_pending_msp_names");

    expect(await run()).toEqual({
      ...NOTHING_DONE,
      rebuilt: [{ projection: ITEM_NAMES, eventsProcessed: 2 }],
    });

    expect(await pending()).toEqual([]);
    const rows = await selectMany<{ name: string | null }>(stack.db, mspItemNamesTable);
    expect(rows.map(({ name }) => name).sort()).toEqual(["a", "b"]);
  });

  test("a failing multi-stream rebuild stays queued, consumer idle at its cursor", async () => {
    await createItems("a");
    await queue("0004_msp_ok", "read_pending_msp_names");
    expect((await run()).failed).toEqual([]);
    const cursorBefore = (await getConsumerState(stack.db, ITEM_NAMES))?.lastProcessedEventId;
    expect(cursorBefore).toBeGreaterThan(0n);

    await createItems("b");
    await queue("0005_msp_fail", "read_pending_msp_names");
    failMspApply = true;

    const error = expect.stringContaining("msp apply failure");
    expect(await run()).toEqual({ ...NOTHING_DONE, failed: [{ projection: ITEM_NAMES, error }] });
    expect(await pending()).toEqual(["read_pending_msp_names"]);
    const consumerAfter = await getConsumerState(stack.db, ITEM_NAMES);
    expect(consumerAfter?.status).toBe("idle");
    expect(consumerAfter?.lastProcessedEventId).toBe(cursorBefore);
  });

  test("a queued crossTenant rebuild writes the cross-tenant-read audit event", async () => {
    await createItems("a");
    await queue("0006_xt", "read_pending_xt_names");
    const audited: unknown[] = [];

    const { failed } = await run({
      escapeHatchAuditSink: async (event) => void audited.push(event),
    });

    expect(failed).toEqual([]);
    expect(audited).toEqual([
      expect.objectContaining({
        kind: "cross-tenant-read",
        handler: "pendingxt:projection:pending-xt",
        reason: "operator figures over every tenant",
      }),
    ]);
  });

  test("no markers, no queue → noop", async () => {
    expect(await run()).toEqual(NOTHING_DONE);
  });

  // Tables without a registered projection are drained, or the entry would be retried forever.
  // Only a managed table this very run emptied is reported as unresolved: its owning feature is
  // missing from the composition. An entry of an earlier run may stem from an old unmanaged marker.
  test.each([
    {
      name: "left over, run without a list of its own tables",
      table: "read_some_plain_table",
      options: undefined,
      outcome: { unmapped: ["read_some_plain_table"] },
    },
    {
      name: "left over from an earlier run",
      table: "read_legacy_table",
      options: { thisRunTables: [] },
      outcome: { unmapped: ["read_legacy_table"] },
    },
    {
      name: "emptied by this run",
      table: "read_orphan_projection",
      options: { thisRunTables: ["read_orphan_projection"] },
      outcome: { unresolvedManaged: ["read_orphan_projection"] },
    },
  ])("a table without a projection is drained: $name", async ({ table, options, outcome }) => {
    expect(await queue("0002_no_projection", table)).toEqual([table]);

    expect(await run(options)).toEqual({ ...NOTHING_DONE, ...outcome });

    expect(await pending()).toEqual([]);
  });

  // Emptying a table and dropping it in the same run (e.g. after copying its rows elsewhere,
  // phronexsis 0013/0025) is not data loss.
  test("emptied THIS run, then dropped by a later migration: unmapped, not flagged", async () => {
    const table = "read_dropped_by_later_migration";
    await asRawClient(stack.db).unsafe(`CREATE TABLE "${table}" (group_id uuid PRIMARY KEY)`);
    const thisRunTables = await queue("0007_dropped", table);
    expect(thisRunTables).toEqual([table]);
    await asRawClient(stack.db).unsafe(`DROP TABLE "${table}"`);

    expect(await run({ thisRunTables })).toEqual({ ...NOTHING_DONE, unmapped: [table] });

    expect(await pending()).toEqual([]);
  });

  test("mixed run: projection rebuilt while an unresolved managed table is flagged", async () => {
    await createItems("a");
    const thisRunTables = await queue(
      "0005_mixed",
      "read_pending_counts",
      "read_orphan_projection",
    );

    expect(await run({ thisRunTables })).toEqual({
      ...NOTHING_DONE,
      rebuilt: [{ projection: COUNTS, eventsProcessed: 1 }],
      unresolvedManaged: ["read_orphan_projection"],
    });

    expect(await pending()).toEqual([]);
    expect(await getCount()).toBe(1);
  });
});

describe("the queue", () => {
  test("a recreate is queued with its tracking row: a later failure cannot lose it", async () => {
    await createItems("a", "b");
    writeFileSync(
      join(migrationsDir, "0901_recreate_counts.sql"),
      `DROP TABLE IF EXISTS "read_pending_counts";
CREATE TABLE "read_pending_counts" (
  "group_id" uuid PRIMARY KEY, "tenant_id" uuid NOT NULL,
  "item_count" integer NOT NULL DEFAULT 0);`,
    );
    writeRebuildMarker(migrationsDir, "0901_recreate_counts.sql", ["read_pending_counts"]);
    writeFileSync(join(migrationsDir, "0902_fails.sql"), "SELECT 1 / 0;");

    await expect(runMigrationsFromDir(stack.db, migrationsDir)).rejects.toThrow(/division by zero/);
    expect(await getCount()).toBeUndefined();
    expect(await pending()).toEqual(["read_pending_counts"]);

    expect((await run()).failed).toEqual([]);
    expect(await getCount()).toBe(2);
  });

  test("a migration without a marker file queues nothing", async () => {
    writeFileSync(join(migrationsDir, "0903_noop.sql"), "SELECT 1;");
    await runMigrationsFromDir(stack.db, migrationsDir);
    expect(await pending()).toEqual([]);
  });

  // Queued twice, one run would rebuild the same projection twice.
  test("two applied migrations touching the same table → deduplicated to one entry", async () => {
    for (const file of ["0006_a.sql", "0006_b.sql"]) {
      writeRebuildMarker(migrationsDir, file, ["read_pending_counts"]);
    }
    const appliedIds = ["0006_a", "0006_b"];
    expect(await queueRebuildsFromMarkers(stack.db, { migrationsDir, appliedIds })).toEqual([
      "read_pending_counts",
    ]);
  });

  test("clear is scoped to the snapshot migration_id, a concurrent re-queue survives", async () => {
    const tableName = "read_pending_counts";
    await queue("0001_counts", tableName);
    const snapshot = await listPendingRebuildRows(stack.db);
    expect(snapshot).toEqual([{ tableName, migrationId: "0001_counts" }]);

    // A concurrent apply queues the same table again between the snapshot read and the clear.
    await queue("0002_counts", tableName);
    await clearPendingRebuilds(stack.db, snapshot);

    const requeued = await listPendingRebuildRows(stack.db);
    expect(requeued).toEqual([{ tableName, migrationId: "0002_counts" }]);
    await clearPendingRebuilds(stack.db, requeued);
    expect(await pending()).toEqual([]);
  });

  test("boot gate: open registry table entry aborts, an unknown table only warns", async () => {
    const { warnings, logger } = recordedWarnings();
    const bootGate = () => assertNoOpenPendingRebuilds(stack.db, stack.registry, logger);
    await bootGate();
    expect(warnings).toEqual([]);

    await queue("0001_gate_unknown", "read_orphan_projection");
    await bootGate();
    expect(warnings).toEqual([expect.stringContaining("read_orphan_projection")]);
    expect(warnings[0]).toContain("0001_gate_unknown");

    await queue("0002_gate_known", "read_pending_counts");
    await expect(bootGate()).rejects.toThrow(/read_pending_counts/);

    await run();
    await bootGate();
  });
});

test("skipApplyErrors on a multi-stream projection is reported as ignored", async () => {
  await createItems("a");
  const { warnings, logger } = recordedWarnings();
  const context = { db: stack.db, registry: stack.registry, logger };

  await rebuildProjectionOrMultiStream(ITEM_NAMES, context);
  expect(warnings).toEqual([]);

  const { eventsProcessed } = await rebuildProjectionOrMultiStream(ITEM_NAMES, {
    ...context,
    errorPolicy: { skipApplyErrors: true },
  });
  expect(eventsProcessed).toBe(1);
  expect(warnings).toEqual([expect.stringContaining("skipApplyErrors ignored")]);
  expect(warnings[0]).toContain(ITEM_NAMES);
});

// The dispatch path with the jobs feature is covered in jobs/__tests__/projection-rebuild-job.*.
describe("enqueueProjectionRebuild rebuilds inline", () => {
  const rebuildCounts = (jobRunner?: JobRunner) =>
    enqueueProjectionRebuild(COUNTS, {
      db: stack.db,
      registry: stack.registry,
      ...(jobRunner && { jobRunner }),
    });

  test("without a jobRunner", async () => {
    await createItems("a", "b");

    expect(await rebuildCounts()).toMatchObject({ mode: "inline", result: { eventsProcessed: 2 } });
    expect(await getCount()).toBe(2);
  });

  // Dispatching onto a runner whose queue has no handler for the job would be a silent no-op.
  test("jobRunner without a registered rebuild job: nothing is dispatched", async () => {
    await createItems("a", "b", "c");
    expect(stack.registry.getJob(PROJECTION_REBUILD_JOB)).toBeUndefined();
    let dispatchCalls = 0;

    const outcome = await rebuildCounts({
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
    });

    expect(outcome).toMatchObject({ mode: "inline", result: { eventsProcessed: 3 } });
    expect(dispatchCalls).toBe(0);
    expect(await getCount()).toBe(3);
  });
});
