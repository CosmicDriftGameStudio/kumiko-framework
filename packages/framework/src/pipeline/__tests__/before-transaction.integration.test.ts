// beforeTransaction and reserveBeforeTransaction over real HTTP: they run after the gates and
// before the transaction; what they hold is released whenever the transaction does not commit.
import { beforeEach, describe, expect, test } from "bun:test";
import { sharedWidgetTable, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { selectMany } from "../../db/query.ts";
import { hasOutsideTransactionDb, requireOutsideTransactionDb } from "../../db/tenant-db.ts";
import { runInOwnTransaction } from "../../db/tenant-db-scoped-rebind.ts";
import { defineFeature, defineWriteHandler, type SessionUser } from "../../engine/index.ts";
import { UnprocessableError, writeFailure } from "../../errors/index.ts";
import { eventsTable } from "../../event-store/index.ts";
import { generateId } from "../../utils/index.ts";
import { pipelineStage, saveWidget } from "./pipeline-stage.ts";

const command = (name: string) => `before-tx:write:${name}`;
const admin = userOfNewTenant(["Admin"]);
const viewer: SessionUser = { ...admin, roles: ["Viewer"] };
const systemAdmin: SessionUser = { ...admin, roles: ["SystemAdmin"] };
const foreignAdmin = userOfNewTenant(["Admin"]);

const calls: string[] = [];
beforeEach(() => {
  calls.length = 0;
});

const DENIED_SURFACES: Record<string, readonly unknown[]> = {
  "dispatch.write": [command("nested"), { name: "sneaky" }],
  "dispatch.writeAs": [admin, command("nested"), { name: "sneaky" }],
  "events.unsafeAppend": [
    { aggregateId: generateId(), aggregateType: "widget", type: "widget.created", payload: {} },
  ],
  "lifecycle.afterCommit": [async () => {}],
  "lifecycle.afterRollback": [async () => {}],
  notify: ["before-tx-probe", { route: { email: "probe@example.com" } }],
  "services.jobRunner.dispatch": ["before-tx:job:probe", {}],
};

// The contexts no longer type these surfaces; the runtime still has to deny them.
async function callUntypedSurface(ctx: object, path: string): Promise<void> {
  let owner: unknown = ctx;
  let surface: unknown = ctx;
  for (const key of path.split(".")) {
    if (surface === null || (typeof surface !== "object" && typeof surface !== "function")) break;
    owner = surface;
    surface = Reflect.get(surface, key);
  }
  if (typeof surface !== "function") throw new Error(`ctx.${path} is not a function here`);
  await surface.apply(owner, DENIED_SURFACES[path]);
}

const saveOutside = (
  name: string,
  user: SessionUser,
  ctx: Parameters<typeof requireOutsideTransactionDb>[0],
) => runInOwnTransaction(requireOutsideTransactionDb(ctx), (db) => saveWidget(name, user, db));

const named = z.object({ name: z.string() });
const phaseOk = { isSuccess: true as const, data: undefined };
const prepared = async ({ payload: { name } }: { payload: { name: string } }) => {
  calls.push(`phase ${name}`);
  const release = async () => {
    calls.push(`release ${name}`);
  };
  return { isSuccess: true as const, data: { token: `prepared-${name}` }, release };
};
const recorded = (name: string) => ({
  name,
  schema: named.extend({ fail: z.boolean().optional() }),
  access: { roles: ["Admin"] },
  handler: async ({ payload }: { payload: { fail?: boolean | undefined } }) => {
    calls.push("handler");
    if (payload.fail) return writeFailure(new UnprocessableError("handler_rejected"));
    return { isSuccess: true as const, data: {} };
  },
});

const beforeTxFeature = defineFeature("before-tx", (r) => {
  r.job({ name: "probe", trigger: { manual: true }, retries: 0, handler: async () => {} });
  r.writeHandler(
    defineWriteHandler({
      ...recorded("prepare"),
      beforeTransaction: prepared,
      handler: async (event, ctx) => {
        const { token } = event.prepared;
        calls.push(`handler ${token}`);
        await saveWidget(token, ctx.user, ctx.db);
        if (event.payload.fail) return writeFailure(new UnprocessableError("handler_rejected"));
        return { isSuccess: true as const, data: { token } };
      },
    }),
  );
  r.writeHandler(
    defineWriteHandler({
      ...recorded("prepare-top-level"),
      beforeTransactionWhenNested: "skip",
      beforeTransaction: prepared,
      handler: async (event) => {
        calls.push(`handler ${event.prepared?.token}`);
        return { isSuccess: true as const, data: {} };
      },
    }),
  );
  r.writeHandler({
    ...recorded("nested"),
    schema: named.extend({ target: z.string() }),
    handler: async ({ payload: { name, target } }, ctx) => {
      await saveWidget("outer", ctx.user, ctx.db);
      return ctx.dispatch.write(command(target), { name });
    },
  });
  r.writeHandler(
    defineWriteHandler({
      ...recorded("prepare-generated"),
      schema: z.object({ id: z.string().default(() => generateId()) }),
      beforeTransaction: async ({ payload }) => ({ isSuccess: true as const, data: payload.id }),
      handler: async ({ payload, prepared: phaseId }) => ({
        isSuccess: true as const,
        data: { phaseId, handlerId: payload.id },
      }),
    }),
  );
  r.writeHandler({
    ...recorded("prepare-rejected"),
    beforeTransaction: async () => writeFailure(new UnprocessableError("prepare_rejected")),
  });
  r.writeHandler(
    defineWriteHandler({
      name: "prepare-in-tenant",
      schema: z.object({ foreign: z.boolean(), write: z.boolean() }),
      access: { roles: ["Admin", "SystemAdmin"] },
      beforeTransaction: async ({ payload, user }, ctx) => {
        const { tenantId } = payload.foreign ? foreignAdmin : user;
        const target = ctx.tenants.writeTarget?.(tenantId);
        if (!target) throw new Error("writeTarget is expected in the beforeTransaction phase");
        if (payload.write) await saveWidget("from-phase", user, target.db);
        const rows = await selectMany<{ name: string }>(target.db, sharedWidgetTable, {});
        return { isSuccess: true as const, data: { names: rows.map(({ name }) => name) } };
      },
      handler: async (event) => ({ isSuccess: true as const, data: event.prepared }),
    }),
  );
  r.writeHandler({
    ...recorded("phase-calls"),
    beforeTransaction: async ({ payload }, ctx) => {
      await callUntypedSurface(ctx, payload.name);
      return phaseOk;
    },
  });
  r.writeHandler({
    ...recorded("phase-saves"),
    beforeTransaction: async ({ payload, user }, ctx) => {
      await saveWidget(payload.name, user, ctx.db);
      return phaseOk;
    },
  });
  r.writeHandler({
    ...recorded("phase-saves-outside"),
    beforeTransaction: async ({ payload, user }, ctx) => {
      await saveOutside(payload.name, user, ctx);
      return phaseOk;
    },
  });
  r.writeHandler({
    ...recorded("reservation-calls"),
    reserveBeforeTransaction: async ({ payload }, ctx) => {
      await callUntypedSurface(ctx, named.parse(payload).name);
      return undefined;
    },
  });
  r.writeHandler({
    ...recorded("reservation-saves-outside"),
    reserveBeforeTransaction: async ({ payload, user }, ctx) => {
      await saveOutside(named.parse(payload).name, user, ctx);
      return undefined;
    },
  });
  r.writeHandler({
    ...recorded("reservation-reads-outside"),
    reserveBeforeTransaction: async (_event, ctx) => {
      const rows = await runInOwnTransaction(requireOutsideTransactionDb(ctx), (db) =>
        selectMany(db, sharedWidgetTable, {}),
      );
      calls.push(`outside ${hasOutsideTransactionDb(ctx)}, ${rows.length} rows`);
      return undefined;
    },
  });
});

const stage = pipelineStage({
  features: [beforeTxFeature],
  extraContext: {
    _notifyFactory: () => async () => ({ kind: "dispatched" as const, deliveries: [] }),
  },
  jobs: {},
});
const { stack } = stage;

async function expectFault(name: string, payload: object, message: string, user = admin) {
  const error = await stack.http.writeErr(command(name), payload, user);
  expect(error.httpStatus).toBe(500);
  expect(error.message).toContain(message);
  expect(calls).toEqual([]);
  expect(await stage.rows(eventsTable)).toEqual([]);
  expect(await stage.widgetNames()).toEqual([]);
}

describe("the phase", () => {
  test("its value reaches the handler, the write commits and nothing is released", async () => {
    const data = await stack.http.writeOk(command("prepare"), { name: "a" }, admin);

    expect(data).toEqual({ token: "prepared-a" });
    expect(calls).toEqual(["phase a", "handler prepared-a"]);
    expect(await stage.widgetNames()).toEqual(["prepared-a"]);
  });

  test("a value the schema generates while parsing is the same in phase and handler", async () => {
    const ids = await stack.http.writeOk<{ phaseId: string; handlerId: string }>(
      command("prepare-generated"),
      {},
      admin,
    );

    expect(ids).toEqual({ phaseId: expect.any(String), handlerId: ids.phaseId });
  });

  test("a failure result rejects the write: the handler never runs", async () => {
    const payload = { name: "x" };
    const error = await stack.http.writeErr(command("prepare-rejected"), payload, admin);

    expect(error.details).toEqual({ reason: "prepare_rejected" });
    expect(calls).toEqual([]);
    expect(await stage.widgetNames()).toEqual([]);
  });

  test("a caller without access never reaches it", async () => {
    const error = await stack.http.writeErr(command("prepare"), { name: "denied" }, viewer);

    expect(error.httpStatus).toBe(403);
    expect(calls).toEqual([]);
  });

  test("a handler failure releases once and writes nothing", async () => {
    const payload = { name: "b", fail: true };
    const error = await stack.http.writeErr(command("prepare"), payload, admin);

    expect(error.details).toEqual({ reason: "handler_rejected" });
    expect(calls).toEqual(["phase b", "handler prepared-b", "release b"]);
    expect(await stage.widgetNames()).toEqual([]);
  });

  test("a failing second command of a batch releases both, the last one first", async () => {
    const commands = [
      { type: command("prepare"), payload: { name: "first" } },
      { type: command("prepare"), payload: { name: "second", fail: true } },
    ];
    const response = await stack.http.batch(commands, admin);

    expect(response.ok).toBe(false);
    expect(calls.filter((call) => call.startsWith("release"))).toEqual([
      "release second",
      "release first",
    ]);
    expect(await stage.widgetNames()).toEqual([]);
  });

  test("a SystemAdmin reads a foreign tenant's rows", async () => {
    await stage.appendWidget("foreign-row", foreignAdmin);
    const payload = { foreign: true, write: false };

    expect(await stack.http.writeOk(command("prepare-in-tenant"), payload, systemAdmin)).toEqual({
      names: ["foreign-row"],
    });
  });

  test.each([
    ["a foreign tenant", systemAdmin, true],
    ["the own tenant", admin, false],
  ])("a write in %s throws", async (_, user, foreign) => {
    const payload = { foreign, write: true };
    await expectFault("prepare-in-tenant", payload, "without an open transaction", user);
  });

  test("a non-SystemAdmin cannot reach a foreign tenant", async () => {
    const payload = { foreign: true, write: true };
    const error = await stack.http.writeErr(command("prepare-in-tenant"), payload, admin);

    expect(error.httpStatus).toBe(403);
    expect(await stage.widgetNames()).toEqual([]);
  });

  test("a write through ctx.db throws and persists nothing", () =>
    expectFault("phase-saves", { name: "through-db" }, "without an open transaction"));
});

describe("a nested ctx.dispatch.write to a handler with the phase", () => {
  test("is rejected and rolls the outer write back", () =>
    expectFault("nested", { name: "a", target: "prepare" }, "has a pre-transaction phase"));

  test('runs without the phase under beforeTransactionWhenNested: "skip"', async () => {
    await stack.http.writeOk(command("prepare-top-level"), { name: "top" }, admin);
    const nested = { name: "inner", target: "prepare-top-level" };
    await stack.http.writeOk(command("nested"), nested, admin);

    expect(calls).toEqual(["phase top", "handler prepared-top", "handler undefined"]);
  });
});

describe("before the transaction", () => {
  test.each([
    ["phase-calls", "dispatch.write"],
    ...Object.keys(DENIED_SURFACES).map((path) => ["reservation-calls", path] as const),
  ])("%s: ctx.%s is denied and the handler never runs", async (name, path) => {
    const surface = path.replace("jobRunner.dispatch", "jobRunner");
    const message = `ctx.${surface} is not available before the transaction`;
    await expectFault(name, { name: path }, message);
  });

  test("a reservation reads through the outside-transaction handles", async () => {
    await stack.http.writeOk(command("reservation-reads-outside"), { name: "ok" }, admin);

    expect(calls).toEqual(["outside true, 0 rows", "handler"]);
  });

  test.each([
    ["reservation-saves-outside", false, 200],
    ["reservation-saves-outside", true, 422],
    ["phase-saves-outside", true, 422],
  ])("%s: the row stays whether or not the handler fails (%p)", async (name, fail, status) => {
    const payload = { name: "kept", fail };
    const response = await stack.http.write(command(name), payload, admin);

    expect(response.status).toBe(status);
    expect(calls).toEqual(["handler"]);
    expect(await stage.widgetNames()).toEqual(["kept"]);
  });
});
