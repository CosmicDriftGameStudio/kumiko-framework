// Runde 3 / C.2a — ctx.events.fetchForWriting (Marten FetchForWriting equivalent).
//
// Claims pinned here:
//   1. Returns the current stream (upcasted) + its version.
//   2. expectedVersion mismatch throws VersionConflictError BEFORE any write.
//   3. appendOne reuses the handle's aggregateId/aggregateType + inherits
//      the stream version internally — a sequence of appendOne calls writes
//      consecutive versions without re-reading the DB.

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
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

  // Root: create a cart.
  r.writeHandler({
    name: "cart:create",
    schema: z.object({ customer: z.string() }),
    handler: async (event, ctx) => cartExecutor.create(event.payload, event.user, ctx.db),
    access: { roles: ["Admin"] },
  });

  // Fetch handle, inspect events, append one atom.
  r.writeHandler({
    name: "cart:add-item",
    schema: z.object({ id: z.uuid(), sku: z.string(), qty: z.number() }),
    handler: async (event, ctx) => {
      const stream = await ctx.events.fetchForWriting({
        aggregateId: event.payload.id,
        aggregateType: "f4wCart",
      });
      // Business rule probe: if already checked out, refuse.
      const alreadyDone = stream.events.some((e) => e.type === checkedOut.name);
      if (alreadyDone) {
        return writeFailure(new UnprocessableError("already_checked_out"));
      }
      await stream.appendOne({
        type: itemAdded.name,
        payload: { sku: event.payload.sku, qty: event.payload.qty },
      });
      return { isSuccess: true as const, data: { version: stream.version } };
    },
    access: { roles: ["Admin"] },
  });

  // Fetch + multi-append in one handler (proves local version bumping).
  r.writeHandler({
    name: "cart:bulk-add",
    schema: z.object({ id: z.uuid(), skus: z.array(z.string()) }),
    handler: async (event, ctx) => {
      const stream = await ctx.events.fetchForWriting({
        aggregateId: event.payload.id,
        aggregateType: "f4wCart",
      });
      for (const sku of event.payload.skus) {
        await stream.appendOne({ type: itemAdded.name, payload: { sku, qty: 1 } });
      }
      return { isSuccess: true as const, data: { finalVersion: stream.version } };
    },
    access: { roles: ["Admin"] },
  });

  // Drives the cart to checked-out state — lets the add-item handler's
  // business-rule branch be exercised in a test.
  r.writeHandler({
    name: "cart:checkout",
    schema: z.object({ id: z.uuid(), totalCents: z.number() }),
    handler: async (event, ctx) => {
      const stream = await ctx.events.fetchForWriting({
        aggregateId: event.payload.id,
        aggregateType: "f4wCart",
      });
      await stream.appendOne({
        type: checkedOut.name,
        payload: { totalCents: event.payload.totalCents },
      });
      return { isSuccess: true as const, data: {} };
    },
    access: { roles: ["Admin"] },
  });

  // Reports the raw event types + a hasEvent probe seen through the handle —
  // lets a test assert on both aggregateType-scoping and idempotency-checks
  // without adding another executor.
  r.writeHandler({
    name: "cart:fetch-info",
    schema: z.object({ id: z.uuid(), probeType: z.string() }),
    handler: async (event, ctx) => {
      const stream = await ctx.events.fetchForWriting({
        aggregateId: event.payload.id,
        aggregateType: "f4wCart",
      });
      return {
        isSuccess: true as const,
        data: {
          types: stream.events.map((e) => e.type),
          hasProbe: stream.hasEvent(event.payload.probeType),
        },
      };
    },
    access: { roles: ["Admin"] },
  });

  r.writeHandler({
    name: "cart:load-info",
    schema: z.object({ id: z.uuid(), asOf: z.iso.datetime().optional() }),
    handler: async (event, ctx) => {
      const events = await ctx.events.load(event.payload.id, {
        aggregateType: "f4wCart",
        ...(event.payload.asOf !== undefined && {
          asOf: Temporal.Instant.from(event.payload.asOf),
        }),
      });
      return { isSuccess: true as const, data: { types: events.map((e) => e.type) } };
    },
    access: { roles: ["Admin"] },
  });

  // Probes hasEvent before and after an appendOne in the same handler run.
  r.writeHandler({
    name: "cart:checkout-probe",
    schema: z.object({ id: z.uuid() }),
    handler: async (event, ctx) => {
      const stream = await ctx.events.fetchForWriting({
        aggregateId: event.payload.id,
        aggregateType: "f4wCart",
      });
      const beforeAppend = stream.hasEvent(checkedOut.name);
      await stream.appendOne({ type: checkedOut.name, payload: { totalCents: 1 } });
      return {
        isSuccess: true as const,
        data: { beforeAppend, afterAppend: stream.hasEvent(checkedOut.name) },
      };
    },
    access: { roles: ["Admin"] },
  });

  // Fetch, let a concurrent writer in, then append through the stale handle.
  r.writeHandler({
    name: "cart:add-after-race",
    schema: z.object({ id: z.uuid(), sku: z.string() }),
    handler: async (event, ctx) => {
      const stream = await ctx.events.fetchForWriting({
        aggregateId: event.payload.id,
        aggregateType: "f4wCart",
      });
      await betweenFetchAndAppend?.();
      await stream.appendOne({
        type: itemAdded.name,
        payload: { sku: event.payload.sku, qty: 1 },
      });
      return { isSuccess: true as const, data: {} };
    },
    access: { roles: ["Admin"] },
  });

  // Fetch with expectedVersion — OCC gate for external callers.
  r.writeHandler({
    name: "cart:add-with-occ",
    schema: z.object({
      id: z.uuid(),
      expectedVersion: z.number(),
      sku: z.string(),
    }),
    handler: async (event, ctx) => {
      const stream = await ctx.events.fetchForWriting({
        aggregateId: event.payload.id,
        aggregateType: "f4wCart",
        expectedVersion: event.payload.expectedVersion,
      });
      await stream.appendOne({
        type: itemAdded.name,
        payload: { sku: event.payload.sku, qty: 1 },
      });
      return { isSuccess: true as const, data: {} };
    },
    access: { roles: ["Admin"] },
  });
});

// --- Stack ---

let stack: TestStack;
const admin = TestUsers.admin;

beforeAll(async () => {
  stack = await setupTestStack({ features: [cartFeature], systemHooks: [] });
  await unsafeCreateEntityTable(stack.db, cartEntity, "f4wCart");
});

afterAll(async () => {
  await stack.cleanup();
});

afterEach(async () => {
  betweenFetchAndAppend = undefined;
  await withEsMaintenance(stack.db, (tx) =>
    asRawClient(tx).unsafe(
      `TRUNCATE kumiko_events, read_f4w_carts, kumiko_event_consumers RESTART IDENTITY CASCADE`,
    ),
  );
  await stack.eventDispatcher?.ensureRegistered();
});

// --- Tests ---

describe("Runde 3 / C.2a — ctx.events.fetchForWriting", () => {
  test("returns current stream + version; appendOne advances the stream", async () => {
    const created = await stack.http.writeOk<{ id: string }>(
      "f4w:write:cart:create",
      { customer: "alice" },
      admin,
    );

    const result = await stack.http.writeOk<{ version: number }>(
      "f4w:write:cart:add-item",
      { id: created.id, sku: "apple", qty: 3 },
      admin,
    );
    // CRUD create = v1, appendOne = v2.
    expect(result.version).toBe(2);

    const events = await loadAggregate(stack.db, created.id, admin.tenantId);
    expect(events.map((e) => e.type)).toEqual(["f4wCart.created", "f4w:event:item-added"]);
  });

  test("multi-appendOne in one handler writes consecutive versions without re-reading", async () => {
    const created = await stack.http.writeOk<{ id: string }>(
      "f4w:write:cart:create",
      { customer: "bob" },
      admin,
    );

    const result = await stack.http.writeOk<{ finalVersion: number }>(
      "f4w:write:cart:bulk-add",
      { id: created.id, skus: ["a", "b", "c"] },
      admin,
    );
    // CRUD = v1, then three appendOne = v2, v3, v4. Handle reports v4.
    expect(result.finalVersion).toBe(4);

    const events = await loadAggregate(stack.db, created.id, admin.tenantId);
    expect(events.map((e) => e.version)).toEqual([1, 2, 3, 4]);
  });

  test("multiple appendOne after a foreign-type event keep the pinned version in step", async () => {
    const created = await stack.http.writeOk<{ id: string }>(
      "f4w:write:cart:create",
      { customer: "carol" },
      admin,
    );
    await append(stack.db, {
      aggregateId: created.id,
      aggregateType: "reservation",
      tenantId: admin.tenantId,
      expectedVersion: 1,
      type: "reservation:event:created",
      payload: {},
      metadata: { userId: String(admin.id) },
    });

    const result = await stack.http.writeOk<{ finalVersion: number }>(
      "f4w:write:cart:bulk-add",
      { id: created.id, skus: ["a", "b"] },
      admin,
    );

    expect(result.finalVersion).toBe(4);
    const events = await loadAggregate(stack.db, created.id, admin.tenantId);
    expect(events.map((e) => e.version)).toEqual([1, 2, 3, 4]);
  });

  test("a fresh aggregate (version 0) accepts pinned appends starting at version 1", async () => {
    const freshId = crypto.randomUUID();

    const result = await stack.http.writeOk<{ finalVersion: number }>(
      "f4w:write:cart:bulk-add",
      { id: freshId, skus: ["a", "b"] },
      admin,
    );

    expect(result.finalVersion).toBe(2);
    const events = await loadAggregate(stack.db, freshId, admin.tenantId);
    expect(events.map((e) => e.version)).toEqual([1, 2]);
  });

  test("expectedVersion mismatch throws VersionConflictError before any write lands", async () => {
    const created = await stack.http.writeOk<{ id: string }>(
      "f4w:write:cart:create",
      { customer: "carol" },
      admin,
    );

    // Stream is at v1 (the create event). Caller thinks it's at v0 → conflict.
    const res = await stack.http.write(
      "f4w:write:cart:add-with-occ",
      { id: created.id, expectedVersion: 0, sku: "pear" },
      admin,
    );
    const body = (await res.json()) as { error?: { code?: string } };
    expect(body.error?.code).toBe("version_conflict");

    // Stream untouched — only the original create event is present.
    const events = await loadAggregate(stack.db, created.id, admin.tenantId);
    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe("f4wCart.created");
  });

  test("expectedVersion match lets the append proceed", async () => {
    const created = await stack.http.writeOk<{ id: string }>(
      "f4w:write:cart:create",
      { customer: "dave" },
      admin,
    );

    const res = await stack.http.write(
      "f4w:write:cart:add-with-occ",
      { id: created.id, expectedVersion: 1, sku: "peach" },
      admin,
    );
    expect(res.status).toBe(200);

    const events = await loadAggregate(stack.db, created.id, admin.tenantId);
    expect(events).toHaveLength(2);
  });

  test("handle.events reflects business state — happy path keeps working", async () => {
    const created = await stack.http.writeOk<{ id: string }>(
      "f4w:write:cart:create",
      { customer: "eve" },
      admin,
    );
    // First add — no checked-out yet, rule-probe passes.
    const first = await stack.http.write(
      "f4w:write:cart:add-item",
      { id: created.id, sku: "plum", qty: 1 },
      admin,
    );
    expect(first.status).toBe(200);
  });

  test("business-rule probe on handle.events: after checkout, add-item refuses", async () => {
    const created = await stack.http.writeOk<{ id: string }>(
      "f4w:write:cart:create",
      { customer: "frank" },
      admin,
    );

    // Checkout lands a `checkedOut` event on the stream.
    const checkoutRes = await stack.http.write(
      "f4w:write:cart:checkout",
      { id: created.id, totalCents: 4200 },
      admin,
    );
    expect(checkoutRes.status).toBe(200);

    // Now add-item should observe checkedOut via stream.events and refuse.
    const res = await stack.http.write(
      "f4w:write:cart:add-item",
      { id: created.id, sku: "late-banana", qty: 1 },
      admin,
    );
    const body = (await res.json()) as { isSuccess: boolean; error?: { code?: string } };
    expect(body.isSuccess).toBe(false);
    expect(body.error?.code).toBe("unprocessable");

    // Stream untouched by the refused add — only create + checkedOut remain.
    const events = await loadAggregate(stack.db, created.id, admin.tenantId);
    const types = events.map((e) => e.type);
    expect(types).toContain("f4wCart.created");
    expect(types).toContain("f4w:event:checked-out");
    expect(types).not.toContain("f4w:event:item-added");
  });

  test("a foreign-type event planted on the same aggregateId is excluded from the handle", async () => {
    const created = await stack.http.writeOk<{ id: string }>(
      "f4w:write:cart:create",
      { customer: "grace" },
      admin,
    );

    // Solon-style id collision: another aggregateType lands its own event on
    // the exact same aggregateId, outside the cart executor entirely.
    await append(stack.db, {
      aggregateId: created.id,
      aggregateType: "reservation",
      tenantId: admin.tenantId,
      expectedVersion: 1,
      type: "reservation:event:created",
      payload: {},
      metadata: { userId: String(admin.id) },
    });

    const info = await stack.http.writeOk<{ types: string[]; hasProbe: boolean }>(
      "f4w:write:cart:fetch-info",
      { id: created.id, probeType: "reservation:event:created" },
      admin,
    );

    expect(info.types).toEqual(["f4wCart.created"]);
    expect(info.hasProbe).toBe(false);
  });

  test("a foreign-type event still occupies its version: the handle pins the stream version, not its own last event", async () => {
    const created = await stack.http.writeOk<{ id: string }>(
      "f4w:write:cart:create",
      { customer: "judy" },
      admin,
    );
    await append(stack.db, {
      aggregateId: created.id,
      aggregateType: "reservation",
      tenantId: admin.tenantId,
      expectedVersion: 1,
      type: "reservation:event:created",
      payload: {},
      metadata: { userId: String(admin.id) },
    });

    const result = await stack.http.writeOk<{ version: number }>(
      "f4w:write:cart:add-item",
      { id: created.id, sku: "fig", qty: 1 },
      admin,
    );

    expect(result.version).toBe(3);
    const events = await loadAggregate(stack.db, created.id, admin.tenantId);
    expect(events.map((e) => e.version)).toEqual([1, 2, 3]);
  });

  test("ctx.events.load with aggregateType leaves out a foreign type on the same id", async () => {
    const created = await stack.http.writeOk<{ id: string }>(
      "f4w:write:cart:create",
      { customer: "heidi" },
      admin,
    );
    await append(stack.db, {
      aggregateId: created.id,
      aggregateType: "reservation",
      tenantId: admin.tenantId,
      expectedVersion: 1,
      type: "reservation:event:created",
      payload: {},
      metadata: { userId: String(admin.id) },
    });

    const info = await stack.http.writeOk<{ types: string[] }>(
      "f4w:write:cart:load-info",
      { id: created.id },
      admin,
    );

    expect(info.types).toEqual(["f4wCart.created"]);
  });

  test("ctx.events.load with asOf and aggregateType leaves out a foreign type on the same id", async () => {
    const created = await stack.http.writeOk<{ id: string }>(
      "f4w:write:cart:create",
      { customer: "ivan" },
      admin,
    );
    const foreign = await append(stack.db, {
      aggregateId: created.id,
      aggregateType: "reservation",
      tenantId: admin.tenantId,
      expectedVersion: 1,
      type: "reservation:event:created",
      payload: {},
      metadata: { userId: String(admin.id) },
    });

    const info = await stack.http.writeOk<{ types: string[] }>(
      "f4w:write:cart:load-info",
      { id: created.id, asOf: foreign.createdAt.toString() },
      admin,
    );

    expect(info.types).toEqual(["f4wCart.created"]);
  });

  test("hasEvent reflects the fetch-time snapshot for the handle's own aggregateType", async () => {
    const created = await stack.http.writeOk<{ id: string }>(
      "f4w:write:cart:create",
      { customer: "heidi" },
      admin,
    );

    const before = await stack.http.writeOk<{ hasProbe: boolean }>(
      "f4w:write:cart:fetch-info",
      { id: created.id, probeType: "f4w:event:checked-out" },
      admin,
    );
    expect(before.hasProbe).toBe(false);

    await stack.http.writeOk(
      "f4w:write:cart:checkout",
      { id: created.id, totalCents: 1500 },
      admin,
    );

    const after = await stack.http.writeOk<{ hasProbe: boolean }>(
      "f4w:write:cart:fetch-info",
      { id: created.id, probeType: "f4w:event:checked-out" },
      admin,
    );
    expect(after.hasProbe).toBe(true);
  });

  test("hasEvent stays a fetch-time snapshot: an appendOne in the same handler is not reflected", async () => {
    const created = await stack.http.writeOk<{ id: string }>(
      "f4w:write:cart:create",
      { customer: "ivan" },
      admin,
    );

    const probe = await stack.http.writeOk<{ beforeAppend: boolean; afterAppend: boolean }>(
      "f4w:write:cart:checkout-probe",
      { id: created.id },
      admin,
    );
    expect(probe).toEqual({ beforeAppend: false, afterAppend: false });

    const after = await stack.http.writeOk<{ hasProbe: boolean }>(
      "f4w:write:cart:fetch-info",
      { id: created.id, probeType: "f4w:event:checked-out" },
      admin,
    );
    expect(after.hasProbe).toBe(true);
  });

  test("a write between fetch and appendOne fails the handle's append with version_conflict", async () => {
    const created = await stack.http.writeOk<{ id: string }>(
      "f4w:write:cart:create",
      { customer: "judy" },
      admin,
    );

    betweenFetchAndAppend = async () => {
      await stack.http.writeOk(
        "f4w:write:cart:add-item",
        { id: created.id, sku: "winner", qty: 1 },
        admin,
      );
    };

    const res = await stack.http.write(
      "f4w:write:cart:add-after-race",
      { id: created.id, sku: "loser" },
      admin,
    );
    const body = (await res.json()) as { error?: { code?: string } };
    expect(res.status).toBe(409);
    expect(body.error?.code).toBe("version_conflict");

    // Only the concurrent writer's event landed on top of the create.
    const events = await loadAggregate(stack.db, created.id, admin.tenantId);
    expect(events.map((e) => e.version)).toEqual([1, 2]);
    expect(events[1]?.payload).toEqual({ sku: "winner", qty: 1 });
  });
});
