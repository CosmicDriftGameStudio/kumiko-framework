import { describe, expect, test } from "bun:test";
import type { DbConnection } from "../../db/index.ts";
import {
  AGGREGATE_TYPE_ID_INDEX_NAME,
  CREATED_AT_INDEX_NAME,
  ensureSecondaryEventIndexes,
  MEMBERSHIP_PAYLOAD_TENANT_INDEX_NAME,
  MEMBERSHIP_PAYLOAD_USER_INDEX_NAME,
  TENANT_ID_INDEX_NAME,
  TYPE_ID_INDEX_NAME,
} from "../../db/queries/event-store-indexes.ts";
import { selectMany } from "../../db/query.ts";
import type { TenantId } from "../../engine/types/index.ts";
import { generateId as uuid } from "../../utils/index.ts";
import { appendRaw, appendRawBatch } from "../admin-api.ts";
import type { RawEventToAppend } from "../admin-api-internals.ts";
import { IdempotentAppendConflictError, VersionConflictError } from "../errors.ts";
import { createEventsTable, eventsTable } from "../events-schema.ts";
import {
  AGGREGATE_TRANSFER_STREAM_TYPE,
  AGGREGATE_TRANSFERRED_EVENT_TYPE,
  archiveStream,
  isStreamArchived,
  transferAggregateStreams,
} from "../index.ts";
import { loadLatestSnapshot, saveSnapshot } from "../snapshot.ts";
import { eventStoreStage, tenantA, tenantB, userA } from "./event-store-stage.ts";

const stage = eventStoreStage({ create: createEventsTable });
const { add, countEvents, load, sql } = stage;

describe("raw appends (migration import)", () => {
  const userMigration = "migration-importer";
  const legacyUser = "legacy-user-42";

  const rawEvent = (event: Partial<RawEventToAppend> = {}): RawEventToAppend => ({
    aggregateId: uuid(),
    aggregateType: "legacy-order",
    tenantId: tenantA,
    expectedVersion: 0,
    type: "legacy.order.created",
    payload: { legacyId: 100 },
    metadata: { userId: userMigration, requestId: "import-batch-1" },
    createdAt: Temporal.Instant.from("2023-01-15T10:00:00Z"),
    createdBy: legacyUser,
    ...event,
  });
  const importOne = (event?: Partial<RawEventToAppend>) => appendRaw(stage.db, rawEvent(event));
  const importBatch = (...events: Partial<RawEventToAppend>[]) =>
    appendRawBatch(stage.db, events.map(rawEvent));
  const versionsAndTypes = async (aggregateId: string) =>
    (await load(aggregateId)).map((e) => [e.version, e.type]);
  const epochMillisOf = async (aggregateId: string) =>
    (await load(aggregateId)).map((e) => e.createdAt.epochMilliseconds);

  type SpiedRunner = {
    unsafe(query: string, params?: readonly unknown[]): Promise<unknown>;
    begin(callback: (tx: object) => Promise<unknown>): Promise<unknown>;
  };

  // appendRawBatch wraps a pool runner in begin(), so the spy must follow into the tx handle.
  function spyQueries(): { db: DbConnection; queries: string[] } {
    const queries: string[] = [];
    const wrapRunner = <T extends object>(runner: T): T =>
      new Proxy(runner, {
        get(target, prop, receiver) {
          const spied = target as unknown as SpiedRunner;
          if (prop === "unsafe") {
            return (query: string, params?: readonly unknown[]) => {
              queries.push(query);
              return spied.unsafe(query, params);
            };
          }
          if (prop === "begin") {
            return (callback: (tx: object) => Promise<unknown>) =>
              spied.begin((tx) => callback(wrapRunner(tx)));
          }
          return Reflect.get(target, prop, receiver);
        },
      });
    return { db: wrapRunner(stage.db), queries };
  }

  describe("appendRaw", () => {
    test("preserves historical createdAt to the millisecond (NOT now())", async () => {
      const aggregateId = uuid();
      const createdAt = Temporal.Instant.from("2021-06-03T14:22:10.123Z");
      await importOne({ aggregateId, createdAt });
      expect(await epochMillisOf(aggregateId)).toEqual([createdAt.epochMilliseconds]);
    });

    // The runner's own id lives in metadata.userId, the legacy actor in createdBy.
    test("preserves historical createdBy (NOT metadata.userId)", async () => {
      const aggregateId = uuid();
      await importOne({ aggregateId });
      const rows = await sql<{ created_by: string }>(
        "SELECT created_by FROM kumiko_events WHERE aggregate_id = $1::uuid",
        [aggregateId],
      );
      expect(rows.map((row) => row.created_by)).toEqual([legacyUser]);
    });

    test("full payload/metadata round-trip, as with append", async () => {
      const aggregateId = uuid();
      const payload = { legacyId: 7, state: "Accepted", nested: { amount: "12.50" } };
      const metadata = {
        userId: userMigration,
        requestId: "import-batch-2",
        correlationId: "legacy-order-7",
        headers: { source: "beammycar-prod-dump" },
      };
      await importOne({ aggregateId, type: "legacy.order.accepted", payload, metadata });
      const [row] = await selectMany(stage.db, eventsTable, { aggregateId });
      expect(row?.["payload"]).toEqual(payload);
      expect(row?.["metadata"]).toEqual(metadata);
    });

    // Postgres delivers notifications in commit order: once the sentinel is seen, everything
    // committed before it has been delivered, without sleeping.
    test("does NOT fire pg_notify on EVENTS_PUBSUB_CHANNEL, unlike append", async () => {
      const channel = "kumiko_events_new";
      const sentinel = "sentinel-after-control-append";
      const notifications: string[] = [];
      const sentinelSeen = Promise.withResolvers<void>();
      const subscription = await stage.testDb.client.listen(channel, (payload: string) => {
        if (payload === sentinel) sentinelSeen.resolve();
        else notifications.push(payload);
      });
      try {
        await importOne();
        await add(uuid(), 0, "control.created");
        await sql("SELECT pg_notify($1, $2)", [channel, sentinel]);
        await sentinelSeen.promise;
        // Exactly the control append's notification.
        expect(notifications).toHaveLength(1);
      } finally {
        await subscription.unlisten();
      }
    });

    test("version_conflict on duplicate (aggregateId, expectedVersion)", async () => {
      const aggregateId = uuid();
      await importOne({ aggregateId });
      await expect(importOne({ aggregateId })).rejects.toBeInstanceOf(VersionConflictError);
    });

    test("an idempotency-key replay is not reported as a version conflict", async () => {
      const metadata = { userId: userMigration, idempotencyKey: uuid() };
      await importOne({ metadata });
      await expect(importOne({ metadata })).rejects.toBeInstanceOf(IdempotentAppendConflictError);
    });

    test("version_conflict on missing predecessor (v=5 without v=1..4)", async () => {
      await expect(importOne({ expectedVersion: 4 })).rejects.toBeInstanceOf(VersionConflictError);
      expect(await countEvents()).toBe(0);
    });

    test("writes version = expectedVersion + 1, as append does", async () => {
      const aggregateId = uuid();
      for (const expectedVersion of [0, 1, 2]) await importOne({ aggregateId, expectedVersion });
      expect((await load(aggregateId)).map((e) => e.version)).toEqual([1, 2, 3]);
    });
  });

  describe("appendRawBatch", () => {
    test("writes all events in a single INSERT statement (query-log spy)", async () => {
      const { db, queries } = spyQueries();
      const aggregateId = uuid();
      const types = ["legacy.order.created", "legacy.order.accepted", "legacy.order.canceled"];
      await appendRawBatch(
        db,
        types.map((type, expectedVersion) => rawEvent({ aggregateId, expectedVersion, type })),
      );
      const inserts = queries.filter((q) => /insert\s+into\s+"?kumiko_events"?/i.test(q));
      expect(inserts).toHaveLength(1);
      expect(await versionsAndTypes(aggregateId)).toEqual([
        [1, "legacy.order.created"],
        [2, "legacy.order.accepted"],
        [3, "legacy.order.canceled"],
      ]);
    });

    test("preserves per-event historical createdAt across the batch", async () => {
      const aggregateId = uuid();
      const times = [
        "2020-03-01T08:00:00.111Z",
        "2020-03-02T09:30:00.222Z",
        "2020-03-05T12:15:45.333Z",
      ].map((iso) => Temporal.Instant.from(iso));
      await importBatch(
        ...times.map((createdAt, expectedVersion) => ({ aggregateId, expectedVersion, createdAt })),
      );
      expect(await epochMillisOf(aggregateId)).toEqual(times.map((t) => t.epochMilliseconds));
    });

    test("atomic rollback: one conflicting event keeps the whole batch out", async () => {
      const aggregateId = uuid();
      await importOne({ aggregateId });
      await expect(importBatch({ aggregateId }, {}, {})).rejects.toBeInstanceOf(
        VersionConflictError,
      );
      expect(await countEvents()).toBe(1);
    });

    // The gap [v1, v3] collides with nothing and starts at 0, so only the contiguity check sees it.
    test.each([
      ["the first event of an aggregate misses its predecessor", [4, 5]],
      ["a gap within one aggregate (buggy mapper)", [0, 2]],
    ])("version_conflict: %s", async (_name, expectedVersions) => {
      const aggregateId = uuid();
      const batch = expectedVersions.map((expectedVersion) => ({ aggregateId, expectedVersion }));
      await expect(importBatch(...batch)).rejects.toBeInstanceOf(VersionConflictError);
      expect(await countEvents()).toBe(0);
    });

    test("contiguity is checked per aggregate: interleaved aggregates pass", async () => {
      const first = uuid();
      const second = uuid();
      await importBatch(
        { aggregateId: first },
        { aggregateId: second },
        { aggregateId: first, expectedVersion: 1 },
      );
      expect((await load(first)).map((e) => e.version)).toEqual([1, 2]);
      expect((await load(second)).map((e) => e.version)).toEqual([1]);
    });

    test("empty array is a no-op: no query, no throw", async () => {
      const { db, queries } = spyQueries();
      await appendRawBatch(db, []);
      expect(queries).toHaveLength(0);
    });

    test("each aggregate lands on its own stream with the right type", async () => {
      const order = uuid();
      const driver = uuid();
      await importBatch(
        { aggregateId: order, type: "legacy.order.created" },
        { aggregateId: driver, type: "legacy.driver.created" },
      );
      expect(await versionsAndTypes(order)).toEqual([[1, "legacy.order.created"]]);
      expect(await versionsAndTypes(driver)).toEqual([[1, "legacy.driver.created"]]);
    });
  });
});

describe("transferAggregateStreams from tenant A to tenant B", () => {
  const otherTenant: TenantId = uuid();
  const counter = "counter.incremented";

  async function seedCounter(tenantId = tenantA, aggregateId: string = uuid()): Promise<string> {
    await add(aggregateId, 0, counter, { tenantId, payload: { by: 1 } });
    return aggregateId;
  }

  const transferCounters = (...aggregateIds: string[]) =>
    transferAggregateStreams(stage.db, {
      sourceTenantId: tenantA,
      destinationTenantId: tenantB,
      aggregateType: "counter",
      aggregateIds,
      transferredBy: userA,
    });

  const eventCount = async (id: string, tenantId: TenantId) =>
    (await load(id, tenantId, { includeArchived: true })).length;
  const archivedIn = (tenantId: TenantId, id: string) => isStreamArchived(stage.db, tenantId, id);

  // Each transfer event has its OWN fresh stream; the moved aggregate's id is in the payload.
  const transferredEvents = async () =>
    (
      await sql<{ payload: Record<string, unknown> }>(
        `SELECT payload FROM kumiko_events
         WHERE tenant_id = $1 AND aggregate_type = $2 AND type = $3 ORDER BY id`,
        [tenantB, AGGREGATE_TRANSFER_STREAM_TYPE, AGGREGATE_TRANSFERRED_EVENT_TYPE],
      )
    ).map((row) => row.payload);

  test("moves events and archive marker, drops the snapshot, emits one event each", async () => {
    const first = await seedCounter();
    const second = await seedCounter();
    const stream = { aggregateId: first, tenantId: tenantA, aggregateType: "counter" };
    await saveSnapshot(stage.db, { ...stream, version: 1, state: { count: 1 } });
    await archiveStream(stage.db, { ...stream, archivedBy: "ops" });

    expect(await transferCounters(first, second)).toBe(2);

    for (const id of [first, second]) {
      expect(await eventCount(id, tenantA)).toBe(0);
      const moved = await load(id, tenantB, { includeArchived: true });
      expect(moved.map((e) => e.type)).toContain(counter);
    }
    expect(await loadLatestSnapshot(stage.db, first, tenantA)).toBeNull();
    expect(await loadLatestSnapshot(stage.db, first, tenantB)).toBeNull();

    expect(await archivedIn(tenantA, first)).toBe(false);
    expect(await archivedIn(tenantB, first)).toBe(true);
    expect(await archivedIn(tenantB, second)).toBe(false);

    const events = await transferredEvents();
    expect(events).toHaveLength(2);
    for (const aggregateId of [first, second]) {
      expect(events.find((payload) => payload["aggregateId"] === aggregateId)).toMatchObject({
        aggregateType: "counter",
        aggregateId,
        sourceTenantId: tenantA,
        destinationTenantId: tenantB,
      });
    }
  });

  test("an empty id list is a no-op", async () => {
    expect(await transferCounters()).toBe(0);
    expect(await transferredEvents()).toHaveLength(0);
  });

  test("an id without events under this tenant/aggregateType gets no event", async () => {
    expect(await transferCounters(uuid())).toBe(0);
    expect(await countEvents()).toBe(0);
  });

  test("an aggregate under an unrelated third tenant with the same id is untouched", async () => {
    const sharedId = await seedCounter(otherTenant);
    await seedCounter(tenantA, sharedId);
    await transferCounters(sharedId);
    expect(await eventCount(sharedId, otherTenant)).toBe(1);
    expect(await eventCount(sharedId, tenantA)).toBe(0);
  });

  // append() cannot put a second type at version 1 of one id, so the marker is written directly.
  test("another aggregate type's archive marker on the same id stays behind", async () => {
    const sharedId = await seedCounter();
    await sql(
      `INSERT INTO "kumiko_archived_streams"
         ("tenant_id", "aggregate_id", "aggregate_type", "archived_by") VALUES ($1, $2, $3, $4)`,
      [tenantA, sharedId, "widget", "ops"],
    );
    expect(await transferCounters(sharedId)).toBe(1);
    expect(await archivedIn(tenantA, sharedId)).toBe(true);
    expect(await archivedIn(tenantB, sharedId)).toBe(false);
  });

  test("refuses to split a stream whose id carries events of two aggregate types", async () => {
    const mixedId = await seedCounter();
    await add(mixedId, 1, "widget.touched");
    await expect(transferCounters(mixedId)).rejects.toThrow(/another aggregate type/);
    expect(await eventCount(mixedId, tenantA)).toBe(2);
    expect(await eventCount(mixedId, tenantB)).toBe(0);
  });
});

describe("secondary kumiko_events indexes", () => {
  const membership = "tenant-membership";
  const createdWithTable: [string, (string | RegExp)[]][] = [
    [MEMBERSHIP_PAYLOAD_TENANT_INDEX_NAME, ["payload", "'tenantId'", "aggregate_type", membership]],
    [MEMBERSHIP_PAYLOAD_USER_INDEX_NAME, ["'userId'", membership]],
    [TENANT_ID_INDEX_NAME, ["(tenant_id, id)"]],
    [CREATED_AT_INDEX_NAME, ["(created_at)"]],
    [AGGREGATE_TYPE_ID_INDEX_NAME, ["(aggregate_type, id)"]],
  ];

  const indexDefinitions = async (indexName: string) =>
    (
      await sql<{ indexdef: string }>(
        "SELECT indexdef FROM pg_indexes WHERE tablename = 'kumiko_events' AND indexname = $1",
        [indexName],
      )
    ).map((row) => row.indexdef);

  async function expectOneIndex(indexName: string, parts: (string | RegExp)[]) {
    const definitions = await indexDefinitions(indexName);
    expect(definitions).toHaveLength(1);
    for (const part of parts) expect(definitions[0]).toMatch(part);
  }

  // Runs before the healing cases, which would rebuild an index the table creation forgot.
  test.each(createdWithTable)("createEventsTable leaves %s", expectOneIndex);

  test.each([
    ...createdWithTable,
    [TYPE_ID_INDEX_NAME, [/\("?type"?, "?id"?\)/]] satisfies (typeof createdWithTable)[number],
  ])("ensuring again keeps one %s and heals it when dropped", async (indexName, parts) => {
    await ensureSecondaryEventIndexes(stage.db);
    await expectOneIndex(indexName, parts);
    await sql(`DROP INDEX CONCURRENTLY IF EXISTS "${indexName}"`);
    expect(await indexDefinitions(indexName)).toHaveLength(0);
    await ensureSecondaryEventIndexes(stage.db);
    await expectOneIndex(indexName, parts);
  });
});
