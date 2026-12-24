// "Projections are rebuildable read models": replaying the event log must give the live state.
// The events are appended past the executor, so only a rebuild can fill a projection here.

import { beforeEach, describe, expect, test } from "bun:test";
import { seedRow, sleep, waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import type { DbTx } from "../../db/connection.ts";
import { integer, table as pgTable, text, uuid } from "../../db/dialect.ts";
import { fenceLiveTable, swapShadowIntoLive } from "../../db/queries/shadow-swap.ts";
import { asRawClient, incrementCounter, insertOne, upsertByPk } from "../../db/query.ts";
import { createEntity, defineApply, defineFeature } from "../../engine/index.ts";
import { archiveStream } from "../../event-store/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { generateId } from "../../utils/index.ts";
import {
  getAllProjectionProgress,
  getProjectionState,
  listProjectionsWithState,
} from "../index.ts";
import type { RebuildResult } from "../projection-rebuild.ts";
import { heldOpen, pipelineStage, plainText } from "./pipeline-stage.ts";

const { tenantId } = TestUsers.admin;
const groupA = generateId();
const groupB = generateId();
const COUNTS = "rebuildtest:projection:items-per-group";
const ITEMS = "rebuildtest:projection:item-entity";
const COUNTS_TABLE = "read_rebuild_items_per_group";
const DURATION_METRIC = "kumiko_projection_rebuild_duration_seconds";

const itemEntity = createEntity({
  name: "item",
  table: "read_rebuild_items",
  fields: { groupId: plainText, name: plainText },
});
const noteEntity = createEntity({
  name: "note",
  table: "read_rebuild_notes",
  fields: { name: plainText },
});
const countsTable = pgTable(COUNTS_TABLE, {
  groupId: uuid("group_id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
  itemCount: integer("item_count").notNull().default(0),
});
const doubleWriterTable = pgTable("read_rebuild_dw_primary", {
  id: uuid("id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
});
const doubleWriterSideTable = pgTable("read_rebuild_dw_side", {
  id: uuid("id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
});
const lastWriterTable = pgTable("read_rebuild_last_writer", {
  id: uuid("id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
  value: text("value").notNull(),
});

const setLastWriter = defineApply<{ rowId: string; value: string }>(async ({ payload }, tx) => {
  await upsertByPk(tx, lastWriterTable, { id: payload.rowId, tenantId, value: payload.value });
});

// Runs before an item is counted; a throw breaks the rebuild.
let beforeCount: () => unknown;
beforeEach(() => {
  beforeCount = () => undefined;
});

const feature = defineFeature("rebuildtest", (r) => {
  r.entity(itemEntity);
  r.entity(noteEntity);
  r.projection({
    name: "items-per-group",
    source: "item",
    table: countsTable,
    apply: {
      "item.created": defineApply<{ groupId: string }>(async (event, tx) => {
        await beforeCount();
        const firstItem = { groupId: event.payload.groupId, tenantId, itemCount: 1 };
        await incrementCounter(tx, countsTable, firstItem, { itemCount: 1 });
      }),
    },
  });
  // Breaks the single-table contract: the second table is the live one during a rebuild.
  r.projection({
    name: "double-writer",
    source: "item",
    table: doubleWriterTable,
    apply: {
      "item.created": async (_event, tx) => {
        await insertOne(tx, doubleWriterTable, { id: generateId(), tenantId });
        await insertOne(tx, doubleWriterSideTable, { id: generateId(), tenantId });
      },
    },
  });
  // Two source streams write the same column of the same row.
  r.projection({
    name: "last-writer",
    source: ["item", "note"],
    table: lastWriterTable,
    apply: { "item.created": setLastWriter, "note.created": setLastWriter },
  });
});

const stage = pipelineStage({
  features: [feature],
  extraTables: [doubleWriterSideTable],
  rowLevelSecurity: "off",
});

async function appendItems(groupId: string, count: number): Promise<void> {
  for (let item = 0; item < count; item++) {
    await stage.append("item.created", { payload: { groupId, name: `item ${item}` } });
  }
}

const counts = async () => {
  const rows = await stage.rows<{ groupId: string; itemCount: number }>(countsTable);
  return Object.fromEntries(rows.map(({ groupId, itemCount }) => [groupId, itemCount]));
};
const seedCount = (groupId: string, itemCount: number) =>
  seedRow(stage.db, countsTable, { groupId, tenantId, itemCount });
const stateOf = () => getProjectionState(stage.db, COUNTS);
const sql = <TRow>(query: string) => asRawClient(stage.db).unsafe<TRow>(query);

describe("replay", () => {
  test("fills an empty projection per group and reports result, state and metrics", async () => {
    await appendItems(groupA, 1);
    await appendItems(groupB, 1);
    await appendItems(groupA, 2);
    await appendItems(groupB, 1);
    expect(await counts()).toEqual({});
    expect(await stateOf()).toBeNull();

    const reported: RebuildResult[] = [];
    let shadowBuilds = 0;
    const result = await stage.rebuild(COUNTS, {
      onMetrics: (metrics) => reported.push(metrics),
      __test_onBuildShadowTable: () => {
        shadowBuilds++;
      },
    });

    expect(result).toMatchObject({ projection: COUNTS, eventsProcessed: 5 });
    expect(result.lastProcessedEventId).toBeGreaterThan(0n);
    expect(result.durationMs).toBeGreaterThanOrEqual(0);
    expect(reported).toEqual([result]);
    // A second build without concurrent writes would be a silent performance regression.
    expect(shadowBuilds).toBe(1);
    expect(await counts()).toEqual({ [groupA]: 3, [groupB]: 2 });

    const state = await stateOf();
    expect(state?.lastRebuildAt).toBeInstanceOf(Temporal.Instant);
    expect(state).toMatchObject({
      status: "idle",
      lastError: null,
      lastProcessedEventId: result.lastProcessedEventId,
    });

    const [duration] = stage.metric(DURATION_METRIC);
    expect(duration?.value).toBeGreaterThanOrEqual(0);
    expect(duration).toMatchObject({
      type: "histogram.observe",
      labels: { projection: COUNTS, success: "true" },
    });
    expect(stage.metric("kumiko_projection_rebuild_events_total")[0]).toMatchObject({
      type: "counter.inc",
      value: 5,
      labels: { projection: COUNTS },
    });
  });

  test("replaces stale rows instead of counting on top of them", async () => {
    await appendItems(groupA, 2);
    await seedCount(groupA, 999);

    expect((await stage.rebuild(COUNTS)).eventsProcessed).toBe(2);
    expect(await counts()).toEqual({ [groupA]: 2 });
  });

  test("an empty event log is a no-op with 0 events processed", async () => {
    expect(await stage.rebuild(COUNTS)).toMatchObject({
      eventsProcessed: 0,
      lastProcessedEventId: 0n,
    });
  });

  // Legacy read-side deletes without events: every rebuild would resurrect the row.
  test("archived streams don't replay", async () => {
    await appendItems(groupA, 1);
    const { aggregateId } = await stage.append("item.created", { payload: { groupId: groupA } });
    await archiveStream(stage.db, {
      tenantId,
      aggregateId,
      aggregateType: "item",
      archivedBy: "fw832-heal-test",
    });

    expect((await stage.rebuild(COUNTS)).eventsProcessed).toBe(1);
    expect(await counts()).toEqual({ [groupA]: 1 });
  });

  test("a later rebuild moves timestamp and cursor on", async () => {
    await appendItems(groupA, 1);
    await stage.rebuild(COUNTS);
    const first = await stateOf();

    await sleep(20); // makes the timestamp difference visible
    await appendItems(groupA, 1);
    await stage.rebuild(COUNTS);

    const second = await stateOf();
    if (!first?.lastRebuildAt || !second?.lastRebuildAt) throw new Error("missing lastRebuildAt");
    expect(Temporal.Instant.compare(second.lastRebuildAt, first.lastRebuildAt)).toBeGreaterThan(0);
    expect(second.lastProcessedEventId).toBeGreaterThan(first.lastProcessedEventId);
  });

  test("two streams committed against the order of their ids drift, the note says so", async () => {
    const rowId = generateId();
    // Replay ends on the note (higher id); live, the item committed last.
    await stage.append("item.created", { payload: { rowId, value: "from-item" } });
    await stage.append("note.created", { payload: { rowId, value: "from-note" } });
    await seedRow(stage.db, lastWriterTable, { id: rowId, tenantId, value: "from-item" });

    expect(await stage.rebuild("rebuildtest:projection:last-writer")).toMatchObject({
      columnDriftCount: 1,
      columnDriftNote: expect.stringContaining("several source streams"),
    });
    expect(await stage.rows(lastWriterTable)).toEqual([
      { id: rowId, tenantId, value: "from-note" },
    ]);
  });
});

describe("a failing rebuild leaves the live rows alone", () => {
  test.each([
    ["never rebuilt before", 0, undefined],
    ["rebuilt before", 1, "idle"],
  ])("a throwing apply marks a projection %s as failed", async (_name, rebuilds, status) => {
    await appendItems(groupA, 3);
    await seedCount(groupA, 3);
    for (let run = 0; run < rebuilds; run++) await stage.rebuild(COUNTS);
    expect((await stateOf())?.status).toBe(status);

    beforeCount = () => {
      throw new Error("poisoned");
    };
    await expect(stage.rebuild(COUNTS)).rejects.toThrow("poisoned");

    expect(await counts()).toEqual({ [groupA]: 3 });
    expect(await stateOf()).toMatchObject({
      status: "failed",
      lastError: expect.stringContaining("poisoned"),
    });
    expect(stage.metric(DURATION_METRIC).at(-1)).toMatchObject({
      labels: { success: "false", projection: COUNTS },
    });
  });

  test("an apply that also writes a second table fails and names that table", async () => {
    await appendItems(groupA, 1);
    const liveRow = { id: generateId(), tenantId };
    await seedRow(stage.db, doubleWriterTable, liveRow);

    const rebuild = stage.rebuild("rebuildtest:projection:double-writer");
    await expect(rebuild).rejects.toThrow(/read_rebuild_dw_side/);
    expect(await stage.rows(doubleWriterTable)).toEqual([liveRow]);
    expect(await stage.rows(doubleWriterSideTable)).toEqual([]);
  });

  test("an unknown projection name is refused", async () => {
    await expect(stage.rebuild("nonexistent")).rejects.toThrow(/not registered/);
  });

  // Aborting mid-loop takes the same rollback path.
  test("a pre-aborted signal throws an AbortError", async () => {
    await appendItems(groupA, 10);
    await stage.rebuild(COUNTS);

    const rebuild = stage.rebuild(COUNTS, { signal: AbortSignal.abort() });
    await expect(rebuild).rejects.toMatchObject({ name: "AbortError" });
    expect(await counts()).toEqual({ [groupA]: 10 });
  });

  // Rolling deploy: a migration added a column, the rebuilding pod still has the old registry.
  test("a live column unknown to the registry stops the rebuild, its data survives", async () => {
    await appendItems(groupA, 1);
    await stage.rebuild(COUNTS);
    const backfilled = "migrated_col text DEFAULT 'must-survive'";
    await sql(`ALTER TABLE "${COUNTS_TABLE}" ADD COLUMN ${backfilled}`);
    try {
      await expect(stage.rebuild(COUNTS)).rejects.toThrow(/live-only: migrated_col/);

      const query = `SELECT group_id, item_count, migrated_col FROM "${COUNTS_TABLE}"`;
      expect([...(await sql(query))]).toEqual([
        { group_id: groupA, item_count: 1, migrated_col: "must-survive" },
      ]);
      expect(await stateOf()).toMatchObject({
        status: "failed",
        lastError: expect.stringContaining("migrated_col"),
      });
    } finally {
      await sql(`ALTER TABLE "${COUNTS_TABLE}" DROP COLUMN IF EXISTS migrated_col`);
    }

    expect((await stage.rebuild(COUNTS)).eventsProcessed).toBe(1);
    expect(await counts()).toEqual({ [groupA]: 1 });
  });
});

describe("what operators see", () => {
  test("every registered projection is listed with its state, implicit ones included", async () => {
    const listed = async () => {
      const all = await listProjectionsWithState(stage.db, stage.stack.registry);
      return new Map(all.map((projection) => [projection.name, projection]));
    };
    const before = await listed();
    expect([...before.keys()].toSorted()).toEqual([
      "rebuildtest:projection:double-writer",
      ITEMS,
      COUNTS,
      "rebuildtest:projection:last-writer",
      "rebuildtest:projection:note-entity",
      "stage:projection:widget-entity",
    ]);
    expect(before.get(COUNTS)).toMatchObject({ status: "never-rebuilt", sources: ["item"] });
    expect(before.get(ITEMS)?.status).toBe("never-rebuilt");

    await appendItems(groupA, 1);
    await stage.rebuild(COUNTS);
    const after = (await listed()).get(COUNTS);
    expect(after?.status).toBe("idle");
    expect(after?.lastRebuildAt).toBeTruthy();
  });

  test("the lag is the high water mark minus the cursor", async () => {
    const progress = async () => {
      const all = await getAllProjectionProgress(stage.db, stage.stack.registry);
      const own = all.find(({ name }) => name === COUNTS);
      return [own?.highWaterMark, own?.lastProcessedEventId, own?.lag];
    };
    expect(await progress()).toStrictEqual([0n, 0n, 0n]);
    await appendItems(groupA, 3);
    expect(await progress()).toStrictEqual([3n, 0n, 3n]);
    await stage.rebuild(COUNTS);
    expect(await progress()).toStrictEqual([3n, 3n, 0n]);
  });
});

describe("shadow swap", () => {
  test("a stale shadow of a crashed rebuild is replaced, index names stay canonical", async () => {
    await sql(`CREATE SCHEMA IF NOT EXISTS kumiko_rebuild`);
    await sql(`CREATE TABLE kumiko_rebuild.read_rebuild_items (stale int)`);

    await stage.rebuild(ITEMS);

    const namesOf = async (query: string) =>
      (await sql<{ name: string }>(query)).map(({ name }) => name);
    const columns = await namesOf(
      `SELECT column_name AS name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'read_rebuild_items'`,
    );
    expect(columns).not.toContain("stale");
    expect(columns).toContain("tenant_id");
    // Migrations DROP/CREATE INDEX by exactly this name, so a rename would break them silently.
    const indexes = await namesOf(
      `SELECT indexname AS name FROM pg_indexes
       WHERE schemaname = 'public' AND tablename = 'read_rebuild_items'`,
    );
    expect(indexes).toContain("read_rebuild_items_tenant_id_idx");
    const leftovers = await namesOf(
      `SELECT tablename AS name FROM pg_tables
       WHERE schemaname = 'kumiko_rebuild' AND tablename = 'read_rebuild_items'`,
    );
    expect(leftovers).toEqual([]);
  });

  test("the live table stays readable and intact during the replay", async () => {
    await appendItems(groupA, 2);
    await stage.rebuild(COUNTS);

    // From a second pooled connection: an in-place TRUNCATE would deadlock this read.
    const duringReplay: unknown[] = [];
    beforeCount = async () => duringReplay.push(await counts());
    await stage.rebuild(COUNTS);

    expect(duringReplay).toEqual([{ [groupA]: 2 }, { [groupA]: 2 }]);
    expect(await counts()).toEqual({ [groupA]: 2 });
  });

  // The swap replaces the physical table (new OID), the long-lived pool must still resolve it.
  test("a warm pool keeps writing after the swap", async () => {
    await appendItems(groupA, 1);
    await stage.rebuild(COUNTS);
    await seedCount(groupB, 5);
    expect(await counts()).toEqual({ [groupA]: 1, [groupB]: 5 });

    await appendItems(groupA, 1);
    await stage.rebuild(COUNTS);
    expect(await counts()).toEqual({ [groupA]: 2 });
  });

  // The partner write and the blocked apply share one tx, so both commit or both roll back
  // however Postgres resolves the write to the dropped OID.
  test("a write blocked through fence and swap is atomic with its partner write", async () => {
    await sql(`CREATE SCHEMA IF NOT EXISTS kumiko_rebuild`);
    await sql(
      `CREATE TABLE kumiko_rebuild."${COUNTS_TABLE}" (LIKE public."${COUNTS_TABLE}" INCLUDING ALL)`,
    );
    const blockedWrites: Promise<unknown>[] = [];
    await stage.db.begin(async (tx: DbTx) => {
      await fenceLiveTable(tx, COUNTS_TABLE, 10_000);
      const blockedWrite = stage.db.begin(async (writer: DbTx) => {
        await seedRow(writer, doubleWriterSideTable, { id: generateId(), tenantId });
        await seedRow(writer, countsTable, { groupId: groupA, tenantId, itemCount: 1 });
      });
      // Settled only after this transaction commits, so awaiting it here would deadlock.
      blockedWrites.push(Promise.allSettled([blockedWrite]));
      await waitFor(async () => {
        const waiting = await sql(
          `SELECT 1 FROM pg_locks WHERE locktype = 'relation' AND NOT granted
             AND relation = 'public."${COUNTS_TABLE}"'::regclass`,
        );
        return waiting.length > 0;
      });
      await swapShadowIntoLive(tx, COUNTS_TABLE);
    });
    await Promise.all(blockedWrites);

    const partnerRows = await stage.rows(doubleWriterSideTable);
    expect(partnerRows.length > 0).toBe(groupA in (await counts()));
  });
});

describe("writes during a rebuild", () => {
  test("one committed in the replay window survives the swap", async () => {
    await appendItems(groupA, 2);
    let injected = 0;
    await stage.rebuild(COUNTS, {
      // Fires after the unlocked bulk drain and before the fence.
      __test_onBeforeFence: async () => {
        injected++;
        await appendItems(groupA, 1);
      },
    });
    expect(injected).toBe(1);
    expect(await counts()).toEqual({ [groupA]: 3 });
  });

  // Ids are assigned before the commit, so an id BELOW the drained cursor can commit late;
  // the fenced count re-check has to notice and replay the full log again.
  test("one with a lower id committed late is recovered under the fence", async () => {
    await using lateWrite = await heldOpen(stage.db, (tx) =>
      stage.append("item.created", { db: tx, payload: { groupId: groupA } }),
    );
    await appendItems(groupB, 1);

    await stage.rebuild(COUNTS, { __test_onBeforeFence: lateWrite.commit });

    expect(await counts()).toEqual({ [groupA]: 1, [groupB]: 1 });
    const rereplays = stage.metric("kumiko_projection_rebuild_rereplays_total");
    expect(rereplays.map(({ value, labels }) => [value, labels?.["projection"]])).toEqual([
      [1, COUNTS],
    ]);
  });

  // Under REPEATABLE READ the catch-up loop would be silently inert.
  test("a transaction sees rows committed after its start", async () => {
    await stage.db.begin(async (tx: DbTx) => {
      const query = `SELECT group_id FROM "${COUNTS_TABLE}"`;
      const rowsInTx = async () => (await asRawClient(tx).unsafe(query)).length;
      expect(await rowsInTx()).toBe(0);
      await seedCount(groupB, 1);
      expect(await rowsInTx()).toBe(1);
    });
  });
});
