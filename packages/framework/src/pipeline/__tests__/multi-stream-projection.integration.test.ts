// Live delivery to a multi-stream projection: upcast payloads, one transaction per apply, what a
// throwing apply does to the rest, and follow-up events that carry on the chain of causes.

import { beforeEach, describe, expect, test } from "bun:test";
import { probeWriteHandler, waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { table as pgTable, text, uuid } from "../../db/dialect.ts";
import { insertOne } from "../../db/query.ts";
import { createEntity, defineFeature } from "../../engine/index.ts";
import { eventsTable, type StoredEvent } from "../../event-store/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { generateId } from "../../utils/index.ts";
import { passes, pipelineStage, plainText, projectionObserver } from "./pipeline-stage.ts";

// No unique key on eventId: a double apply shows up as two rows instead of a dead letter.
const labelTable = pgTable("read_live_labels", {
  id: uuid("id").primaryKey(),
  eventId: text("event_id").notNull(),
  label: text("label").notNull(),
});
const LABELS = { name: "live:projection:labels" };
const NOTED = "live:event:noted";
const NAMED = "live:event:named";
const FLAKY = "live:event:flaky";

let flakyCalls = 0;
const notedPayloads: unknown[] = [];
const loadedByConfirm: number[] = [];
beforeEach(() => {
  flakyCalls = 0;
  notedPayloads.length = 0;
  loadedByConfirm.length = 0;
});

const labelsFeature = defineFeature("live", (r) => {
  const noted = z.object({ label: z.string(), source: z.string() });
  r.defineEvent("noted", noted, {
    piiFields: "none",
    version: 2,
    migrations: [
      {
        fromVersion: 1,
        toVersion: 2,
        transform: (payload) => ({ ...z.object({}).loose().parse(payload), source: "upcast" }),
      },
    ],
  });
  r.defineEvent("named", z.object({ label: z.string() }), {
    piiFields: "none",
    version: 2,
    migrations: [{ fromVersion: 1, toVersion: 2, transform: { default: { label: "from-v1" } } }],
  });
  r.defineEvent("flaky", z.object({ label: z.string() }), { piiFields: "none" });

  const insertLabel = async (event: StoredEvent, tx: Parameters<typeof insertOne>[0]) => {
    const label = String(event.payload["label"]);
    await insertOne(tx, labelTable, { id: generateId(), eventId: String(event.id), label });
  };
  r.multiStreamProjection({
    name: "labels",
    table: labelTable,
    apply: {
      [NOTED]: async (event, tx) => {
        notedPayloads.push(event.payload);
        await insertLabel(event, tx);
      },
      [NAMED]: insertLabel,
      [FLAKY]: async (event, tx) => {
        await insertLabel(event, tx);
        flakyCalls += 1;
        if (flakyCalls === 1) throw new Error("flaky once");
      },
    },
  });
});

const ordersFeature = defineFeature("orders", (r) => {
  const blindAppendReason = "test fixture appends an independent fact; ordering is not under test";
  for (const name of ["opened", "placed", "confirmed", "shipped"]) {
    r.defineEvent(name, z.object({}), { piiFields: "none" });
  }
  const eventOf = (name: string, aggregateId: string) => ({
    aggregateId,
    blindAppendReason,
    aggregateType: "order",
    type: `orders:event:${name}`,
    payload: {},
  });
  r.writeHandler(
    probeWriteHandler(
      "place",
      z.object({}),
      async (ctx) => {
        const orderId = generateId();
        await ctx.events.unsafeAppend(eventOf("opened", orderId));
        await ctx.events.unsafeAppend(eventOf("placed", orderId));
      },
      TestUsers.admin.roles,
    ),
  );
  r.multiStreamProjection({
    name: "confirm",
    apply: {
      "orders:event:placed": async ({ aggregateId }, _tx, ctx) => {
        loadedByConfirm.push((await ctx.loadAggregate(aggregateId)).length);
        await ctx.unsafeAppendEvent(eventOf("confirmed", aggregateId));
      },
    },
  });
  r.multiStreamProjection({
    name: "ship",
    apply: {
      "orders:event:confirmed": async ({ aggregateId }, _tx, ctx) => {
        await ctx.unsafeAppendEvent(eventOf("shipped", aggregateId));
      },
    },
  });
});

const strict = projectionObserver("strict");
const lenient = projectionObserver("lenient", {
  errorMode: { continuous: { skipApplyErrors: true } },
});
const stage = pipelineStage({
  observers: [strict, lenient],
  features: [labelsFeature, ordersFeature],
});
const labels = async () =>
  (await stage.rows<{ label: string }>(labelTable)).map(({ label }) => label);

describe("apply", () => {
  test("gets a stored event of an older version upcast, once", async () => {
    await stage.append(NAMED, { eventVersion: 1, payload: {} });
    await stage.append(NOTED, { eventVersion: 1, payload: { label: "by-function" } });

    await waitFor(async () => {
      await passes(stage.dispatcher, 1);
      expect(await labels()).toEqual(expect.arrayContaining(["by-function", "from-v1"]));
    });
    expect((await labels()).toSorted()).toEqual(["by-function", "from-v1"]);
    expect(notedPayloads).toEqual([{ label: "by-function", source: "upcast" }]);
  });

  // An old pod meets an event of the new release during a rolling deploy.
  test("waits on an event above the known version without dying", async () => {
    await stage.append(NOTED, { eventVersion: 3, payload: { label: "newer", source: "x" } });
    await passes(stage.dispatcher, 15);

    expect(notedPayloads).toStrictEqual([]);
    expect(await labels()).toEqual([]);
    expect(await stage.stateOf(LABELS)).toMatchObject({
      status: "idle",
      attempts: 0,
      lastError: expect.stringContaining("eventVersion 3"),
      lastProcessedEventId: 0n,
    });
  });

  test("leaves no row behind when it throws, the retry writes exactly one", async () => {
    await stage.append(FLAKY, { payload: { label: "flaky" } });
    await waitFor(async () => {
      await passes(stage.dispatcher, 1);
      expect(flakyCalls).toBe(2);
    });
    expect(await labels()).toEqual(["flaky"]);
  });

  test("sees each event once and skips what it does not subscribe to", async () => {
    await stage.append("widget.renamed");
    await stage.appendWidget("only");

    const processed = async () =>
      (await stage.dispatcher.runOnce()).byConsumer[strict.name]?.processed ?? 0;
    expect(await processed()).toBeGreaterThanOrEqual(1);
    expect(await processed()).toBe(0);
    expect(strict.seen).toEqual(["only"]);
  });
});

describe("a throwing apply", () => {
  test("stops a projection by default, the event before it stays the last one seen", async () => {
    strict.poison.add("poison");
    await stage.appendWidgets("a", "poison", "c");
    await passes(stage.dispatcher, 15);

    expect(strict.seen).toEqual(["a"]);
    expect(await stage.stateOf(strict)).toMatchObject({
      status: "dead",
      lastError: expect.stringContaining("poisoned: poison"),
      lastProcessedEventId: 1n,
    });
  });

  test.each([
    ["between others", ["a", "poison", "c"], ["a", "c"]],
    ["in a row", ["poison", "poison", "survivor"], ["survivor"]],
  ])("is skipped with skipApplyErrors: %s", async (_position, names, delivered) => {
    lenient.poison.add("poison");
    await stage.appendWidgets(...names);
    await passes(stage.dispatcher, 1);

    expect(lenient.seen).toEqual(delivered);
    expect(await stage.stateOf(lenient)).toMatchObject({
      status: "idle",
      lastProcessedEventId: 3n,
    });
  });
});

test("follow-up events keep tenant and correlation and name the event they answer", async () => {
  const { admin } = TestUsers;
  const response = await stage.stack.http.writeWithHeaders("orders:write:place", {}, admin, {
    "X-Correlation-ID": "chain-xyz",
  });
  expect(response.status).toBe(200);
  const chain = () => stage.rows<StoredEvent>(eventsTable, { aggregateType: "order" });

  await passes(stage.dispatcher, 1);
  expect((await chain()).map(({ type }) => type)).toContain("orders:event:confirmed");
  await passes(stage.dispatcher, 5);

  const [opened, placed, confirmed, shipped] = (await chain()).toSorted(
    (a, b) => a.version - b.version,
  );
  const link = (name: string, cause?: StoredEvent) => ({
    type: `orders:event:${name}`,
    aggregateId: opened?.aggregateId,
    tenantId: admin.tenantId,
    correlationId: "chain-xyz",
    causationId: cause && String(cause.id),
  });
  expect(
    [opened, placed, confirmed, shipped].map((event) => ({
      type: event?.type,
      aggregateId: event?.aggregateId,
      tenantId: event?.tenantId,
      correlationId: event?.metadata.correlationId,
      causationId: event?.metadata.causationId,
    })),
  ).toEqual([
    link("opened"),
    link("placed"),
    link("confirmed", placed),
    link("shipped", confirmed),
  ]);
  expect(await chain()).toHaveLength(4);
  // What the stream held when the trigger landed.
  expect(loadedByConfirm).toEqual([2]);
});

describe("registration rejects", () => {
  const itemEntity = createEntity({
    name: "item",
    table: "read_live_items",
    fields: { name: plainText },
  });
  const apply = { "item.created": async () => {} };

  test("a projection without any apply", () => {
    expect(() =>
      defineFeature("empty", (r) => {
        r.multiStreamProjection({ name: "empty", table: labelTable, apply: {} });
      }),
    ).toThrow(/no apply handlers/);
  });

  test("the name of a single-stream projection", () => {
    expect(() =>
      defineFeature("collision", (r) => {
        r.entity(itemEntity);
        r.projection({ name: "shared", source: "item", table: labelTable, apply });
        r.multiStreamProjection({ name: "shared", table: labelTable, apply });
      }),
    ).toThrow(/already registered/);
  });
});
