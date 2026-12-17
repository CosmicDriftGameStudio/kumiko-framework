// Snapshot store.
//
// Pins two invariants for the framework-internal snapshot surface:
//   1. saveSnapshot + loadLatestSnapshot round-trip a state.
//   2. loadAggregateWithSnapshot(snapshot + deltas) yields the same final
//      state as loadAggregate + full-replay — snapshots stay truthful to
//      the event log they compress.
//
// Latency gates live in event-store/__tests__/perf.integration.test.ts
// (isolated via `bun run test:integration:perf`).

// The event-store functions take a raw client; createTestDb exposes one via
// asRawClient, so no cast is needed here.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { SnapshotReducer } from "@cosmicdrift/kumiko-types/snapshot-types";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { type BunTestDb, createTestDb } from "../../db/__tests__/query/bun-test-db.ts";
import type { DbTx } from "../../db/connection.ts";
import { withEsMaintenance } from "../../db/queries/es-maintenance.ts";
import { ensureSnapshotTenantPrimaryKey } from "../../db/queries/event-store.ts";
import { asRawClient } from "../../db/query.ts";
import type { TenantId } from "../../engine/types/index.ts";
import { ensureTemporalPolyfill } from "../../time/polyfill.ts";
import { generateId as uuid } from "../../utils/index.ts";
import { append, archiveStream, loadAggregate } from "../index.ts";
import { loadAggregateWithSnapshot, loadLatestSnapshot, saveSnapshot } from "../snapshot.ts";

let bun: BunTestDb;
const tenant = uuid() as TenantId;
const userId = uuid();

type CounterState = Record<string, unknown> & {
  readonly count: number;
  readonly label: string;
};

const initial: CounterState = { count: 0, label: "init" };

// Tiny reducer: count.incremented → count++, label.set → overwrite label.
const reducer: SnapshotReducer<CounterState> = (state, event) => {
  if (event.type === "counter.incremented") {
    const by = (event.payload["by"] as number | undefined) ?? 1;
    return { ...state, count: state.count + by };
  }
  if (event.type === "counter.label-set") {
    return { ...state, label: event.payload["label"] as string };
  }
  return state;
};

beforeAll(async () => {
  await ensureTemporalPolyfill();
  bun = await createTestDb();
});

afterAll(async () => {
  await bun.cleanup();
});

beforeEach(async () => {
  await withEsMaintenance(bun.db, (tx) =>
    asRawClient(tx).unsafe(
      `TRUNCATE kumiko_events, kumiko_snapshots, kumiko_archived_streams RESTART IDENTITY`,
    ),
  );
});

// Append N increment events to a fresh aggregate. Returns the aggregate id.
async function seedAggregate(eventCount: number): Promise<string> {
  const aggId = uuid();
  for (let i = 0; i < eventCount; i++) {
    await append(bun.db, {
      aggregateId: aggId,
      aggregateType: "counter",
      tenantId: tenant,
      expectedVersion: i,
      type: "counter.incremented",
      payload: { by: 1 },
      metadata: { userId },
    });
  }
  return aggId;
}

// Reduce by loading every event through the framework's loadAggregate —
// the ground truth the snapshot path must match. Using the real API (not
// raw SQL) keeps the invariant honest: if loadAggregate semantics drift,
// this helper shifts with them.
async function loadFullState(aggregateId: string): Promise<CounterState> {
  const events = await loadAggregate(bun.db, aggregateId, tenant);
  let state: CounterState = initial;
  for (const event of events) {
    state = reducer(state, event);
  }
  return state;
}

describe("snapshot-store — round-trip", () => {
  test("saveSnapshot + loadLatestSnapshot roundtrip the state", async () => {
    const aggId = uuid();
    await saveSnapshot(bun.db, {
      aggregateId: aggId,
      tenantId: tenant,
      aggregateType: "counter",
      version: 42,
      state: { count: 100, label: "checkpoint" },
    });

    const loaded = await loadLatestSnapshot<CounterState>(bun.db, aggId, tenant);
    expect(loaded).not.toBeNull();
    expect(loaded?.version).toBe(42);
    expect(loaded?.state).toEqual({ count: 100, label: "checkpoint" });
    expect(loaded?.aggregateType).toBe("counter");
  });

  test("saveSnapshot is idempotent — re-snapshotting the same version upserts", async () => {
    const aggId = uuid();
    await saveSnapshot(bun.db, {
      aggregateId: aggId,
      tenantId: tenant,
      aggregateType: "counter",
      version: 10,
      state: { count: 10, label: "v1" },
    });
    await saveSnapshot(bun.db, {
      aggregateId: aggId,
      tenantId: tenant,
      aggregateType: "counter",
      version: 10,
      state: { count: 10, label: "v2-updated" },
    });
    const loaded = await loadLatestSnapshot<CounterState>(bun.db, aggId, tenant);
    expect(loaded?.state.label).toBe("v2-updated");
  });

  test("two tenants with the same aggregate id and version keep separate snapshots", async () => {
    const otherTenant = uuid() as TenantId;
    const aggId = uuid();
    await saveSnapshot(bun.db, {
      aggregateId: aggId,
      tenantId: tenant,
      aggregateType: "counter",
      version: 10,
      state: { count: 1, label: "tenant-a" },
    });
    await saveSnapshot(bun.db, {
      aggregateId: aggId,
      tenantId: otherTenant,
      aggregateType: "counter",
      version: 10,
      state: { count: 2, label: "tenant-b" },
    });
    const first = await loadLatestSnapshot<CounterState>(bun.db, aggId, tenant);
    const second = await loadLatestSnapshot<CounterState>(bun.db, aggId, otherTenant);
    expect(first?.state.label).toBe("tenant-a");
    expect(second?.state.label).toBe("tenant-b");
  });

  test("ensureSnapshotTenantPrimaryKey replaces the old two-column primary key", async () => {
    const raw = asRawClient(bun.db);
    // Earlier tests store the same aggregate id and version for two tenants, which the old
    // two-column key cannot hold; the primary key's name is whatever table creation gave it.
    await withEsMaintenance(bun.db, (tx) => asRawClient(tx).unsafe(`DELETE FROM kumiko_snapshots`));
    await raw.unsafe(
      `DO $drop$ BEGIN
         EXECUTE (SELECT format('ALTER TABLE kumiko_snapshots DROP CONSTRAINT %I', conname)
                  FROM pg_constraint WHERE conrelid = 'kumiko_snapshots'::regclass AND contype = 'p');
       END $drop$`,
    );
    await raw.unsafe(`ALTER TABLE kumiko_snapshots ADD PRIMARY KEY (aggregate_id, version)`);
    // Parallel pod boots all see the old key; without the lock the losers fail on the dropped name.
    await Promise.all(Array.from({ length: 4 }, () => ensureSnapshotTenantPrimaryKey(bun.db)));
    await ensureSnapshotTenantPrimaryKey(bun.db);
    const keyColumns = await raw.unsafe(
      `SELECT a.attname AS name FROM pg_index i
         JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
         WHERE i.indrelid = 'kumiko_snapshots'::regclass AND i.indisprimary`,
    );
    expect(keyColumns.map((row) => propertyOf(row, "name")).sort()).toEqual([
      "aggregate_id",
      "tenant_id",
      "version",
    ]);
  });

  test("loadLatestSnapshot picks the highest version when multiple exist", async () => {
    const aggId = uuid();
    for (const v of [5, 50, 20, 100, 75]) {
      await saveSnapshot(bun.db, {
        aggregateId: aggId,
        tenantId: tenant,
        aggregateType: "counter",
        version: v,
        state: { count: v * 2, label: `at-${v}` },
      });
    }
    const loaded = await loadLatestSnapshot<CounterState>(bun.db, aggId, tenant);
    expect(loaded?.version).toBe(100);
    expect(loaded?.state.label).toBe("at-100");
  });
});

describe("snapshot-store — loadAggregateWithSnapshot", () => {
  test("snapshot + delta replay equals full replay", async () => {
    const aggId = await seedAggregate(50);
    // Seeded aggregate has 50 increment events — state at v40 is count=40.
    // Snapshot MUST reflect that truth; otherwise the "snapshot + deltas =
    // full replay" invariant is meaningless.
    const partial = { count: 40, label: "snap-at-40" };
    await saveSnapshot(bun.db, {
      aggregateId: aggId,
      tenantId: tenant,
      aggregateType: "counter",
      version: 40,
      state: partial,
    });

    const full = await loadFullState(aggId);
    const snapBased = await loadAggregateWithSnapshot<CounterState>(
      bun.db,
      aggId,
      tenant,
      reducer,
      initial,
    );
    expect(snapBased.snapshotHit).toBe(true);
    expect(snapBased.version).toBe(50);
    expect(snapBased.state.count).toBe(full.count);
    expect(snapBased.state.count).toBe(50);
  });

  test("no snapshot → falls back to full replay (snapshotHit=false)", async () => {
    const aggId = await seedAggregate(20);
    const full = await loadFullState(aggId);
    const snapBased = await loadAggregateWithSnapshot<CounterState>(
      bun.db,
      aggId,
      tenant,
      reducer,
      initial,
    );
    expect(snapBased.snapshotHit).toBe(false);
    expect(snapBased.version).toBe(20);
    expect(snapBased.state.count).toBe(full.count);
  });

  test("archived stream returns initial + snapshotHit=false (matches loadAggregate)", async () => {
    // Archive semantics must be symmetric with loadAggregate — an archived
    // stream is "gone" from the default read path, regardless of snapshot
    // presence. Otherwise a snapshot would silently survive a GDPR-style
    // archival and leak state that the event log hid.
    const aggId = await seedAggregate(10);
    await saveSnapshot(bun.db, {
      aggregateId: aggId,
      tenantId: tenant,
      aggregateType: "counter",
      version: 10,
      state: { count: 10, label: "pre-archive" },
    });
    await archiveStream(bun.db, {
      tenantId: tenant,
      aggregateId: aggId,
      aggregateType: "counter",
      archivedBy: userId,
    });

    const snapBased = await loadAggregateWithSnapshot<CounterState>(
      bun.db,
      aggId,
      tenant,
      reducer,
      initial,
    );
    expect(snapBased.state).toEqual(initial);
    expect(snapBased.version).toBe(0);
    expect(snapBased.snapshotHit).toBe(false);

    // includeArchived opt-in surfaces the snapshot + deltas for ops tooling.
    const archived = await loadAggregateWithSnapshot<CounterState>(
      bun.db,
      aggId,
      tenant,
      reducer,
      initial,
      { includeArchived: true },
    );
    expect(archived.snapshotHit).toBe(true);
    expect(archived.state.count).toBe(10);
  });
});

describe("snapshot-store — auto-snapshot policy (snapshotEvery)", () => {
  test("first load persists a snapshot at the folded version; second load hits it", async () => {
    const aggId = await seedAggregate(250);

    const first = await loadAggregateWithSnapshot<CounterState>(
      bun.db,
      aggId,
      tenant,
      reducer,
      initial,
      { snapshotEvery: 100 },
    );
    expect(first.snapshotHit).toBe(false);
    expect(first.version).toBe(250);
    expect(first.state).toEqual(await loadFullState(aggId));

    const stored = await loadLatestSnapshot<CounterState>(bun.db, aggId, tenant);
    expect(stored?.version).toBe(250);
    expect(stored?.snapshotVersion).toBe(1);
    expect(stored?.aggregateType).toBe("counter");

    const second = await loadAggregateWithSnapshot<CounterState>(
      bun.db,
      aggId,
      tenant,
      reducer,
      initial,
      { snapshotEvery: 100 },
    );
    expect(second.snapshotHit).toBe(true);
    expect(second.state).toEqual(first.state);
    expect(second.version).toBe(250);
  });

  test("fewer folded events than snapshotEvery → no snapshot written", async () => {
    const aggId = await seedAggregate(10);
    await loadAggregateWithSnapshot<CounterState>(bun.db, aggId, tenant, reducer, initial, {
      snapshotEvery: 100,
    });
    expect(await loadLatestSnapshot(bun.db, aggId, tenant)).toBeNull();
  });

  test("snapshotVersion bump ignores the stored snapshot and restamps on auto-save", async () => {
    const aggId = await seedAggregate(120);
    await loadAggregateWithSnapshot<CounterState>(bun.db, aggId, tenant, reducer, initial, {
      snapshotEvery: 100,
    });

    // Shape bump: the generation-1 snapshot must be ignored (full replay),
    // and the auto-save restamps generation 2 at the same event version.
    const bumped = await loadAggregateWithSnapshot<CounterState>(
      bun.db,
      aggId,
      tenant,
      reducer,
      initial,
      { snapshotEvery: 100, snapshotVersion: 2 },
    );
    expect(bumped.snapshotHit).toBe(false);
    expect(bumped.state).toEqual(await loadFullState(aggId));

    const restamped = await loadLatestSnapshot<CounterState>(bun.db, aggId, tenant);
    expect(restamped?.snapshotVersion).toBe(2);
    expect(restamped?.version).toBe(120);

    const third = await loadAggregateWithSnapshot<CounterState>(
      bun.db,
      aggId,
      tenant,
      reducer,
      initial,
      { snapshotEvery: 100, snapshotVersion: 2 },
    );
    expect(third.snapshotHit).toBe(true);
  });

  test("a failing auto-save is swallowed and leaves the surrounding transaction usable", async () => {
    const aggId = await seedAggregate(120);
    const raw = asRawClient(bun.db);
    await raw.unsafe(
      `CREATE FUNCTION kumiko_test_reject_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'snapshot rejected'; END $$`,
    );
    await raw.unsafe(
      `CREATE TRIGGER kumiko_test_reject_snapshot BEFORE INSERT OR UPDATE ON kumiko_snapshots
         FOR EACH ROW EXECUTE FUNCTION kumiko_test_reject_snapshot()`,
    );
    try {
      const outcome = await bun.db.begin(async (tx: DbTx) => {
        const loaded = await loadAggregateWithSnapshot<CounterState>(
          tx,
          aggId,
          tenant,
          reducer,
          initial,
          { snapshotEvery: 100 },
        );
        // Without the savepoint Postgres answers this with 25P02 (transaction aborted).
        const probe = await asRawClient(tx).unsafe<{ n: number }>("SELECT 1 AS n");
        return { loaded, probeValue: probe[0]?.n };
      });

      expect(outcome.probeValue).toBe(1);
      expect(outcome.loaded.version).toBe(120);
      expect(outcome.loaded.state).toEqual(await loadFullState(aggId));
      expect(await loadLatestSnapshot(bun.db, aggId, tenant)).toBeNull();
    } finally {
      await raw.unsafe(`DROP TRIGGER kumiko_test_reject_snapshot ON kumiko_snapshots`);
      await raw.unsafe(`DROP FUNCTION kumiko_test_reject_snapshot()`);
    }
  });

  test("invalid snapshotEvery fails loud", async () => {
    const aggId = await seedAggregate(1);
    await expect(
      loadAggregateWithSnapshot<CounterState>(bun.db, aggId, tenant, reducer, initial, {
        snapshotEvery: 0,
      }),
    ).rejects.toThrow(/snapshotEvery/);
  });
});
