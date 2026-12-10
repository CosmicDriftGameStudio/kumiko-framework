// E.2 — Retention for the events-table. The claims pinned here:
//
//   1. aggregateTypes is REQUIRED. No default — the caller has to name
//      what they're destroying.
//   2. The consumer-lag guard: if any ACTIVE consumer's cursor is below
//      the largest candidate event id, pruning refuses with
//      ConsumerLagError. Disabled consumers are ignored (ops parks them
//      before a big prune).
//   3. Dry-run: reports the count, deletes nothing.
//   4. olderThanDays / olderThan convenience: both resolve to the same
//      cutoff semantics (a stream goes when its newest event is older than the cutoff).
//   5. Only whole streams are deleted; batchSize counts streams.

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { sharedWidgetEntity, sharedWidgetTable } from "@cosmicdrift/kumiko-testing/helpers";
import {
  resetEventStore,
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import { createEventStoreExecutor } from "../../db/event-store-executor.ts";
import { insertConsumerIfAbsent } from "../../db/queries/event-consumer.ts";
import { selectMany, updateMany } from "../../db/query.ts";
import { createTenantDb, type TenantDb } from "../../db/tenant-db.ts";
import { defineFeature } from "../../engine/index.ts";
import {
  append,
  archivedStreamsTable,
  archiveStream,
  eventsTable,
  runSeedWritesAt,
  SEED_MODE_ENV,
  snapshotsTable,
} from "../../event-store/index.ts";
import { saveSnapshot } from "../../event-store/snapshot.ts";
import {
  ConsumerLagError,
  disableConsumer,
  eventConsumerStateTable,
  pruneEvents,
  SHARED_INSTANCE_SENTINEL,
} from "../../pipeline/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { generateId } from "../../utils/index.ts";

// --- Fixture ---

const executor = createEventStoreExecutor(sharedWidgetTable, sharedWidgetEntity, {
  entityName: "widget",
});

const retentionFeature = defineFeature("retention", (r) => {
  r.entity(sharedWidgetEntity);
  // A single MSP so the events-table writes but no consumer has advanced
  // cursor by default (we drive cursor via runOnce in tests that care about
  // the lag guard).
  r.multiStreamProjection({
    name: "observer",
    apply: {
      "widget.created": async () => {},
    },
  });
});

const admin = TestUsers.admin;
const observerQn = "retention:projection:observer";
let stack: TestStack;
let tdb: TenantDb;
const previousSeedMode = process.env[SEED_MODE_ENV];

beforeAll(async () => {
  process.env[SEED_MODE_ENV] = "1";
  stack = await setupTestStack({
    features: [retentionFeature],
    systemHooks: [],
  });
  await unsafeCreateEntityTable(stack.db, sharedWidgetEntity, "widget");
  tdb = createTenantDb({ db: stack.db, tenantId: admin.tenantId });
});

afterAll(async () => {
  await stack.cleanup();
  if (previousSeedMode === undefined) delete process.env[SEED_MODE_ENV];
  else process.env[SEED_MODE_ENV] = previousSeedMode;
});

afterEach(async () => {
  await resetEventStore(stack, ["read_widgets"]);
});

// Seed an aggregate event of an arbitrary type with a specific createdAt through the event store's
// seed mode. Aggregate type defaults to "widget" — matches the test feature's entity type.
async function seedOldAggregateEvent(
  createdAt: Temporal.Instant,
  type: string,
  aggregateType = "widget",
): Promise<bigint> {
  const stored = await runSeedWritesAt(createdAt, () =>
    append(stack.db, {
      aggregateId: generateId(),
      aggregateType,
      tenantId: admin.tenantId,
      expectedVersion: 0,
      type,
      payload: {},
      metadata: { userId: admin.id },
    }),
  );
  return BigInt(stored.id);
}

async function appendAggregateWidget(name: string): Promise<void> {
  await executor.create({ name }, admin, tdb);
}

// Back-dated through the real write path (seed mode) so the events carry a past createdAt.
async function appendAgedAggregateWidget(name: string, daysAgo: number): Promise<void> {
  const createdAt = Temporal.Now.instant().subtract({ hours: daysAgo * 24 });
  await runSeedWritesAt(createdAt, () => appendAggregateWidget(name));
}

// --- Tests ---

describe("E.2 — explicit-aggregateTypes pruning", () => {
  test("aggregate-type events NOT named in aggregateTypes are untouched", async () => {
    // Seed an "obsolete" aggregate type + a "widget" event, both aged.
    const tenDaysAgo = Temporal.Now.instant().subtract({ hours: 240 });
    const obsoleteId = await seedOldAggregateEvent(tenDaysAgo, "obsolete.v1", "obsolete");
    const widgetId = await seedOldAggregateEvent(tenDaysAgo, "widget.legacy", "widget");

    // Disable the single consumer so the lag guard doesn't interfere. The
    // row was auto-registered by setupTestStack (strict Sprint-E mode);
    // flip its status to disabled instead of inserting a duplicate.
    await disableConsumer(stack.db, observerQn);

    // Prune only the obsolete type — widget events survive.
    const result = await pruneEvents(stack.db, {
      olderThanDays: 7,
      aggregateTypes: ["obsolete"],
    });
    expect(result.deletedCount).toBe(1);
    expect(result.aggregateTypes).toEqual(["obsolete"]);

    const remaining = await selectMany<{ id: bigint }>(stack.db, eventsTable);
    const ids = remaining.map((r) => r.id);
    expect(ids).toContain(widgetId);
    expect(ids).not.toContain(obsoleteId);
  });

  // One stream can carry two aggregate types: the unique key is (tenant, aggregate id, version).
  test("events of another type on the same aggregate id survive", async () => {
    const tenDaysAgo = Temporal.Now.instant().subtract({ hours: 240 });
    const sharedAggregateId = generateId();
    const appendAged = (aggregateType: string, expectedVersion: number) =>
      runSeedWritesAt(tenDaysAgo, () =>
        append(stack.db, {
          aggregateId: sharedAggregateId,
          aggregateType,
          tenantId: admin.tenantId,
          expectedVersion,
          type: `${aggregateType}.legacy`,
          payload: {},
          metadata: { userId: admin.id },
        }),
      );
    const obsolete = await appendAged("obsolete", 0);
    const widget = await appendAged("widget", 1);
    await disableConsumer(stack.db, observerQn);

    const result = await pruneEvents(stack.db, { olderThanDays: 7, aggregateTypes: ["obsolete"] });

    expect(result.deletedCount).toBe(1);
    const ids = (await selectMany<{ id: bigint }>(stack.db, eventsTable)).map((r) => r.id);
    expect(ids).toContain(BigInt(widget.id));
    expect(ids).not.toContain(BigInt(obsolete.id));
  });

  test("named aggregate-type events older than the cutoff are deleted; fresh ones stay", async () => {
    const tenDaysAgo = Temporal.Now.instant().subtract({ hours: 240 });
    const freshId = await seedOldAggregateEvent(
      Temporal.Now.instant(),
      "obsolete.fresh",
      "obsolete",
    );
    const staleId = await seedOldAggregateEvent(tenDaysAgo, "obsolete.stale", "obsolete");

    // Disable the auto-registered consumer so the lag guard passes — the
    // consumer is at cursor=0 and would otherwise block a prune that
    // touches higher event ids.
    await disableConsumer(stack.db, observerQn);
    const result = await pruneEvents(stack.db, {
      olderThanDays: 7,
      aggregateTypes: ["obsolete"],
    });
    expect(result.deletedCount).toBe(1);

    const remaining = await selectMany<{ id: bigint }>(stack.db, eventsTable);
    const ids = remaining.map((r) => r.id).sort();
    expect(ids).toEqual([freshId]);
    expect(ids.includes(staleId)).toBe(false);
  });

  test("dry-run reports the count but deletes nothing", async () => {
    const tenDaysAgo = Temporal.Now.instant().subtract({ hours: 240 });
    await seedOldAggregateEvent(tenDaysAgo, "obsolete.drain", "obsolete");

    await disableConsumer(stack.db, observerQn);
    const result = await pruneEvents(stack.db, {
      olderThanDays: 7,
      aggregateTypes: ["obsolete"],
      dryRun: true,
    });
    expect(result.deletedCount).toBe(1);
    expect(result.dryRun).toBe(true);

    const remaining = await selectMany(stack.db, eventsTable);
    expect(remaining).toHaveLength(1);
  });
});

describe("whole-stream pruning", () => {
  async function createWidgetAt(createdAt: Temporal.Instant, name: string): Promise<string> {
    const created = await runSeedWritesAt(createdAt, () => executor.create({ name }, admin, tdb));
    if (!created.isSuccess) throw new Error("create failed");
    return String(created.data.id);
  }

  async function updateWidgetAt(
    createdAt: Temporal.Instant,
    id: string,
    name: string,
  ): Promise<void> {
    const updated = await runSeedWritesAt(createdAt, () =>
      executor.update({ id, changes: { name } }, admin, tdb, { skipOptimisticLock: true }),
    );
    if (!updated.isSuccess) throw new Error("update failed");
  }

  async function eventCountOf(aggregateId: string): Promise<number> {
    return (await selectMany(stack.db, eventsTable, { aggregateId })).length;
  }

  test("keeps every event of a stream that has an event newer than the cutoff", async () => {
    const tenDaysAgo = Temporal.Now.instant().subtract({ hours: 240 });
    const activeId = await createWidgetAt(tenDaysAgo, "active");
    await updateWidgetAt(Temporal.Now.instant(), activeId, "active-renamed");
    const staleId = await createWidgetAt(tenDaysAgo, "stale");
    await disableConsumer(stack.db, observerQn);

    const result = await pruneEvents(stack.db, { olderThanDays: 5, aggregateTypes: ["widget"] });

    expect(result.deletedCount).toBe(1);
    expect(await eventCountOf(activeId)).toBe(2);
    expect(await eventCountOf(staleId)).toBe(0);
  });

  test("batchSize never splits a stream", async () => {
    const tenDaysAgo = Temporal.Now.instant().subtract({ hours: 240 });
    const longId = await createWidgetAt(tenDaysAgo, "long");
    await updateWidgetAt(tenDaysAgo, longId, "long-1");
    await updateWidgetAt(tenDaysAgo, longId, "long-2");
    const shortId = await createWidgetAt(tenDaysAgo, "short");
    await disableConsumer(stack.db, observerQn);

    // The stream with the lowest first event id (long) goes first, completely.
    const first = await pruneEvents(stack.db, {
      olderThanDays: 5,
      aggregateTypes: ["widget"],
      batchSize: 1,
    });
    expect(first.deletedCount).toBe(3);
    expect(await eventCountOf(longId)).toBe(0);
    expect(await eventCountOf(shortId)).toBe(1);

    const second = await pruneEvents(stack.db, {
      olderThanDays: 5,
      aggregateTypes: ["widget"],
      batchSize: 1,
    });
    expect(second.deletedCount).toBe(1);
    expect(await eventCountOf(shortId)).toBe(0);
  });
});

describe("aggregateIds filter", () => {
  test("only the named aggregate ids lose events", async () => {
    const tenDaysAgo = Temporal.Now.instant().subtract({ hours: 240 });
    const aId = await seedOldAggregateEvent(tenDaysAgo, "obsolete.a", "obsolete");
    const bId = await seedOldAggregateEvent(tenDaysAgo, "obsolete.b", "obsolete");
    await disableConsumer(stack.db, observerQn);
    const rows = await selectMany<{ id: bigint; aggregateId: string }>(stack.db, eventsTable);
    const target = rows.find((r) => r.id === aId)?.aggregateId;
    if (!target) throw new Error("seeded event missing");

    const result = await pruneEvents(stack.db, {
      olderThanDays: 7,
      aggregateTypes: ["obsolete"],
      aggregateIds: [target],
    });
    expect(result.deletedCount).toBe(1);

    const ids = (await selectMany<{ id: bigint }>(stack.db, eventsTable)).map((r) => r.id);
    expect(ids).not.toContain(aId);
    expect(ids).toContain(bId);
  });

  test("empty aggregateIds is rejected", async () => {
    await expect(
      pruneEvents(stack.db, { olderThanDays: 7, aggregateTypes: ["obsolete"], aggregateIds: [] }),
    ).rejects.toThrow("aggregateIds");
  });
});

describe("E.2 — consumer-lag guard", () => {
  test("throws ConsumerLagError when an active consumer has not caught up", async () => {
    // Append 3 aggregate events. Consumer will process only the first,
    // stop advancing, and sit at cursor=1. Then we try to prune — the
    // guard should see candidates up to id=3 and throw.
    await appendAgedAggregateWidget("one", 30);
    await appendAgedAggregateWidget("two", 30);
    await appendAgedAggregateWidget("three", 30);

    // Only let the first one through.
    await stack.eventDispatcher?.runOnce();
    // Force cursor to 1 so the guard sees "consumer at 1, max candidate 3".
    await updateMany(
      stack.db,
      eventConsumerStateTable,
      { lastProcessedEventId: 1n, status: "idle" },
      { name: observerQn },
    );

    await expect(
      pruneEvents(stack.db, {
        olderThanDays: 7,
        aggregateTypes: ["widget"],
      }),
    ).rejects.toThrow(ConsumerLagError);
  });

  test("disabled consumers are ignored by the lag guard", async () => {
    await appendAgedAggregateWidget("solo", 30);
    await stack.eventDispatcher?.runOnce();
    await disableConsumer(stack.db, observerQn);

    // Cursor is at 1 but consumer is disabled — should be skipped.
    const result = await pruneEvents(stack.db, {
      olderThanDays: 7,
      aggregateTypes: ["widget"],
    });
    expect(result.deletedCount).toBe(1);
  });
});

describe("consumer rows the registry no longer declares", () => {
  // Prod form: a renamed projection or a dropped catchUp job leaves its row behind at cursor 0.
  const removedProjectionQn = "retention:projection:removed-observer";
  const removedCatchUpJobConsumer = "job:retention:job:removed-catch-up";

  // A row nothing has touched for longer than the abandonment period (7 days).
  async function insertConsumerRowUntouchedFor(name: string, days: number): Promise<void> {
    await insertConsumerIfAbsent(stack.db, name, SHARED_INSTANCE_SENTINEL);
    await updateMany(
      stack.db,
      eventConsumerStateTable,
      { updatedAt: Temporal.Now.instant().subtract({ hours: days * 24 }) },
      { name },
    );
  }

  async function caughtUpObserverWithStaleRows(): Promise<void> {
    await appendAgedAggregateWidget("aged", 30);
    await stack.eventDispatcher?.runOnce();
    await insertConsumerRowUntouchedFor(removedProjectionQn, 8);
    await insertConsumerRowUntouchedFor(removedCatchUpJobConsumer, 8);
  }

  // Another process (a differently composed worker, an old pod mid-rollout) may still drive it.
  test("an undeclared consumer that moved recently still blocks with the registry", async () => {
    await caughtUpObserverWithStaleRows();
    await insertConsumerRowUntouchedFor("retention:projection:other-process", 6);

    const pruning = pruneEvents(stack.db, {
      olderThanDays: 7,
      aggregateTypes: ["widget"],
      registry: stack.registry,
    });

    await expect(pruning).rejects.toThrow(ConsumerLagError);
    await expect(pruning).rejects.toMatchObject({
      laggingConsumer: "retention:projection:other-process",
    });
  });

  test("without the registry the stale rows still block the prune", async () => {
    await caughtUpObserverWithStaleRows();

    await expect(
      pruneEvents(stack.db, { olderThanDays: 7, aggregateTypes: ["widget"] }),
    ).rejects.toThrow(ConsumerLagError);
  });

  test("with the registry undeclared rows untouched for 8 days are skipped and the prune runs", async () => {
    await caughtUpObserverWithStaleRows();

    const result = await pruneEvents(stack.db, {
      olderThanDays: 7,
      aggregateTypes: ["widget"],
      registry: stack.registry,
    });

    expect(result.deletedCount).toBe(1);
    expect(await selectMany(stack.db, eventsTable)).toHaveLength(0);
  });

  test("a registered consumer behind the candidates still throws with the registry", async () => {
    await caughtUpObserverWithStaleRows();
    await updateMany(
      stack.db,
      eventConsumerStateTable,
      { lastProcessedEventId: 0n, status: "idle" },
      { name: observerQn },
    );

    const pruning = pruneEvents(stack.db, {
      olderThanDays: 7,
      aggregateTypes: ["widget"],
      registry: stack.registry,
    });

    await expect(pruning).rejects.toThrow(ConsumerLagError);
    await expect(pruning).rejects.toMatchObject({ laggingConsumer: observerQn });
  });

  test("an unknown consumer outside the registry's projection and job names keeps blocking", async () => {
    await caughtUpObserverWithStaleRows();
    await insertConsumerRowUntouchedFor("system:consumer:retired", 8);

    const pruning = pruneEvents(stack.db, {
      olderThanDays: 7,
      aggregateTypes: ["widget"],
      registry: stack.registry,
    });

    await expect(pruning).rejects.toMatchObject({ laggingConsumer: "system:consumer:retired" });
  });
});

describe("E.2 — empty sets and input validation", () => {
  test("returns zero when nothing matches the cutoff", async () => {
    const result = await pruneEvents(stack.db, {
      olderThanDays: 365,
      aggregateTypes: ["widget"],
    });
    expect(result.deletedCount).toBe(0);
  });

  test("refuses call without olderThan or olderThanDays", async () => {
    await expect(pruneEvents(stack.db, { aggregateTypes: ["widget"] })).rejects.toThrow(
      /olderThan/,
    );
  });

  test("refuses call without aggregateTypes", async () => {
    // Typescript would catch this at compile time, but the runtime guard
    // exists for JS callers and JSON-config-driven cron pipes.
    await expect(
      pruneEvents(stack.db, { olderThanDays: 7 } as unknown as Parameters<typeof pruneEvents>[1]),
    ).rejects.toThrow(/aggregateTypes/);
  });
});

describe("stream side state follows the events", () => {
  test("a pruned stream loses its snapshot and archive marker, a kept stream keeps them", async () => {
    const old = Temporal.Now.instant().subtract({ hours: 240 });
    const keptAt = Temporal.Now.instant();
    const prunedId = generateId();
    const keptId = generateId();
    for (const [aggregateId, createdAt] of [
      [prunedId, old],
      [keptId, keptAt],
    ] as const) {
      await runSeedWritesAt(createdAt, () =>
        append(stack.db, {
          aggregateId,
          aggregateType: "widget",
          tenantId: admin.tenantId,
          expectedVersion: 0,
          type: "widget.legacy",
          payload: {},
          metadata: { userId: admin.id },
        }),
      );
      await saveSnapshot(stack.db, {
        aggregateId,
        tenantId: admin.tenantId,
        aggregateType: "widget",
        version: 1,
        state: { name: "x" },
        snapshotVersion: 1,
      });
      await archiveStream(stack.db, {
        tenantId: admin.tenantId,
        aggregateId,
        aggregateType: "widget",
        archivedBy: "ops",
      });
    }
    await disableConsumer(stack.db, observerQn);

    await pruneEvents(stack.db, { olderThanDays: 7, aggregateTypes: ["widget"] });

    const snapshots = await selectMany<{ aggregateId: string }>(stack.db, snapshotsTable, {});
    const archived = await selectMany<{ aggregateId: string }>(stack.db, archivedStreamsTable, {});
    expect(snapshots.map((row) => row.aggregateId)).toEqual([keptId]);
    expect(archived.map((row) => row.aggregateId)).toEqual([keptId]);
  });
});
