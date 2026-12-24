// What the server allows a select field to become: `transitions` say which value may follow which,
// `conditionalOptions` which value goes with a sibling field.

import { describe, expect, test } from "bun:test";
import { expectErrorIncludes, setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { requiredText } from "../db/__tests__/db-stage.ts";
import { createEventStoreExecutor, WritePurposes } from "../db/event-store-executor.ts";
import { buildEntityTable } from "../db/table-builder.ts";
import {
  createEntity,
  createSelectField,
  createSystemUser,
  defineFeature,
} from "../engine/index.ts";
import { TestUsers } from "../seeding/seed-users.ts";
import { entityOverHttp } from "./framework-stage.ts";

// All three have a `status`, each with its own transitions.
const invoiceEntity = createEntity({
  name: "invoice",
  table: "tg_invoices",
  fields: {
    title: requiredText,
    status: createSelectField({
      options: ["draft", "sent", "paid", "void"] as const,
      default: "draft",
    }),
  },
  transitions: { status: { draft: ["sent", "void"], sent: ["paid"], paid: [], void: [] } },
});
const orderEntity = createEntity({
  name: "order",
  table: "tg_orders",
  fields: {
    title: requiredText,
    status: createSelectField({
      options: ["open", "shipped", "delivered"] as const,
      default: "open",
    }),
  },
  transitions: { status: { open: ["shipped"], shipped: ["delivered"], delivered: [] } },
});
const ticketEntity = createEntity({
  name: "ticket",
  table: "tg_tickets",
  fields: {
    title: requiredText,
    status: createSelectField({ options: ["open", "closed"] as const, default: "open" }),
  },
  softDelete: true,
  transitions: { status: { open: ["closed"], closed: [] } },
});
const monitorEntity = createEntity({
  name: "monitor",
  table: "conditional_option_monitors",
  fields: {
    name: requiredText,
    kind: createSelectField({ options: ["http", "heartbeat"] as const, default: "http" }),
    interval: createSelectField({
      options: ["60", "300", "3600"] as const,
      default: "300",
      conditionalOptions: [{ options: ["3600"], when: { field: "kind", eq: "heartbeat" } }],
    }),
  },
});
const monitorExecutor = createEventStoreExecutor(buildEntityTable(monitorEntity), monitorEntity, {
  entityName: "monitor",
});

const access = { roles: ["Admin"] };
const feature = defineFeature("selects", (r) => {
  for (const entity of [invoiceEntity, orderEntity, ticketEntity, monitorEntity]) {
    r.crud(entity, { write: { access }, read: { access } });
  }
  r.writeHandler({
    name: "monitor:system-set-kind",
    schema: z.object({ id: z.uuid(), kind: z.string(), forErasure: z.boolean() }),
    handler: ({ payload: { id, kind, forErasure }, user }, ctx) =>
      monitorExecutor.update({ id, changes: { kind } }, createSystemUser(user.tenantId), ctx.db, {
        skipOptimisticLock: true,
        writePurpose: forErasure ? WritePurposes.erasure : undefined,
      }),
    access,
  });
});

const { admin } = TestUsers;
const stack = setupTestStackForSuite(() => ({ features: [feature] }));
const invoices = entityOverHttp(stack, "selects", "invoice");
const orders = entityOverHttp(stack, "selects", "order");
const tickets = entityOverHttp(stack, "selects", "ticket");
const monitors = entityOverHttp(stack, "selects", "monitor");

const updateError = (entity: string, row: object, changes: object) =>
  stack.http.writeErr(`selects:write:${entity}:update`, { ...row, changes }, admin);

describe("transitions", () => {
  // Transitions looked up by field name alone would check one entity against those of another.
  test("each entity follows its own", async () => {
    const invoice = await invoices.create({ title: "Inv" });
    const order = await orders.create({ title: "Ord" });
    expect(await invoices.update(invoice, { status: "sent" })).toMatchObject({ status: "sent" });
    expect(await orders.update(order, { status: "shipped" })).toMatchObject({ status: "shipped" });
  });

  test.each([
    { entity: "invoice", rows: invoices, from: "draft", to: "paid" },
    { entity: "order", rows: orders, from: "open", to: "delivered" },
  ])("$entity: $from to $to is refused and changes nothing", async ({ entity, rows, from, to }) => {
    const row = await rows.create({ title: "stays" });
    const error = await updateError(entity, row, { title: "changed", status: to });
    for (const part of ["Invalid transition", from, to]) expectErrorIncludes(error, part);
    expect(error).toMatchObject({
      httpStatus: 422,
      code: "unprocessable",
      details: { reason: "invalid_transition", from, to },
    });
    expect(await rows.detail(row.id)).toMatchObject({ ...row, title: "stays", status: from });
  });

  test("sending the current status along is no transition, not even in a final one", async () => {
    const { id } = await invoices.create({ title: "Inv" });
    await invoices.update({ id, version: 1 }, { title: "Inv 2", status: "draft" });
    await invoices.update({ id, version: 2 }, { status: "sent" });
    await invoices.update({ id, version: 3 }, { status: "paid" });
    const renamed = { title: "Inv paid", status: "paid" };
    expect(await invoices.update({ id, version: 4 }, renamed)).toMatchObject(renamed);
  });

  test("a deleted row answers not_found, not with the rules of its last status", async () => {
    const ticket = await tickets.create({ title: "T-1" });
    await tickets.update(ticket, { status: "closed" });
    await tickets.delete(ticket.id);
    // "closed" is final: a check on the deleted row would name the transition.
    const error = await updateError("ticket", ticket, { status: "open" });
    expect(error).toMatchObject({ httpStatus: 404, code: "not_found" });
    expect(JSON.stringify(error)).not.toContain("Invalid transition");
  });

  // The check locks the row, so the second write is measured against the status the first one set.
  test("of two writes at once one wins, the other starts from the new status", async () => {
    const row = await invoices.create({ title: "Race" });
    const race = await Promise.all(
      ["sent", "void"].map(async (status) => {
        const response = await invoices.attempt("update", { ...row, changes: { status } }, admin);
        return { status, answer: await response.json() };
      }),
    );
    const winners = race.filter(({ answer }) => answer.isSuccess);
    const losers = race.filter(({ answer }) => !answer.isSuccess);
    expect([winners.length, losers.length]).toEqual([1, 1]);
    const winner = winners[0]?.status;
    expect(losers[0]?.answer.error).toMatchObject({
      code: "unprocessable",
      details: { reason: "invalid_transition", from: winner },
    });
    expect(await invoices.detail(row.id)).toMatchObject({ status: winner, version: 2 });
  });
});

describe("conditionalOptions: 3600 is for heartbeat monitors only", () => {
  const heartbeat = { name: "m", kind: "heartbeat", interval: "3600" };
  const refusal = {
    httpStatus: 422,
    details: {
      reason: "select_option_not_available",
      field: "interval",
      value: "3600",
      allowed: ["60", "300"],
      fields: [{ path: "interval", code: "select_option_not_available" }],
    },
  };
  const setKind = "selects:write:monitor:system-set-kind";

  test("create refuses it for another kind and stores nothing", async () => {
    const refused = { name: "refused", kind: "http", interval: "3600" };
    expect(await stack.http.writeErr("selects:write:monitor:create", refused, admin)).toMatchObject(
      refusal,
    );
    const { rows } = await monitors.list();
    expect(rows.filter(({ name }) => name === "refused")).toEqual([]);
  });

  test("create takes it for a heartbeat, and unrelated fields stay free to change", async () => {
    const row = await monitors.create(heartbeat);
    await monitors.update(row, { name: "renamed" });
    expect(await monitors.detail(row.id)).toMatchObject({ ...heartbeat, name: "renamed" });
  });

  test.each([
    {
      changed: "the field itself",
      before: { name: "m", kind: "http", interval: "60" },
      changes: { interval: "3600" },
    },
    { changed: "only the field it depends on", before: heartbeat, changes: { kind: "http" } },
  ])("update refuses it when it changes $changed", async ({ before, changes }) => {
    const row = await monitors.create(before);
    expect(await updateError("monitor", row, changes)).toMatchObject(refusal);
    expect(await monitors.detail(row.id)).toMatchObject({ ...row, ...before });
  });

  test("a system write is held to it too, unless it erases personal data", async () => {
    const { id } = await monitors.create(heartbeat);
    expect(
      await stack.http.writeErr(setKind, { id, kind: "http", forErasure: false }, admin),
    ).toMatchObject(refusal);
    expect(await monitors.detail(id)).toMatchObject(heartbeat);
    await stack.http.writeOk(setKind, { id, kind: "http", forErasure: true }, admin);
    expect(await monitors.detail(id)).toMatchObject({ ...heartbeat, kind: "http" });
  });
});
