// r.multiStreamProjection with crossTenant: events of every tenant land as rows of one target tenant,
// a rebuild yields the same rows, and a tenant-handover reassigns the moved aggregate.

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { deleteRows } from "@cosmicdrift/kumiko-testing/helpers";
import { resetEventStore, setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import type { EscapeHatchUseEvent } from "@cosmicdrift/kumiko-types/handlers";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-types/identifiers";
import * as z from "zod";
import { integer as pgInteger, table as pgTable, uuid as pgUuid } from "../../db/dialect.ts";
import { selectMany, updateMany, upsertByPk } from "../../db/query.ts";
import { defineFeature, typedPayload } from "../../engine/index.ts";
import { archiveStream } from "../../event-store/archive.ts";
import { append } from "../../event-store/event-store.ts";
import {
  AGGREGATE_TRANSFERRED_EVENT_TYPE,
  eventsTable,
  transferAggregateStreams,
} from "../../event-store/index.ts";
import { testTenantId } from "../../seeding/seed-users.ts";
import { getConsumerState } from "../event-dispatcher-admin.ts";
import { rebuildMultiStreamProjection } from "../index.ts";

const HOUSE_TENANT = testTenantId(900);
const tenantA = testTenantId(1);
const tenantB = testTenantId(2);
const REASON = "operator figures: how many things each tenant registered";
const REBUILD_PARITY_CLEAR =
  "the parity check starts from an empty read table so a rebuild that writes nothing fails";

// One row per thing, owned by its current tenant: a handover reassigns the owner, and a rebuild that
// reads the moved event under its new tenant ends on the same row.
const thingOwnerTable = pgTable("read_xtmsp_thing_owner", {
  thingId: pgUuid("thing_id").primaryKey(),
  ownerTenantId: pgUuid("owner_tenant_id").notNull(),
  tenantId: pgUuid("tenant_id").notNull(),
});

// The apply loads `loadStreamId ?? event.aggregateId`, including streams of other tenants. loadAggregate
// stays bound to the tenant of the event, so a stream of another tenant loads as empty, live and in a rebuild.
const thingLoadedTable = pgTable("read_xtmsp_thing_loaded", {
  thingId: pgUuid("thing_id").primaryKey(),
  loadedEvents: pgInteger("loaded_events").notNull(),
  tenantId: pgUuid("tenant_id").notNull(),
});

let thingRegisteredName = "";
let thingTouchedName = "";
let thingNotedName = "";

const feature = defineFeature("xtmsp", (r) => {
  const thingRegistered = r.defineEvent(
    "thing-registered",
    z.object({ label: z.string(), loadStreamId: z.string().optional() }),
    {
      piiFields: "none",
    },
  );
  thingRegisteredName = thingRegistered.name;
  const thingTouched = r.defineEvent("thing-touched", z.object({}), { piiFields: "none" });
  const thingNoted = r.defineEvent("thing-noted", z.object({}), { piiFields: "none" });
  thingTouchedName = thingTouched.name;
  thingNotedName = thingNoted.name;

  // Table-less on purpose: appends from a crossTenant apply must still see the stream's archive row.
  r.multiStreamProjection({
    name: "thing-noter",
    crossTenant: { targetTenant: () => HOUSE_TENANT, reason: REASON },
    apply: {
      [thingTouched.name]: async (event, _tx, ctx) => {
        await ctx.unsafeAppendEvent({
          aggregateId: event.aggregateId,
          aggregateType: "xtmsp-thing",
          type: thingNoted.name,
          payload: {},
          blindAppendReason: "test follow-up on a stream the apply does not read",
        });
      },
    },
  });

  r.multiStreamProjection({
    name: "thing-poison",
    crossTenant: { targetTenant: () => HOUSE_TENANT, reason: REASON },
    apply: {
      [thingTouched.name]: async () => {
        throw new Error("poison apply");
      },
    },
  });

  r.multiStreamProjection({
    name: "thing-loaded",
    table: thingLoadedTable,
    crossTenant: { targetTenant: () => HOUSE_TENANT, reason: REASON },
    apply: {
      [thingRegistered.name]: async (event, tx, ctx) => {
        const { loadStreamId } = typedPayload(event, thingRegistered);
        const stream = await ctx.loadAggregate(loadStreamId ?? event.aggregateId);
        await upsertByPk(tx, thingLoadedTable, {
          thingId: event.aggregateId,
          loadedEvents: stream.length,
          tenantId: HOUSE_TENANT,
        });
      },
    },
  });

  r.multiStreamProjection({
    name: "thing-owners",
    table: thingOwnerTable,
    crossTenant: { targetTenant: () => HOUSE_TENANT, reason: REASON },
    apply: {
      [thingRegistered.name]: async (event, tx) => {
        await upsertByPk(tx, thingOwnerTable, {
          thingId: event.aggregateId,
          ownerTenantId: event.tenantId,
          tenantId: HOUSE_TENANT,
        });
      },
      [AGGREGATE_TRANSFERRED_EVENT_TYPE]: async (event, tx) => {
        const moved = event.payload as { aggregateId: string; destinationTenantId: string };
        await updateMany(
          tx,
          thingOwnerTable,
          { ownerTenantId: moved.destinationTenantId },
          { thingId: moved.aggregateId },
        );
      },
    },
  });
});

const MSP_NAME = "xtmsp:projection:thing-owners";
const auditEvents: EscapeHatchUseEvent[] = [];
let stack: TestStack;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [feature],
    systemHooks: [],
    extraContext: {
      _escapeHatchAuditSink: async (event: EscapeHatchUseEvent) => {
        auditEvents.push(event);
      },
    },
  });
});

afterAll(async () => {
  await stack.cleanup();
});

afterEach(async () => {
  await resetEventStore(stack, ["read_xtmsp_thing_owner", "read_xtmsp_thing_loaded"]);
});

async function register(tenantId: string, loadStreamId?: string): Promise<string> {
  const aggregateId = crypto.randomUUID();
  await append(stack.db, {
    aggregateId,
    aggregateType: "xtmsp-thing",
    tenantId,
    expectedVersion: 0,
    type: thingRegisteredName,
    payload: { label: "thing", ...(loadStreamId !== undefined && { loadStreamId }) },
    metadata: { userId: "xtmsp-test" },
  });
  return aggregateId;
}

async function ownersByThing(): Promise<readonly string[]> {
  const rows = await selectMany<{ thingId: string; ownerTenantId: string; tenantId: string }>(
    stack.db,
    thingOwnerTable,
  );
  return rows.map((row) => `${row.thingId}|${row.ownerTenantId}|${row.tenantId}`).sort();
}

describe("r.multiStreamProjection crossTenant", () => {
  test("rows of every tenant are held by the target tenant, a rebuild yields the same rows", async () => {
    const [a1, a2, b1] = [
      await register(tenantA),
      await register(tenantA),
      await register(tenantB),
    ];
    await stack.eventDispatcher?.runOnce();

    const live = await ownersByThing();
    expect(live).toEqual(
      [
        `${a1}|${tenantA}|${HOUSE_TENANT}`,
        `${a2}|${tenantA}|${HOUSE_TENANT}`,
        `${b1}|${tenantB}|${HOUSE_TENANT}`,
      ].sort(),
    );

    await deleteRows(stack.db, thingOwnerTable, {}, { projectionOnly: REBUILD_PARITY_CLEAR });
    expect(await ownersByThing()).toEqual([]);

    const result = await rebuildMultiStreamProjection(MSP_NAME, {
      db: stack.db,
      registry: stack.registry,
    });
    expect(result.eventsProcessed).toBe(3);
    expect(await ownersByThing()).toEqual(live);
  });

  test("a tenant-handover reassigns the thing, live and after a rebuild", async () => {
    const moved = await register(tenantA);
    const stays = await register(tenantA);
    await stack.eventDispatcher?.runOnce();

    await stack.db.begin(async (tx) => {
      await transferAggregateStreams(tx, {
        sourceTenantId: tenantA,
        destinationTenantId: tenantB,
        aggregateType: "xtmsp-thing",
        aggregateIds: [moved],
        transferredBy: "xtmsp-test",
      });
    });
    await stack.eventDispatcher?.runOnce();

    const expected = [
      `${moved}|${tenantB}|${HOUSE_TENANT}`,
      `${stays}|${tenantA}|${HOUSE_TENANT}`,
    ].sort();
    expect(await ownersByThing()).toEqual(expected);

    await deleteRows(stack.db, thingOwnerTable, {}, { projectionOnly: REBUILD_PARITY_CLEAR });
    expect(await ownersByThing()).toEqual([]);

    await rebuildMultiStreamProjection(MSP_NAME, { db: stack.db, registry: stack.registry });
    expect(await ownersByThing()).toEqual(expected);
  });

  test("foreign events are audited as cross-tenant-read with projection name and reason", async () => {
    await register(tenantA);
    await stack.eventDispatcher?.runOnce();

    const reads = auditEvents.filter(
      (event) => event.kind === "cross-tenant-read" && event.handler === MSP_NAME,
    );
    expect(reads.length).toBeGreaterThanOrEqual(1);
    expect(reads[0]?.reason).toBe(REASON);
    expect(reads[0]?.tenantId).toBe(HOUSE_TENANT);
  });

  async function touchThing(archive: boolean): Promise<string> {
    const aggregateId = await register(tenantA);
    await append(stack.db, {
      aggregateId,
      aggregateType: "xtmsp-thing",
      tenantId: tenantA,
      expectedVersion: 1,
      type: thingTouchedName,
      payload: {},
      metadata: { userId: "xtmsp-test" },
    });
    if (archive) {
      await archiveStream(stack.db, {
        tenantId: tenantA,
        aggregateId,
        aggregateType: "xtmsp-thing",
        archivedBy: "xtmsp-test",
      });
    }
    await stack.eventDispatcher?.runOnce();
    return aggregateId;
  }

  const eventTypesOf = async (aggregateId: string) =>
    (await selectMany<{ type: string }>(stack.db, eventsTable, { aggregateId })).map(
      (event) => event.type,
    );

  test("loadAggregate in the apply sees the stream of the event's tenant, live and in a rebuild", async () => {
    const fromSource = await register(tenantA);
    const fromSystem = await register(SYSTEM_TENANT_ID);
    await stack.eventDispatcher?.runOnce();
    const loadedEvents = async () =>
      (await selectMany<{ thingId: string; loadedEvents: number }>(stack.db, thingLoadedTable))
        .map((row) => `${row.thingId}|${row.loadedEvents}`)
        .sort();

    // events that ask for the stream of another tenant: a source tenant asks for a system-tenant stream and
    // for a stream of another source tenant, the system tenant asks for a stream of the target tenant
    const pointsAtSystem = await register(tenantA, fromSystem);
    const fromOther = await register(tenantB);
    const pointsAtOther = await register(tenantA, fromOther);
    const fromHouse = await register(HOUSE_TENANT);
    const systemPointsAtHouse = await register(SYSTEM_TENANT_ID, fromHouse);
    await stack.eventDispatcher?.runOnce();

    const live = await loadedEvents();
    expect(live).toEqual(
      [
        `${fromSource}|1`,
        `${fromSystem}|1`,
        `${fromOther}|1`,
        `${pointsAtSystem}|0`,
        `${pointsAtOther}|0`,
        `${fromHouse}|1`,
        `${systemPointsAtHouse}|0`,
      ].sort(),
    );

    await deleteRows(stack.db, thingLoadedTable, {}, { projectionOnly: REBUILD_PARITY_CLEAR });
    expect(await loadedEvents()).toEqual([]);

    await rebuildMultiStreamProjection("xtmsp:projection:thing-loaded", {
      db: stack.db,
      registry: stack.registry,
    });
    expect(await loadedEvents()).toEqual(live);
  });

  test("an append from the apply on a live stream of the source tenant succeeds", async () => {
    const aggregateId = await touchThing(false);
    expect(await eventTypesOf(aggregateId)).toContain(thingNotedName);
  });

  test("an append from the apply on an archived stream of the source tenant is refused by the archive guard", async () => {
    const aggregateId = await touchThing(true);
    expect(await eventTypesOf(aggregateId)).not.toContain(thingNotedName);
    const state = await getConsumerState(stack.db, "xtmsp:projection:thing-noter");
    expect(state?.lastError).toContain("is archived");
  });

  test("a foreign event whose apply throws is not reported as a cross-tenant read", async () => {
    await touchThing(false);
    const state = await getConsumerState(stack.db, "xtmsp:projection:thing-poison");
    expect(state?.lastError).toContain("poison apply");
    expect(
      auditEvents.filter(
        (event) =>
          event.kind === "cross-tenant-read" && event.handler === "xtmsp:projection:thing-poison",
      ),
    ).toHaveLength(0);
  });

  test("a rebuild reports foreign events like live delivery", async () => {
    await register(tenantA);
    await stack.eventDispatcher?.runOnce();
    auditEvents.length = 0;
    await rebuildMultiStreamProjection(MSP_NAME, {
      db: stack.db,
      registry: stack.registry,
      escapeHatchAuditSink: async (event) => {
        auditEvents.push(event);
      },
    });
    expect(
      auditEvents.filter(
        (event) => event.kind === "cross-tenant-read" && event.handler === MSP_NAME,
      ),
    ).toHaveLength(1);
  });
});
