// r.multiStreamProjection with crossTenant: events of every tenant land as rows of one target tenant,
// a rebuild yields the same rows, and a tenant-handover reassigns the moved aggregate.

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { resetEventStore, setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import type { EscapeHatchUseEvent } from "@cosmicdrift/kumiko-types/handlers";
import * as z from "zod";
import { table as pgTable, uuid as pgUuid } from "../../db/dialect.ts";
import { selectMany, updateMany, upsertByPk } from "../../db/query.ts";
import { defineFeature } from "../../engine/index.ts";
import { append } from "../../event-store/event-store.ts";
import {
  AGGREGATE_TRANSFERRED_EVENT_TYPE,
  transferAggregateStreams,
} from "../../event-store/index.ts";
import { testTenantId } from "../../seeding/seed-users.ts";
import { rebuildMultiStreamProjection } from "../index.ts";

const HOUSE_TENANT = testTenantId(900);
const tenantA = testTenantId(1);
const tenantB = testTenantId(2);
const REASON = "operator figures: how many things each tenant registered";

// One row per thing, owned by its current tenant: a handover reassigns the owner, and a rebuild that
// reads the moved event under its new tenant ends on the same row.
const thingOwnerTable = pgTable("read_xtmsp_thing_owner", {
  thingId: pgUuid("thing_id").primaryKey(),
  ownerTenantId: pgUuid("owner_tenant_id").notNull(),
  tenantId: pgUuid("tenant_id").notNull(),
});

let thingRegisteredName = "";

const feature = defineFeature("xtmsp", (r) => {
  const thingRegistered = r.defineEvent("thing-registered", z.object({ label: z.string() }), {
    piiFields: "none",
  });
  thingRegisteredName = thingRegistered.name;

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
  await resetEventStore(stack, ["read_xtmsp_thing_owner"]);
});

async function register(tenantId: string): Promise<string> {
  const aggregateId = crypto.randomUUID();
  await append(stack.db, {
    aggregateId,
    aggregateType: "xtmsp-thing",
    tenantId,
    expectedVersion: 0,
    type: thingRegisteredName,
    payload: { label: "thing" },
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
});
