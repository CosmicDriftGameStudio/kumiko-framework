import { describe, expect, test } from "bun:test";
import { expectErrorIncludes, setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { createEventStoreExecutor } from "../db/event-store-executor.ts";
import { buildEntityTable } from "../db/table-builder.ts";
import {
  createBooleanField,
  createEntity,
  createSelectField,
  createTextField,
  defineFeature,
} from "../engine/index.ts";
import { TestUsers } from "../seeding/seed-users.ts";

// Two entities, both with a field named `status`, but different transitions.
// Before the fix, the dispatcher cached the transition map by `fieldName`
// alone — so whichever entity ran through the pipeline first would poison
// the cache, and the other entity would be validated against the wrong map.

const invoiceEntity = createEntity({
  name: "invoice",
  table: "tg_invoices",
  fields: {
    title: createTextField({ personal: false, reason: "test_fixture", required: true }),
    status: createSelectField({
      options: ["draft", "sent", "paid", "void"] as const,
      default: "draft",
    }),
  },
  transitions: {
    status: {
      draft: ["sent", "void"],
      sent: ["paid"],
      paid: [],
      void: [],
    },
  },
});

const orderEntity = createEntity({
  name: "order",
  table: "tg_orders",
  fields: {
    title: createTextField({ personal: false, reason: "test_fixture", required: true }),
    status: createSelectField({
      options: ["open", "shipped", "delivered"] as const,
      default: "open",
    }),
  },
  transitions: {
    status: {
      open: ["shipped"],
      shipped: ["delivered"],
      delivered: [],
    },
  },
});

// A soft-deletable entity to verify the auto-guard skips isDeleted rows.
const ticketEntity = createEntity({
  name: "ticket",
  table: "tg_tickets",
  fields: {
    title: createTextField({ personal: false, reason: "test_fixture", required: true }),
    status: createSelectField({ options: ["open", "closed"] as const, default: "open" }),
    isDeleted: createBooleanField({ default: false }),
  },
  softDelete: true,
  transitions: {
    status: {
      open: ["closed"],
      closed: [],
    },
  },
});

const invoiceTable = buildEntityTable(invoiceEntity);
const orderTable = buildEntityTable(orderEntity);
const ticketTable = buildEntityTable(ticketEntity);

const invoices = createEventStoreExecutor(invoiceTable, invoiceEntity, { entityName: "invoice" });
const orders = createEventStoreExecutor(orderTable, orderEntity, { entityName: "order" });
const tickets = createEventStoreExecutor(ticketTable, ticketEntity, { entityName: "ticket" });

const access = { openToAll: { reason: "test handler callable by any signed-in test user" } };
const statusCreateSchema = z.object({ title: z.string(), status: z.string().optional() });
const updateSchema = z.object({
  id: z.uuid(),
  version: z.number().optional(),
  changes: z.record(z.string(), z.unknown()),
});

const feature = defineFeature("txguard", (r) => {
  r.entity(invoiceEntity);
  r.entity(orderEntity);
  r.entity(ticketEntity);

  r.writeHandler({
    name: "invoice:create",
    schema: statusCreateSchema,
    handler: async (event, ctx) => invoices.create(event.payload, event.user, ctx.db),
    access,
  });
  r.writeHandler({
    name: "invoice:update",
    schema: updateSchema,
    handler: async (event, ctx) => invoices.update(event.payload, event.user, ctx.db),
    access,
  });
  r.writeHandler({
    name: "order:create",
    schema: statusCreateSchema,
    handler: async (event, ctx) => orders.create(event.payload, event.user, ctx.db),
    access,
  });
  r.writeHandler({
    name: "order:update",
    schema: updateSchema,
    handler: async (event, ctx) => orders.update(event.payload, event.user, ctx.db),
    access,
  });
  r.writeHandler({
    name: "ticket:create",
    schema: z.object({ title: z.string() }),
    handler: async (event, ctx) => tickets.create(event.payload, event.user, ctx.db),
    access,
  });
  r.writeHandler({
    name: "ticket:delete",
    schema: z.object({ id: z.uuid() }),
    handler: async (event, ctx) => tickets.delete(event.payload, event.user, ctx.db),
    access,
  });
  r.writeHandler({
    name: "ticket:update",
    schema: updateSchema,
    handler: async (event, ctx) => tickets.update(event.payload, event.user, ctx.db),
    access,
  });
});

const admin = TestUsers.admin;

const stack = setupTestStackForSuite(() => ({ features: [feature] }));

type Entity = "invoice" | "order" | "ticket";
type Updated = { data: { title: string; status: string } };

const create = (entity: Entity, title: string) =>
  stack.http.writeOk<{ id: string }>(`txguard:write:${entity}:create`, { title }, admin);
const update = (entity: Entity, id: string, version: number, changes: object) =>
  stack.http.writeOk<Updated>(`txguard:write:${entity}:update`, { id, changes, version }, admin);
const updateErr = (entity: Entity, id: string, changes: object) =>
  stack.http.writeErr(`txguard:write:${entity}:update`, { id, changes, version: 1 }, admin);

describe("auto transition guard: per-entity transition map (cache key includes entity)", () => {
  // A map cached by field name alone would reject one of these two moves.
  test("entity A's transitions don't leak to entity B when both have `status`", async () => {
    const invoice = await create("invoice", "Inv-1");
    const order = await create("order", "Ord-1");

    const invoiceResult = await update("invoice", invoice.id, 1, { status: "sent" });
    expect(invoiceResult.data.status).toBe("sent");

    const orderResult = await update("order", order.id, 1, { status: "shipped" });
    expect(orderResult.data.status).toBe("shipped");
  });

  test.each<[string, Entity, string, string, string]>([
    ["invalid transition on entity A still rejects", "invoice", "Inv-2", "draft", "paid"],
    ["invalid transition uses entity B's own map", "order", "Ord-2", "open", "delivered"],
  ])("%s", async (_name, entity, title, from, to) => {
    const row = await create(entity, title);
    const err = await updateErr(entity, row.id, { status: to });
    expectErrorIncludes(err, "Invalid transition");
    expectErrorIncludes(err, from);
    expectErrorIncludes(err, to);
  });

  test("resending the unchanged status with other changes is no transition, also from a terminal state", async () => {
    const { id } = await create("invoice", "Inv-same");
    await update("invoice", id, 1, { title: "Inv-same 2", status: "draft" });
    await update("invoice", id, 2, { status: "sent" });
    await update("invoice", id, 3, { status: "paid" });

    const renamed = await update("invoice", id, 4, { title: "Inv-same paid", status: "paid" });
    expect(renamed.data.title).toBe("Inv-same paid");
    expect(renamed.data.status).toBe("paid");
  });

  test("soft-deleted rows bypass the guard (no state-machine enforcement on zombies)", async () => {
    const { id } = await create("ticket", "T-1");
    await update("ticket", id, 1, { status: "closed" });
    await stack.http.writeOk("txguard:write:ticket:delete", { id }, admin);

    // "closed" is terminal, so a guard firing on the deleted row would say "Invalid transition".
    // Skipped, the request fails only because updates filter out deleted rows.
    const err = await updateErr("ticket", id, { status: "open" });
    expect(JSON.stringify(err)).not.toContain("Invalid transition");
    expectErrorIncludes(err, "not_found");
  });

  test("concurrent writes on the same row serialize via SELECT FOR UPDATE", async () => {
    // Two parallel requests move the SAME invoice out of draft to two different
    // targets. The transition guard runs before the optimistic lock: with the
    // FOR UPDATE the second caller reads the winner's state and its target is no
    // transition from there; without it both could snapshot `draft` under READ
    // COMMITTED and both writes would pass the guard.
    const invoice = await stack.http.writeOk<{ id: string }>(
      "txguard:write:invoice:create",
      { title: "Concurrent-1" },
      admin,
    );

    const [res1, res2] = await Promise.all([
      stack.http.write(
        "txguard:write:invoice:update",
        { id: invoice["id"], changes: { status: "sent" }, version: 1 },
        admin,
      ),
      stack.http.write(
        "txguard:write:invoice:update",
        { id: invoice["id"], changes: { status: "void" }, version: 1 },
        admin,
      ),
    ]);

    const body1 = (await res1.json()) as { isSuccess: boolean; error?: unknown };
    const body2 = (await res2.json()) as { isSuccess: boolean; error?: unknown };

    const successes = [body1, body2].filter((b) => b.isSuccess);
    const failures = [body1, body2].filter((b) => !b.isSuccess);
    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(1);

    const winnerStatus = body1.isSuccess ? "sent" : "void";
    const loser = failures[0]?.error as { code: string; details: { reason: string; from: string } };
    expect(loser.code).toBe("unprocessable");
    expect(loser.details.reason).toBe("invalid_transition");
    expect(loser.details.from).toBe(winnerStatus);
  });
});
