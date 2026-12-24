// Contexts without an open transaction (stream and top-level query handlers, perCommand handlers)
// send ctx.dispatch.write through their own top-level command; every other write throws.
import { beforeEach, describe, expect, test } from "bun:test";
import {
  colleagueOf,
  createBarrier,
  createLateBoundHolder,
  sharedWidgetTable,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { defineUnmanagedTable } from "../../db/entity-table-meta.ts";
import { executeRawQuery } from "../../db/queries/raw-sql.ts";
import { selectMany } from "../../db/query.ts";
import { requireOutsideTransactionDb } from "../../db/tenant-db.ts";
import { runInOwnTransaction } from "../../db/tenant-db-scoped-rebind.ts";
import {
  defineFeature,
  defineWriteHandler,
  type HandlerContext,
  type SessionUser,
} from "../../engine/index.ts";
import { UnprocessableError, writeFailure } from "../../errors/index.ts";
import { eventsTable } from "../../event-store/index.ts";
import { generateId } from "../../utils/index.ts";
import { pipelineStage, saveWidget, widgetExecutor } from "./pipeline-stage.ts";

const command = (name: string) => `per-cmd:write:${name}`;
const NO_TRANSACTION = "writes are not available without an open transaction";
const NO_APPEND = "ctx.events.unsafeAppend is not available without an open transaction";
const POOL_SIZE = 3;

const admin = userOfNewTenant(["Admin"]);
const otherAdmin = colleagueOf(admin, ["Admin"]);
const systemAdmin = colleagueOf(admin, ["SystemAdmin"]);
const plainUser = colleagueOf(admin, ["User"]);
const foreignUser = userOfNewTenant();

const plainTable = defineUnmanagedTable({
  tableName: "per_command_plain",
  columns: [
    { name: "id", pgType: "uuid", notNull: true, primaryKey: true },
    { name: "tenant_id", pgType: "uuid", notNull: true },
    { name: "name", pgType: "text", notNull: true },
  ],
});

const committed: string[] = [];
let failingRuns = 0;
let atPhase: (() => Promise<void>) | undefined;
beforeEach(() => {
  committed.length = 0;
  failingRuns = 0;
  atPhase = undefined;
});
const allWritesInside = createLateBoundHolder<ReturnType<typeof createBarrier>>("barrier");

async function saveIn(
  { tenantId }: SessionUser,
  name: string,
  ctx: Pick<HandlerContext, "tenants" | "user">,
) {
  const target = ctx.tenants.writeTarget?.(tenantId);
  if (!target) throw new Error("writeTarget is expected in a write handler context");
  await saveWidget(name, ctx.user, target.db);
  return "saved";
}
async function dispatched(target: string, name: string, ctx: HandlerContext) {
  const result = await ctx.dispatch.write(command(target), { name, targets: ["prepared", "save"] });
  return result.isSuccess ? "written" : `rejected:${result.error.code}`;
}
const actions: Record<string, (name: string, ctx: HandlerContext) => Promise<unknown>> = {
  save: (name, ctx) => saveWidget(name, ctx.user, ctx.db),
  insertOne: (name, ctx) => ctx.db.insertOne(plainTable, { name }),
  append: (name, ctx) =>
    ctx.events.unsafeAppend({
      aggregateId: generateId(),
      blindAppendReason: "test fixture appends an independent fact; ordering is not under test",
      aggregateType: "widget",
      type: "widget.created",
      payload: { name },
    }),
  saveInOwnTenant: (name, ctx) => saveIn(ctx.user, name, ctx),
  saveInForeignTenant: (name, ctx) => saveIn(foreignUser, name, ctx),
  dispatchSave: (name, ctx) => dispatched("save", name, ctx),
  dispatchPerCommand: (name, ctx) => dispatched("each", name, ctx),
  async dispatchAsOther(name, ctx) {
    const result = await ctx.dispatch.writeAs(otherAdmin, command("save"), { name });
    return result.isSuccess ? "written" : `rejected:${result.error.code}`;
  },
  async read(_name, ctx) {
    const rows = await selectMany<{ name: string }>(ctx.db, sharedWidgetTable, {});
    return rows.map(({ name }) => name);
  },
};
const probed = z.object({ action: z.string(), name: z.string() });
async function act(payload: unknown, ctx: HandlerContext): Promise<unknown> {
  const { action, name } = probed.parse(payload);
  const run = actions[action];
  if (!run) throw new Error(`unknown action ${action}`);
  return { answer: await run(name, ctx) };
}

const named = z.object({ name: z.string() });
const targeted = named.extend({ targets: z.array(z.string()) });
const access = { roles: ["Admin"] };
const probe = { schema: probed, access: { roles: ["Admin", "SystemAdmin", "User"] } };
const perCommandFeature = defineFeature("per-cmd", (r) => {
  r.hook({
    type: "postSave",
    target: { allOf: "widget" },
    handler: async ({ data }) => {
      committed.push(String(data["name"]));
    },
  });

  r.writeHandler({
    ...probe,
    name: "per-command",
    transaction: "perCommand",
    handler: async ({ payload }, ctx) => ({ isSuccess: true, data: await act(payload, ctx) }),
  });
  r.writeHandler({
    ...probe,
    name: "reservation",
    reserveBeforeTransaction: async ({ payload, user }, ctx) => {
      const { action, name } = probed.parse(payload);
      if (action === "save") await saveWidget(name, user, ctx.db);
      else await saveIn(user, name, ctx);
      return undefined;
    },
    handler: async () => ({ isSuccess: true, data: {} }),
  });
  r.queryHandler({ ...probe, name: "query", handler: ({ payload }, ctx) => act(payload, ctx) });
  r.streamHandler({
    ...probe,
    name: "stream",
    handler: async function* ({ payload }, ctx) {
      yield await act(payload, ctx);
    },
  });

  r.writeHandler({
    name: "save",
    schema: named,
    access,
    handler: async ({ payload }, ctx) => widgetExecutor.create(payload, ctx.user, ctx.db),
  });
  r.writeHandler(
    defineWriteHandler({
      name: "prepared",
      schema: named,
      access,
      beforeTransaction: async ({ payload }) => {
        await atPhase?.();
        return { isSuccess: true as const, data: `prepared-${payload.name}` };
      },
      handler: async (event, ctx) =>
        widgetExecutor.create({ name: event.prepared }, ctx.user, ctx.db),
    }),
  );
  r.writeHandler({
    name: "fail",
    schema: named,
    access,
    handler: async () => {
      failingRuns += 1;
      return writeFailure(new UnprocessableError("always_fails"));
    },
  });
  r.writeHandler({
    name: "each",
    schema: targeted,
    access,
    transaction: "perCommand",
    handler: async ({ payload: { name, targets } }, ctx) => {
      for (const target of targets) {
        const result = await ctx.dispatch.write(command(target), { name });
        if (!result.isSuccess) return result;
      }
      return { isSuccess: true as const, data: {} };
    },
  });
  r.writeHandler({
    name: "nested-each",
    schema: targeted,
    access,
    handler: async ({ payload }, ctx) => {
      await saveWidget("outer", ctx.user, ctx.db);
      return ctx.dispatch.write(command("each"), payload);
    },
  });
  r.writeHandler({
    name: "save-inside-and-outside",
    schema: named.extend({ ownTransaction: z.boolean() }),
    access,
    handler: async ({ payload: { name, ownTransaction } }, ctx) => {
      await saveWidget(`${name}-inside`, ctx.user, ctx.db);
      await allWritesInside.get().arrive();
      const outside = requireOutsideTransactionDb(ctx);
      const values = { name: `${name}-outside` };
      return ownTransaction
        ? runInOwnTransaction(outside, (db) => widgetExecutor.create(values, ctx.user, db))
        : widgetExecutor.create(values, ctx.user, outside);
    },
  });
});

const stage = pipelineStage({
  features: [perCommandFeature],
  dbPoolMax: POOL_SIZE,
  outsideTransactionPoolMax: 1,
});
const { stack } = stage;

type Caller = "per-command" | "reservation" | "query" | "stream";
/** Status and body of an action run in the given kind of handler. */
async function run(caller: Caller, action: string, user = admin): Promise<string> {
  const payload = { action, name: "a" };
  const request = async () => {
    if (caller === "query") return stack.http.query("per-cmd:query:query", payload, user);
    if (caller !== "stream") return stack.http.write(command(caller), payload, user);
    const headers = { Authorization: `Bearer ${await stack.jwt.sign(user)}` };
    const streamed = { type: "per-cmd:stream:stream", payload };
    return stack.http.raw("POST", "/api/stream", streamed, headers);
  };
  const response = await request();
  return `${response.status} ${await response.text()}`;
}

async function idleInTransactionCount(): Promise<number> {
  const rows = await executeRawQuery<{ count: number }>(
    stack.db,
    `SELECT count(*)::int AS count FROM pg_stat_activity
      WHERE datname = current_database() AND state = 'idle in transaction'`,
  );
  return rows[0]?.count ?? -1;
}

describe("perCommand handler", () => {
  test("a dispatched command runs its phase with no transaction open, then commits", async () => {
    const seen: unknown[] = [];
    atPhase = async () => {
      seen.push(await idleInTransactionCount(), await stage.widgetNames());
    };
    const payload = { name: "a", targets: ["prepared", "save"] };
    await stack.http.writeOk(command("each"), payload, admin);

    expect(seen).toEqual([0, []]);
    expect(await stage.widgetNames()).toEqual(["a", "prepared-a"]);
    expect(committed.toSorted()).toEqual(["a", "prepared-a"]);
  });

  test("ctx.db reads work", async () => {
    await stage.appendWidget("seed", admin);

    expect(await run("per-command", "read")).toContain('"answer":["seed"]');
  });

  test("as a nested ctx.dispatch.write it is rejected and the outer write rolls back", async () => {
    const payload = { name: "n", targets: ["save"] };
    const error = await stack.http.writeErr(command("nested-each"), payload, admin);

    expect(error.httpStatus).toBe(500);
    expect(error.message).toContain(`transaction: "perCommand"`);
    expect(await stage.widgetNames()).toEqual([]);
  });

  test("a batch takes it only as the single command", async () => {
    const each = { type: command("each"), payload: { name: "solo", targets: ["save"] } };
    const save = { type: command("save"), payload: { name: "first" } };
    const rejected = await stack.http.batch([save, each], admin);

    expect(rejected.status).toBe(422);
    expect(await rejected.json()).toMatchObject({
      error: { details: { reason: "per_command_handler_in_batch" } },
    });
    expect(await stage.widgetNames()).toEqual([]);

    expect((await stack.http.batch([each], admin)).status).toBe(200);
    expect(await stage.widgetNames()).toEqual(["solo"]);
  });

  test("a failing second write keeps the first; a repeated request id replays that", async () => {
    const payload = { name: "kept", targets: ["save", "fail"] };
    const send = async () => {
      const response = await stack.http.write(command("each"), payload, admin, "partial-commit");
      return response.json();
    };

    const first = await send();
    const second = await send();

    expect(first).toMatchObject({
      isSuccess: false,
      error: { message: expect.stringContaining("always_fails") },
    });
    expect(second).toMatchObject({ isSuccess: false, error: { message: first.error.message } });
    expect(failingRuns).toBe(1);
    expect(await stage.widgetNames()).toEqual(["kept"]);
  });
});

describe("without an open transaction", () => {
  test.each<[Caller, string, string[]]>([
    ["stream", "dispatchSave", ["a"]],
    ["query", "dispatchSave", ["a"]],
    ["stream", "dispatchPerCommand", ["a", "prepared-a"]],
  ])("%s: %s commits on its own and fires the postSave hook", async (caller, action, names) => {
    expect(await run(caller, action)).toMatch(/^200 .*written/s);
    expect(await stage.widgetNames()).toEqual(names);
    expect(committed.toSorted()).toEqual(names);
  });

  test.each<[Caller, string, SessionUser, number, string]>([
    ["per-command", "save", admin, 500, NO_TRANSACTION],
    ["per-command", "saveInOwnTenant", systemAdmin, 500, NO_TRANSACTION],
    ["per-command", "saveInForeignTenant", systemAdmin, 500, NO_TRANSACTION],
    ["stream", "save", admin, 500, NO_TRANSACTION],
    ["stream", "insertOne", admin, 500, `ctx.db.insertOne: ${NO_TRANSACTION}`],
    ["stream", "append", admin, 500, NO_APPEND],
    ["query", "save", admin, 500, NO_TRANSACTION],
    ["query", "append", admin, 500, NO_APPEND],
    ["reservation", "save", admin, 500, NO_TRANSACTION],
    ["stream", "dispatchSave", plainUser, 200, "rejected:access_denied"],
    ["query", "dispatchSave", plainUser, 200, "rejected:access_denied"],
    ["stream", "dispatchAsOther", admin, 403, "may only switch identity to its own caller"],
  ])("%s: %s writes nothing (%#)", async (caller, action, user, status, message) => {
    const answer = await run(caller, action, user);

    expect(answer).toStartWith(`${status} `);
    expect(answer).toContain(message);
    expect(await stage.rows(eventsTable)).toEqual([]);
    expect(await stage.widgetNames()).toEqual([]);
  });

  test("a reservation keeps writing through its own tenant's writeTarget", async () => {
    expect(await run("reservation", "saveInOwnTenant")).toStartWith("200 ");
    expect(await stage.widgetNames()).toEqual(["a"]);
  });
});

// Every write holds a transaction on the main pool and then needs a second connection. Taken from
// the same pool, all slots would be held by waiting transactions and every request would hang.
test.each([false, true])(
  "outside-transaction access with a saturated main pool, in a transaction of its own: %p",
  async (ownTransaction) => {
    allWritesInside.set(createBarrier({ expected: POOL_SIZE }));
    const responses = await Promise.all(
      Array.from({ length: POOL_SIZE }, (_, index) => {
        const payload = { name: `w${index}`, ownTransaction };
        return stack.http.write(command("save-inside-and-outside"), payload, admin);
      }),
    );

    for (const response of responses) {
      expect(await response.json()).toMatchObject({ isSuccess: true });
    }
    expect(await stage.widgetNames()).toEqual(
      ["w0", "w1", "w2"].flatMap((name) => [`${name}-inside`, `${name}-outside`]),
    );
  },
);
