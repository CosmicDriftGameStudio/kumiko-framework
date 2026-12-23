// Gold-standard (Marten) event sourcing: domain events emitted via
// ctx.events.append land on the same aggregate stream as the auto CRUD events,
// and inline projections fire off both. This test pins the end-to-end path:
//
//   HTTP → Dispatcher → writeHandler → CRUD create (auto-event)
//                                    → ctx.events.append (domain event)
//                                    → projections for BOTH apply inline
//
// Without all three pieces wired together (registry opens defineEvent names,
// projections-runner fires on appendEvent, dispatcher routes appendEvent to
// the aggregate stream), any of the assertions below go red.
import { afterEach, describe, expect, test } from "bun:test";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { resetEventStore } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { applyStreamVersionToEntityRow } from "../../db/apply-entity-event.ts";
import {
  integer as pgInteger,
  table as pgTable,
  text as pgText,
  uuid as pgUuid,
} from "../../db/dialect.ts";
import { createEventStoreExecutor } from "../../db/event-store-executor.ts";
import { insertOne, selectMany, updateMany } from "../../db/query.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import { withExecutorManagedWrites } from "../../db/tenant-db.ts";
import { createEntity, createTextField, defineFeature } from "../../engine/index.ts";
import { loadAggregate } from "../../event-store/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { rebuildProjection } from "../projection-rebuild.ts";

// --- Entity ---

const shipmentEntity = createEntity({
  name: "domain-shipment",
  table: "read_domain_shipments",
  fields: {
    cargo: createTextField({ personal: false, reason: "test_fixture", required: true }),
    status: createTextField({ personal: false, reason: "test_fixture", required: true }),
  },
});

const shipmentTable = buildEntityTable(shipmentEntity);

// --- Read-model table (fed by the projection below) ---

const billingTable = pgTable("read_domain_shipment_billing", {
  shipmentId: pgUuid("shipment_id").primaryKey(),
  tenantId: pgUuid("tenant_id").notNull(),
  cargo: pgText("cargo").notNull(),
  totalCost: pgInteger("total_cost").notNull().default(0),
  billedMarker: pgText("billed_marker").notNull().default("pending"),
});

// --- Feature ---

const shippingFeature = defineFeature("shipping", (r) => {
  r.entity(shipmentEntity);

  // Domain event. Qualified name is "shipping:event:billed".
  const shipmentBilled = r.defineEvent("billed", z.object({ cost: z.number() }), {
    piiFields: "none",
  });

  r.projection({
    name: "shipment-billing",
    source: "domain-shipment",
    table: billingTable,
    apply: {
      // Auto CRUD event — fires on shipment create.
      "domain-shipment.created": async (event, tx) => {
        const payload = event.payload as { cargo?: string };
        await insertOne(tx, billingTable, {
          shipmentId: event.aggregateId,
          tenantId: event.tenantId,
          cargo: payload.cargo ?? "",
          totalCost: 0,
          billedMarker: "pending",
        });
      },
      // Domain event — fires on ctx.events.append. Same aggregate stream as
      // the auto-event above, so the UPDATE below targets the row that the
      // create-apply just inserted.
      [shipmentBilled.name]: async (event, tx) => {
        const payload = event.payload as { cost: number };
        await updateMany(
          tx,
          billingTable,
          { totalCost: payload.cost, billedMarker: "billed" },
          { shipmentId: event.aggregateId },
        );
      },
    },
  });

  const shipmentExecutor = createEventStoreExecutor(shipmentTable, shipmentEntity, {
    entityName: "domain-shipment",
  });

  r.writeHandler({
    name: "shipment:create",
    schema: z.object({ cargo: z.string(), status: z.string() }),
    handler: async (event, ctx) => shipmentExecutor.create(event.payload, event.user, ctx.db),
    access: { roles: ["Admin"] },
  });

  r.writeHandler({
    name: "shipment:bill",
    schema: z.object({ id: z.uuid(), cost: z.number() }),
    handler: async (event, ctx) => {
      await ctx.events.unsafeAppend({
        aggregateId: event.payload.id,
        blindAppendReason: "test fixture appends an independent fact; ordering is not under test",
        aggregateType: "domain-shipment",
        type: shipmentBilled.name,
        payload: { cost: event.payload.cost },
      });
      return { isSuccess: true as const, data: { id: event.payload.id } };
    },
    access: { roles: ["Admin"] },
  });

  r.queryHandler({
    name: "shipment:list",
    schema: z.object({ limit: z.number().optional() }),
    handler: async (query, ctx) => shipmentExecutor.list(query.payload, query.user, ctx.db),
    access: { roles: ["Admin"] },
  });

  r.queryHandler({
    name: "shipment:detail",
    schema: z.object({ id: z.uuid() }),
    handler: async (query, ctx) => shipmentExecutor.detail(query.payload, query.user, ctx.db),
    access: { roles: ["Admin"] },
  });

  // CRUD update — used by the regression test to prove that a CRUD write
  // *after* a ctx.events.append (which bumped the aggregate stream version)
  // still finds the right expectedVersion.
  r.writeHandler({
    name: "shipment:update",
    schema: z.object({
      id: z.uuid(),
      version: z.number().optional(),
      changes: z.record(z.string(), z.unknown()),
    }),
    handler: async (event, ctx) => shipmentExecutor.update(event.payload, event.user, ctx.db),
    access: { roles: ["Admin"] },
  });

  // Misuse probes — only exist so the tests below can exercise the rejection
  // paths without spinning up a second feature (that would duplicate the
  // entity and fail at registry build time).
  function probe(name: string, type: string, payload: Record<string, unknown>) {
    r.writeHandler({
      name,
      schema: z.object({ id: z.uuid() }),
      handler: async (event, ctx) => {
        await ctx.events.unsafeAppend({
          aggregateId: event.payload.id,
          blindAppendReason: "test fixture appends an independent fact; ordering is not under test",
          aggregateType: "domain-shipment",
          type,
          payload,
        });
        return { isSuccess: true as const, data: {} };
      },
      access: { roles: ["Admin"] },
    });
  }

  // never defined via r.defineEvent
  probe("shipment:bill-unregistered", "shipping:event:ghost", {});
  // cost must be a number per the defineEvent schema
  probe("shipment:bill-bad-payload", shipmentBilled.name, { cost: "definitely-not-a-number" });
});

// --- Test stack ---

const admin = TestUsers.admin;

const stack = setupTestStackForSuite(() => ({
  features: [shippingFeature],
  systemHooks: [],
}));

afterEach(async () => {
  await resetEventStore(stack, ["read_domain_shipments", "read_domain_shipment_billing"]);
});

// --- Tests ---

type Versioned = { data: { version: number } };

const createShipment = (cargo: string) =>
  stack.http.writeOk<{ id: string } & Versioned>(
    "shipping:write:shipment:create",
    { cargo, status: "loaded" },
    admin,
  );

const bill = (id: string, cost: number) =>
  stack.http.writeOk("shipping:write:shipment:bill", { id, cost }, admin);

const deliver = (id: string, version: number | undefined) =>
  stack.http.writeOk<Versioned>(
    "shipping:write:shipment:update",
    { id, version, changes: { status: "delivered" } },
    admin,
  );

async function rowVersion(id: string): Promise<number | undefined> {
  const [row] = await selectMany<{ version: number }>(stack.db, shipmentTable, { id });
  return row?.version;
}

const eventsOf = (id: string) => loadAggregate(stack.db, id, admin.tenantId);

describe("Marten gold-standard: domain events → inline projections", () => {
  test("auto CRUD event triggers projection (regression guard)", async () => {
    const data = await createShipment("Container A");

    const rows = await selectMany(stack.db, billingTable);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ shipmentId: data.id, billedMarker: "pending", totalCost: 0 });
  });

  test("ctx.events.append writes to the aggregate stream and triggers its projection", async () => {
    const created = await createShipment("Container B");

    await bill(created.id, 1500);

    const [row] = await selectMany(stack.db, billingTable, { shipmentId: created.id });
    expect(row).toMatchObject({ billedMarker: "billed", totalCost: 1500 });
  });

  test("domain event lives on the same aggregate stream as the auto event", async () => {
    // The critical Marten invariant: every event belongs to one stream.
    // The auto "created" event and the domain "billed" event must share
    // (aggregateId, aggregateType) and be ordered by version.
    const created = await createShipment("Container C");
    await bill(created.id, 999);

    const events = await eventsOf(created.id);
    expect(events).toHaveLength(2);
    expect(events.map((e) => e.type)).toEqual(["domain-shipment.created", "shipping:event:billed"]);
    expect(events.map((e) => e.version)).toEqual([1, 2]);
    expect(events.every((e) => e.aggregateType === "domain-shipment")).toBe(true);
    expect(events.every((e) => e.aggregateId === created.id)).toBe(true);
  });

  test("appendEvent with an unregistered type is rejected at the emit site", async () => {
    // No r.defineEvent for "shipping:event:ghost" — the dispatcher must
    // reject before the event reaches the events-table. Otherwise malformed
    // events would only surface at consumer-time, durably persisted.
    const created = await createShipment("Container D");

    const res = await stack.http.write(
      "shipping:write:shipment:bill-unregistered",
      { id: created.id },
      admin,
    );
    // Unknown event → InternalError → HTTP 500.
    expect(res.status).toBe(500);

    // Nothing for the ghost type is on disk.
    const events = await eventsOf(created.id);
    expect(events.some((e) => e.type === "shipping:event:ghost")).toBe(false);
  });

  test("list and detail return the stream version after ctx.events.append, usable as update base", async () => {
    const created = await createShipment("Container L");
    await bill(created.id, 10);

    const list = await stack.http.queryOk<{ rows: { id: string; version: number }[] }>(
      "shipping:query:shipment:list",
      { limit: 10 },
      admin,
    );
    const listed = list.rows.find((row) => row.id === created.id);
    expect(listed?.version).toBe(2);

    const detail = await stack.http.queryOk<Record<string, unknown>>(
      "shipping:query:shipment:detail",
      { id: created.id },
      admin,
    );
    expect(detail["version"]).toBe(2);

    const updated = await deliver(created.id, listed?.version);
    expect(updated.data.version).toBe(3);
  });

  test("ctx.events.append moves the stored row version, and a rebuild keeps it", async () => {
    const created = await createShipment("Container R");
    await bill(created.id, 5);
    expect(await rowVersion(created.id)).toBe(2);

    await rebuildProjection("shipping:projection:domain-shipment-entity", {
      db: stack.db,
      registry: stack.registry,
    });

    expect(await rowVersion(created.id)).toBe(2);
    const updated = await deliver(created.id, 2);
    expect(updated.data.version).toBe(3);
  });

  test("another tenant's events on the same aggregate id leave the row version alone", async () => {
    const created = await createShipment("Container T");
    const [createdEvent] = await eventsOf(created.id);
    if (createdEvent === undefined) throw new Error("created event missing");
    // No ambient tenant scope, as in a job or consumer: only the tenant match keeps the row apart.
    await applyStreamVersionToEntityRow(
      { ...createdEvent, tenantId: TestUsers.otherTenant.tenantId, version: 5 },
      shipmentTable,
      withExecutorManagedWrites(stack.db),
    );

    expect(await rowVersion(created.id)).toBe(1);
    const updated = await deliver(created.id, 1);
    expect(updated.data.version).toBe(2);
  });

  test("Block 0 regression: CRUD update after ctx.events.append on same stream succeeds", async () => {
    // Before Block 0, the CRUD executor read row.version as expectedVersion.
    // ctx.events.append bumps the stream past that (billed = v2), and the next
    // CRUD update would fail with events_aggregate_version_uq → version_conflict.
    // After Block 0, getStreamVersion drives expectedVersion — both writers
    // share the same stream cursor.
    const created = await createShipment("Container Z");
    // Create auto-event: stream at v1; row.version = 1
    expect(created.data.version).toBe(1);

    // ctx.events.append: stream at v2; row.version moves with the domain event
    await bill(created.id, 2500);

    // CRUD update — client presents the version it last saw (v2 is the
    // current stream version). The executor reads the stream version (2),
    // accepts payload.version=2, and appends v3.
    const updated = await deliver(created.id, 2);
    expect(updated.data.version).toBe(3);

    const events = await eventsOf(created.id);
    expect(events.map((e) => e.type)).toEqual([
      "domain-shipment.created",
      "shipping:event:billed",
      "domain-shipment.updated",
    ]);
    expect(events.map((e) => e.version)).toEqual([1, 2, 3]);
  });

  test("payload validation runs before the event hits the events-table", async () => {
    // defineEvent says cost is a number. Sending a string must abort the
    // append (via Zod) — no malformed domain event ends up durable.
    const created = await createShipment("Container E");

    const res = await stack.http.write(
      "shipping:write:shipment:bill-bad-payload",
      { id: created.id },
      admin,
    );
    expect([400, 422, 500]).toContain(res.status);

    const events = await eventsOf(created.id);
    expect(events.some((e) => e.type === "shipping:event:billed")).toBe(false);
  });
});
