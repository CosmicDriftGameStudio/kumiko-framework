// insertProjectedEntityRow and patchProjectedEntityRow write an entity row from the events of
// another stream: they set the row metadata, take money and located timestamps as one value,
// refuse an unknown key, and the row survives a rebuild.

import { expect, test } from "bun:test";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import type { SingleStreamApplyFn } from "@cosmicdrift/kumiko-types/projection";
import * as z from "zod";
import {
  createEntity,
  createLocatedTimestampField,
  createMoneyField,
  defineEntityCreateHandler,
  defineFeature,
  emitEvent,
  typedPayload,
} from "../../engine/index.ts";
import { rebuildProjection } from "../../pipeline/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { generateDeterministicId } from "../../utils/index.ts";
import { rehydrateCompoundTypes } from "../compound-types.ts";
import { insertProjectedEntityRow, patchProjectedEntityRow } from "../projected-entity-row.ts";
import { selectMany } from "../query.ts";
import { buildEntityTable } from "../table-builder.ts";
import { plainText, requiredText } from "./db-stage.ts";

const orderEntity = createEntity({ name: "order", fields: { customer: requiredText } });
const receiptEntity = createEntity({
  name: "receipt",
  fields: {
    orderId: plainText,
    note: plainText,
    total: createMoneyField(),
    pickup: createLocatedTimestampField(),
  },
});
const table = buildEntityTable(receiptEntity);
const receipts = { entityName: "receipt", entity: receiptEntity, table };
const { admin } = TestUsers;

// rowIdOf only sees tenant and aggregate, so a row written from the order stream needs an id
// derived from those to survive a rebuild.
const receiptIdOf = (source: { readonly tenantId: string; readonly aggregateId: string }) =>
  generateDeterministicId("receipt", `${source.tenantId}|${source.aggregateId}`);

const receiptsFeature = defineFeature("receipts", (r) => {
  r.entity(orderEntity);
  r.entity(receiptEntity);
  const access = { roles: ["Admin"] };
  r.writeHandler(defineEntityCreateHandler("order", orderEntity, { access }));

  const eventOnOrder = <TVerb extends string>(verb: TVerb) => {
    const definition = r.defineEvent(`order-${verb}`, z.object({ note: z.string() }), {
      piiFields: "none",
    });
    r.writeHandler({
      name: `order:${verb}`,
      schema: z.object({ id: z.uuid(), note: z.string() }),
      handler: async ({ payload: { id, note } }, ctx) => {
        await emitEvent(ctx, definition, {
          aggregateId: id,
          aggregateType: "order",
          payload: { note },
          blindAppendReason: "test fixture appends an independent fact; ordering is not under test",
        });
        return { isSuccess: true as const, data: { id } };
      },
      access,
    });
    return definition;
  };
  const paid = eventOnOrder("paid");
  const noted = eventOnOrder("noted");
  const repriced = eventOnOrder("repriced");
  const waived = eventOnOrder("waived");
  const tagged = eventOnOrder("tagged");

  const apply: Record<string, SingleStreamApplyFn> = {
    [paid.name]: (event, tx) =>
      insertProjectedEntityRow(tx, receipts, event, receiptIdOf(event), {
        orderId: event.aggregateId,
        note: typedPayload(event, paid).note,
        total: { amount: 12_345, currency: "EUR" },
        pickup: { at: "2026-04-15T10:00:00", tz: "Europe/Lisbon", utc: "2026-04-15T09:00:00Z" },
      }),
    [noted.name]: (event, tx) =>
      patchProjectedEntityRow(tx, receipts, event, receiptIdOf(event), {
        note: typedPayload(event, noted).note,
      }),
    [repriced.name]: (event, tx) =>
      patchProjectedEntityRow(tx, receipts, event, receiptIdOf(event), {
        total: { amount: 6_789, currency: "USD" },
      }),
    [waived.name]: (event, tx) =>
      patchProjectedEntityRow(tx, receipts, event, receiptIdOf(event), {
        total: null,
        pickup: null,
      }),
    [tagged.name]: (event, tx) => {
      // Not a fresh literal: the unknown key gets past the type, as a payload spread would.
      const values = { note: typedPayload(event, tagged).note, bogus: "x" };
      return patchProjectedEntityRow(tx, receipts, event, receiptIdOf(event), values);
    },
  };
  // Live only runs this projection for a foreign stream; the extension repeats the applies with a
  // rowIdOf so the rebuild keeps the row.
  r.projection({ name: "receipt-from-order", source: "order", table, apply });
  r.extendEntityProjection("receipt", { sources: ["order"], rowIdOf: receiptIdOf, apply });
});

const stack = setupTestStackForSuite(() => ({ features: [receiptsFeature] }));

test("insert, patch, unknown key and rebuild", async () => {
  const { id } = await stack.http.writeOk<{ id: string }>(
    "receipts:write:order:create",
    { customer: "Acme" },
    admin,
  );
  const { tenantId } = admin;
  const receiptId = receiptIdOf({ tenantId, aggregateId: id });
  const receipt = async () => {
    const [row] = await selectMany(stack.db, table, { id: receiptId });
    if (row === undefined) throw new Error("receipt row missing");
    return rehydrateCompoundTypes(row, receiptEntity);
  };
  const after = async (verb: string, note: string) => {
    await stack.http.writeOk(`receipts:write:order:${verb}`, { id, note }, admin);
    return receipt();
  };

  const inserted = await after("paid", "paid");
  expect(inserted).toMatchObject({
    tenantId,
    version: 1,
    insertedById: admin.id,
    orderId: id,
    note: "paid",
    pickup: { tz: "Europe/Lisbon", utc: "2026-04-15T09:00:00Z" },
  });
  expect(inserted["total"]).toEqual({ amount: 12_345, currency: "EUR" });
  expect(inserted["insertedAt"]).toBeInstanceOf(Temporal.Instant);

  const repriced = await after("repriced", "x");
  expect(repriced["total"]).toEqual({ amount: 6_789, currency: "USD" });
  expect(repriced["note"]).toBe("paid");
  expect(await after("noted", "noted")).toMatchObject({
    note: "noted",
    modifiedById: admin.id,
    version: 1,
  });

  const tag = { id, note: "tagged" };
  const error = await stack.http.writeErr("receipts:write:order:tagged", tag, admin);
  expect(error).toMatchObject({ httpStatus: 500, code: "internal_error" });
  expect((await receipt())["note"]).toBe("noted");

  const waived = await after("waived", "x");
  expect(waived["total"]).toBeUndefined();
  expect(waived["pickup"]).toBeUndefined();
  expect(waived["note"]).toBe("noted");

  const { db, registry } = stack;
  await rebuildProjection("receipts:projection:receipt-entity", { db, registry });
  expect(await receipt()).toEqual(waived);
});
