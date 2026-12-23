// "Projections are rebuildable read-models": replaying the event log must give the live state.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { seedRow, sleep, waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import {
  createTestDb,
  type TestDb,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import type { ProjectionDefinition } from "@cosmicdrift/kumiko-types/projection";
import type { DbConnection, DbTx } from "../../db/connection.ts";
import { integer, table as pgTable, text, uuid } from "../../db/dialect.ts";
import { createEventStoreExecutor } from "../../db/event-store-executor.ts";
import { withEsMaintenance } from "../../db/queries/es-maintenance.ts";
import { fenceLiveTable, swapShadowIntoLive } from "../../db/queries/shadow-swap.ts";
import { asRawClient, insertOne, selectMany } from "../../db/query.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import { createTenantDb, type TenantDb } from "../../db/tenant-db.ts";
import {
  createEntity,
  createRegistry,
  createTextField,
  defineApply,
  defineFeature,
} from "../../engine/index.ts";
import { archiveStream } from "../../event-store/index.ts";
import { type MetricEvent, RecordingMeter } from "../../observability/recording-meter.ts";
import { registerStandardMetrics } from "../../observability/standard-metrics.ts";
import {
  createProjectionStateTable,
  getAllProjectionProgress,
  getProjectionState,
  listProjectionsWithState,
  rebuildProjection,
} from "../../pipeline/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";

// --- Test fixtures ---

const itemEntity = createEntity({
  name: "rebuild-item",
  table: "read_rebuild_items",
  fields: {
    groupId: createTextField({ personal: false, reason: "test_fixture", required: true }),
    name: createTextField({ personal: false, reason: "test_fixture", required: true }),
  },
  softDelete: true,
});
const itemTable = buildEntityTable(itemEntity);

const itemsPerGroupTable = pgTable("read_rebuild_items_per_group", {
  groupId: uuid("group_id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
  itemCount: integer("item_count").notNull().default(0),
});

async function bump(tx: unknown, groupId: string, tenantId: string, delta: number): Promise<void> {
  await asRawClient(tx).unsafe(
    `INSERT INTO "read_rebuild_items_per_group" (group_id, tenant_id, item_count) VALUES ($1::uuid, $2::uuid, $3) ON CONFLICT (group_id) DO UPDATE SET item_count = read_rebuild_items_per_group.item_count + $3`,
    [groupId, tenantId, delta],
  );
}

type ItemCreated = { groupId: string };
type ItemRestoreOrDelete = { previous: { groupId: string } };

const itemsPerGroupProjection: ProjectionDefinition = {
  name: "items-per-group",
  source: "rebuild-item",
  table: itemsPerGroupTable,
  apply: {
    "rebuild-item.created": defineApply<ItemCreated>(async (event, tx) => {
      await bump(tx, event.payload.groupId, event.tenantId, 1);
    }),
    "rebuild-item.deleted": defineApply<ItemRestoreOrDelete>(async (event, tx) => {
      await bump(tx, event.payload.previous.groupId, event.tenantId, -1);
    }),
    "rebuild-item.restored": defineApply<ItemRestoreOrDelete>(async (event, tx) => {
      await bump(tx, event.payload.previous.groupId, event.tenantId, 1);
    }),
  },
};

// Violates the single-table contract: the apply also writes a second table, which
// resolves to the live table during an online rebuild.
const doubleWriterTable = pgTable("read_rebuild_dw_primary", {
  id: uuid("id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
});
const doubleWriterSideTable = pgTable("read_rebuild_dw_side", {
  id: uuid("id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
});

const doubleWriterProjection: ProjectionDefinition = {
  name: "items-double-writer",
  source: "rebuild-item",
  table: doubleWriterTable,
  apply: {
    "rebuild-item.created": defineApply<ItemCreated>(async (event, tx) => {
      await insertOne(tx, doubleWriterTable, { id: crypto.randomUUID(), tenantId: event.tenantId });
      await insertOne(tx, doubleWriterSideTable, {
        id: crypto.randomUUID(),
        tenantId: event.tenantId,
      });
    }),
  },
};

// Two source streams write the same column of the same row.
const itemEntityB = createEntity({
  name: "rebuild-item-b",
  table: "read_rebuild_items_b",
  fields: {
    name: createTextField({ personal: false, reason: "test_fixture", required: true }),
  },
});
const lastWriterTable = pgTable("read_rebuild_last_writer", {
  id: uuid("id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
  value: text("value").notNull(),
});
type LastWriterEvent = { rowId: string; value: string };
async function setLastWriterValue(tx: unknown, event: LastWriterEvent, tenantId: string) {
  await asRawClient(tx).unsafe(
    `INSERT INTO "read_rebuild_last_writer" (id, tenant_id, value) VALUES ($1::uuid, $2::uuid, $3) ON CONFLICT (id) DO UPDATE SET value = $3`,
    [event.rowId, tenantId, event.value],
  );
}
const lastWriterProjection: ProjectionDefinition = {
  name: "last-writer",
  source: ["rebuild-item", "rebuild-item-b"],
  table: lastWriterTable,
  apply: {
    "rebuild-item.created": defineApply<LastWriterEvent>(async (event, tx) => {
      await setLastWriterValue(tx, event.payload, event.tenantId);
    }),
    "rebuild-item-b.created": defineApply<LastWriterEvent>(async (event, tx) => {
      await setLastWriterValue(tx, event.payload, event.tenantId);
    }),
  },
};
const lastWriterFeature = defineFeature("rebuildmulti", (r) => {
  r.entity(itemEntity);
  r.entity(itemEntityB);
  r.projection(lastWriterProjection);
});
const lastWriterRegistry = createRegistry([lastWriterFeature]);

const feature = defineFeature("rebuildtest", (r) => {
  r.entity(itemEntity);
  r.projection(itemsPerGroupProjection);
});

// Separate feature and registry: the projection-listing tests above count the main registry's projections.
const doubleWriterFeature = defineFeature("rebuildguard", (r) => {
  r.projection(doubleWriterProjection);
});
const doubleWriterRegistry = createRegistry([feature, doubleWriterFeature]);

const admin = TestUsers.admin;
let testDb: TestDb;
let tdb: TenantDb;
const registry = createRegistry([feature]);
const qualifiedProjectionName = "rebuildtest:projection:items-per-group";

const executor = createEventStoreExecutor(itemTable, itemEntity, { entityName: "rebuild-item" });

beforeAll(async () => {
  testDb = await createTestDb();
  await unsafeCreateEntityTable(testDb.db, itemEntity, "rebuild-item");
  await createProjectionStateTable(testDb.db);
  await unsafePushTables(testDb.db, {
    rebuildItemsPerGroup: itemsPerGroupTable,
    rebuildDoubleWriter: doubleWriterTable,
    rebuildDoubleWriterSide: doubleWriterSideTable,
    rebuildLastWriter: lastWriterTable,
  });
  tdb = createTenantDb({ db: testDb.db, tenantId: admin.tenantId });
});

afterAll(async () => {
  await testDb.cleanup();
});

beforeEach(async () => {
  await withEsMaintenance(testDb.db, (tx) =>
    asRawClient(tx).unsafe(
      `TRUNCATE kumiko_events, read_rebuild_items, read_rebuild_items_per_group, read_rebuild_dw_primary, read_rebuild_dw_side, read_rebuild_last_writer, kumiko_projections, kumiko_archived_streams RESTART IDENTITY CASCADE`,
    ),
  );
});

const groupId = (suffix: string) => `00000000-0000-4000-8000-${suffix.padStart(12, "0")}`;

// The executor writes events and entity rows but no projection, so only a rebuild can fill it.
async function append(group: string, ...names: string[]): Promise<void> {
  for (const name of names) await executor.create({ groupId: group, name }, admin, tdb);
}

async function getCount(group: string): Promise<number | undefined> {
  const [row] = await selectMany<{ itemCount: number }>(testDb.db, itemsPerGroupTable, {
    groupId: group,
  });
  return row?.itemCount;
}

const seedCount = (group: string, itemCount: number) =>
  seedRow(testDb.db, itemsPerGroupTable, { groupId: group, tenantId: admin.tenantId, itemCount });

const rebuild = (
  options: Partial<Parameters<typeof rebuildProjection>[1]> = {},
  name = qualifiedProjectionName,
) => rebuildProjection(name, { db: testDb.db, registry, ...options });

const stateOf = (name = qualifiedProjectionName) => getProjectionState(testDb.db, name);

const sql = <TRow>(query: string, params?: unknown[]) =>
  asRawClient(testDb.db).unsafe<TRow>(query, params);

const connection = () => testDb.db as DbConnection; // @cast-boundary test-harness

type CreatedApply = NonNullable<ProjectionDefinition["apply"]>[string];

const registryApplying = (featureName: string, onCreated: CreatedApply) =>
  createRegistry([
    defineFeature(featureName, (r) => {
      r.entity(itemEntity);
      r.projection({ ...itemsPerGroupProjection, apply: { "rebuild-item.created": onCreated } });
    }),
  ]);

const throwing = (message: string) => async () => {
  throw new Error(message);
};

function recordingMeter() {
  const events: MetricEvent[] = [];
  const meter = new RecordingMeter((event) => events.push(event));
  registerStandardMetrics(meter);
  const named = (name: string) => events.filter((event) => event.name === name);
  return { meter, named };
}

describe("rebuildProjection — happy path", () => {
  test("replays events and produces correct counter state", async () => {
    const group = groupId("1");
    await append(group, "item1", "item2", "item3");
    expect(await getCount(group)).toBeUndefined();

    const result = await rebuild();

    expect(result).toMatchObject({ projection: qualifiedProjectionName, eventsProcessed: 3 });
    expect(result.lastProcessedEventId).toBeGreaterThan(0n);
    expect(await getCount(group)).toBe(3);
  });

  test("rebuild wipes existing state before replay (no double-count)", async () => {
    const group = groupId("2");
    await append(group, "a", "b");
    await seedCount(group, 999);

    expect((await rebuild()).eventsProcessed).toBe(2);
    // Not 999+2, not 999: the shadow is built empty and swapped over the stale live table.
    expect(await getCount(group)).toBe(2);
  });

  test("handles events across multiple groups and aggregate IDs", async () => {
    const [groupA, groupB] = [groupId("10"), groupId("11")];
    await append(groupA, "a1");
    await append(groupB, "b1");
    await append(groupA, "a2", "a3");
    await append(groupB, "b2");

    expect((await rebuild()).eventsProcessed).toBe(5);
    expect([await getCount(groupA), await getCount(groupB)]).toEqual([3, 2]);
  });

  test("rebuild on empty event log is a no-op with 0 events processed", async () => {
    expect(await rebuild()).toMatchObject({ eventsProcessed: 0, lastProcessedEventId: 0n });
  });

  // Legacy read-side deletes without events: every rebuild would resurrect the row.
  test("archived streams don't replay; stranded aggregate heals via archiveStream", async () => {
    const group = groupId("20");
    const stranded = await executor.create({ groupId: group, name: "stranded" }, admin, tdb);
    if (!stranded.isSuccess) throw new Error("create failed");
    await append(group, "survivor");
    await archiveStream(testDb.db, {
      tenantId: admin.tenantId,
      aggregateId: String(stranded.data.id),
      aggregateType: "rebuild-item",
      archivedBy: "fw832-heal-test",
    });

    expect((await rebuild()).eventsProcessed).toBe(1);
    expect(await getCount(group)).toBe(1);
  });
});

describe("rebuildProjection — single-table guard", () => {
  test("an apply that also writes a second table fails the rebuild and names the table", async () => {
    await append(groupId("30"), "one");
    const liveRow = { id: crypto.randomUUID(), tenantId: admin.tenantId };
    await seedRow(testDb.db, doubleWriterTable, liveRow);

    await expect(
      rebuild({ registry: doubleWriterRegistry }, "rebuildguard:projection:items-double-writer"),
    ).rejects.toThrow(/read_rebuild_dw_side/);

    expect(await selectMany(testDb.db, doubleWriterTable)).toEqual([liveRow]);
    expect(await selectMany(testDb.db, doubleWriterSideTable)).toHaveLength(0);
  });
});

describe("rebuildProjection — state table lifecycle", () => {
  test("writes state row with status=idle + lastRebuildAt after success", async () => {
    await append(groupId("20"), "one");
    expect(await stateOf()).toBeNull();

    await rebuild();

    const state = await stateOf();
    expect(state?.lastProcessedEventId).toBeGreaterThan(0n);
    expect(state).toMatchObject({
      status: "idle",
      lastRebuildAt: expect.anything(),
      lastError: null,
    });
  });

  test("subsequent rebuild overwrites state row (status + timestamp)", async () => {
    const group = groupId("21");
    await append(group, "first");
    await rebuild();
    const first = await stateOf();

    await sleep(20); // makes the timestamp difference visible
    await append(group, "second");
    await rebuild();

    const second = await stateOf();
    if (!first?.lastRebuildAt || !second?.lastRebuildAt) throw new Error("missing lastRebuildAt");
    expect(Temporal.Instant.compare(second.lastRebuildAt, first.lastRebuildAt)).toBeGreaterThan(0);
    expect(second.lastProcessedEventId).toBeGreaterThan(first.lastProcessedEventId);
  });
});

describe("rebuildProjection — error path", () => {
  // The shadow only swaps as the last step: a throw mid-replay must leave the live rows alone.
  test.each<[string, string, string, string[]]>([
    ["apply throw of another projection marks it failed", "brokentest", "boom", ["a", "b"]],
    ["broken rebuild of EXISTING projection", "rebuildtest", "poisoned", ["a", "b", "c"]],
  ])("%s, old rows stay intact", async (_name, featureName, message, names) => {
    const group = groupId("31");
    await append(group, ...names);
    await rebuild();
    expect(await getCount(group)).toBe(names.length);

    const name = `${featureName}:projection:items-per-group`;
    const broken = registryApplying(featureName, throwing(message));
    await expect(rebuild({ registry: broken }, name)).rejects.toThrow(message);

    expect(await getCount(group)).toBe(names.length);
    expect(await stateOf(name)).toMatchObject({
      status: "failed",
      lastError: expect.stringContaining(message),
    });
  });

  test("unknown projection name throws with helpful message", async () => {
    await expect(rebuild({}, "nonexistent")).rejects.toThrow(/not registered/);
  });
});

describe("listProjectionsWithState", () => {
  test("lists every registered projection, implicit entity projections included, with combined state info", async () => {
    const implicitName = "rebuildtest:projection:rebuild-item-entity";
    const listed = async () => {
      const all = await listProjectionsWithState(testDb.db, registry);
      const named = (name: string) => all.find((p) => p.name === name);
      return { names: all.map((p) => p.name).sort(), named };
    };

    const before = await listed();
    expect(before.names).toEqual([qualifiedProjectionName, implicitName].sort());
    expect(before.named(qualifiedProjectionName)).toMatchObject({
      status: "never-rebuilt",
      sources: ["rebuild-item"],
    });
    expect(before.named(implicitName)?.status).toBe("never-rebuilt");

    await append(groupId("40"), "x");
    await rebuild();

    expect((await listed()).named(qualifiedProjectionName)).toMatchObject({
      status: "idle",
      lastRebuildAt: expect.anything(),
    });
  });
});

describe("getAllProjectionProgress", () => {
  const progressOf = async () => {
    const all = await getAllProjectionProgress(testDb.db, registry);
    const own = all.find((p) => p.name === qualifiedProjectionName);
    return [own?.highWaterMark, own?.lastProcessedEventId, own?.lag];
  };

  test("computes lag = highWaterMark - cursor for caught-up projection", async () => {
    expect(await progressOf()).toEqual([0n, 0n, 0n]);

    // Appended but not rebuilt: the "behind" state an ops dashboard sees.
    await append(groupId("60"), "a");
    await append(groupId("61"), "b");
    await append(groupId("62"), "c");
    expect(await progressOf()).toEqual([3n, 0n, 3n]);

    await rebuild();
    expect(await progressOf()).toEqual([3n, 3n, 0n]);
  });
});

describe("rebuildProjection — metrics callback", () => {
  test("invokes onMetrics with the RebuildResult on success", async () => {
    await append(groupId("50"), "a", "b");
    const calls: Awaited<ReturnType<typeof rebuild>>[] = [];

    await rebuild({ onMetrics: (result) => calls.push(result) });

    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ projection: qualifiedProjectionName, eventsProcessed: 2 });
    expect(calls[0]?.durationMs).toBeGreaterThanOrEqual(0);
  });
});

describe("rebuildProjection — meter emission", () => {
  const DURATION = "kumiko_projection_rebuild_duration_seconds";

  test("emits success=true metric + events counter on happy path", async () => {
    await append(groupId("60"), "a", "b", "c");
    const { meter, named } = recordingMeter();

    await rebuild({ meter });

    const [duration] = named(DURATION);
    expect(duration).toMatchObject({
      type: "histogram.observe",
      labels: { projection: qualifiedProjectionName, success: "true" },
    });
    expect(duration?.value).toBeGreaterThanOrEqual(0);
    expect(named("kumiko_projection_rebuild_events_total")[0]).toMatchObject({
      type: "counter.inc",
      value: 3,
      labels: { projection: qualifiedProjectionName },
    });
  });

  test("emits success=false metric when apply throws", async () => {
    await append(groupId("61"), "a");
    const { meter, named } = recordingMeter();
    const broken = registryApplying("failmeter", throwing("metric-failure-probe"));
    const name = "failmeter:projection:items-per-group";

    await expect(rebuild({ registry: broken, meter }, name)).rejects.toThrow(
      "metric-failure-probe",
    );

    expect(named(DURATION)[0]).toMatchObject({ labels: { success: "false", projection: name } });
  });
});

describe("rebuildProjection — cancellation", () => {
  // Pre-aborted: the mid-loop abort would need its own projection and takes the same rollback path.
  test("pre-aborted signal: rebuild throws, shadow rolls back, projection state preserved", async () => {
    const group = groupId("c1");
    await append(group, ...Array.from({ length: 10 }, (_, i) => `cancel-${i}`));
    await rebuild();
    expect(await getCount(group)).toBe(10);

    const controller = new AbortController();
    controller.abort();
    await expect(rebuild({ signal: controller.signal })).rejects.toMatchObject({
      name: "AbortError",
    });

    expect(await getCount(group)).toBe(10);
  });
});

describe("rebuildProjection — online shadow-swap mechanics", () => {
  // A separate projection so the list/progress tests above keep seeing exactly one.
  const swapEntity = createEntity({
    name: "swap-indexed",
    table: "read_swap_indexed",
    fields: { label: createTextField({ personal: false, reason: "test_fixture", required: true }) },
  });
  // Empty apply: a 0-event rebuild still builds the shadow and swaps it in.
  const swapRegistry = createRegistry([
    defineFeature("swaptest", (r) => {
      r.entity(swapEntity);
      r.projection({
        name: "swap-indexed-proj",
        source: "swap-indexed",
        table: buildEntityTable(swapEntity),
        apply: {},
      });
    }),
  ]);
  const createSwapTable = () => unsafeCreateEntityTable(testDb.db, swapEntity, "swap-indexed");
  const rebuildSwap = () =>
    rebuild({ registry: swapRegistry }, "swaptest:projection:swap-indexed-proj");

  test("swap moves the shadow into public with canonical index names", async () => {
    await createSwapTable();
    await rebuildSwap();

    // Migrations DROP/CREATE INDEX by exactly this name, so a rename would break them silently.
    const indexes = await sql<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'read_swap_indexed' ORDER BY indexname`,
    );
    expect(indexes.map((r) => r.indexname)).toContain("read_swap_indexed_tenant_id_idx");

    const leftover = await sql<{ tablename: string }>(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'kumiko_rebuild' AND tablename = 'read_swap_indexed'`,
    );
    expect(leftover).toHaveLength(0);
  });

  test("cleans a stale shadow table left by a crashed rebuild", async () => {
    await createSwapTable();
    await sql(`CREATE SCHEMA IF NOT EXISTS kumiko_rebuild`);
    await sql(`DROP TABLE IF EXISTS kumiko_rebuild.read_swap_indexed`);
    await sql(`CREATE TABLE kumiko_rebuild.read_swap_indexed (stale int)`);

    await rebuildSwap();

    const cols = await sql<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'read_swap_indexed'`,
    );
    const colNames = cols.map((c) => c.column_name);
    expect(colNames).not.toContain("stale");
    expect(colNames).toContain("tenant_id");
  });

  test("live table stays readable + intact during replay (no lock until swap)", async () => {
    const group = groupId("d1");
    await append(group, "a", "b");
    await rebuild();
    expect(await getCount(group)).toBe(2);

    // Reads the live table from a second pooled connection mid-replay: an in-place
    // TRUNCATE would hold ACCESS EXCLUSIVE and deadlock this read.
    let liveDuringReplay: number | undefined = -1;
    const probe = registryApplying(
      "probetest",
      defineApply<ItemCreated>(async (event, tx) => {
        if (liveDuringReplay === -1) liveDuringReplay = await getCount(group);
        await bump(tx, event.payload.groupId, event.tenantId, 1);
      }),
    );

    await rebuild({ registry: probe }, "probetest:projection:items-per-group");

    expect(liveDuringReplay).toBe(2);
    expect(await getCount(group)).toBe(2);
  });

  // The swap replaces the physical table (new OID), the long-lived pool must still resolve it.
  test("warm-pool writes succeed after the swap changes the table OID", async () => {
    const [group, other] = [groupId("e1"), groupId("e2")];
    await append(group, "a");
    await rebuild();
    expect(await getCount(group)).toBe(1);

    await seedCount(other, 5);
    expect(await getCount(other)).toBe(5);

    await append(group, "b");
    await rebuild();
    expect(await getCount(group)).toBe(2);
  });
});

describe("rebuildProjection — live-tail catch-up", () => {
  test("a write committed during the replay window survives the swap (Phase 1 lost it)", async () => {
    const group = groupId("f1");
    await append(group, "a", "b");

    let injected = 0;
    await rebuild({
      // Fires after the unlocked bulk drain and before the fence.
      __test_onBeforeFence: async () => {
        injected++;
        await append(group, "c");
      },
    });

    expect(injected).toBe(1);
    expect(await getCount(group)).toBe(3);
  });

  // bigserial assigns ids pre-commit, so an id BELOW the drained cursor can commit late;
  // the fenced count re-check has to notice and re-replay the full log.
  test("a lower-id write committed late during replay is recovered under the fence", async () => {
    const [groupX, groupY, aggX] = [groupId("201"), groupId("202"), groupId("2a1")];

    // Connection A grabs the LOW id for aggregate X but holds its tx open.
    const xGate = Promise.withResolvers<void>();
    const xInserted = Promise.withResolvers<void>();
    const xDone = connection().begin(async (xtx: DbTx) => {
      await asRawClient(xtx).unsafe(
        `INSERT INTO "kumiko_events"
           (aggregate_id, aggregate_type, tenant_id, version, type, payload, metadata, created_by)
         VALUES ($1::uuid, 'rebuild-item', $2::uuid, 0, 'rebuild-item.created', $3::jsonb, '{}'::jsonb, 'test')`,
        [aggX, admin.tenantId, JSON.stringify({ groupId: groupX })],
      );
      xInserted.resolve();
      await xGate.promise;
    });
    await xInserted.promise;
    await append(groupY, "y");

    const { meter, named } = recordingMeter();
    await rebuild({
      meter,
      __test_onBeforeFence: async () => {
        xGate.resolve();
        await xDone;
      },
    });

    expect([await getCount(groupY), await getCount(groupX)]).toEqual([1, 1]);
    const rereplays = named("kumiko_projection_rebuild_rereplays_total");
    expect(rereplays.map((e) => [e.value, e.labels?.["projection"]])).toEqual([
      [1, qualifiedProjectionName],
    ]);
  });

  // A second shadow build would be a silent perf regression; only a call count can prove it.
  test("a clean rebuild with no concurrency does not trigger the recompute", async () => {
    const group = groupId("203");
    await append(group, "a", "b");

    let shadowBuilds = 0;
    const result = await rebuild({
      __test_onBuildShadowTable: () => {
        shadowBuilds++;
      },
    });

    expect(shadowBuilds).toBe(1);
    expect(result.eventsProcessed).toBe(2);
    expect(await getCount(group)).toBe(2);
  });

  // Under REPEATABLE READ the catch-up loop would be silently inert.
  test("the rebuild tx sees concurrently-committed rows (READ COMMITTED, not a frozen snapshot)", async () => {
    await connection().begin(async (tx: DbTx) => {
      const rowsInTx = async () => {
        const [row] = await asRawClient(tx).unsafe<{ n: number }>(
          `SELECT count(*)::int AS n FROM "read_rebuild_items_per_group"`,
        );
        return row?.n ?? 0;
      };
      const before = await rowsInTx();
      await seedCount(groupId("f2"), 1);
      expect(await rowsInTx()).toBe(before + 1);
    });
  });

  // The partner write and the blocked apply share one tx, so both commit or both roll back
  // however Postgres resolves the dropped-OID write; the outcome is logged for the changeset.
  test("a write blocked through the fence+swap is atomic with its partner write (cutover semantics)", async () => {
    const group = groupId("f3");
    await sql(`CREATE TABLE IF NOT EXISTS "cutover_probe" (id int primary key)`);
    await sql(`DELETE FROM "cutover_probe"`);
    // Pre-built shadow, mirrors what buildShadowTable produces for a real rebuild.
    await sql(`CREATE SCHEMA IF NOT EXISTS kumiko_rebuild`);
    await sql(`DROP TABLE IF EXISTS kumiko_rebuild."read_rebuild_items_per_group"`);
    await sql(
      `CREATE TABLE kumiko_rebuild."read_rebuild_items_per_group" (LIKE public."read_rebuild_items_per_group" INCLUDING ALL)`,
    );

    let bOutcome = "pending";
    let bDone: Promise<void> | null = null;
    await connection().begin(async (atx: DbTx) => {
      await fenceLiveTable(atx, "read_rebuild_items_per_group", 10_000);

      bDone = connection()
        .begin(async (btx: DbTx) => {
          await asRawClient(btx).unsafe(`INSERT INTO "cutover_probe" (id) VALUES (1)`);
          await bump(btx, group, admin.tenantId, 1); // ROW EXCLUSIVE → blocks on the fence
        })
        .then(() => {
          bOutcome = "committed";
        })
        .catch((e: unknown) => {
          bOutcome = `errored: ${e instanceof Error ? e.message : String(e)}`;
        });

      // Not awaiting bDone here: B finishes only once A commits, so that would deadlock.
      await waitFor(async () => {
        const waiting = await sql<unknown>(
          `SELECT 1 FROM pg_locks WHERE locktype = 'relation' AND NOT granted AND relation = 'public."read_rebuild_items_per_group"'::regclass`,
          [],
        );
        return waiting.length > 0;
      });
      await swapShadowIntoLive(atx, "read_rebuild_items_per_group");
    });
    if (bDone !== null) await bDone;

    console.log(`[#363 cutover] blocked writer outcome: ${bOutcome}`);

    const probe = await sql<{ n: number }>(
      `SELECT count(*)::int AS n FROM "cutover_probe" WHERE id = 1`,
    );
    expect((probe[0]?.n ?? 0) > 0).toBe((await getCount(group)) !== undefined);

    await sql(`DROP TABLE IF EXISTS "cutover_probe"`);
  });
});

describe("rebuildProjection — stale-registry column fence", () => {
  // Rolling deploy: a migration added a column, the rebuilding pod still has the old registry.
  test("aborts when the live table has a column the registry meta lacks — data survives", async () => {
    const group = groupId("41");
    await append(group, "item1");
    await rebuild();
    expect(await getCount(group)).toBe(1);

    await sql(`ALTER TABLE "read_rebuild_items_per_group" ADD COLUMN migrated_col text`);
    try {
      await sql(
        `UPDATE "read_rebuild_items_per_group" SET migrated_col = 'must-survive' WHERE group_id = $1::uuid`,
        [group],
      );

      await expect(rebuild()).rejects.toThrow(/live-only: migrated_col/);

      const [row] = await sql<{ migrated_col: string | null }>(
        `SELECT migrated_col FROM "read_rebuild_items_per_group" WHERE group_id = $1::uuid`,
        [group],
      );
      expect(row?.migrated_col).toBe("must-survive");
      expect(await getCount(group)).toBe(1);
      expect(await stateOf()).toMatchObject({
        status: "failed",
        lastError: expect.stringContaining("migrated_col"),
      });
    } finally {
      await sql(`ALTER TABLE "read_rebuild_items_per_group" DROP COLUMN IF EXISTS migrated_col`);
    }

    expect((await rebuild()).eventsProcessed).toBe(1);
    expect(await getCount(group)).toBe(1);
  });
});

describe("rebuildProjection — column drift on a projection without an entity", () => {
  test("two streams that committed against the order of their ids drift, and the cause names the ordering", async () => {
    const rowId = groupId("301");
    const insertEvent = (aggregateType: string, aggregateId: string, value: string) =>
      sql(
        `INSERT INTO "kumiko_events"
           (aggregate_id, aggregate_type, tenant_id, version, type, payload, metadata, created_by)
         VALUES ($1::uuid, $2, $3::uuid, 0, $4, $5::jsonb, '{}'::jsonb, 'test')`,
        [
          aggregateId,
          aggregateType,
          admin.tenantId,
          `${aggregateType}.created`,
          JSON.stringify({ rowId, value }),
        ],
      );
    // Replay ends on B (higher id); live, A committed last so the live row ended on A.
    await insertEvent("rebuild-item", groupId("3a1"), "from-a");
    await insertEvent("rebuild-item-b", groupId("3b1"), "from-b");
    await sql(
      `INSERT INTO "read_rebuild_last_writer" (id, tenant_id, value) VALUES ($1::uuid, $2::uuid, 'from-a')`,
      [rowId, admin.tenantId],
    );

    const result = await rebuild(
      { registry: lastWriterRegistry },
      "rebuildmulti:projection:last-writer",
    );

    expect(result.columnDriftCount).toBe(1);
    expect(result.columnDriftNote).toContain("several source streams");
    const [row] = await selectMany<{ value: string }>(testDb.db, lastWriterTable, { id: rowId });
    expect(row?.value).toBe("from-b");
  });
});
