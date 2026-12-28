import { beforeAll, describe, expect, test } from "bun:test";
import {
  createBarrier,
  waitFor,
  withoutAmbientTemporal,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { DbRunner } from "../../db/index.ts";
import { transaction } from "../../db/query.ts";
import { createTenantDb, type TenantDb } from "../../db/tenant-db.ts";
import type { TenantId } from "../../engine/types/index.ts";
import { AccessDeniedError, InternalError } from "../../errors/index.ts";
import { generateId as uuid } from "../../utils/index.ts";
import { appendMany } from "../append-many.ts";
import { IdempotentAppendConflictError } from "../errors.ts";
import {
  appendEventInTenantDb,
  getStreamVersionInTenantDb,
  loadAggregate,
  VersionConflictError,
} from "../index.ts";
import { appendProvenanceEvent, type ProvenanceEventInput } from "../provenance-append.ts";
import { caught, eventStoreStage, tenantA, tenantB, userA } from "./event-store-stage.ts";

const stage = eventStoreStage();
const { add, addAll, countEvents, load, sql } = stage;

const inTenantA = (db: DbRunner = stage.db) => createTenantDb({ db, tenantId: tenantA });
const notFromCreateTenantDb = { tenantId: tenantA, mode: "tenant" } as unknown as TenantDb;

async function conflictOf(promise: Promise<unknown>): Promise<VersionConflictError> {
  const error = await caught(promise);
  if (!(error instanceof VersionConflictError)) {
    throw new Error("expected VersionConflictError", { cause: error });
  }
  return error;
}

describe("append + load", () => {
  test("the first event gets version 1 and round-trips via loadAggregate", async () => {
    const aggregateId = uuid();
    const stored = await add(aggregateId, 0, "task.created", { payload: { title: "Buy milk" } });

    expect(stored.version).toBe(1);
    expect(stored.id).toBeDefined();
    const events = await load(aggregateId);
    expect(events.map((e) => [e.type, e.payload, e.metadata.userId])).toEqual([
      ["task.created", { title: "Buy milk" }, userA],
    ]);
  });

  test("subsequent append doesn't rely on globalThis.Temporal", async () => {
    const aggregateId = uuid();
    await add(aggregateId, 0, "task.created");
    await withoutAmbientTemporal(async () => {
      const second = await add(aggregateId, 1, "task.updated");
      expect(second.version).toBe(2);
      expect(second.createdAt).toBeDefined();
    });
  });

  test("subsequent appends increment version and are ordered", async () => {
    const aggregateId = uuid();
    await addAll(aggregateId, ["task.created", "task.updated", "task.completed"]);
    expect((await load(aggregateId)).map((e) => [e.version, e.type])).toEqual([
      [1, "task.created"],
      [2, "task.updated"],
      [3, "task.completed"],
    ]);
  });

  // Bun.SQL double encoding once stored a jsonb string scalar. The typed read path parses it back,
  // so only SQL consumers (payload->>'x', GDPR pipeline, MSP replays) saw it: check in SQL.
  test("first AND subsequent append store payload/metadata as jsonb objects", async () => {
    const aggregateId = uuid();
    await add(aggregateId, 0, "task.created", { payload: { title: "T" } });
    await add(aggregateId, 1, "task.updated", { payload: { title: "T2", nested: { deep: true } } });

    const rows = await sql(
      `SELECT jsonb_typeof(payload) AS payload, jsonb_typeof(metadata) AS metadata,
              payload->>'title' AS title
       FROM kumiko_events WHERE aggregate_id = $1 ORDER BY version`,
      [aggregateId],
    );
    expect([...rows]).toEqual([
      { payload: "object", metadata: "object", title: "T" },
      { payload: "object", metadata: "object", title: "T2" },
    ]);
  });

  test("metadata.headers (Marten free key/value) round-trips via append + load", async () => {
    const aggregateId = uuid();
    const headers = { abTestBucket: "control", sdkVersion: 42, betaFeatures: true };
    const changedHeaders = { ...headers, sdkVersion: 43 };
    await add(aggregateId, 0, "task.created", { metadata: { headers } });
    // Subsequent events use the WHERE-EXISTS raw-SQL path; headers must survive that too.
    await add(aggregateId, 1, "task.updated", { metadata: { headers: changedHeaders } });

    const events = await load(aggregateId);
    expect(events.map((e) => e.metadata.headers)).toStrictEqual([headers, changedHeaders]);
  });

  // Idempotency is an HTTP-level concern (Redis); one request may write N events.
  test("two events with the same requestId both persist: it is only a trace marker", async () => {
    const requestId = uuid();
    const first = await add(uuid(), 0, "task.created", { metadata: { requestId } });
    const second = await add(uuid(), 0, "task.created", { metadata: { requestId } });
    expect([first, second].map((e) => e.metadata.requestId)).toStrictEqual([requestId, requestId]);
    expect(first.aggregateId).not.toBe(second.aggregateId);
  });

  test("cross-tenant append at same aggregateId is rejected", async () => {
    const aggregateId = uuid();
    await add(aggregateId, 0, "task.created");
    await expect(add(aggregateId, 1, "task.updated", { tenantId: tenantB })).rejects.toThrow(
      VersionConflictError,
    );
    expect(await load(aggregateId)).toHaveLength(1);
    expect(await load(aggregateId, tenantB)).toHaveLength(0);
  });
});

describe("appendMany keeps tenants apart", () => {
  const updated = (aggregateId: string, tenantId: TenantId) => ({
    aggregateId,
    aggregateType: "task",
    tenantId,
    expectedVersion: 1,
    type: "task.updated",
    payload: {},
    metadata: { userId: userA },
  });

  test("a batch over two tenants is refused whole", async () => {
    const own = uuid();
    const foreign = uuid();
    await add(own, 0, "task.created");
    await add(foreign, 0, "task.created", { tenantId: tenantB });
    await expect(
      appendMany(stage.db, [updated(own, tenantA), updated(foreign, tenantB)]),
    ).rejects.toThrow(/tenant/);
    expect(await countEvents()).toBe(2);
  });

  test("another tenant's stream is no predecessor", async () => {
    const aggregateId = uuid();
    await add(aggregateId, 0, "task.created");
    await conflictOf(appendMany(stage.db, [updated(aggregateId, tenantB)]));
    expect(await countEvents()).toBe(1);
  });
});

describe("idempotency key", () => {
  // A retried command after the Redis guard missed its window: other aggregate, version 0 again.
  test("a reused key on a new aggregate conflicts", async () => {
    const second = uuid();
    const metadata = { idempotencyKey: uuid() };
    await add(uuid(), 0, "task.created", { metadata });
    await expect(add(second, 0, "task.created", { metadata })).rejects.toThrow(
      IdempotentAppendConflictError,
    );
    expect(await load(second)).toHaveLength(0);
  });

  // Goes through insertSubsequentEventRow's INSERT ... WHERE EXISTS, not insertFirstEvent.
  test("a subsequent append (expectedVersion > 0) also enforces the key", async () => {
    const aggregateId = uuid();
    const metadata = { idempotencyKey: uuid() };
    await add(aggregateId, 0, "task.created");
    await add(aggregateId, 1, "task.updated", { metadata });
    await expect(add(aggregateId, 2, "task.updated", { metadata })).rejects.toThrow(
      IdempotentAppendConflictError,
    );
    expect(await load(aggregateId)).toHaveLength(2);
  });

  // An omitted and an undefined key both serialize to an absent one, never to a colliding null.
  test.each([
    ["the same key on a different tenant does not conflict", { idempotencyKey: uuid() }, tenantB],
    ["omitting the key allows unlimited appends", {}, tenantA],
  ])("%s", async (_name, metadata, secondTenant) => {
    const first = await add(uuid(), 0, "task.created", { metadata });
    const second = await add(uuid(), 0, "task.created", {
      tenantId: secondTenant,
      metadata: { idempotencyKey: undefined, ...metadata },
    });
    expect([first.version, second.version]).toEqual([1, 1]);
  });

  test("a key conflict in a transaction throws IdempotentAppendConflictError", async () => {
    const metadata = { idempotencyKey: `key-${uuid()}` };
    const withKey = (db?: DbRunner) => add(uuid(), 0, "task.created", { metadata, db });
    await withKey();
    await expect(transaction(stage.db, (tx) => withKey(tx))).rejects.toBeInstanceOf(
      IdempotentAppendConflictError,
    );
  });
});

describe("version conflict", () => {
  test("a stale writer (wrong expectedVersion) is rejected and writes nothing", async () => {
    const aggregateId = uuid();
    await add(aggregateId, 0, "task.created");
    await expect(add(aggregateId, 0, "task.updated")).rejects.toThrow(VersionConflictError);
    expect(await load(aggregateId)).toHaveLength(1);
  });

  test("a repeated create on the pool surfaces as VersionConflictError", async () => {
    const aggregateId = uuid();
    const create = () => add(aggregateId, 0, "task.created", { payload: { title: "dup" } });
    await create();
    await expect(create()).rejects.toBeInstanceOf(VersionConflictError);
    expect(await load(aggregateId)).toHaveLength(1);
  });

  test("concurrent writers at same expectedVersion: exactly one wins", async () => {
    const aggregateId = uuid();
    await add(aggregateId, 0, "task.created");
    const update = (title: string) => add(aggregateId, 1, "task.updated", { payload: { title } });

    const results = await Promise.allSettled([update("A"), update("B")]);
    const rejected = results.filter((r) => r.status === "rejected");
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.reason).toBeInstanceOf(VersionConflictError);
    expect(await load(aggregateId)).toHaveLength(2);
  });

  test.each([
    ["a second create reports the existing stream version", 2, 0],
    ["a stale expectedVersion reports the real stream version", 2, 1],
    ["a missing predecessor (beyond the stream) reports the real stream version", 1, 5],
    ["an unknown stream reports version 0", 0, 3],
  ])("%s", async (_name, currentVersion, expectedVersion) => {
    const aggregateId = uuid();
    await addAll(aggregateId, Array<string>(currentVersion).fill("task.updated"));
    const conflict = await conflictOf(add(aggregateId, expectedVersion, "task.updated"));
    expect(conflict).toMatchObject({ currentVersion, expectedVersion });
  });

  test("a conflict inside an outer transaction does not abort it", async () => {
    const aggregateId = uuid();
    const other = uuid();
    await add(aggregateId, 0, "task.updated");
    await transaction(stage.db, async (tx) => {
      const conflict = await conflictOf(add(aggregateId, 0, "task.updated", { db: tx }));
      expect(conflict.currentVersion).toBe(1);
      await add(other, 0, "task.updated", { db: tx });
    });
    expect(await load(other)).toHaveLength(1);
    expect(await load(aggregateId)).toHaveLength(1);
  });

  test("an append inside an outer transaction rolls back with it", async () => {
    const aggregateId = uuid();
    const rollback = new Error("roll back");
    const rolledBack = transaction(stage.db, async (tx) => {
      await add(aggregateId, 0, "task.created", { db: tx });
      throw rollback;
    });
    expect(await caught(rolledBack)).toBe(rollback);
    expect(await load(aggregateId)).toHaveLength(0);
  });

  test("a blocked writer gets the committed version; its transaction stays usable", async () => {
    const aggregateId = uuid();
    const firstAppended = createBarrier({ expected: 2 });
    const firstMayCommit = Promise.withResolvers<void>();
    const createAs = (title: string, db: DbRunner) =>
      add(aggregateId, 0, "task.created", { payload: { title }, db });

    const first = transaction(stage.db, async (tx) => {
      await createAs("first", tx);
      await firstAppended.arrive();
      await firstMayCommit.promise;
    });
    const second = firstAppended.arrive().then(() =>
      transaction(stage.db, async (tx) => ({
        conflict: await conflictOf(createAs("second", tx)),
        visibleAfter: await loadAggregate(tx, aggregateId, tenantA),
      })),
    );

    const secondIsBlocked = async () => {
      const waiting = await sql(
        `SELECT 1 FROM pg_stat_activity WHERE datname = current_database()
          AND wait_event_type = 'Lock' AND wait_event = 'transactionid'`,
      );
      return waiting.length > 0;
    };
    await waitFor(secondIsBlocked, { delays: Array.from({ length: 100 }, () => 50) });
    firstMayCommit.resolve();
    await first;
    const { conflict, visibleAfter } = await second;

    expect(conflict.currentVersion).toBe(1);
    expect(visibleAfter.map((e) => e.payload)).toEqual([{ title: "first" }]);
  });
});

describe("appendEventInTenantDb", () => {
  const appendProbe = (db: TenantDb, aggregateId: string, expectedVersion = 0) =>
    appendEventInTenantDb(db, {
      aggregateId,
      aggregateType: "probe",
      expectedVersion,
      type: "probe:event:happened",
      payload: { n: expectedVersion },
      metadata: { userId: userA },
    });

  test("the event lands in the TenantDb's tenant and the stream version follows it", async () => {
    const aggregateId = uuid();
    expect(await getStreamVersionInTenantDb(inTenantA(), aggregateId)).toBe(0);

    const stored = await appendProbe(inTenantA(), aggregateId);
    await appendProbe(inTenantA(), aggregateId, 1);

    expect(stored.tenantId).toBe(tenantA);
    expect(await getStreamVersionInTenantDb(inTenantA(), aggregateId)).toBe(2);
    expect(await load(aggregateId)).toHaveLength(2);
    expect(await load(aggregateId, tenantB)).toHaveLength(0);
  });

  test("a stale expectedVersion is a version conflict", async () => {
    const aggregateId = uuid();
    await appendProbe(inTenantA(), aggregateId);
    await expect(appendProbe(inTenantA(), aggregateId)).rejects.toThrow(VersionConflictError);
  });

  test("rolls back with the surrounding transaction", async () => {
    const aggregateId = uuid();
    const aborted = transaction(stage.db, async (tx) => {
      await appendProbe(inTenantA(tx), aggregateId);
      throw new Error("abort");
    });
    await expect(aborted).rejects.toThrow("abort");
    expect(await load(aggregateId)).toHaveLength(0);
  });

  test("a TenantDb not built by createTenantDb fails closed", async () => {
    await expect(appendProbe(notFromCreateTenantDb, uuid())).rejects.toThrow(InternalError);
    await expect(getStreamVersionInTenantDb(notFromCreateTenantDb, uuid())).rejects.toThrow(
      InternalError,
    );
  });
});

describe("appendProvenanceEvent", () => {
  let tenantDb: TenantDb;
  beforeAll(() => {
    tenantDb = inTenantA();
  });

  const type = "ai-foundation:ai-call-recorded";
  const provenanceEvent = (event: Partial<ProvenanceEventInput> = {}): ProvenanceEventInput => ({
    aggregateId: uuid(),
    aggregateType: "ai-call",
    tenantId: tenantA,
    expectedVersion: 0,
    type,
    payload: { promptVersion: "abc123" },
    metadata: { userId: userA },
    ...event,
  });

  test("expectedVersion: 0 writes the event, readable via loadAggregate", async () => {
    const event = provenanceEvent();
    await appendProvenanceEvent(tenantDb, event);
    const events = await load(event.aggregateId);
    expect(events.map((e) => [e.type, e.payload])).toEqual([[event.type, event.payload]]);
  });

  test('expectedVersion: "current" appends twice to one aggregate without a conflict', async () => {
    const event = provenanceEvent({ expectedVersion: "current" });
    await appendProvenanceEvent(tenantDb, event);
    await appendProvenanceEvent(tenantDb, event);
    expect((await load(event.aggregateId)).map((e) => e.type)).toEqual([type, type]);
  });

  test("a failing append does not poison the surrounding transaction", async () => {
    const event = provenanceEvent();
    await appendProvenanceEvent(tenantDb, event);
    await transaction(stage.db, async (tx) => {
      await expect(appendProvenanceEvent(inTenantA(tx), event)).rejects.toThrow(
        VersionConflictError,
      );
      expect((await sql<{ one: number }>("SELECT 1 AS one", [], tx))[0]?.one).toBe(1);
    });
  });

  test("a failing append outside a transaction keeps one event and the connection", async () => {
    const event = provenanceEvent();
    await appendProvenanceEvent(tenantDb, event);
    await expect(appendProvenanceEvent(tenantDb, event)).rejects.toThrow(VersionConflictError);
    expect(await load(event.aggregateId)).toHaveLength(1);

    await appendProvenanceEvent(tenantDb, { ...event, expectedVersion: 1 });
    expect(await load(event.aggregateId)).toHaveLength(2);
  });

  test("a TenantDb not built by createTenantDb fails closed", async () => {
    await expect(appendProvenanceEvent(notFromCreateTenantDb, provenanceEvent())).rejects.toThrow(
      InternalError,
    );
  });

  test.each([
    "kumiko:system:deferred-dispatch",
    "ai-call-recorded",
    ":ai-call-recorded",
    "ai-foundation:",
  ])("rejects system or unowned type %p and writes nothing", async (rejectedType) => {
    const event = provenanceEvent({ type: rejectedType });
    await expect(appendProvenanceEvent(tenantDb, event)).rejects.toThrow(InternalError);
    expect(await countEvents()).toBe(0);
  });

  test.each([
    ["tenant", () => tenantDb],
    [
      "system",
      () =>
        createTenantDb({
          db: stage.db,
          tenantId: tenantA,
          mode: "system",
          reason: "test appends events for a tenant outside a request scope",
        }),
    ],
  ])('a mode: "%s" TenantDb rejects a foreign tenantId and writes no row', async (_mode, open) => {
    const error = await caught(
      appendProvenanceEvent(open(), provenanceEvent({ tenantId: tenantB })),
    );
    expect(error).toBeInstanceOf(AccessDeniedError);
    expect(String(error)).toMatch(new RegExp(`"${tenantB}".+"${tenantA}"`));
    expect(await countEvents()).toBe(0);
  });
});
