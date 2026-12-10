import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { type BunTestDb, createTestDb } from "../../db/__tests__/query/bun-test-db.ts";
import { withEsMaintenance } from "../../db/queries/es-maintenance.ts";
import { asRawClient, transaction } from "../../db/query.ts";
import { createTenantDb, type TenantDb } from "../../db/tenant-db.ts";
import { AccessDeniedError, InternalError } from "../../errors/index.ts";
import { ensureTemporalPolyfill } from "../../time/polyfill.ts";
import { generateId as uuid } from "../../utils/index.ts";
import { loadAggregate, VersionConflictError } from "../index.ts";
import { appendProvenanceEvent, type ProvenanceEventInput } from "../provenance-append.ts";

let testDb: BunTestDb;
let tdb: TenantDb;

const tenantA = uuid();
const tenantB = uuid();

async function countAllEvents(): Promise<number> {
  const rows = await asRawClient(testDb.db).unsafe<{ n: string }>(
    "SELECT count(*)::text AS n FROM kumiko_events",
  );
  return Number(rows[0]?.n);
}

function provenanceEvent(overrides: Partial<ProvenanceEventInput>): ProvenanceEventInput {
  return {
    aggregateId: uuid(),
    aggregateType: "ai-call",
    tenantId: tenantA,
    expectedVersion: 0,
    type: "ai-foundation:ai-call-recorded",
    payload: { promptVersion: "abc123" },
    metadata: { userId: uuid() },
    ...overrides,
  };
}

beforeAll(async () => {
  await ensureTemporalPolyfill();
  testDb = await createTestDb();
  tdb = createTenantDb({ db: testDb.db, tenantId: tenantA });
});

afterAll(async () => {
  await testDb.cleanup();
});

beforeEach(async () => {
  await withEsMaintenance(testDb.db, (tx) =>
    asRawClient(tx).unsafe(`TRUNCATE kumiko_events RESTART IDENTITY`),
  );
});

describe("appendProvenanceEvent", () => {
  test("expectedVersion: 0 writes the event, readable via loadAggregate", async () => {
    const event = provenanceEvent({ expectedVersion: 0 });

    await appendProvenanceEvent(tdb, event);

    const events = await loadAggregate(testDb.db, event.aggregateId, tenantA);
    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe(event.type);
    expect(events[0]?.payload).toEqual(event.payload);
  });

  test('expectedVersion: "current" appends twice to the same aggregate without a version conflict', async () => {
    const aggregateId = uuid();

    await appendProvenanceEvent(tdb, provenanceEvent({ aggregateId, expectedVersion: "current" }));
    await appendProvenanceEvent(tdb, provenanceEvent({ aggregateId, expectedVersion: "current" }));

    const events = await loadAggregate(testDb.db, aggregateId, tenantA);
    expect(events).toHaveLength(2);
    expect(events[0]?.type).toBe("ai-foundation:ai-call-recorded");
    expect(events[1]?.type).toBe("ai-foundation:ai-call-recorded");
  });

  test("a failing append does not poison the surrounding transaction", async () => {
    const aggregateId = uuid();
    await appendProvenanceEvent(tdb, provenanceEvent({ aggregateId, expectedVersion: 0 }));

    await transaction(testDb.db, async (tx) => {
      const txTdb = createTenantDb({ db: tx, tenantId: tenantA });

      await expect(
        appendProvenanceEvent(txTdb, provenanceEvent({ aggregateId, expectedVersion: 0 })),
      ).rejects.toThrow(VersionConflictError);

      const stillUsable = await asRawClient(tx).unsafe<{ one: number }>("SELECT 1 AS one");
      expect(stillUsable[0]?.one).toBe(1);
    });
  });

  test("a failing append outside a transaction throws, leaves one event and keeps the connection usable", async () => {
    const aggregateId = uuid();
    await appendProvenanceEvent(tdb, provenanceEvent({ aggregateId, expectedVersion: 0 }));

    await expect(
      appendProvenanceEvent(tdb, provenanceEvent({ aggregateId, expectedVersion: 0 })),
    ).rejects.toThrow(VersionConflictError);

    expect(await loadAggregate(testDb.db, aggregateId, tenantA)).toHaveLength(1);

    await appendProvenanceEvent(tdb, provenanceEvent({ aggregateId, expectedVersion: 1 }));
    expect(await loadAggregate(testDb.db, aggregateId, tenantA)).toHaveLength(2);
  });

  test("a TenantDb not built by createTenantDb fails closed", async () => {
    const handBuilt = { tenantId: tenantA, mode: "tenant" } as unknown as TenantDb;

    await expect(appendProvenanceEvent(handBuilt, provenanceEvent({}))).rejects.toThrow(
      InternalError,
    );
  });

  test("rejects a kumiko:system: type and writes nothing", async () => {
    const event = provenanceEvent({ type: "kumiko:system:deferred-dispatch" });

    await expect(appendProvenanceEvent(tdb, event)).rejects.toThrow(InternalError);

    const events = await loadAggregate(testDb.db, event.aggregateId, tenantA);
    expect(events).toHaveLength(0);
  });

  test.each(["ai-call-recorded", ":ai-call-recorded", "ai-foundation:"])(
    "rejects unowned type %p and writes nothing",
    async (type) => {
      const event = provenanceEvent({ type });

      await expect(appendProvenanceEvent(tdb, event)).rejects.toThrow(InternalError);

      const events = await loadAggregate(testDb.db, event.aggregateId, tenantA);
      expect(events).toHaveLength(0);
    },
  );

  test("a foreign event.tenantId is rejected and writes no row at all", async () => {
    const event = provenanceEvent({ tenantId: tenantB });
    const before = await countAllEvents();

    await expect(appendProvenanceEvent(tdb, event)).rejects.toThrow(AccessDeniedError);
    await expect(appendProvenanceEvent(tdb, event)).rejects.toThrow(
      new RegExp(`"${tenantB}".+"${tenantA}"`),
    );

    expect(await countAllEvents()).toBe(before);
    expect(await loadAggregate(testDb.db, event.aggregateId, tenantB)).toHaveLength(0);
  });

  test('a mode: "system" TenantDb is rejected for a foreign event.tenantId too', async () => {
    const systemTdb = createTenantDb({
      db: testDb.db,
      tenantId: tenantA,
      mode: "system",
      reason: "test appends events for a tenant outside a request scope",
    });
    const event = provenanceEvent({ tenantId: tenantB });
    const before = await countAllEvents();

    await expect(appendProvenanceEvent(systemTdb, event)).rejects.toThrow(AccessDeniedError);

    expect(await countAllEvents()).toBe(before);
    expect(await loadAggregate(testDb.db, event.aggregateId, tenantB)).toHaveLength(0);
  });
});
