import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createBarrier, sleep, waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import { type BunTestDb, createTestDb } from "../../db/__tests__/query/bun-test-db.ts";
import type { DbRunner } from "../../db/index.ts";
import { withEsMaintenance } from "../../db/queries/es-maintenance.ts";
import { executeRawQuery } from "../../db/queries/raw-sql.ts";
import { asRawClient, transaction } from "../../db/query.ts";
import { ensureTemporalPolyfill } from "../../time/polyfill.ts";
import { generateId as uuid } from "../../utils/index.ts";
import { IdempotentAppendConflictError } from "../errors.ts";
import { loadAggregateAsOf, loadEventsAfterVersion } from "../event-store.ts";
import {
  append,
  archiveStream,
  getStreamVersion,
  loadAggregate,
  type StoredEvent,
  streamAllEventsByType,
  VersionConflictError,
} from "../index.ts";

let testDb: BunTestDb;

const tenantA = uuid();
const tenantB = uuid();
const userA = uuid();

beforeAll(async () => {
  await ensureTemporalPolyfill();
  testDb = await createTestDb();
});

afterAll(async () => {
  await testDb.cleanup();
});

beforeEach(async () => {
  await withEsMaintenance(testDb.db, (tx) =>
    asRawClient(tx).unsafe(`TRUNCATE kumiko_events RESTART IDENTITY`),
  );
});

type AddOptions = {
  payload?: Record<string, unknown>;
  tenantId?: string;
  metadata?: Partial<Parameters<typeof append>[1]["metadata"]>;
  db?: DbRunner;
};

// The aggregateType is the event type's prefix ("cart.itemAdded" → "cart").
function add(
  aggregateId: string,
  expectedVersion: number,
  type: string,
  { payload = {}, tenantId = tenantA, metadata, db = testDb.db }: AddOptions = {},
) {
  return append(db, {
    aggregateId,
    aggregateType: type.slice(0, type.indexOf(".")),
    tenantId,
    expectedVersion,
    type,
    payload,
    metadata: { userId: userA, ...metadata },
  });
}

const load = (
  aggregateId: string,
  tenantId = tenantA,
  options?: Parameters<typeof loadAggregate>[3],
) => loadAggregate(testDb.db, aggregateId, tenantId, options);

const typesOf = async (
  aggregateId: string,
  options?: Parameters<typeof loadAggregate>[3],
): Promise<string[]> => (await load(aggregateId, tenantA, options)).map((e) => e.type);

const caught = (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => undefined,
    (e: unknown) => e,
  );

describe("event-store: append + load", () => {
  test("append first event writes version=1 and round-trips via loadAggregate", async () => {
    const aggregateId = uuid();

    const stored = await add(aggregateId, 0, "task.created", { payload: { title: "Buy milk" } });

    expect(stored.version).toBe(1);
    expect(stored.id).toBeDefined();

    const events = await load(aggregateId);
    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe("task.created");
    expect(events[0]?.payload).toEqual({ title: "Buy milk" });
    expect(events[0]?.metadata.userId).toBe(userA);
  });

  test("subsequent append doesn't rely on globalThis.Temporal", async () => {
    const aggregateId = uuid();
    const first = await add(aggregateId, 0, "task.created", { payload: { title: "Buy milk" } });

    const global = globalThis as { Temporal?: unknown };
    const savedGlobal = global.Temporal;
    delete global.Temporal;
    try {
      const second = await add(aggregateId, first.version, "task.updated", {
        payload: { title: "Buy oat milk" },
      });
      expect(second.version).toBe(2);
      expect(second.createdAt).toBeDefined();
    } finally {
      if (savedGlobal === undefined) delete global.Temporal;
      else global.Temporal = savedGlobal;
    }
  });

  test("subsequent appends increment version and are ordered", async () => {
    const aggregateId = uuid();

    await add(aggregateId, 0, "task.created", { payload: { title: "T" } });
    await add(aggregateId, 1, "task.updated", { payload: { title: "T2" } });
    await add(aggregateId, 2, "task.completed");

    const events = await load(aggregateId);
    expect(events.map((e) => e.version)).toEqual([1, 2, 3]);
    expect(events.map((e) => e.type)).toEqual(["task.created", "task.updated", "task.completed"]);
  });
});

describe("event-store: idempotency-key conflict", () => {
  test("second append with a reused idempotencyKey (new aggregate+version) throws IdempotentAppendConflictError", async () => {
    const second = uuid();
    const metadata = { idempotencyKey: uuid() };

    await add(uuid(), 0, "task.created", { payload: { title: "Orig" }, metadata });

    // A retried command that re-runs after the Redis idempotency guard missed its window:
    // different aggregate, fresh expectedVersion=0 — only the idempotency-key index catches it.
    await expect(
      add(second, 0, "task.created", { payload: { title: "Retry" }, metadata }),
    ).rejects.toThrow(IdempotentAppendConflictError);

    expect(await load(second)).toHaveLength(0);
  });

  // Goes through insertSubsequentEventRow's raw INSERT ... SELECT ... WHERE EXISTS path, not
  // insertFirstEvent — the idempotency index must catch it there too.
  test("subsequent-event append (expectedVersion > 0) also enforces the idempotency key", async () => {
    const aggregateId = uuid();
    const metadata = { idempotencyKey: uuid() };

    await add(aggregateId, 0, "task.created", { payload: { title: "Orig" } });
    await add(aggregateId, 1, "task.updated", { payload: { title: "V2" }, metadata });

    await expect(
      add(aggregateId, 2, "task.updated", { payload: { title: "V3-retry" }, metadata }),
    ).rejects.toThrow(IdempotentAppendConflictError);

    expect(await load(aggregateId)).toHaveLength(2);
  });

  test("same idempotencyKey on a different tenant does not conflict", async () => {
    const metadata = { idempotencyKey: uuid() };

    const a = await add(uuid(), 0, "task.created", { metadata });
    const b = await add(uuid(), 0, "task.created", { tenantId: tenantB, metadata });

    expect(a.version).toBe(1);
    expect(b.version).toBe(1);
  });

  // Same tenant for both. A fully omitted key and an explicit `idempotencyKey: undefined` both
  // serialize to a JSON-absent key and must not collide on `"idempotencyKey":null`. (The partial
  // index's IS NOT NULL clause is not exercised: Postgres treats every NULL as distinct.)
  test("omitting idempotencyKey allows unlimited appends, unchanged from before", async () => {
    const omitted = await add(uuid(), 0, "task.created");
    const explicitUndefined = await add(uuid(), 0, "task.created", {
      metadata: { idempotencyKey: undefined },
    });
    expect(omitted.version).toBe(1);
    expect(explicitUndefined.version).toBe(1);
  });
});

describe("event-store: optimistic concurrency", () => {
  const createTask = (aggregateId: string) =>
    add(aggregateId, 0, "task.created", { payload: { title: "Orig" } });

  test("wrong expectedVersion throws VersionConflictError (no write)", async () => {
    const aggregateId = uuid();
    await createTask(aggregateId);

    // Stale writer: thinks predecessor is at v0 — but v1 already exists.
    await expect(
      add(aggregateId, 0, "task.updated", { payload: { title: "Stale" } }),
    ).rejects.toThrow(VersionConflictError);

    expect(await load(aggregateId)).toHaveLength(1);
  });

  test("concurrent writers at same expectedVersion: exactly one wins", async () => {
    const aggregateId = uuid();
    await createTask(aggregateId);

    const update = (title: string) => add(aggregateId, 1, "task.updated", { payload: { title } });

    const results = await Promise.allSettled([update("A"), update("B")]);
    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(VersionConflictError);

    expect(await load(aggregateId)).toHaveLength(2);
  });
});

describe("event-store: append blocked on an uncommitted concurrent writer", () => {
  async function writersBlockedOnRowLock(): Promise<number> {
    const rows = await executeRawQuery<{ count: number }>(
      testDb.db,
      `SELECT count(*)::int AS count FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'
          AND wait_event = 'transactionid'`,
    );
    return rows[0]?.count ?? 0;
  }

  test("the blocked writer reads the committed version into its conflict and its transaction stays usable", async () => {
    const aggregateId = uuid();
    const firstAppended = createBarrier({ expected: 2 });
    let commitFirst = (): void => {};
    const firstMayCommit = new Promise<void>((resolve) => {
      commitFirst = resolve;
    });
    const createAs = (title: string, db: DbRunner) =>
      add(aggregateId, 0, "task.created", { payload: { title }, db });

    const first = transaction(testDb.db, async (tx) => {
      await createAs("first", tx);
      await firstAppended.arrive();
      await firstMayCommit;
    });

    const second = (async () => {
      await firstAppended.arrive();
      return transaction(testDb.db, async (tx) => {
        const conflict = await caught(createAs("second", tx));
        return { conflict, visibleAfter: await loadAggregate(tx, aggregateId, tenantA) };
      });
    })();

    await waitFor(async () => (await writersBlockedOnRowLock()) > 0, {
      delays: Array.from({ length: 100 }, () => 50),
    });
    commitFirst();
    await first;
    const { conflict, visibleAfter } = await second;

    expect(conflict).toBeInstanceOf(VersionConflictError);
    expect((conflict as VersionConflictError).currentVersion).toBe(1);
    expect(visibleAfter.map((e) => e.payload)).toEqual([{ title: "first" }]);
  });
});

describe("event-store: tenant isolation", () => {
  test("cross-tenant append at same aggregateId is rejected", async () => {
    const aggregateId = uuid();
    await add(aggregateId, 0, "task.created");

    // Tenant B tries to write v2 against A's v1 — predecessor check must fail.
    await expect(add(aggregateId, 1, "task.updated", { tenantId: tenantB })).rejects.toThrow(
      VersionConflictError,
    );

    expect(await load(aggregateId)).toHaveLength(1);
    expect(await load(aggregateId, tenantB)).toHaveLength(0);
  });
});

describe("loadAggregate aggregateType filter", () => {
  const cart = { aggregateType: "cart" };
  const reservation = { aggregateType: "reservation" };

  async function appendCartThenReservation(aggregateId: string): Promise<void> {
    await add(aggregateId, 0, "cart.created");
    await add(aggregateId, 1, "reservation.created");
  }

  test("without aggregateType, both types on one aggregateId are returned (no breaking change)", async () => {
    const aggregateId = uuid();
    await appendCartThenReservation(aggregateId);

    expect(await typesOf(aggregateId)).toEqual(["cart.created", "reservation.created"]);
  });

  test("with aggregateType, a foreign-type event on the same aggregateId is excluded (solon-style id collision)", async () => {
    const aggregateId = uuid();
    await appendCartThenReservation(aggregateId);
    await add(aggregateId, 2, "cart.itemAdded");

    expect(await typesOf(aggregateId, cart)).toEqual(["cart.created", "cart.itemAdded"]);
    expect(await typesOf(aggregateId, reservation)).toEqual(["reservation.created"]);
  });

  test("aggregateType filter does not weaken tenant isolation", async () => {
    const aggregateId = uuid();
    await add(aggregateId, 0, "cart.created");

    expect(await load(aggregateId, tenantB, cart)).toHaveLength(0);
    expect(await load(aggregateId, tenantA, cart)).toHaveLength(1);
  });

  test("includeArchived combined with aggregateType returns only that type's events of an archived stream", async () => {
    const aggregateId = uuid();
    await appendCartThenReservation(aggregateId);
    await archiveStream(testDb.db, {
      tenantId: tenantA,
      aggregateId,
      aggregateType: "cart",
      archivedBy: userA,
    });

    expect(await load(aggregateId, tenantA, cart)).toEqual([]);
    expect(await typesOf(aggregateId, { includeArchived: true, ...cart })).toEqual([
      "cart.created",
    ]);
  });

  test("an empty aggregateType is rejected instead of silently loading the unfiltered stream", async () => {
    await expect(load(uuid(), tenantA, { aggregateType: "" })).rejects.toThrow(/non-empty/);
  });

  test("an unknown aggregateType yields an empty array, not the full stream", async () => {
    const aggregateId = uuid();
    await appendCartThenReservation(aggregateId);

    expect(await load(aggregateId, tenantA, { aggregateType: "does-not-exist" })).toEqual([]);
  });

  test("filtered events empty while the stream version is > 0: a create-append at expectedVersion 0 conflicts", async () => {
    const aggregateId = uuid();
    await add(aggregateId, 0, "cart.created");

    expect(await load(aggregateId, tenantA, reservation)).toHaveLength(0);
    expect(await getStreamVersion(testDb.db, aggregateId, tenantA)).toBe(1);

    await expect(add(aggregateId, 0, "reservation.created")).rejects.toThrow(VersionConflictError);
  });
});

describe("event-store: requestId is a trace marker (no DB-level uniqueness)", () => {
  // Idempotency is an HTTP-level concern (Redis, pipeline/idempotency.ts). One request may write
  // N events, all carrying the same requestId.
  test("same (tenant, requestId) twice → both events persist, no collision", async () => {
    const requestId = uuid();
    const create = (title: string) =>
      add(uuid(), 0, "task.created", { payload: { title }, metadata: { requestId } });

    const first = await create("First");
    const second = await create("Second");

    expect(first.metadata.requestId).toBe(requestId);
    expect(second.metadata.requestId).toBe(requestId);
    expect(first.aggregateId).not.toBe(second.aggregateId);
  });

  test("metadata.headers (Marten free key/value) round-trips via append + load", async () => {
    const aggregateId = uuid();
    const headers = { abTestBucket: "control", sdkVersion: 42, betaFeatures: true };

    await add(aggregateId, 0, "task.created", {
      payload: { title: "with headers" },
      metadata: { headers },
    });
    // Subsequent event uses the WHERE-EXISTS raw-SQL path — headers must survive that too.
    await add(aggregateId, 1, "task.updated", {
      payload: { title: "v2" },
      metadata: { headers: { ...headers, sdkVersion: 43 } },
    });

    const events = await load(aggregateId);
    expect(events).toHaveLength(2);
    expect(events[0]?.metadata.headers).toEqual(headers);
    expect(events[1]?.metadata.headers).toEqual({ ...headers, sdkVersion: 43 });
  });
});

describe("event-store: asOf + after-version reads", () => {
  test("loadAggregateAsOf excludes events after the timestamp", async () => {
    const aggregateId = uuid();
    const e1 = await add(aggregateId, 0, "task.created");
    // Ensure the second event is strictly after.
    await sleep(5);
    await add(aggregateId, 1, "task.updated");

    const atT1 = await loadAggregateAsOf(testDb.db, aggregateId, tenantA, e1.createdAt);
    expect(atT1).toHaveLength(1);
    expect(atT1[0]?.version).toBe(1);
  });

  test("loadEventsAfterVersion returns only events strictly > given version", async () => {
    const aggregateId = uuid();
    await add(aggregateId, 0, "task.created", { payload: { n: 0 } });
    await add(aggregateId, 1, "task.updated", { payload: { n: 1 } });
    await add(aggregateId, 2, "task.updated", { payload: { n: 2 } });

    const after1 = await loadEventsAfterVersion(testDb.db, aggregateId, tenantA, 1);
    expect(after1.map((e) => e.version)).toEqual([2, 3]);
  });
});

// Backbone of projection-rebuild replay: all events of one aggregateType, cross-tenant, in
// chronological order.
describe("event-store: streamAllEventsByType (replay order and scope)", () => {
  const replay = (aggregateType: string) =>
    Array.fromAsync(streamAllEventsByType(testDb.db, aggregateType));

  test("returns only events of the requested aggregateType", async () => {
    const taskId = uuid();
    const invoiceId = uuid();

    await add(taskId, 0, "task.created", { payload: { title: "T" } });
    await add(invoiceId, 0, "invoice.created", { payload: { amount: 42 } });

    const taskEvents = await replay("task");
    const invoiceEvents = await replay("invoice");

    expect(taskEvents).toHaveLength(1);
    expect(taskEvents[0]?.aggregateId).toBe(taskId);
    expect(taskEvents[0]?.type).toBe("task.created");
    expect(invoiceEvents).toHaveLength(1);
    expect(invoiceEvents[0]?.aggregateId).toBe(invoiceId);
  });

  // A projection table can hold data from many tenants, so rebuilds run system-scoped.
  test("spans all tenants — projection rebuild must see every row", async () => {
    await add(uuid(), 0, "task.created", { payload: { owner: "A" } });
    await add(uuid(), 0, "task.created", { payload: { owner: "B" }, tenantId: tenantB });

    const all = await replay("task");
    expect(all).toHaveLength(2);
    expect(new Set(all.map((e) => e.tenantId))).toEqual(new Set([tenantA, tenantB]));
  });

  // Ordering is part of the contract — otherwise replays produce different projection states.
  test("ordered by (createdAt, id) for deterministic replay", async () => {
    const e1 = await add(uuid(), 0, "task.created", { payload: { n: 1 } });
    // Distinct createdAt per event so ordering assertions are strict.
    await sleep(5);
    const e2 = await add(uuid(), 0, "task.created", { payload: { n: 2 } });
    await sleep(5);
    const e3 = await add(uuid(), 0, "task.created", { payload: { n: 3 }, tenantId: tenantB });

    const all = await replay("task");
    expect(all.map((e) => e.id)).toEqual([e1.id, e2.id, e3.id]);
    // createdAt strictly non-decreasing
    for (let i = 1; i < all.length; i++) {
      const prev = all[i - 1];
      const cur = all[i];
      if (!prev || !cur) throw new Error("unreachable");
      expect(Temporal.Instant.compare(prev.createdAt, cur.createdAt)).toBeLessThanOrEqual(0);
    }
  });

  test("returns empty array when no events of that type exist", async () => {
    expect(await replay("nonexistent-type")).toEqual([]);
  });

  test("includes every event of an aggregate — multiple versions in order", async () => {
    const aggregateId = uuid();
    for (let v = 0; v < 4; v++) {
      const type = v === 0 ? "task.created" : "task.updated";
      await add(aggregateId, v, type, { payload: { v } });
    }

    const all = await replay("task");
    expect(all).toHaveLength(4);
    expect(all.map((e) => e.version)).toEqual([1, 2, 3, 4]);
    expect(all.map((e) => (e.payload as { v: number }).v)).toEqual([0, 1, 2, 3]);
  });
});

describe("event-store: streamAllEventsByType (memory-bounded iteration)", () => {
  async function seed(count: number, type: string) {
    for (let i = 0; i < count; i++) await add(uuid(), 0, type, { payload: { i } });
  }

  const stream = (aggregateType: string, batchSize?: number, signal?: AbortSignal) =>
    streamAllEventsByType(testDb.db, aggregateType, batchSize, signal);

  // 25 events with batchSize=10 are 3 batches (10+10+5): verifies cursor advance (no skipping
  // between batches) and final empty-batch termination.
  test("yields every event in id order across multiple batches", async () => {
    await seed(25, "stream-task.created");

    const collected = await Array.fromAsync(stream("stream-task", 10));

    expect(collected).toHaveLength(25);
    // Order by events.id (= chronological commit order).
    expect(collected.map((e) => (e.payload as { i: number }).i)).toEqual(
      Array.from({ length: 25 }, (_, n) => n),
    );
    // ids strict aufsteigend (bigserial monotonic).
    for (let i = 1; i < collected.length; i++) {
      expect(BigInt(collected[i]!.id)).toBeGreaterThan(BigInt(collected[i - 1]!.id));
    }
  });

  test("empty store yields nothing", async () => {
    expect(await Array.fromAsync(stream("nonexistent", 10))).toEqual([]);
  });

  test("filters by aggregateType — other types stay unstreamed", async () => {
    await add(uuid(), 0, "stream-included.x");
    await add(uuid(), 0, "stream-excluded.x");

    const yielded = await Array.fromAsync(stream("stream-included"));
    expect(yielded.map((e) => e.aggregateType)).toEqual(["stream-included"]);
  });

  // batchSize=10 with an abort at length=5 lands mid-batch: verifies the per-yield check, not
  // just batch-boundary semantics. The generator throws on its next yield after abort.
  test("per-yield abort: stops at exactly the event after abort, regardless of batch size", async () => {
    await seed(25, "stream-abort.x");

    const controller = new AbortController();
    const collected: StoredEvent[] = [];
    const consume = async () => {
      for await (const event of stream("stream-abort", 10, controller.signal)) {
        collected.push(event);
        if (collected.length === 5) controller.abort();
      }
    };

    const thrown = await caught(consume());

    expect(collected.length).toBe(5);
    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).name).toBe("AbortError");
  });

  test("pre-aborted signal throws before any rows are fetched", async () => {
    const controller = new AbortController();
    controller.abort();

    const thrown = await caught(Array.fromAsync(stream("stream-included", 10, controller.signal)));
    expect((thrown as Error).name).toBe("AbortError");
  });
});

describe("event-store: jsonb encoding of payload/metadata", () => {
  // Regression for the Bun.SQL double encoding (prod incident 2026-06-11): the column held a
  // jsonb string scalar instead of an object. The typed read path parses strings back on load,
  // so every loadAggregate test stayed green while SQL consumers (payload->>'x', the GDPR
  // pipeline, MSP replays) saw broken data. Hence the check in SQL.
  test("first AND subsequent append store payload/metadata as jsonb objects", async () => {
    const aggregateId = uuid();

    await add(aggregateId, 0, "task.created", { payload: { title: "T" } });
    await add(aggregateId, 1, "task.updated", {
      payload: { title: "T2", nested: { deep: true } },
    });

    const rows = (await asRawClient(testDb.db).unsafe(
      `SELECT version,
              jsonb_typeof(payload) AS payload_type,
              jsonb_typeof(metadata) AS metadata_type,
              payload->>'title' AS title
       FROM kumiko_events WHERE aggregate_id = $1 ORDER BY version`,
      [aggregateId],
    )) as ReadonlyArray<{
      version: number;
      payload_type: string;
      metadata_type: string;
      title: string | null;
    }>;

    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.payload_type).toBe("object");
      expect(row.metadata_type).toBe("object");
    }
    // SQL field access works only on actual objects — the exact path that returned null for
    // string scalars.
    expect(rows[1]?.title).toBe("T2");
  });
});

describe("event-store: append atomicity", () => {
  class RollbackSentinel extends Error {}

  test("an append inside an outer transaction rolls back with it", async () => {
    const aggregateId = uuid();

    await transaction(testDb.db, async (tx) => {
      await add(aggregateId, 0, "task.created", {
        payload: { title: "never committed" },
        db: tx,
      });
      throw new RollbackSentinel();
    }).catch((e: unknown) => {
      if (!(e instanceof RollbackSentinel)) throw e;
    });

    expect(await load(aggregateId)).toHaveLength(0);
  });

  test("a unique violation on a pool append surfaces as VersionConflictError", async () => {
    const aggregateId = uuid();
    const create = () => add(aggregateId, 0, "task.created", { payload: { title: "dup" } });
    await create();
    await expect(create()).rejects.toBeInstanceOf(VersionConflictError);
    expect(await load(aggregateId)).toHaveLength(1);
  });
});

describe("event-store: version conflict reports the stream version", () => {
  const appendAt = (aggregateId: string, expectedVersion: number, db?: DbRunner) =>
    add(aggregateId, expectedVersion, "task.updated", {
      payload: { title: `v${expectedVersion + 1}` },
      db,
    });

  async function conflictOf(promise: Promise<unknown>): Promise<VersionConflictError> {
    const error = await caught(promise);
    if (!(error instanceof VersionConflictError)) {
      throw new Error("expected VersionConflictError", { cause: error });
    }
    return error;
  }

  test("a second create reports the existing stream version", async () => {
    const aggregateId = uuid();
    await appendAt(aggregateId, 0);
    await appendAt(aggregateId, 1);
    const conflict = await conflictOf(appendAt(aggregateId, 0));
    expect(conflict.currentVersion).toBe(2);
    expect(conflict.expectedVersion).toBe(0);
  });

  test("a stale expectedVersion reports the real stream version", async () => {
    const aggregateId = uuid();
    await appendAt(aggregateId, 0);
    await appendAt(aggregateId, 1);
    const conflict = await conflictOf(appendAt(aggregateId, 1));
    expect(conflict.currentVersion).toBe(2);
  });

  test("a missing predecessor (expectedVersion beyond the stream) reports the real stream version", async () => {
    const aggregateId = uuid();
    await appendAt(aggregateId, 0);
    const conflict = await conflictOf(appendAt(aggregateId, 5));
    expect(conflict.currentVersion).toBe(1);
    expect(conflict.expectedVersion).toBe(5);
  });

  test("an unknown stream reports version 0", async () => {
    const conflict = await conflictOf(appendAt(uuid(), 3));
    expect(conflict.currentVersion).toBe(0);
  });

  test("a conflict inside an outer transaction does not abort it", async () => {
    const aggregateId = uuid();
    await appendAt(aggregateId, 0);
    const other = uuid();

    await transaction(testDb.db, async (tx) => {
      const conflict = await conflictOf(appendAt(aggregateId, 0, tx));
      expect(conflict.currentVersion).toBe(1);
      await appendAt(other, 0, tx);
    });

    expect(await load(other)).toHaveLength(1);
    expect(await load(aggregateId)).toHaveLength(1);
  });

  test("an idempotency-key conflict still throws IdempotentAppendConflictError inside a transaction", async () => {
    const metadata = { idempotencyKey: `key-${uuid()}` };
    const withKey = (db?: DbRunner) => add(uuid(), 0, "task.created", { metadata, db });
    await withKey();
    await expect(transaction(testDb.db, (tx) => withKey(tx))).rejects.toBeInstanceOf(
      IdempotentAppendConflictError,
    );
  });
});
