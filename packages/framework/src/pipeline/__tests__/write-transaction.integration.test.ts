// What one write request commits or undoes together: nested ctx.dispatch.write calls each run in a
// savepoint of the outer transaction, parallel writes share it, callbacks follow its outcome.
import { beforeEach, describe, expect, test } from "bun:test";
import * as z from "zod";
import { defineUnmanagedTable } from "../../db/entity-table-meta.ts";
import { createEventStoreExecutor } from "../../db/event-store-executor.ts";
import { asRawClient, selectMany } from "../../db/query.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import { requireOutsideTransactionDb } from "../../db/tenant-db.ts";
import { runInOwnTransaction } from "../../db/tenant-db-scoped-rebind.ts";
import {
  createDateField,
  createEntity,
  createSystemUser,
  defineFeature,
  defineWriteHandler,
  type HandlerContext,
  HookPhases,
  type SessionUser,
  stepsPipeline,
  type WriteResult,
} from "../../engine/index.ts";
import type { PipelineCtx } from "../../engine/types/step.ts";
import { UnprocessableError, writeFailure } from "../../errors/index.ts";
import { eventsTable } from "../../event-store/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { pipelineStage, plainText } from "./pipeline-stage.ts";

const { admin } = TestUsers;
const command = (name: string) => `tx:write:${name}`;

const noteEntity = createEntity({
  name: "note",
  table: "write_transaction_notes",
  fields: { title: plainText, day: createDateField({}) },
  indexes: [{ columns: ["tenantId", "title"], unique: true, name: "write_tx_notes_title_uniq" }],
});
const noteTable = buildEntityTable(noteEntity);
const notes = createEventStoreExecutor(noteTable, noteEntity, { entityName: "note" });

const reservationTable = defineUnmanagedTable({
  tableName: "write_transaction_reservations",
  columns: [
    {
      name: "id",
      pgType: "uuid",
      notNull: true,
      primaryKey: true,
      defaultSql: "gen_random_uuid()",
    },
    { name: "tenant_id", pgType: "uuid", notNull: true },
    { name: "label", pgType: "text", notNull: true },
  ],
});

// Success of the inner writes whose failure the outer handler swallows.
let innerResults: boolean[] = [];
let committed: string[] = [];
let saving: string[] = [];
let rolledBack: { readonly title: string; readonly outerCommitted: boolean }[] = [];
let batches: Record<string, unknown>[] = [];
beforeEach(() => {
  innerResults = [];
  committed = [];
  saving = [];
  rolledBack = [];
  batches = [];
});

// The day is deliberately not validated: the app forgot to.
const noted = z.object({ title: z.string(), day: z.string().optional() });
const access = { roles: ["Admin"] };
const done = { isSuccess: true as const, data: {} };
const rejected = (reason: string) => writeFailure(new UnprocessableError(reason));

const txFeature = defineFeature("tx", (r) => {
  r.requires.step("callFeature");
  const note = r.entity(noteEntity);
  r.hook({
    type: "postSave",
    target: { allOf: note },
    phase: HookPhases.inTransaction,
    handler: async ({ data }, ctx) => {
      const title = String(data["title"]);
      saving.push(title);
      if (title.endsWith("rejected")) throw new Error("note rejected");
      if (title !== "mid") return;
      // Hooks are typed against AppContext; at runtime it is the HandlerContext. @cast-boundary
      const { dispatch } = ctx as unknown as HandlerContext;
      const inner = await dispatch.write(command("save"), { title: "mid-rejected" });
      innerResults.push(inner.isSuccess);
    },
  });
  r.hook({
    type: "postSave",
    target: { allOf: note },
    handler: async ({ data }) => {
      committed.push(String(data["title"]));
    },
  });

  r.hook({
    type: "postSave",
    target: "save-for-caller",
    handler: async ({ data }) => {
      committed.push(`${data["title"]} for the caller`);
    },
  });

  type Run = (title: string, ctx: HandlerContext, user: SessionUser) => Promise<WriteResult>;
  const write = (name: string, run: Run) =>
    r.writeHandler({
      name,
      schema: noted,
      access,
      handler: ({ payload, user }, ctx) => run(payload.title, ctx, user),
    });

  r.writeHandler({
    name: "save",
    schema: noted,
    access,
    handler: async ({ payload, user }, ctx) => {
      ctx.lifecycle.afterRollback?.(async () => {
        const outer = await selectMany(stage.db, noteTable, { title: "outer" });
        rolledBack.push({ title: payload.title, outerCommitted: outer.length > 0 });
      });
      return notes.create(payload, user, ctx.db);
    },
  });
  write("save-for-caller", (title, ctx) => ctx.dispatch.write(command("save"), { title }));
  r.writeHandler({
    name: "save-then-sql-error",
    schema: noted,
    access,
    escapeHatch: {
      reason: "test fixture: provoke a SQL error inside a nested write",
      grants: ["unsafeRaw"],
    },
    handler: async ({ payload, user }, ctx) => {
      await notes.create(payload, user, ctx.db);
      await asRawClient(ctx.db.unsafeRawAllTenants()).unsafe("SELECT 1 FROM nws_no_such_table");
      return done;
    },
  });
  r.writeHandler({
    name: "outer",
    schema: noted.extend({ inner: z.string() }),
    access,
    handler: async ({ payload: { inner, title }, user }, ctx) => {
      await notes.create({ title: "outer" }, user, ctx.db);
      innerResults.push((await ctx.dispatch.write(command(inner), { title })).isSuccess);
      return notes.create({ title: "outer-after" }, user, ctx.db);
    },
  });
  r.writeHandler({
    name: "outer-as-system",
    schema: noted,
    access,
    escapeHatch: {
      reason: "test fixture: write as system inside a nested savepoint",
      grants: ["systemIdentity"],
    },
    handler: async ({ payload, user }, ctx) => {
      const system = createSystemUser(user.tenantId);
      const inner = await ctx.dispatch.writeAs(system, command("save"), payload);
      innerResults.push(inner.isSuccess);
      return notes.create({ title: "outer" }, user, ctx.db);
    },
  });
  r.writeHandler(
    defineWriteHandler({
      name: "outer-call-feature",
      schema: noted,
      access,
      perform: stepsPipeline<z.infer<typeof noted>, Record<string, never>>(({ r: step }) => [
        step.step.callFeature("inner", {
          handler: command("save"),
          payload: ({ event }: PipelineCtx<z.infer<typeof noted>>) => event.payload,
        }),
        step.step.return(() => done),
      ]),
    }),
  );
  // All start in the same tick on the one transaction connection.
  r.writeHandler({
    name: "save-all",
    schema: z.object({ titles: z.array(z.string()), dispatched: z.boolean() }),
    access,
    handler: async ({ payload: { titles, dispatched }, user }, ctx) => {
      const results = await Promise.all(
        titles.map(
          (title): Promise<WriteResult> =>
            dispatched
              ? ctx.dispatch.write(command("save"), { title })
              : notes.create({ title }, user, ctx.db),
        ),
      );
      innerResults = results.map(({ isSuccess }) => isSuccess);
      return done;
    },
  });
  // The reservation lives outside the transaction, so only the callback can give it back.
  write("reserve-then-fail", async (label, ctx) => {
    const outside = requireOutsideTransactionDb(ctx);
    await runInOwnTransaction(outside, (db) => db.insertOne(reservationTable, { label }));
    ctx.lifecycle.afterRollback?.(async () => {
      await runInOwnTransaction(outside, (db) => db.deleteMany(reservationTable, { label }));
    });
    const inner = await ctx.dispatch.write(command("save"), { title: label });
    return inner.isSuccess ? rejected("handler_rejected") : inner;
  });
  write("throwing-callback", async (_title, ctx) => {
    ctx.lifecycle.afterRollback?.(async () => {
      throw new Error("compensation failed");
    });
    return rejected("handler_rejected");
  });
  r.queryHandler({
    name: "on-day",
    schema: z.object({ day: z.string() }),
    access,
    handler: async ({ payload }, ctx) => ctx.db.selectMany(noteTable, payload),
  });
});

const stage = pipelineStage({
  features: [txFeature],
  extraTables: [reservationTable],
  lifecycleSystemHooks: {
    postSaveBatch: [
      {
        name: "test:observe-batch",
        priority: 0,
        fn: async (saves, { user, obs, db }) => {
          batches.push({
            userId: user.id,
            tenantId: user.tenantId,
            savedTitles: saves.map(({ changes }) => changes["title"]),
            hasLogger: typeof obs.log.info === "function",
            visibleRowCount: (await selectMany(db, noteTable)).length,
          });
        },
      },
    ],
  },
});
const { stack } = stage;

const titlesOf = (rows: readonly { title?: unknown }[]) =>
  rows.map(({ title }) => String(title)).toSorted();

/** Exactly these notes have a row and one event. The afterCommit hook ran once for each of them
 * that a handler answered with. */
async function expectWritten(titles: string[], answered: readonly string[] = titles) {
  const events = await stage.rows<{ payload: { title: string } }>(eventsTable);
  expect({
    rows: titlesOf(await stage.rows(noteTable)),
    events: titlesOf(events.map(({ payload }) => payload)),
    committed: committed.toSorted(),
  }).toEqual({ rows: titles, events: titles, committed: [...answered] });
}
const writeOk = (name: string, payload: object) =>
  stack.http.writeOk(command(name), payload, admin);
const saveAll = (titles: readonly string[], dispatched = false) =>
  writeOk("save-all", { titles, dispatched });

describe("a nested write", () => {
  test.each([
    ["a throwing inTransaction hook", "save", "rejected"],
    ["a SQL error", "save-then-sql-error", "victim"],
  ])("failing by %s is undone, the outer one stays usable and commits", async (_, inner, title) => {
    await writeOk("outer", { inner, title });

    expect(innerResults).toEqual([false]);
    await expectWritten(["outer", "outer-after"], ["outer-after"]);
  });

  test("that succeeds is committed once", async () => {
    await writeOk("outer", { inner: "save", title: "inner" });

    expect(innerResults).toEqual([true]);
    await expectWritten(["inner", "outer", "outer-after"], ["inner", "outer-after"]);
  });

  test("failing two levels deep is undone, the middle and outer one commit", async () => {
    await writeOk("outer", { inner: "save", title: "mid" });

    expect(innerResults).toEqual([false, true]);
    await expectWritten(["mid", "outer", "outer-after"], ["mid", "outer-after"]);
  });

  test("through ctx.dispatch.writeAs is undone when rejected", async () => {
    await writeOk("outer-as-system", { title: "rejected" });

    expect(innerResults).toEqual([false]);
    await expectWritten(["outer"]);
  });

  test("of the callFeature step fails the outer one when rejected, else commits once", async () => {
    await stack.http.writeErr(command("outer-call-feature"), { title: "rejected" }, admin);
    await expectWritten([]);

    await writeOk("outer-call-feature", { title: "kept" });
    await expectWritten(["kept"]);
  });
});

describe("parallel writes on one transaction", () => {
  test("a failing nested write cannot discard the other's rows", async () => {
    await saveAll(["rejected", "kept"], true);

    expect(innerResults).toEqual([false, true]);
    await expectWritten(["kept"]);
  });

  test("executor creates all commit", async () => {
    await saveAll(["a", "b", "c", "d", "e"]);

    expect(innerResults).toEqual([true, true, true, true, true]);
    await expectWritten(["a", "b", "c", "d", "e"], []);
  });

  test.each<{ titles: string[]; results: boolean[] }>([
    { titles: ["a", "taken", "b", "c"], results: [true, false, true, true] },
    { titles: ["taken", "a"], results: [false, true] },
  ])("a swallowed failure among $titles leaves no orphan event", async ({ titles, results }) => {
    await saveAll(["taken"]);
    await saveAll(titles);

    expect(innerResults).toEqual(results);
    await expectWritten(titles.toSorted(), []);
    await stage.rebuild("tx:projection:note-entity");
    await expectWritten(titles.toSorted(), []);
  });
});

describe("ctx.lifecycle.afterRollback", () => {
  test("never runs when the transaction commits", async () => {
    await writeOk("save", { title: "a" });
    expect(rolledBack).toEqual([]);
  });

  test("runs once after the outer commit for a rolled-back savepoint", async () => {
    await writeOk("outer", { inner: "save", title: "rejected" });
    expect(rolledBack).toEqual([{ title: "rejected", outerCommitted: true }]);
  });

  test("runs once for a successful nested write and gives a reservation back", async () => {
    const payload = { title: "inner" };
    const error = await stack.http.writeErr(command("reserve-then-fail"), payload, admin);

    expect(error).toMatchObject({ httpStatus: 422, details: { reason: "handler_rejected" } });
    expect(await stage.rows(reservationTable)).toEqual([]);
    expect(rolledBack).toEqual([{ title: "inner", outerCommitted: false }]);
    await expectWritten([]);
  });

  test("a throwing callback does not change the write response", async () => {
    const payload = { title: "a" };
    const error = await stack.http.writeErr(command("throwing-callback"), payload, admin);
    expect(error).toMatchObject({ httpStatus: 422, details: { reason: "handler_rejected" } });
  });
});

test("the afterCommit hook runs once for every version of a row", async () => {
  const { id } = await stack.http.writeOk<{ id: string }>(command("save"), { title: "v1" }, admin);
  for (const version of [1, 2]) {
    await stage.inHandler(async ({ db }, user) => {
      const changes = { title: `v${version + 1}` };
      return notes.update({ id, version, changes }, user, db);
    });
  }
  expect(committed).toEqual(["v1", "v2", "v3"]);
});

test("a handed-on result adds only the hooks of the outer handler", async () => {
  await writeOk("save-for-caller", { title: "a" });
  expect(saving).toEqual(["a"]);
  expect(committed.toSorted()).toEqual(["a", "a for the caller"]);
  expect(batches).toMatchObject([{ savedTitles: ["a"] }]);
});

describe("the postSaveBatch system hook", () => {
  test("runs once per batch as the caller, after commit, with a usable db and logger", async () => {
    const commands = ["one", "two"].map((title) => ({ type: command("save"), payload: { title } }));
    expect((await stack.http.batch(commands, admin)).status).toBe(200);

    expect(batches).toEqual([
      {
        userId: admin.id,
        tenantId: admin.tenantId,
        savedTitles: ["one", "two"],
        hasLogger: true,
        visibleRowCount: 2,
      },
    ]);
  });

  test("does not run for an empty batch", async () => {
    expect((await stack.http.batch([], admin)).status).toBe(200);
    expect(batches).toEqual([]);
  });
});

describe("an invalid date reaching a date column", () => {
  test.each(["2026-02-30", "not-a-date"])("%s is a 400 and writes nothing", async (day) => {
    const error = await stack.http.writeErr(command("save"), { title: "a", day }, admin);

    expect(error).toMatchObject({ httpStatus: 400, code: "validation_error" });
    await expectWritten([]);
  });

  test("an impossible date in a query filter is a 400", async () => {
    const error = await stack.http.queryErr("tx:query:on-day", { day: "2026-02-30" }, admin);
    expect(error).toMatchObject({ httpStatus: 400, code: "validation_error" });
  });
});
