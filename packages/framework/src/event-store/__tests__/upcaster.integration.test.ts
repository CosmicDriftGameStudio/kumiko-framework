import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  createTestStoredEvent,
  resetPiiSubjectKmsForTests,
} from "@cosmicdrift/kumiko-testing/helpers";
import { unsafeCreateEntityTable, unsafePushTables } from "@cosmicdrift/kumiko-testing/stack";
import type { EntityDefinition, EntityEventMigration } from "@cosmicdrift/kumiko-types/fields";
import * as z from "zod";
import {
  configurePiiSubjectKms,
  decryptPiiValueForSubject,
  InMemoryKmsAdapter,
} from "../../crypto/index.ts";
import {
  integer as pgInteger,
  table as pgTable,
  text as pgText,
  uuid as pgUuid,
} from "../../db/dialect.ts";
import { createEventStoreExecutor } from "../../db/event-store-executor.ts";
import type { DbTx } from "../../db/index.ts";
import { insertOne, selectMany } from "../../db/query.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import { createTenantDb, withExecutorManagedWrites } from "../../db/tenant-db.ts";
import {
  createEntity,
  createRegistry,
  createTextField,
  defineFeature,
} from "../../engine/index.ts";
import type { Registry } from "../../engine/types/index.ts";
import { createProjectionStateTable, rebuildProjection } from "../../pipeline/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { generateId as uuid } from "../../utils/index.ts";
import { EventVersionAheadError } from "../errors.ts";
import { eventsTable, type StoredEvent } from "../index.ts";
import {
  type EventUpcasters,
  makeUpcastCtx,
  upcastStoredEvent,
  upcastStoredEvents,
} from "../upcaster.ts";
import {
  createUpcasterDeadLetterTable,
  listDeadLetters,
  upcasterDeadLetterTable,
} from "../upcaster-dead-letter.ts";
import { eventStoreStage, type Fields, keyedUnder, tenantA } from "./event-store-stage.ts";

const plainText = createTextField({ personal: false, reason: "test_fixture" });
const ownedText = createTextField({
  personal: { of: "ownerId", whenAbsent: "tenant" },
  find: "none",
});

const orderEntity = createEntity({ name: "upcast-order", fields: { customer: plainText } });
const noteV1 = createEntity({ name: "legacy-note", fields: { ref: plainText } });
// The table holds the column of either definition, so both can write to it.
const noteStorage = createEntity({
  name: "legacy-note",
  fields: { ref: plainText, refId: plainText },
});
const piiNoteV1 = createEntity({
  name: "pii-note",
  fields: { ownerId: createTextField({ personal: "ref" }), name: ownedText },
});
const runV1 = createEntity({ name: "sim-run", fields: { label: plainText } });
const binEntity = createEntity({ name: "sim-bin", fields: { runId: plainText } });

// A projection that stores the named payload fields of one event type, as the consumer sees them.
function capture(
  name: string,
  source: string,
  eventType: string,
  columns: Parameters<typeof pgTable>[1],
) {
  const table = pgTable(`read_captured_${name}`, {
    aggregateId: pgText("aggregate_id").primaryKey(),
    tenantId: pgText("tenant_id").notNull(),
    ...columns,
  });
  const store = async ({ aggregateId, tenantId, payload }: StoredEvent, tx: DbTx) => {
    const captured = Object.keys(columns).map((field) => [field, payload[field] ?? null]);
    const row = { aggregateId, tenantId, ...Object.fromEntries(captured) };
    await insertOne(withExecutorManagedWrites(tx), table, row);
  };
  return { name, source, table, apply: { [eventType]: store } };
}

const pricedOrders = capture("orders", "upcast-order", "upcastshop:event:priced", {
  totalCents: pgInteger("total_cents").notNull(),
  currency: pgText("currency").notNull(),
});
const segments = capture("segments", "upcast-order", "upcastasync:event:placed", {
  segment: pgText("segment").notNull(),
});
const noteRefs = capture("refs", "legacy-note", "legacy-note.created", {
  refId: pgUuid("ref_id").notNull(),
});
const noteNames = capture("names", "pii-note", "pii-note.created", {
  fullName: pgText("full_name"),
});
const runBins = capture("bins", "sim-run", "sim-run.created", { binCount: pgText("bin_count") });
const customerSegments = pgTable("upcast_customer_segments", {
  customerId: pgText("customer_id").primaryKey(),
  segment: pgText("segment").notNull(),
});

const entities = [orderEntity, noteStorage, piiNoteV1, runV1, binEntity];
const tables = [
  ...[pricedOrders, segments, noteRefs, noteNames, runBins].map(({ table }) => table),
  customerSegments,
];
const stage = eventStoreStage({
  tables: [
    ...[...entities.map((entity) => buildEntityTable(entity)), ...tables].map((t) => t.tableName),
    "kumiko_projections",
    "kumiko_upcaster_dead_letters",
  ],
  create: async (db) => {
    for (const entity of entities) await unsafeCreateEntityTable(db, entity, entity.name);
    await unsafePushTables(db, Object.fromEntries(tables.map((t) => [t.tableName, t])));
    await createProjectionStateTable(db);
    await createUpcasterDeadLetterTable(db);
  },
});

const admin = { ...TestUsers.admin, tenantId: tenantA };

async function createRow(entity: EntityDefinition, fields: Fields): Promise<string> {
  const executor = createEventStoreExecutor(buildEntityTable(entity), entity, {
    entityName: entity.name,
  });
  const tenantDb = createTenantDb({ db: stage.db, tenantId: tenantA });
  const created = await executor.create(fields, admin, tenantDb);
  if (!created.isSuccess) throw new Error("create failed", { cause: created.error });
  return String(created.data["id"]);
}

const rebuild = (registry: Registry, projectionName: string) =>
  rebuildProjection(projectionName, { db: stage.db, registry });
const captured = async ({ table }: ReturnType<typeof capture>) => [
  ...(await selectMany<Fields>(stage.db, table)),
];

const step = <TTransform>(fromVersion: number, toVersion: number, transform: TTransform) => ({
  fromVersion,
  toVersion,
  transform,
});
const bump = (fromVersion: number, toVersion: number) =>
  step(fromVersion, toVersion, (payload: unknown) => payload);

const orderRegistry = createRegistry([
  defineFeature("upcastshop", (r) => {
    r.entity(orderEntity);
    r.defineEvent("priced", z.object({ totalCents: z.number().int(), currency: z.string() }), {
      piiFields: "none",
      version: 3,
      migrations: [
        step(1, 2, (payload: unknown) => ({
          total: z.object({ totalEuros: z.string() }).parse(payload).totalEuros,
          currency: "EUR",
        })),
        step(2, 3, (payload: unknown) => {
          const { total, currency } = z
            .object({ total: z.string(), currency: z.string() })
            .parse(payload);
          return { totalCents: Math.round(Number(total) * 100), currency };
        }),
      ],
    });
    r.projection(pricedOrders);
  }),
]);

const priceOrder = async (eventVersion: number, payload: Fields) => {
  const id = uuid();
  await stage.add(id, 0, "upcastshop:event:priced", {
    aggregateType: "upcast-order",
    eventVersion,
    payload,
  });
  return id;
};

const failingTransform = async () => {
  throw new Error("payload malformed: missing required field");
};
const probeUpcasters: EventUpcasters = new Map([
  ["probe.broken", { currentVersion: 2, chain: new Map([[1, failingTransform]]) }],
  [
    "probe.ok",
    {
      currentVersion: 2,
      chain: new Map([
        [1, async (payload) => ({ ...z.looseObject({}).parse(payload), migrated: true })],
      ]),
    },
  ],
]);
const probeEvent = (id: string, type = "probe.broken") =>
  createTestStoredEvent({
    id,
    type,
    tenantId: tenantA,
    aggregateId: "agg-1",
    aggregateType: "probe",
    payload: { legacy: "value" },
  });

describe("upcaster: in-memory transform chain", () => {
  const upcast = (event: StoredEvent, upcasters = orderRegistry.getEventUpcasters()) =>
    upcastStoredEvent(event, upcasters, makeUpcastCtx(stage.db, tenantA));
  const priced = (overrides: Partial<StoredEvent>) =>
    createTestStoredEvent({ type: "upcastshop:event:priced", ...overrides });
  const undeclared = "some:event:never-declared";

  test.each([
    ["v1 walks v1→v2→v3", 1, { totalEuros: "19.99" }, { totalCents: 1999, currency: "EUR" }],
    [
      "v2 only needs the v2→v3 step",
      2,
      { total: "5.00", currency: "USD" },
      { totalCents: 500, currency: "USD" },
    ],
  ])("%s before reaching a consumer", async (_name, eventVersion, payload, expected) => {
    const upcasted = await upcast(priced({ eventVersion, payload }));
    expect([upcasted.eventVersion, upcasted.payload]).toEqual([3, expected]);
  });

  test.each([
    ["an already-current event", { eventVersion: 3, payload: { totalCents: 7777 } }],
    ["an unknown event type", { type: undeclared, payload: { whatever: true } }],
  ])("%s passes through as the same object", async (_name, overrides) => {
    const event = priced(overrides);
    expect(await upcast(event)).toBe(event);
  });

  test.each([
    ["an event stored above the registered version", { eventVersion: 4 }],
    ["an unregistered event type above version 1", { type: undeclared, eventVersion: 2 }],
  ])("%s is rejected", async (_name, overrides) => {
    await expect(upcast(priced(overrides))).rejects.toThrow(EventVersionAheadError);
  });

  test("a failing transform propagates its error", async () => {
    await expect(upcast(probeEvent("1"), probeUpcasters)).rejects.toThrow(/payload malformed/);
  });
});

describe("upcaster: projection rebuild walks the chain on replay", () => {
  // The projection is written against v3 only: un-upcast v1/v2 events would break it.
  test("rebuild produces current-shape state from mixed v1/v2/v3 events", async () => {
    const v1 = await priceOrder(1, { totalEuros: "10.00" });
    const v2 = await priceOrder(2, { total: "25.50", currency: "USD" });
    const v3 = await priceOrder(3, { totalCents: 9900, currency: "CHF" });

    const result = await rebuild(orderRegistry, "upcastshop:projection:orders");
    expect(result.eventsProcessed).toBe(3);
    expect(await captured(pricedOrders)).toEqual([
      { aggregateId: v1, tenantId: tenantA, totalCents: 1000, currency: "EUR" },
      { aggregateId: v2, tenantId: tenantA, totalCents: 2550, currency: "USD" },
      { aggregateId: v3, tenantId: tenantA, totalCents: 9900, currency: "CHF" },
    ]);
  });

  test("rebuild stops on an event stored above the registered version", async () => {
    await priceOrder(4, { totalCents: 1, currency: "EUR" });
    await expect(rebuild(orderRegistry, "upcastshop:projection:orders")).rejects.toThrow(
      EventVersionAheadError,
    );
  });

  test("an async transform enriches v1 events from a ctx.db lookup", async () => {
    await insertOne(stage.db, customerSegments, { customerId: "c-1", segment: "PREMIUM" });
    const enrich = async (payload: unknown, ctx: ReturnType<typeof makeUpcastCtx>) => {
      const { customerId } = z.object({ customerId: z.string() }).parse(payload);
      const [row] = await selectMany<Fields>(ctx.db, customerSegments, { customerId });
      return { customerId, segment: row?.["segment"] ?? "UNKNOWN" };
    };
    const registry = createRegistry([
      defineFeature("upcastasync", (r) => {
        r.entity(orderEntity);
        r.defineEvent("placed", z.object({ customerId: z.string(), segment: z.string() }), {
          piiFields: "none",
          version: 2,
          migrations: [step(1, 2, enrich)],
        });
        r.projection(segments);
      }),
    ]);
    const placed = { aggregateType: "upcast-order" };
    const type = "upcastasync:event:placed";
    await stage.add(uuid(), 0, type, { ...placed, payload: { customerId: "c-1" } });
    const current = { customerId: "c-2", segment: "STANDARD" };
    await stage.add(uuid(), 0, type, { ...placed, eventVersion: 2, payload: current });

    const result = await rebuild(registry, "upcastasync:projection:segments");
    expect(result.eventsProcessed).toBe(2);
    expect((await captured(segments)).map((r) => r["segment"])).toEqual(["PREMIUM", "STANDARD"]);
  });
});

// A migration without defineEvent cannot be expressed: migrations live in its options.
describe("upcaster: version chain validation", () => {
  const featureWithEvent = (version: number, migrations: ReturnType<typeof bump>[]) =>
    defineFeature("versions", (r) => {
      r.entity(orderEntity);
      r.defineEvent("changed", z.object({ x: z.number() }), {
        piiFields: "none",
        version,
        migrations,
      });
    });

  test.each([
    ["version=N with only partial migrations", 3, [bump(1, 2)], /v2.*v3|covers the step v2/],
    ["migration toVersion > event version", 1, [bump(1, 2)], /declares only version 1/],
    ["a gap in the chain", 4, [bump(1, 2), bump(3, 4)], /v2.*v3|covers the step v2/],
  ])("the registry build rejects %s", (_name, version, migrations, error) => {
    const feature = featureWithEvent(version, migrations);
    expect(() => createRegistry([feature])).toThrow(error);
  });

  test.each([
    ["multi-step jumps", 3, [bump(1, 3)], /single-step/],
    ["a duplicate step", 2, [bump(1, 2), bump(1, 2)], /already declared/],
    ["a non-positive version", 0, [], /positive integer/],
  ])("defineEvent rejects %s", (_name, version, migrations, error) => {
    expect(() => featureWithEvent(version, migrations)).toThrow(error);
  });
});

describe("upcaster error policy", () => {
  const upcast = (events: StoredEvent[], errorPolicy?: "quarantine") =>
    upcastStoredEvents(
      events,
      probeUpcasters,
      makeUpcastCtx(stage.db, tenantA),
      errorPolicy && { errorPolicy },
    );

  test("throw (default): a failing transform propagates the thrown error", async () => {
    await expect(upcast([probeEvent("1")])).rejects.toThrow(/payload malformed/);
  });

  test("throw (default): a failing transform writes NO dead-letter row", async () => {
    await expect(upcast([probeEvent("1")])).rejects.toThrow();
    expect(await listDeadLetters(stage.db)).toHaveLength(0);
  });

  test("quarantine: the failing event moves from the result to the dead letters", async () => {
    const result = await upcast([probeEvent("10", "probe.ok"), probeEvent("11")], "quarantine");
    expect(result.map((e) => [e.id, e.eventVersion, e.payload["migrated"]])).toEqual([
      ["10", 2, true],
    ]);

    const deadLetters = await listDeadLetters(stage.db);
    expect(deadLetters).toHaveLength(1);
    expect(deadLetters[0]).toMatchObject({
      eventId: "11",
      aggregateId: "agg-1",
      aggregateType: "probe",
      eventType: "probe.broken",
      fromVersion: 1,
      targetVersion: 2,
    });
    expect(deadLetters[0]?.errorMessage).toContain("payload malformed");
    expect(deadLetters[0]?.originalPayload).toEqual({ legacy: "value" });
  });

  test("listDeadLetters filters by eventType", async () => {
    await upcast([probeEvent("20"), probeEvent("21")], "quarantine");
    await insertOne(stage.db, upcasterDeadLetterTable, {
      eventId: "99",
      tenantId: tenantA,
      aggregateId: "other",
      aggregateType: "other",
      eventType: "other.broken",
      fromVersion: 1,
      targetVersion: 2,
      errorMessage: "unrelated",
      originalPayload: {},
    });
    const broken = await listDeadLetters(stage.db, { eventType: "probe.broken" });
    expect(broken.map((r) => r.eventType)).toEqual(["probe.broken", "probe.broken"]);
    expect(await listDeadLetters(stage.db)).toHaveLength(3);
  });

  test("same event quarantined twice inserts two rows (visible across deploys)", async () => {
    for (let deploy = 0; deploy < 2; deploy++) await upcast([probeEvent("30")], "quarantine");
    const rows = await selectMany(stage.db, upcasterDeadLetterTable, { eventId: "30" });
    expect(rows).toHaveLength(2);
  });
});

describe("entity event versioning", () => {
  const noteV2 = createEntity({
    name: "legacy-note",
    fields: { refId: plainText },
    eventVersion: 2,
    eventMigrations: [step(1, 2, ({ ref, ...rest }) => ({ ...rest, refId: ref }))],
  });
  const registryOf = (entity: EntityDefinition & { name: string }) =>
    createRegistry([
      defineFeature("legacy", (r) => {
        r.entity(entity);
        r.projection(noteRefs);
      }),
    ]);

  test.each([
    ["the executor stamps the entity's eventVersion", noteV2, { refId: "x" }, 2],
    ["entities without eventVersion keep writing version 1", noteV1, { ref: "x" }, 1],
  ])("%s", async (_name, entity, fields, eventVersion) => {
    const events = await stage.load(await createRow(entity, fields));
    expect(events.map((e) => [e.type, e.eventVersion])).toEqual([
      ["legacy-note.created", eventVersion],
    ]);
  });

  test("rebuild upcasts v1 events written by the old definition", async () => {
    const ref = uuid();
    await createRow(noteV1, { ref });
    await rebuild(registryOf(noteV2), "legacy:projection:refs");
    expect((await captured(noteRefs)).map((r) => r["refId"])).toEqual([ref]);
  });

  test("rebuild without the migration fails on the old payload shape", async () => {
    await createRow(noteV1, { ref: uuid() });
    await expect(rebuild(registryOf(noteV1), "legacy:projection:refs")).rejects.toThrow();
  });
});

// Documented limit: pii ciphertext is bound to its field name (AAD), so a transform that renames a
// pii field leaves a value that no longer decrypts under the new name.
describe("eventMigrations renaming a pii field", () => {
  const kms = new InMemoryKmsAdapter();
  beforeEach(() => configurePiiSubjectKms(kms));
  afterEach(resetPiiSubjectKmsForTests);

  test("rebuild completes; the value still decrypts under the old name only", async () => {
    const piiNoteV2 = createEntity({
      name: "pii-note",
      fields: { ownerId: createTextField({ personal: "ref" }), fullName: ownedText },
      eventVersion: 2,
      eventMigrations: [step(1, 2, ({ name, ...rest }) => ({ ...rest, fullName: name }))],
    });
    const registry = createRegistry([
      defineFeature("piiv2", (r) => {
        r.entity(piiNoteV2);
        r.projection(noteNames);
      }),
    ]);
    await createRow(piiNoteV1, { name: "Erika Mustermann" });
    await rebuild(registry, "piiv2:projection:names");

    const stored = String((await captured(noteNames))[0]?.["fullName"]);
    expect(stored).toStartWith(keyedUnder.tenant(tenantA));
    const decryptAs = (field: string) =>
      decryptPiiValueForSubject(kms, stored, { requestId: "test" }, field);
    expect(await decryptAs("name")).toBe("Erika Mustermann");
    await expect(decryptAs("fullName")).rejects.toThrow();
  });
});

// A created payload carries no id of its own, so an upcaster that enriches from events pointing at
// its stream can only find them through the context.
describe("eventMigrations reading related events by ctx.aggregateId", () => {
  const countBins: EntityEventMigration["transform"] = async (fields, ctx) => {
    const bins = await selectMany<StoredEvent>(ctx.db, eventsTable, {
      tenantId: ctx.tenantId,
      aggregateType: "sim-bin",
    });
    const own = bins.filter((bin) => bin.payload["runId"] === ctx.aggregateId);
    return { ...fields, binCount: String(own.length) };
  };
  const registry = createRegistry([
    defineFeature("simv2", (r) => {
      r.entity(
        createEntity({
          name: "sim-run",
          fields: { label: plainText, binCount: plainText },
          eventVersion: 2,
          eventMigrations: [step(1, 2, countBins)],
        }),
      );
      r.entity(binEntity);
      r.projection(runBins);
    }),
  ]);

  async function createRunWithTwoBins(): Promise<string> {
    const runId = await createRow(runV1, { label: "run" });
    for (const owner of [runId, runId, "another-run"]) await createRow(binEntity, { runId: owner });
    return runId;
  }

  test("rebuild fills the field from the events that point at the stream", async () => {
    const aggregateId = await createRunWithTwoBins();
    await rebuild(registry, "simv2:projection:bins");
    expect(await captured(runBins)).toEqual([{ aggregateId, tenantId: tenantA, binCount: "2" }]);
  });

  test("the live read path fills the field too", async () => {
    const events = await upcastStoredEvents(
      await stage.load(await createRunWithTwoBins()),
      registry.getEventUpcasters(),
      makeUpcastCtx(stage.db, tenantA),
    );
    expect(events.map((e) => e.payload["binCount"])).toEqual(["2"]);
  });
});
