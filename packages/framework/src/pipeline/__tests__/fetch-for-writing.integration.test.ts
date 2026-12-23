// Runde 3 / C.2a — ctx.events.fetchForWriting (Marten FetchForWriting equivalent).
//
// Claims pinned here:
//   1. Returns the current stream (upcasted) + its version.
//   2. expectedVersion mismatch throws VersionConflictError BEFORE any write.
//   3. appendOne reuses the handle's aggregateId/aggregateType + inherits
//      the stream version internally — a sequence of appendOne calls writes
//      consecutive versions without re-reading the DB.

import { afterEach, describe, expect, test } from "bun:test";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { createEventStoreExecutor } from "../../db/event-store-executor.ts";
import { withEsMaintenance } from "../../db/queries/es-maintenance.ts";
import { asRawClient } from "../../db/query.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import { createEntity, createTextField, defineFeature } from "../../engine/index.ts";
import { UnprocessableError, writeFailure } from "../../errors/index.ts";
import { append, loadAggregate } from "../../event-store/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";

// --- Feature ---

// Lets a test land a write between a handler's fetchForWriting and its appendOne.
let betweenFetchAndAppend: (() => Promise<void>) | undefined;

const cartEntity = createEntity({
  name: "f4wCart",
  table: "read_f4w_carts",
  fields: {
    customer: createTextField({ personal: false, reason: "test_fixture", required: true }),
  },
});

const cartTable = buildEntityTable(cartEntity);

const cartStream = (aggregateId: string) => ({ aggregateId, aggregateType: "f4wCart" });
const byAdmin = { access: { roles: ["Admin"] } };
const ok = () => ({ isSuccess: true as const, data: {} });

const cartFeature = defineFeature("f4w", (r) => {
  r.entity(cartEntity);

  const itemAdded = r.defineEvent("itemAdded", z.object({ sku: z.string(), qty: z.number() }), {
    piiFields: "none",
  });
  const checkedOut = r.defineEvent("checkedOut", z.object({ totalCents: z.number() }), {
    piiFields: "none",
  });

  const cartExecutor = createEventStoreExecutor(cartTable, cartEntity, {
    entityName: "f4wCart",
  });

  r.writeHandler({
    name: "cart:create",
    schema: z.object({ customer: z.string() }),
    handler: async (event, ctx) => cartExecutor.create(event.payload, event.user, ctx.db),
    ...byAdmin,
  });

  r.writeHandler({
    name: "cart:add-item",
    schema: z.object({ id: z.uuid(), sku: z.string(), qty: z.number() }),
    handler: async (event, ctx) => {
      const { id, sku, qty } = event.payload;
      const stream = await ctx.events.fetchForWriting(cartStream(id));
      if (stream.events.some((e) => e.type === checkedOut.name)) {
        return writeFailure(new UnprocessableError("already_checked_out"));
      }
      await stream.appendOne({ type: itemAdded.name, payload: { sku, qty } });
      return { isSuccess: true as const, data: { version: stream.version } };
    },
    ...byAdmin,
  });

  r.writeHandler({
    name: "cart:bulk-add",
    schema: z.object({ id: z.uuid(), skus: z.array(z.string()) }),
    handler: async (event, ctx) => {
      const stream = await ctx.events.fetchForWriting(cartStream(event.payload.id));
      for (const sku of event.payload.skus) {
        await stream.appendOne({ type: itemAdded.name, payload: { sku, qty: 1 } });
      }
      return { isSuccess: true as const, data: { finalVersion: stream.version } };
    },
    ...byAdmin,
  });

  r.writeHandler({
    name: "cart:checkout",
    schema: z.object({ id: z.uuid(), totalCents: z.number() }),
    handler: async (event, ctx) => {
      const { id, totalCents } = event.payload;
      const stream = await ctx.events.fetchForWriting(cartStream(id));
      await stream.appendOne({ type: checkedOut.name, payload: { totalCents } });
      return ok();
    },
    ...byAdmin,
  });

  // Exposes what the handle sees, to assert aggregateType scoping without another executor.
  r.writeHandler({
    name: "cart:fetch-info",
    schema: z.object({ id: z.uuid(), probeType: z.string() }),
    handler: async (event, ctx) => {
      const stream = await ctx.events.fetchForWriting(cartStream(event.payload.id));
      const types = stream.events.map((e) => e.type);
      const hasProbe = stream.hasEvent(event.payload.probeType);
      return { isSuccess: true as const, data: { types, hasProbe } };
    },
    ...byAdmin,
  });

  r.writeHandler({
    name: "cart:load-info",
    schema: z.object({ id: z.uuid(), asOf: z.iso.datetime().optional() }),
    handler: async (event, ctx) => {
      const { id, asOf } = event.payload;
      const events = await ctx.events.load(id, {
        aggregateType: "f4wCart",
        ...(asOf !== undefined && { asOf: Temporal.Instant.from(asOf) }),
      });
      return { isSuccess: true as const, data: { types: events.map((e) => e.type) } };
    },
    ...byAdmin,
  });

  r.writeHandler({
    name: "cart:checkout-probe",
    schema: z.object({ id: z.uuid() }),
    handler: async (event, ctx) => {
      const stream = await ctx.events.fetchForWriting(cartStream(event.payload.id));
      const beforeAppend = stream.hasEvent(checkedOut.name);
      await stream.appendOne({ type: checkedOut.name, payload: { totalCents: 1 } });
      const afterAppend = stream.hasEvent(checkedOut.name);
      return { isSuccess: true as const, data: { beforeAppend, afterAppend } };
    },
    ...byAdmin,
  });

  r.writeHandler({
    name: "cart:add-after-race",
    schema: z.object({ id: z.uuid(), sku: z.string() }),
    handler: async (event, ctx) => {
      const stream = await ctx.events.fetchForWriting(cartStream(event.payload.id));
      await betweenFetchAndAppend?.();
      const payload = { sku: event.payload.sku, qty: 1 };
      await stream.appendOne({ type: itemAdded.name, payload });
      return ok();
    },
    ...byAdmin,
  });

  r.writeHandler({
    name: "cart:add-with-occ",
    schema: z.object({ id: z.uuid(), expectedVersion: z.number(), sku: z.string() }),
    handler: async (event, ctx) => {
      const { id, expectedVersion, sku } = event.payload;
      const request = { ...cartStream(id), expectedVersion };
      const stream = await ctx.events.fetchForWriting(request);
      await stream.appendOne({ type: itemAdded.name, payload: { sku, qty: 1 } });
      return ok();
    },
    ...byAdmin,
  });
});

const admin = TestUsers.admin;

const stack = setupTestStackForSuite(() => ({ features: [cartFeature], systemHooks: [] }));

afterEach(async () => {
  betweenFetchAndAppend = undefined;
  await withEsMaintenance(stack.db, (tx) =>
    asRawClient(tx).unsafe(
      `TRUNCATE kumiko_events, read_f4w_carts, kumiko_event_consumers RESTART IDENTITY CASCADE`,
    ),
  );
  await stack.eventDispatcher?.ensureRegistered();
});

const command = (name: string) => `f4w:write:cart:${name}`;

function run<T = unknown>(name: string, payload: object) {
  return stack.http.writeOk<T>(command(name), payload, admin);
}

async function attempt(name: string, payload: object) {
  const res = await stack.http.write(command(name), payload, admin);
  const body = (await res.json()) as { isSuccess: boolean; error?: { code?: string } };
  return { status: res.status, body };
}

const createCart = async (customer: string) =>
  (await run<{ id: string }>("create", { customer })).id;

// Another aggregateType on the same aggregateId, outside the cart executor entirely.
const plantForeignEvent = (aggregateId: string) =>
  append(stack.db, {
    aggregateId,
    aggregateType: "reservation",
    tenantId: admin.tenantId,
    expectedVersion: 1,
    type: "reservation:event:created",
    payload: {},
    metadata: { userId: String(admin.id) },
  });

const eventsOf = (id: string) => loadAggregate(stack.db, id, admin.tenantId);
const versionsOf = async (id: string) => (await eventsOf(id)).map((e) => e.version);
const typesOf = async (id: string) => (await eventsOf(id)).map((e) => e.type);

describe("Runde 3 / C.2a — ctx.events.fetchForWriting", () => {
  test("returns current stream + version; appendOne advances the stream", async () => {
    const id = await createCart("alice");

    const result = await run("add-item", { id, sku: "apple", qty: 3 });
    expect(result).toMatchObject({ version: 2 });

    expect(await typesOf(id)).toEqual(["f4wCart.created", "f4w:event:item-added"]);
  });

  test("multi-appendOne in one handler writes consecutive versions without re-reading", async () => {
    const id = await createCart("bob");

    const result = await run("bulk-add", { id, skus: ["a", "b", "c"] });
    expect(result).toMatchObject({ finalVersion: 4 });

    expect(await versionsOf(id)).toEqual([1, 2, 3, 4]);
  });

  test("multiple appendOne after a foreign-type event keep the pinned version in step", async () => {
    const id = await createCart("carol");
    await plantForeignEvent(id);

    const result = await run("bulk-add", { id, skus: ["a", "b"] });

    expect(result).toMatchObject({ finalVersion: 4 });
    expect(await versionsOf(id)).toEqual([1, 2, 3, 4]);
  });

  test("a fresh aggregate (version 0) accepts pinned appends starting at version 1", async () => {
    const id = crypto.randomUUID();

    const result = await run("bulk-add", { id, skus: ["a", "b"] });

    expect(result).toMatchObject({ finalVersion: 2 });
    expect(await versionsOf(id)).toEqual([1, 2]);
  });

  test("expectedVersion mismatch throws VersionConflictError before any write lands", async () => {
    const id = await createCart("carol");

    const { body } = await attempt("add-with-occ", { id, expectedVersion: 0, sku: "pear" });
    expect(body.error?.code).toBe("version_conflict");

    expect(await typesOf(id)).toEqual(["f4wCart.created"]);
  });

  test("expectedVersion match lets the append proceed", async () => {
    const id = await createCart("dave");

    const { status } = await attempt("add-with-occ", { id, expectedVersion: 1, sku: "peach" });
    expect(status).toBe(200);

    expect(await eventsOf(id)).toHaveLength(2);
  });

  test("handle.events reflects business state — happy path keeps working", async () => {
    const id = await createCart("eve");

    const first = await attempt("add-item", { id, sku: "plum", qty: 1 });
    expect(first.status).toBe(200);
  });

  test("business-rule probe on handle.events: after checkout, add-item refuses", async () => {
    const id = await createCart("frank");
    const checkout = await attempt("checkout", { id, totalCents: 4200 });
    expect(checkout.status).toBe(200);

    const { body } = await attempt("add-item", { id, sku: "late-banana", qty: 1 });
    expect(body.isSuccess).toBe(false);
    expect(body.error?.code).toBe("unprocessable");

    const types = await typesOf(id);
    expect(types).toContain("f4wCart.created");
    expect(types).toContain("f4w:event:checked-out");
    expect(types).not.toContain("f4w:event:item-added");
  });

  test("a foreign-type event planted on the same aggregateId is excluded from the handle", async () => {
    const id = await createCart("grace");
    await plantForeignEvent(id);

    const info = await run("fetch-info", { id, probeType: "reservation:event:created" });

    expect(info).toMatchObject({ types: ["f4wCart.created"], hasProbe: false });
  });

  test("a foreign-type event still occupies its version: the handle pins the stream version, not its own last event", async () => {
    const id = await createCart("judy");
    await plantForeignEvent(id);

    const result = await run("add-item", { id, sku: "fig", qty: 1 });

    expect(result).toMatchObject({ version: 3 });
    expect(await versionsOf(id)).toEqual([1, 2, 3]);
  });

  type Foreign = Awaited<ReturnType<typeof plantForeignEvent>>;
  test.each<[string, string, (foreign: Foreign) => { asOf?: string }]>([
    ["aggregateType", "heidi", () => ({})],
    ["asOf and aggregateType", "ivan", (foreign) => ({ asOf: foreign.createdAt.toString() })],
  ])("ctx.events.load with %s leaves out a foreign type on the same id", async (_, who, extra) => {
    const id = await createCart(who);
    const foreign = await plantForeignEvent(id);

    const info = await run("load-info", { id, ...extra(foreign) });

    expect(info).toMatchObject({ types: ["f4wCart.created"] });
  });

  const seesCheckout = (id: string) =>
    run("fetch-info", { id, probeType: "f4w:event:checked-out" });

  test("hasEvent reflects the fetch-time snapshot for the handle's own aggregateType", async () => {
    const id = await createCart("heidi");

    expect(await seesCheckout(id)).toMatchObject({ hasProbe: false });
    await run("checkout", { id, totalCents: 1500 });
    expect(await seesCheckout(id)).toMatchObject({ hasProbe: true });
  });

  test("hasEvent stays a fetch-time snapshot: an appendOne in the same handler is not reflected", async () => {
    const id = await createCart("ivan");

    const probe = await run("checkout-probe", { id });
    expect(probe).toEqual({ beforeAppend: false, afterAppend: false });

    expect(await seesCheckout(id)).toMatchObject({ hasProbe: true });
  });

  test("a write between fetch and appendOne fails the handle's append with version_conflict", async () => {
    const id = await createCart("judy");
    betweenFetchAndAppend = async () => {
      await run("add-item", { id, sku: "winner", qty: 1 });
    };

    const { status, body } = await attempt("add-after-race", { id, sku: "loser" });
    expect(status).toBe(409);
    expect(body.error?.code).toBe("version_conflict");

    const events = await eventsOf(id);
    expect(events.map((e) => e.version)).toEqual([1, 2]);
    expect(events[1]?.payload).toEqual({ sku: "winner", qty: 1 });
  });
});
