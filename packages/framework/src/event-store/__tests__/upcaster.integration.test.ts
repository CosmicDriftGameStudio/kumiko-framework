// r.eventMigration + event_version routing (Marten upcaster).
//
// Covers the two load-bearing claims:
//   1. Stored v(N) payloads are transparently upgraded to v(current) when
//      read through the upcaster. Projections and any future aggregate
//      loader see the current shape regardless of how old the event is.
//   2. Boot-time validation refuses incomplete chains. Declaring version=3
//      with only a 1→2 migration fails immediately, so a missing upcaster
//      can never silently hand half-migrated data to consumers.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  createTestDb,
  type TestDb,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { integer as pgInteger, table as pgTable, text as pgText } from "../../db/dialect.ts";
import { createEventStoreExecutor } from "../../db/event-store-executor.ts";
import { withEsMaintenance } from "../../db/queries/es-maintenance.ts";
import { asRawClient, insertOne, selectMany } from "../../db/query.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import { createTenantDb, type TenantDb } from "../../db/tenant-db.ts";
import {
  createEntity,
  createRegistry,
  createTextField,
  defineFeature,
} from "../../engine/index.ts";
import type { StoredEvent } from "../../event-store/index.ts";
import { rebuildProjection } from "../../pipeline/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { EventVersionAheadError } from "../errors.ts";
import { append } from "../index.ts";
import { type EventUpcasters, upcastStoredEvent } from "../upcaster.ts";

// --- Fixture entity + projection table ---

const orderEntity = createEntity({
  name: "upcast-order",
  table: "read_upcast_orders",
  fields: {
    customer: createTextField({ personal: false, reason: "test_fixture", required: true }),
  },
});
const orderTable = buildEntityTable(orderEntity);

// Projection stores the UPCAST view: the v3 shape expects `totalCents` (int)
// even though the earliest writes might have stored `totalEuros` (string).
const orderSummaryTable = pgTable("read_upcast_order_summary", {
  orderId: pgText("order_id").primaryKey(),
  tenantId: pgText("tenant_id").notNull(),
  totalCents: pgInteger("total_cents").notNull(),
  currency: pgText("currency").notNull(),
});

// --- Feature: version 3 event with v1→v2 and v2→v3 migrations registered ---

const orderFeature = defineFeature("upcastshop", (r) => {
  r.entity(orderEntity);

  // v3 shape: { totalCents: int, currency: string }
  const orderPriced = r.defineEvent(
    "priced",
    z.object({ totalCents: z.number().int(), currency: z.string() }),
    {
      piiFields: "none",
      version: 3,
      migrations: [
        // v1 → v2: renamed totalEuros → total (kept as string for this step)
        {
          fromVersion: 1,
          toVersion: 2,
          transform: (payload) => {
            const p = payload as { totalEuros: string };
            return { total: p.totalEuros, currency: "EUR" };
          },
        },
        // v2 → v3: parse "total" string into integer cents
        {
          fromVersion: 2,
          toVersion: 3,
          transform: (payload) => {
            const p = payload as { total: string; currency: string };
            const euros = Number.parseFloat(p.total);
            return { totalCents: Math.round(euros * 100), currency: p.currency };
          },
        },
      ],
    },
  );

  r.projection({
    name: "order-summary",
    source: "upcast-order",
    table: orderSummaryTable,
    apply: {
      [orderPriced.name]: async (event, tx) => {
        const p = event.payload as { totalCents: number; currency: string };
        await asRawClient(tx).unsafe(
          `INSERT INTO "read_upcast_order_summary" (order_id, tenant_id, total_cents, currency) VALUES ($1, $2, $3, $4) ON CONFLICT (order_id) DO UPDATE SET total_cents = $3, currency = $4`,
          [event.aggregateId, event.tenantId, p.totalCents, p.currency],
        );
      },
    },
  });
});

// --- Test scaffolding ---

let testDb: TestDb;
let tdb: TenantDb;
const admin = TestUsers.admin;
const registry = createRegistry([orderFeature]);
const qualifiedProjectionName = "upcastshop:projection:order-summary";
const orderExecutor = createEventStoreExecutor(orderTable, orderEntity, {
  entityName: "upcast-order",
});

beforeAll(async () => {
  testDb = await createTestDb();
  await unsafeCreateEntityTable(testDb.db, orderEntity, "upcast-order");
  const { createProjectionStateTable } = await import("../../pipeline/index.ts");
  await createProjectionStateTable(testDb.db);
  await unsafePushTables(testDb.db, { upcastOrderSummary: orderSummaryTable });
  tdb = createTenantDb({ db: testDb.db, tenantId: admin.tenantId });
});

afterAll(async () => {
  await testDb.cleanup();
});

beforeEach(async () => {
  await withEsMaintenance(testDb.db, (tx) =>
    asRawClient(tx).unsafe(
      `TRUNCATE kumiko_events, read_upcast_orders, read_upcast_order_summary, kumiko_projections RESTART IDENTITY CASCADE`,
    ),
  );
});

// --- Tests ---

const rawEvent = (overrides: Partial<StoredEvent>): StoredEvent => ({
  id: "1",
  aggregateId: "00000000-0000-4000-8000-000000000001",
  aggregateType: "upcast-order",
  tenantId: admin.tenantId,
  version: 1,
  type: "upcastshop:event:priced",
  eventVersion: 1,
  payload: {},
  metadata: { userId: admin.id },
  createdAt: Temporal.Now.instant(),
  createdBy: admin.id,
  ...overrides,
});

const upcastRaw = (raw: StoredEvent, upcasters: EventUpcasters = registry.getEventUpcasters()) =>
  upcastStoredEvent(raw, upcasters, { db: testDb.db, tenantId: admin.tenantId });

const appendEvent = (
  aggregateId: string,
  eventVersion: number,
  payload: Record<string, unknown>,
  { aggregateType = "upcast-order", type = "upcastshop:event:priced" } = {},
) =>
  append(testDb.db, {
    aggregateId,
    aggregateType,
    tenantId: admin.tenantId,
    expectedVersion: 0,
    type,
    eventVersion,
    payload,
    metadata: { userId: admin.id },
  });

describe("upcaster: in-memory transform chain", () => {
  test.each([
    {
      name: "v1 payload walks v1→v2→v3 before reaching a consumer",
      eventVersion: 1,
      payload: { totalEuros: "19.99" },
      expected: { totalCents: 1999, currency: "EUR" },
    },
    {
      name: "v2 payload only needs v2→v3 step — chain short-circuits per stored version",
      eventVersion: 2,
      payload: { total: "5.00", currency: "USD" },
      expected: { totalCents: 500, currency: "USD" },
    },
  ])("$name", async ({ eventVersion, payload, expected }) => {
    const upcast = await upcastRaw(rawEvent({ eventVersion, payload }));

    expect(upcast.eventVersion).toBe(3);
    expect(upcast.payload).toEqual(expected);
  });

  test.each([
    {
      name: "already-current events pass through unchanged — fast path",
      overrides: { eventVersion: 3, payload: { totalCents: 7777, currency: "CHF" } },
    },
    {
      name: "unknown event types pass through unchanged",
      overrides: { type: "some:event:never-declared", payload: { whatever: true } },
    },
  ])("$name", async ({ overrides }) => {
    const raw = rawEvent(overrides);

    expect(await upcastRaw(raw)).toBe(raw); // identity — no rebuild allocated
  });

  test.each([
    {
      name: "an event stored above the registered version is rejected",
      overrides: { eventVersion: 4 },
    },
    {
      name: "an unregistered event type above version 1 is rejected",
      overrides: { type: "some:event:never-declared", eventVersion: 2 },
    },
  ])("$name", async ({ overrides }) => {
    await expect(upcastRaw(rawEvent(overrides))).rejects.toThrow(EventVersionAheadError);
  });

  test("a failing transform propagates its error", async () => {
    const transform = async () => {
      throw new Error("payload malformed: missing required field");
    };
    const failing: EventUpcasters = new Map([
      ["probe.broken", { currentVersion: 2, chain: new Map([[1, transform]]) }],
    ]);

    await expect(upcastRaw(rawEvent({ type: "probe.broken" }), failing)).rejects.toThrow(
      /payload malformed/,
    );
  });
});

describe("upcaster: projection rebuild walks the chain on replay", () => {
  test("rebuild produces current-shape projection state from mixed v1/v2/v3 events", async () => {
    const ord1 = "00000000-0000-4000-8000-00000000aaaa";
    const ord2 = "00000000-0000-4000-8000-00000000bbbb";
    const ord3 = "00000000-0000-4000-8000-00000000cccc";

    // Seed the entity rows so the FK-less projection stays readable even if
    // future tests add FKs.
    for (const customer of ["c1", "c2", "c3"]) {
      await orderExecutor.create({ customer }, admin, tdb);
    }

    // The projection apply is only written against v3 — without upcasting, the v1 + v2 events
    // would crash or produce garbage.
    await appendEvent(ord1, 1, { totalEuros: "10.00" });
    await appendEvent(ord2, 2, { total: "25.50", currency: "USD" });
    await appendEvent(ord3, 3, { totalCents: 9900, currency: "CHF" });

    const result = await rebuildProjection(qualifiedProjectionName, { db: testDb.db, registry });
    expect(result.eventsProcessed).toBe(3);

    const rows = await selectMany<{ orderId: string }>(testDb.db, orderSummaryTable);
    expect(rows).toHaveLength(3);
    const byId = new Map(rows.map((r) => [r.orderId, r]));
    expect(byId.get(ord1)).toMatchObject({ totalCents: 1000, currency: "EUR" });
    expect(byId.get(ord2)).toMatchObject({ totalCents: 2550, currency: "USD" });
    expect(byId.get(ord3)).toMatchObject({ totalCents: 9900, currency: "CHF" });
  });

  test("rebuild stops on an event stored above the registered version", async () => {
    await orderExecutor.create({ customer: "c-ahead" }, admin, tdb);
    await appendEvent("00000000-0000-4000-8000-00000000dddd", 4, {
      totalCents: 1,
      currency: "EUR",
    });

    await expect(
      rebuildProjection(qualifiedProjectionName, { db: testDb.db, registry }),
    ).rejects.toThrow(EventVersionAheadError);
  });
});

describe("upcaster: async (Marten AsyncOnlyEventUpcaster — DB-Lookups)", () => {
  test("async transform with ctx.db lookup walks chain via projection rebuild", async () => {
    // Reference data table that the async upcaster looks up — simulates the
    // typical case "v2 needs to enrich payload with current snapshot of a
    // reference dataset". We seed a known row and assert the rebuilt
    // projection has the enriched value.
    const customerSegments = pgTable("upcast_async_customer_segments", {
      customerId: pgText("customer_id").primaryKey(),
      segment: pgText("segment").notNull(),
    });
    await unsafePushTables(testDb.db, { upcastAsyncCustomerSegments: customerSegments });
    await insertOne(testDb.db, customerSegments, { customerId: "c-async-1", segment: "PREMIUM" });

    const asyncSummary = pgTable("upcast_async_summary", {
      orderId: pgText("order_id").primaryKey(),
      customerId: pgText("customer_id").notNull(),
      segment: pgText("segment").notNull(),
    });
    await unsafePushTables(testDb.db, { upcastAsyncSummary: asyncSummary });

    // Feature with async upcaster v1 → v2: enrich payload with segment from DB.
    const asyncFeature = defineFeature("upcastasync", (r) => {
      r.entity({ ...orderEntity, name: "upcast-async-order" });
      const placed = r.defineEvent(
        "placed",
        z.object({ customerId: z.string(), segment: z.string() }),
        {
          piiFields: "none",
          version: 2,
          migrations: [
            {
              fromVersion: 1,
              toVersion: 2,
              transform: async (payload, ctx) => {
                const p = payload as { customerId: string };
                const [row] = await selectMany(ctx.db, customerSegments, {
                  customerId: p.customerId,
                });
                return {
                  customerId: p.customerId,
                  segment: (row as { segment?: string } | undefined)?.segment ?? "UNKNOWN",
                };
              },
            },
          ],
        },
      );

      r.projection({
        name: "async-summary",
        source: "upcast-async-order",
        table: asyncSummary,
        apply: {
          [placed.name]: async (event, tx) => {
            const p = event.payload as { customerId: string; segment: string };
            await insertOne(tx, asyncSummary, {
              orderId: event.aggregateId,
              customerId: p.customerId,
              segment: p.segment,
            });
          },
        },
      });
    });

    const asyncRegistry = createRegistry([asyncFeature]);

    // Stream: one v1 event without segment + one v2 event with segment.
    // The upcaster must lift v1 to v2 via DB lookup on customer_segments.
    const orderId1 = "00000000-0000-4000-8000-00000000ddd1";
    const orderId2 = "00000000-0000-4000-8000-00000000ddd2";
    const placedEvent = {
      aggregateType: "upcast-async-order",
      type: "upcastasync:event:placed",
    };
    await appendEvent(orderId1, 1, { customerId: "c-async-1" }, placedEvent);
    await appendEvent(orderId2, 2, { customerId: "c-async-2", segment: "STANDARD" }, placedEvent);

    const result = await rebuildProjection("upcastasync:projection:async-summary", {
      db: testDb.db,
      registry: asyncRegistry,
    });
    expect(result.eventsProcessed).toBe(2);

    const rows = await selectMany<{ orderId: string; segment: string }>(testDb.db, asyncSummary);
    expect(rows).toHaveLength(2);
    const byId = new Map(rows.map((r) => [r.orderId, r]));
    // v1 → v2 via async DB lookup → segment from customer_segments.
    expect(byId.get(orderId1)?.segment).toBe("PREMIUM");
    // v2 already current → passes through unchanged.
    expect(byId.get(orderId2)?.segment).toBe("STANDARD");
  });
});

// "Migration declared but no defineEvent" is structurally impossible: migrations live in
// defineEvent's `migrations` option, so no registrar shape can express a dangling one.
const step = (fromVersion: number, toVersion: number) => ({
  fromVersion,
  toVersion,
  transform: (p: unknown) => p,
});

const shopWithEvent = (version: number, migrations: readonly ReturnType<typeof step>[]) =>
  defineFeature("versions", (r) => {
    r.entity({ ...orderEntity, name: "versioned-order" });
    r.defineEvent("changed", z.object({ x: z.number() }), {
      piiFields: "none",
      version,
      migrations: [...migrations],
    });
  });

describe("upcaster: boot-time validation", () => {
  test.each([
    {
      name: "defineEvent with version=N and only partial migrations fails at registry build",
      version: 3,
      migrations: [step(1, 2)],
      error: /v2.*v3|covers the step v2/,
    },
    {
      name: "migration toVersion > defineEvent version → rejected",
      version: 1,
      migrations: [step(1, 2)],
      error: /declares only version 1/,
    },
    {
      name: "non-contiguous (1→2 and 3→4 without 2→3) → rejected",
      version: 4,
      migrations: [step(1, 2), step(3, 4)],
      error: /v2.*v3|covers the step v2/,
    },
  ])("$name", ({ version, migrations, error }) => {
    const feature = shopWithEvent(version, migrations);
    expect(() => createRegistry([feature])).toThrow(error);
  });
});

describe("upcaster: registrar input validation", () => {
  test.each([
    {
      name: "defineEvent migrations reject multi-step jumps",
      version: 3,
      migrations: [step(1, 3)],
      error: /single-step/,
    },
    {
      name: "defineEvent migrations reject duplicate step",
      version: 2,
      migrations: [step(1, 2), step(1, 2)],
      error: /already declared/,
    },
    {
      name: "r.defineEvent rejects non-positive version",
      version: 0,
      migrations: [],
      error: /positive integer/,
    },
  ])("$name", ({ version, migrations, error }) => {
    expect(() => shopWithEvent(version, migrations)).toThrow(error);
  });
});
