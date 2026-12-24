// r.multiStreamProjection with crossTenant: events of every tenant land as rows of one target
// tenant, a rebuild yields the same rows, and a tenant-handover reassigns the moved aggregate.

import { describe, expect, test } from "bun:test";
import { deleteRows, storedEvents } from "@cosmicdrift/kumiko-testing/helpers";
import type { EscapeHatchUseEvent } from "@cosmicdrift/kumiko-types/handlers";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-types/identifiers";
import * as z from "zod";
import { integer, table as pgTable, uuid } from "../../db/dialect.ts";
import { updateMany, upsertByPk } from "../../db/query.ts";
import { defineFeature, typedPayload } from "../../engine/index.ts";
import {
  AGGREGATE_TRANSFERRED_EVENT_TYPE,
  archiveStream,
  transferAggregateStreams,
} from "../../event-store/index.ts";
import { testTenantId } from "../../seeding/seed-users.ts";
import { passes, pipelineStage } from "./pipeline-stage.ts";

const HOUSE_TENANT = testTenantId(900);
const tenantA = testTenantId(1);
const tenantB = testTenantId(2);
const crossTenant = {
  targetTenant: () => HOUSE_TENANT,
  reason: "operator figures: how many things each tenant registered",
};
const REBUILD_PARITY_CLEAR =
  "the parity check starts from an empty read table so a rebuild that writes nothing fails";

const ownerTable = pgTable("read_things_owner", {
  thingId: uuid("thing_id").primaryKey(),
  ownerTenantId: uuid("owner_tenant_id").notNull(),
  tenantId: uuid("tenant_id").notNull(),
});
const loadedTable = pgTable("read_things_loaded", {
  thingId: uuid("thing_id").primaryKey(),
  loadedEvents: integer("loaded_events").notNull(),
  tenantId: uuid("tenant_id").notNull(),
});

const REGISTERED = "things:event:registered";
const TOUCHED = "things:event:touched";
const NOTED = "things:event:noted";

const feature = defineFeature("things", (r) => {
  const registered = r.defineEvent(
    "registered",
    z.object({ loadStreamId: z.string().optional() }),
    {
      piiFields: "none",
    },
  );
  r.defineEvent("touched", z.object({}), { piiFields: "none" });
  r.defineEvent("noted", z.object({}), { piiFields: "none" });

  // Table-less on purpose: appends from the apply must still see the stream's archive row.
  r.multiStreamProjection({
    name: "noter",
    crossTenant,
    apply: {
      [TOUCHED]: async ({ aggregateId }, _tx, ctx) => {
        await ctx.unsafeAppendEvent({
          aggregateId,
          aggregateType: "things",
          type: NOTED,
          payload: {},
          blindAppendReason: "test follow-up on a stream the apply does not read",
        });
      },
    },
  });
  r.multiStreamProjection({
    name: "poison",
    crossTenant,
    apply: {
      [TOUCHED]: async () => {
        throw new Error("poison apply");
      },
    },
  });
  r.multiStreamProjection({
    name: "loaded",
    table: loadedTable,
    crossTenant,
    apply: {
      [REGISTERED]: async (event, tx, ctx) => {
        const { loadStreamId } = typedPayload(event, registered);
        const stream = await ctx.loadAggregate(loadStreamId ?? event.aggregateId);
        await upsertByPk(tx, loadedTable, {
          thingId: event.aggregateId,
          loadedEvents: stream.length,
          tenantId: HOUSE_TENANT,
        });
      },
    },
  });
  r.multiStreamProjection({
    name: "owners",
    table: ownerTable,
    crossTenant,
    apply: {
      [REGISTERED]: async ({ aggregateId: thingId, tenantId: ownerTenantId }, tx) => {
        await upsertByPk(tx, ownerTable, { thingId, ownerTenantId, tenantId: HOUSE_TENANT });
      },
      [AGGREGATE_TRANSFERRED_EVENT_TYPE]: async (event, tx) => {
        const moved = z
          .object({ aggregateId: z.string(), destinationTenantId: z.string() })
          .parse(event.payload);
        const owner = { ownerTenantId: moved.destinationTenantId };
        await updateMany(tx, ownerTable, owner, { thingId: moved.aggregateId });
      },
    },
  });
});

const OWNERS = "things:projection:owners";
const LOADED = "things:projection:loaded";
const NOTER = "things:projection:noter";
const POISON = "things:projection:poison";

function auditLog() {
  const events: EscapeHatchUseEvent[] = [];
  return {
    sink: async (event: EscapeHatchUseEvent) => {
      events.push(event);
    },
    readsOf: (handler: string) =>
      events.filter((event) => event.kind === "cross-tenant-read" && event.handler === handler),
  };
}
// Never emptied: live delivery reports a projection once per window, not once per test.
const liveAudit = auditLog();

const stage = pipelineStage({
  features: [feature],
  extraContext: { _escapeHatchAuditSink: liveAudit.sink },
});

const register = async (tenantId: string, loadStreamId?: string): Promise<string> =>
  (await stage.append(REGISTERED, { tenantId, payload: loadStreamId ? { loadStreamId } : {} }))
    .aggregateId;

// Thing id → what `field` holds; every row has to belong to the target tenant.
async function heldByHouse(table: typeof ownerTable | typeof loadedTable, field: string) {
  const rows = await stage.rows(table);
  expect(rows.filter((row) => row["tenantId"] !== HOUSE_TENANT)).toEqual([]);
  return Object.fromEntries(rows.map((row) => [String(row["thingId"]), row[field]]));
}
const owners = () => heldByHouse(ownerTable, "ownerTenantId");
const loadedEvents = () => heldByHouse(loadedTable, "loadedEvents");

async function rebuiltFromEmpty(name: string, table: typeof ownerTable | typeof loadedTable) {
  await deleteRows(stage.db, table, {}, { projectionOnly: REBUILD_PARITY_CLEAR });
  expect(await stage.rows(table)).toEqual([]);
  return stage.rebuild(name);
}

describe("rows of a crossTenant projection", () => {
  test("of every tenant are held by the target tenant, live and after a rebuild", async () => {
    const expected = {
      [await register(tenantA)]: tenantA,
      [await register(tenantA)]: tenantA,
      [await register(tenantB)]: tenantB,
    };
    await passes(stage.dispatcher, 1);
    expect(await owners()).toEqual(expected);

    expect((await rebuiltFromEmpty(OWNERS, ownerTable)).eventsProcessed).toBe(3);
    expect(await owners()).toEqual(expected);
  });

  test("follow a tenant-handover, live and after a rebuild", async () => {
    const moved = await register(tenantA);
    const stays = await register(tenantA);
    await passes(stage.dispatcher, 1);
    expect(await owners()).toEqual({ [moved]: tenantA, [stays]: tenantA });

    await stage.db.begin((tx) =>
      transferAggregateStreams(tx, {
        sourceTenantId: tenantA,
        destinationTenantId: tenantB,
        aggregateType: "things",
        aggregateIds: [moved],
        transferredBy: "test",
      }),
    );
    await passes(stage.dispatcher, 1);
    expect(await owners()).toEqual({ [moved]: tenantB, [stays]: tenantA });

    await rebuiltFromEmpty(OWNERS, ownerTable);
    expect(await owners()).toEqual({ [moved]: tenantB, [stays]: tenantA });
  });

  // loadAggregate stays bound to the tenant of the event: a foreign stream loads as empty.
  test("are built from streams of the event's own tenant only, live and in a rebuild", async () => {
    const [inA, inB] = [await register(tenantA), await register(tenantB)];
    const [inSystem, inHouse] = [await register(SYSTEM_TENANT_ID), await register(HOUSE_TENANT)];
    const expected = {
      [inA]: 1,
      [inB]: 1,
      [inSystem]: 1,
      [inHouse]: 1,
      [await register(tenantA, inSystem)]: 0,
      [await register(tenantA, inB)]: 0,
      [await register(SYSTEM_TENANT_ID, inHouse)]: 0,
    };
    await passes(stage.dispatcher, 1);
    expect(await loadedEvents()).toEqual(expected);

    await rebuiltFromEmpty(LOADED, loadedTable);
    expect(await loadedEvents()).toEqual(expected);
  });
});

describe("the audit log", () => {
  const crossTenantRead = { reason: crossTenant.reason, tenantId: HOUSE_TENANT };

  test("names projection and reason of a foreign read, live and in a rebuild", async () => {
    await register(tenantA);
    await passes(stage.dispatcher, 1);
    expect(liveAudit.readsOf(OWNERS)).toMatchObject([crossTenantRead]);

    const rebuildAudit = auditLog();
    await stage.rebuild(OWNERS, { escapeHatchAuditSink: rebuildAudit.sink });
    expect(rebuildAudit.readsOf(OWNERS)).toMatchObject([crossTenantRead]);
  });

  test("does not call it a read when the apply throws", async () => {
    await stage.append(TOUCHED, { tenantId: tenantA });
    await passes(stage.dispatcher, 1);

    expect((await stage.stateOf({ name: POISON }))?.lastError).toContain("poison apply");
    expect(liveAudit.readsOf(NOTER)).toHaveLength(1);
    expect(liveAudit.readsOf(POISON)).toEqual([]);
  });
});

describe("an append from the apply", () => {
  const typesOf = async (aggregateId: string) =>
    (await storedEvents(stage.db, { aggregateId })).map(({ type }) => type);

  test("reaches a live stream of the source tenant", async () => {
    const { aggregateId } = await stage.append(TOUCHED, { tenantId: tenantA });
    await passes(stage.dispatcher, 1);
    expect(await typesOf(aggregateId)).toEqual([TOUCHED, NOTED]);
  });

  test("is refused on an archived stream of the source tenant", async () => {
    const { aggregateId } = await stage.append(TOUCHED, { tenantId: tenantA });
    await archiveStream(stage.db, {
      tenantId: tenantA,
      aggregateId,
      aggregateType: "things",
      archivedBy: "test",
    });
    await passes(stage.dispatcher, 1);

    expect(await typesOf(aggregateId)).toEqual([TOUCHED]);
    expect((await stage.stateOf({ name: NOTER }))?.lastError).toContain("is archived");
  });
});
