import { describe, expect, test } from "bun:test";
import { sleep } from "@cosmicdrift/kumiko-testing/helpers";

import type { SnapshotReducer } from "@cosmicdrift/kumiko-types/snapshot-types";
import { ensureSnapshotTenantPrimaryKey } from "../../db/queries/event-store.ts";
import { transaction } from "../../db/query.ts";
import { createTenantDb } from "../../db/tenant-db.ts";
import type { TenantId } from "../../engine/types/index.ts";
import { generateId as uuid } from "../../utils/index.ts";
import {
  loadAggregateAsOf,
  loadAggregateTypeAsOf,
  loadEventsAfterVersion,
  loadEventsOfAggregatesByType,
} from "../event-store.ts";
import {
  archiveStream,
  getStreamVersion,
  type StoredEvent,
  streamAllEventsByType,
  VersionConflictError,
} from "../index.ts";
import { loadAggregateWithSnapshot, loadLatestSnapshot, saveSnapshot } from "../snapshot.ts";
import { deleteSnapshotsOfAggregate } from "../subject-snapshot-cleanup.ts";
import { caught, eventStoreStage, tenantA, tenantB, userA } from "./event-store-stage.ts";

const stage = eventStoreStage();
const { add, addAll, load, sql } = stage;

const archive = (aggregateId: string, aggregateType: string) =>
  archiveStream(stage.db, { tenantId: tenantA, aggregateId, aggregateType, archivedBy: userA });

describe("loadAggregate aggregateType filter", () => {
  const cart = { aggregateType: "cart" };
  const reservation = { aggregateType: "reservation" };

  const typesOf = async (aggregateId: string, options?: Parameters<typeof load>[2]) =>
    (await load(aggregateId, tenantA, options)).map((e) => e.type);

  async function cartThenReservation(...more: string[]): Promise<string> {
    const aggregateId = uuid();
    await addAll(aggregateId, ["cart.created", "reservation.created", ...more]);
    return aggregateId;
  }

  test("without aggregateType, both types on one aggregateId are returned", async () => {
    const aggregateId = await cartThenReservation();
    expect(await typesOf(aggregateId)).toEqual(["cart.created", "reservation.created"]);
  });

  test("with aggregateType, a foreign-type event on the same aggregateId is excluded", async () => {
    const aggregateId = await cartThenReservation("cart.itemAdded");
    expect(await typesOf(aggregateId, cart)).toEqual(["cart.created", "cart.itemAdded"]);
    expect(await typesOf(aggregateId, reservation)).toEqual(["reservation.created"]);
  });

  test("aggregateType filter does not weaken tenant isolation", async () => {
    const aggregateId = uuid();
    await add(aggregateId, 0, "cart.created");
    expect(await load(aggregateId, tenantB, cart)).toHaveLength(0);
    expect(await load(aggregateId, tenantA, cart)).toHaveLength(1);
  });

  test("includeArchived with aggregateType returns only that type's archived events", async () => {
    const aggregateId = await cartThenReservation();
    await archive(aggregateId, "cart");
    expect(await typesOf(aggregateId, cart)).toEqual([]);
    expect(await typesOf(aggregateId, { includeArchived: true, ...cart })).toEqual([
      "cart.created",
    ]);
  });

  test("an empty aggregateType is rejected instead of loading the unfiltered stream", async () => {
    await expect(load(uuid(), tenantA, { aggregateType: "" })).rejects.toThrow(/non-empty/);
  });

  test("an unknown aggregateType yields an empty array, not the full stream", async () => {
    const aggregateId = await cartThenReservation();
    expect(await typesOf(aggregateId, { aggregateType: "does-not-exist" })).toEqual([]);
  });

  test("a create-append conflicts although the filtered stream looks empty", async () => {
    const aggregateId = uuid();
    await add(aggregateId, 0, "cart.created");
    expect(await load(aggregateId, tenantA, reservation)).toHaveLength(0);
    expect(await getStreamVersion(stage.db, aggregateId, tenantA)).toBe(1);
    await expect(add(aggregateId, 0, "reservation.created")).rejects.toThrow(VersionConflictError);
  });
});

describe("asOf + after-version reads", () => {
  test("loadAggregateAsOf excludes events after the timestamp", async () => {
    const aggregateId = uuid();
    const first = await add(aggregateId, 0, "task.created");
    // Ensure the second event is strictly after.
    await sleep(5);
    await add(aggregateId, 1, "task.updated");
    const events = await loadAggregateAsOf(stage.db, aggregateId, tenantA, first.createdAt);
    expect(events.map((e) => e.version)).toEqual([1]);
  });

  test("loadAggregateAsOf answers an archived stream only with includeArchived", async () => {
    const aggregateId = uuid();
    const { createdAt } = await add(aggregateId, 0, "task.created");
    await archive(aggregateId, "task");
    const asOf = (options?: { includeArchived: boolean }) =>
      loadAggregateAsOf(stage.db, aggregateId, tenantA, createdAt, options);
    expect(await asOf()).toEqual([]);
    expect(await asOf({ includeArchived: true })).toHaveLength(1);
  });

  test("loadAggregateTypeAsOf leaves out the streams of another tenant", async () => {
    const own = uuid();
    const foreign = uuid();
    await add(own, 0, "task.created");
    const { createdAt } = await add(foreign, 0, "task.created", { tenantId: tenantB });
    const idsOf = async (aggregateIds?: string[]) =>
      (await loadAggregateTypeAsOf(stage.db, "task", tenantA, createdAt, { aggregateIds })).map(
        (e) => e.aggregateId,
      );
    expect(await idsOf()).toEqual([own]);
    expect(await idsOf([own, foreign])).toEqual([own]);
  });

  test("getStreamVersion counts only the events of the asked tenant", async () => {
    const aggregateId = uuid();
    await addAll(aggregateId, ["task.created", "task.updated"]);
    expect(await getStreamVersion(stage.db, aggregateId, tenantA)).toBe(2);
    expect(await getStreamVersion(stage.db, aggregateId, tenantB)).toBe(0);
  });

  test("loadEventsAfterVersion returns only events strictly > given version", async () => {
    const aggregateId = uuid();
    await addAll(aggregateId, ["task.created", "task.updated", "task.updated"]);
    const events = await loadEventsAfterVersion(stage.db, aggregateId, tenantA, 1);
    expect(events.map((e) => e.version)).toEqual([2, 3]);
  });
});

describe("reads under the application role", () => {
  const roleStage = eventStoreStage({ applicationRole: true });

  test("loadEventsAfterVersion sets its own tenant scope", async () => {
    const aggregateId = uuid();
    await roleStage.addAll(aggregateId, ["scope-probe.created", "scope-probe.renamed"]);
    const events = await loadEventsAfterVersion(roleStage.db, aggregateId, tenantA, 1);
    expect(events.map((e) => e.version)).toEqual([2]);
  });
});

describe("loadEventsOfAggregatesByType", () => {
  const loadByType = (
    aggregateIds: string[],
    eventTypes: string[],
    options?: { includeArchived: boolean },
  ) => loadEventsOfAggregatesByType(stage.db, tenantA, { aggregateIds, eventTypes, ...options });

  test("only requested types and aggregates of the own tenant, in version order", async () => {
    const first = uuid();
    const second = uuid();
    await addAll(first, ["lease.created", "lease.mailed", "lease.terminated"]);
    await addAll(second, ["lease.created", "lease.revoked", "lease.mailed"]);
    await add(uuid(), 0, "lease.mailed");
    await add(first, 0, "lease.mailed", { tenantId: tenantB });

    const events = await loadByType(
      [first, second],
      ["lease.mailed", "lease.terminated", "lease.revoked"],
    );
    expect(events.map((e) => [e.tenantId, e.aggregateId, e.version, e.type])).toEqual([
      [tenantA, first, 2, "lease.mailed"],
      [tenantA, first, 3, "lease.terminated"],
      [tenantA, second, 2, "lease.revoked"],
      [tenantA, second, 3, "lease.mailed"],
    ]);
  });

  test("leaves out archived streams unless includeArchived", async () => {
    const active = uuid();
    const archived = uuid();
    for (const id of [active, archived]) await add(id, 0, "lease.mailed");
    await archive(archived, "lease");

    const visible = await loadByType([active, archived], ["lease.mailed"]);
    const all = await loadByType([active, archived], ["lease.mailed"], { includeArchived: true });
    expect(visible.map((e) => e.aggregateId)).toEqual([active]);
    expect(all.map((e) => e.aggregateId)).toEqual([active, archived]);
  });

  test("empty aggregateIds or eventTypes return no events", async () => {
    const id = uuid();
    await add(id, 0, "lease.mailed");
    expect(await loadByType([], ["lease.mailed"])).toEqual([]);
    expect(await loadByType([id], [])).toEqual([]);
  });
});

// Backbone of projection-rebuild replay: one aggregateType, cross-tenant, in commit order.
describe("streamAllEventsByType", () => {
  const stream = (aggregateType: string, batchSize?: number, signal?: AbortSignal) =>
    streamAllEventsByType(stage.db, aggregateType, batchSize, signal);
  const replay = (aggregateType: string, batchSize?: number, signal?: AbortSignal) =>
    Array.fromAsync(stream(aggregateType, batchSize, signal));

  async function seed(count: number) {
    for (let i = 0; i < count; i++) await add(uuid(), 0, "task.created", { payload: { i } });
  }

  test("returns only events of the requested aggregateType", async () => {
    const taskId = uuid();
    const invoiceId = uuid();
    await add(taskId, 0, "task.created");
    await add(invoiceId, 0, "invoice.created");
    const found = [...(await replay("task")), ...(await replay("invoice"))];
    expect(found.map((e) => [e.aggregateId, e.type])).toEqual([
      [taskId, "task.created"],
      [invoiceId, "invoice.created"],
    ]);
  });

  test("filters by aggregateType: other types stay unstreamed", async () => {
    await add(uuid(), 0, "stream-included.x");
    await add(uuid(), 0, "stream-excluded.x");
    const events = await replay("stream-included");
    expect(events.map((e) => e.aggregateType)).toEqual(["stream-included"]);
  });

  test("spans all tenants: a projection rebuild must see every row", async () => {
    await add(uuid(), 0, "task.created");
    await add(uuid(), 0, "task.created", { tenantId: tenantB });
    expect((await replay("task")).map((e) => e.tenantId).sort()).toEqual([tenantA, tenantB].sort());
  });

  // Ordering is part of the contract, otherwise replays produce different projection states.
  test("ordered by (createdAt, id) for deterministic replay", async () => {
    const ids: string[] = [];
    for (const tenantId of [tenantA, tenantA, tenantB]) {
      ids.push((await add(uuid(), 0, "task.created", { tenantId })).id);
    }
    const events = await replay("task");
    expect(events.map((e) => e.id)).toEqual(ids);
    const times = events.map((e) => e.createdAt);
    expect(times.toSorted(Temporal.Instant.compare)).toEqual(times);
  });

  test.each([undefined, 10])("no events of that type yield nothing (batch %p)", async (batch) => {
    expect(await replay("nonexistent-type", batch)).toEqual([]);
  });

  test("includes every event of an aggregate: multiple versions in order", async () => {
    const aggregateId = uuid();
    for (let v = 0; v < 4; v++) await add(aggregateId, v, "task.updated", { payload: { v } });
    expect((await replay("task")).map((e) => [e.version, e.payload])).toEqual([
      [1, { v: 0 }],
      [2, { v: 1 }],
      [3, { v: 2 }],
      [4, { v: 3 }],
    ]);
  });

  // 10+10+5: the cursor must skip nothing between batches and stop after the last one.
  test("yields every event in id order across multiple batches", async () => {
    await seed(25);
    const events = await replay("task", 10);
    expect(events.map((e) => e.payload["i"])).toEqual(Array.from({ length: 25 }, (_, n) => n));
    for (const [index, event] of events.slice(1).entries()) {
      expect(BigInt(event.id)).toBeGreaterThan(BigInt(events[index]!.id));
    }
  });

  // Abort lands mid-batch: checks the per-yield signal, not just the batch boundary.
  test("per-yield abort: stops at exactly the event after abort", async () => {
    await seed(25);
    const controller = new AbortController();
    const collected: StoredEvent[] = [];
    const consume = async () => {
      for await (const event of stream("task", 10, controller.signal)) {
        collected.push(event);
        if (collected.length === 5) controller.abort();
      }
    };
    const thrown = await caught(consume());
    expect(collected).toHaveLength(5);
    expect(thrown).toBeInstanceOf(Error);
    expect(thrown).toHaveProperty("name", "AbortError");
  });

  test("pre-aborted signal throws before any rows are fetched", async () => {
    const thrown = await caught(replay("task", 10, AbortSignal.abort()));
    expect(thrown).toHaveProperty("name", "AbortError");
  });
});

describe("snapshots", () => {
  type CounterState = Record<string, unknown> & { readonly count: number; readonly label: string };
  const initial: CounterState = { count: 0, label: "init" };
  const reducer: SnapshotReducer<CounterState> = (state, event) => ({
    ...state,
    count: state.count + Number(event.payload["by"]),
  });

  async function seedCounter(eventCount: number): Promise<string> {
    const aggregateId = uuid();
    const types = Array<string>(eventCount).fill("counter.incremented");
    await addAll(aggregateId, types, { payload: { by: 1 } });
    return aggregateId;
  }

  const save = (
    aggregateId: string,
    version: number,
    state: CounterState,
    tenantId: TenantId = tenantA,
  ) => saveSnapshot(stage.db, { aggregateId, tenantId, aggregateType: "counter", version, state });

  const latest = (aggregateId: string, tenantId: TenantId = tenantA) =>
    loadLatestSnapshot<CounterState>(stage.db, aggregateId, tenantId);

  const loadWithSnapshot = (
    aggregateId: string,
    options?: Parameters<typeof loadAggregateWithSnapshot>[5],
    db: Parameters<typeof loadAggregateWithSnapshot>[0] = stage.db,
  ) => loadAggregateWithSnapshot<CounterState>(db, aggregateId, tenantA, reducer, initial, options);

  // The ground truth the snapshot path must match, through the real loadAggregate.
  const fullReplay = async (aggregateId: string) =>
    (await load(aggregateId)).reduce<CounterState>(reducer, initial);

  describe("round-trip", () => {
    test("saveSnapshot + loadLatestSnapshot roundtrip the state", async () => {
      const id = uuid();
      const state = { count: 100, label: "checkpoint" };
      await save(id, 42, state);
      const loaded = await latest(id);
      expect([loaded?.version, loaded?.state, loaded?.aggregateType]).toStrictEqual([
        42,
        state,
        "counter",
      ]);
    });

    test("re-snapshotting the same version upserts", async () => {
      const id = uuid();
      await save(id, 10, { count: 10, label: "v1" });
      await save(id, 10, { count: 10, label: "v2-updated" });
      expect((await latest(id))?.state.label).toBe("v2-updated");
    });

    test("two tenants with the same aggregate id and version keep separate snapshots", async () => {
      const id = uuid();
      await save(id, 10, { count: 1, label: "tenant-a" });
      await save(id, 10, { count: 2, label: "tenant-b" }, tenantB);
      expect((await latest(id))?.state.label).toBe("tenant-a");
      expect((await latest(id, tenantB))?.state.label).toBe("tenant-b");
    });

    test("a tenant handle deletes its own snapshots, never another tenant's", async () => {
      const id = uuid();
      await save(id, 1, { count: 1, label: "a" }, tenantA);
      await save(id, 1, { count: 2, label: "b" }, tenantB);
      const erase = (tenantId: TenantId) =>
        deleteSnapshotsOfAggregate(createTenantDb({ db: stage.db, tenantId: tenantA }), {
          tenantId,
          aggregateType: "counter",
          aggregateId: id,
        });
      await expect(erase(tenantB)).rejects.toThrow(/cannot delete snapshots of tenant/);
      await erase(tenantA);
      expect(await latest(id, tenantA)).toBeNull();
      expect(await latest(id, tenantB)).toMatchObject({ version: 1 });
    });

    test("ensureSnapshotTenantPrimaryKey replaces the old two-column primary key", async () => {
      // The primary key's name is whatever table creation gave it.
      await sql(
        `DO $drop$ BEGIN
           EXECUTE (SELECT format('ALTER TABLE kumiko_snapshots DROP CONSTRAINT %I', conname)
                    FROM pg_constraint
                    WHERE conrelid = 'kumiko_snapshots'::regclass AND contype = 'p');
         END $drop$`,
      );
      await sql(`ALTER TABLE kumiko_snapshots ADD PRIMARY KEY (aggregate_id, version)`);
      // Parallel pod boots see the old key; without the lock the losers fail on its dropped name.
      await Promise.all(Array.from({ length: 4 }, () => ensureSnapshotTenantPrimaryKey(stage.db)));
      await ensureSnapshotTenantPrimaryKey(stage.db);
      const keyColumns = await sql<{ name: string }>(
        `SELECT a.attname AS name FROM pg_index i
           JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
           WHERE i.indrelid = 'kumiko_snapshots'::regclass AND i.indisprimary ORDER BY a.attname`,
      );
      expect(keyColumns.map((row) => row.name)).toEqual(["aggregate_id", "tenant_id", "version"]);
    });

    test("loadLatestSnapshot picks the highest version when multiple exist", async () => {
      const id = uuid();
      for (const v of [5, 50, 20, 100, 75]) await save(id, v, { count: v * 2, label: `at-${v}` });
      expect(await latest(id)).toMatchObject({ version: 100, state: { label: "at-100" } });
    });
  });

  describe("loadAggregateWithSnapshot", () => {
    test("snapshot + delta replay equals full replay", async () => {
      const id = await seedCounter(50);
      // Must reflect the truth at v40, otherwise "snapshot + deltas = full replay" is meaningless.
      await save(id, 40, { count: 40, label: "snap-at-40" });
      const loaded = await loadWithSnapshot(id);
      expect(loaded).toMatchObject({ snapshotHit: true, version: 50, state: { count: 50 } });
      expect(loaded.state.count).toBe((await fullReplay(id)).count);
    });

    test("no snapshot: falls back to full replay (snapshotHit=false)", async () => {
      const id = await seedCounter(20);
      const loaded = await loadWithSnapshot(id);
      expect(loaded).toMatchObject({ snapshotHit: false, version: 20 });
      expect(loaded.state).toEqual(await fullReplay(id));
    });

    // Otherwise a snapshot would survive a GDPR-style archival and leak hidden state.
    test("archived stream returns initial + snapshotHit=false unless includeArchived", async () => {
      const id = await seedCounter(10);
      await save(id, 10, { count: 10, label: "pre-archive" });
      await archive(id, "counter");

      const hidden = await loadWithSnapshot(id);
      expect(hidden.state).toEqual(initial);
      expect(hidden).toMatchObject({ version: 0, snapshotHit: false });
      expect(await loadWithSnapshot(id, { includeArchived: true })).toMatchObject({
        snapshotHit: true,
        state: { count: 10 },
      });
    });
  });

  describe("auto-snapshot policy (snapshotEvery)", () => {
    const every100 = { snapshotEvery: 100 };

    test("first load persists a snapshot at the folded version; second load hits it", async () => {
      const id = await seedCounter(250);
      const first = await loadWithSnapshot(id, every100);
      expect(first).toMatchObject({ snapshotHit: false, version: 250 });
      expect(first.state).toEqual(await fullReplay(id));
      expect(await latest(id)).toMatchObject({
        version: 250,
        snapshotVersion: 1,
        aggregateType: "counter",
      });

      const second = await loadWithSnapshot(id, every100);
      expect(second).toMatchObject({ snapshotHit: true, version: 250 });
      expect(second.state).toEqual(first.state);
    });

    test("fewer folded events than snapshotEvery: no snapshot written", async () => {
      const id = await seedCounter(10);
      await loadWithSnapshot(id, { snapshotEvery: 11 });
      expect(await latest(id)).toBeNull();
      await loadWithSnapshot(id, { snapshotEvery: 10 });
      expect(await latest(id)).toMatchObject({ version: 10 });
    });

    test("snapshotVersion bump ignores the stored snapshot and restamps on auto-save", async () => {
      const id = await seedCounter(120);
      await loadWithSnapshot(id, every100);

      const generation2 = { snapshotEvery: 100, snapshotVersion: 2 };
      const bumped = await loadWithSnapshot(id, generation2);
      expect(bumped.snapshotHit).toBe(false);
      expect(bumped.state).toEqual(await fullReplay(id));
      expect(await latest(id)).toMatchObject({ snapshotVersion: 2, version: 120 });
      expect((await loadWithSnapshot(id, generation2)).snapshotHit).toBe(true);
    });

    test("a failing auto-save is swallowed and leaves the transaction usable", async () => {
      const id = await seedCounter(120);
      await sql(
        `CREATE FUNCTION kumiko_test_reject_snapshot() RETURNS trigger LANGUAGE plpgsql
           AS $$ BEGIN RAISE EXCEPTION 'snapshot rejected'; END $$`,
      );
      await sql(
        `CREATE TRIGGER kumiko_test_reject_snapshot BEFORE INSERT OR UPDATE ON kumiko_snapshots
           FOR EACH ROW EXECUTE FUNCTION kumiko_test_reject_snapshot()`,
      );
      try {
        await transaction(stage.db, async (tx) => {
          const loaded = await loadWithSnapshot(id, every100, tx);
          expect(loaded.version).toBe(120);
          expect(loaded.state).toEqual(await fullReplay(id));
          // Without the savepoint Postgres answers this with 25P02 (transaction aborted).
          expect((await sql<{ n: number }>("SELECT 1 AS n", [], tx))[0]?.n).toBe(1);
        });
        expect(await latest(id)).toBeNull();
      } finally {
        await sql(`DROP FUNCTION kumiko_test_reject_snapshot() CASCADE`);
      }
    });

    test("invalid snapshotEvery fails loud", async () => {
      const id = await seedCounter(1);
      await expect(loadWithSnapshot(id, { snapshotEvery: 0 })).rejects.toThrow(/snapshotEvery/);
    });
  });
});
