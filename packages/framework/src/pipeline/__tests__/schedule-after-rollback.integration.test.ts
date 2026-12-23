import { beforeAll, beforeEach, expect, test } from "bun:test";
import { resetTestTables, setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { defineUnmanagedTable } from "../../db/entity-table-meta.ts";
import { createEventStoreExecutor } from "../../db/event-store-executor.ts";
import { selectMany } from "../../db/query.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import { unsafePushTables } from "../../db/table-push.ts";
import { requireOutsideTransactionDb } from "../../db/tenant-db.ts";
import { runInOwnTransaction } from "../../db/tenant-db-scoped-rebind.ts";
import {
  createEntity,
  createTextField,
  defineFeature,
  type HandlerContext,
  HookPhases,
  type SessionUser,
  type WriteResult,
} from "../../engine/index.ts";
import { UnprocessableError, writeFailure } from "../../errors/index.ts";
import { eventsTable } from "../../event-store/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";

const noteEntity = createEntity({
  name: "note",
  table: "sar_notes",
  fields: { title: createTextField({ required: true, personal: false, reason: "test_fixture" }) },
});
const noteTable = buildEntityTable(noteEntity);
const notes = createEventStoreExecutor(noteTable, noteEntity, { entityName: "note" });

const id = {
  name: "id",
  pgType: "uuid",
  primaryKey: true,
  defaultSql: "gen_random_uuid()",
} as const;
const reservationTable = defineUnmanagedTable({
  tableName: "sar_reservations",
  columns: [
    { ...id, notNull: true },
    { name: "tenant_id", pgType: "uuid", notNull: true },
    { name: "label", pgType: "text", notNull: true },
  ],
});

const INNER = "sar:write:inner";
const REJECTED = "-rejected";
const callbacks: { readonly label: string; readonly outerCommittedAtCall: boolean }[] = [];

const feature = defineFeature("sar", (r) => {
  const note = r.entity(noteEntity);
  r.hook({
    type: "postSave",
    target: { allOf: note },
    handler: async ({ data }) => {
      if (String(data["title"]).endsWith(REJECTED)) throw new Error("note rejected");
    },
    phase: HookPhases.inTransaction,
  });

  type Handler = (label: string, ctx: HandlerContext, user: SessionUser) => Promise<WriteResult>;
  const write = (name: string, handler: Handler) =>
    r.writeHandler({
      name,
      schema: z.object({ label: z.string() }),
      handler: (event, ctx) => handler(event.payload.label, ctx, event.user),
      access: { roles: ["Admin"] },
    });
  const rejected = (reason: string) => writeFailure(new UnprocessableError(reason));

  write("inner", async (label, ctx, user) => {
    ctx.lifecycle.afterRollback?.(async () => {
      const outer = { title: `${label.replace(REJECTED, "")}-outer` };
      const outerNotes = await selectMany(stack.db, noteTable, outer);
      callbacks.push({ label, outerCommittedAtCall: outerNotes.length > 0 });
    });
    return notes.create({ title: label }, user, ctx.db);
  });

  // The reservation lives outside the handler transaction, so only the callback can give it back.
  write("reserve-then-fail", async (label, ctx) => {
    const outside = requireOutsideTransactionDb(ctx);
    await runInOwnTransaction(outside, (txDb) => txDb.insertOne(reservationTable, { label }));
    ctx.lifecycle.afterRollback?.(async () => {
      await runInOwnTransaction(outside, (txDb) => txDb.deleteMany(reservationTable, { label }));
    });
    await ctx.dispatch.write(INNER, { label });
    return rejected("handler_rejected");
  });

  // The inner write fails after its row is written; the outer handler swallows that and commits.
  write("swallow-inner-failure", async (label, ctx, user) => {
    const inner = await ctx.dispatch.write(INNER, { label: `${label}${REJECTED}` });
    if (inner.isSuccess) return rejected("inner_should_fail");
    return notes.create({ title: `${label}-outer` }, user, ctx.db);
  });

  write("inner-ok-then-fail", async (label, ctx) => {
    const inner = await ctx.dispatch.write(INNER, { label });
    return inner.isSuccess ? rejected("outer_rejected") : inner;
  });

  write("throwing-callback", async (_label, ctx) => {
    ctx.lifecycle.afterRollback?.(async () => {
      throw new Error("compensation failed");
    });
    return rejected("handler_rejected");
  });
});

const stack = setupTestStackForSuite(() => ({ features: [feature] }));
beforeAll(() => unsafePushTables(stack.db, { sar_reservations: reservationTable }));
beforeEach(async () => {
  await resetTestTables(stack.db, [noteTable, eventsTable, reservationTable]);
  callbacks.length = 0;
});

const writeOk = (name: string, label: string) =>
  stack.http.writeOk(`sar:write:${name}`, { label }, TestUsers.admin);
const refusal = async (name: string, label: string) => {
  const error = await stack.http.writeErr(`sar:write:${name}`, { label }, TestUsers.admin);
  expect(error.httpStatus).toBe(422);
  return error.message;
};

test("afterRollback never runs when the transaction commits", async () => {
  await writeOk("inner", "c1");
  expect(callbacks).toEqual([]);
});

test("a rollback after a nested write gives an outside reservation back, once", async () => {
  expect(await refusal("reserve-then-fail", "r1")).toContain("handler_rejected");
  expect(await selectMany(stack.db, reservationTable)).toEqual([]);
  expect(callbacks).toEqual([{ label: "r1", outerCommittedAtCall: false }]);
});

test("a rolled-back savepoint runs its callback once, after the outer commit", async () => {
  await writeOk("swallow-inner-failure", "n1");
  expect(callbacks).toEqual([{ label: "n1-rejected", outerCommittedAtCall: true }]);
});

test("a successful nested write is compensated once when the outer one rolls back", async () => {
  expect(await refusal("inner-ok-then-fail", "n2")).toContain("outer_rejected");
  expect(callbacks).toEqual([{ label: "n2", outerCommittedAtCall: false }]);
});

test("a throwing callback does not change the write response", async () => {
  expect(await refusal("throwing-callback", "t1")).toContain("handler_rejected");
});
