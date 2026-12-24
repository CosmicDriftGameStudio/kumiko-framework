// What a handler reaches through its ctx over real HTTP: nested queries and writes share its
// transaction, db.outsideTransaction does not, effects wait for the commit, only declared events
// are stored, and a phase that must not write names the path it denies.
import { beforeEach, describe, expect, test } from "bun:test";
import { storedEvents } from "@cosmicdrift/kumiko-testing/helpers";
import { queryContract } from "@cosmicdrift/kumiko-types/handler-contract";
import type { NotifyFactory } from "@cosmicdrift/kumiko-types/handlers";
import * as z from "zod";
import { createEventStoreExecutor } from "../../db/event-store-executor.ts";
import { selectMany } from "../../db/query.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import { hasOutsideTransactionDb, requireOutsideTransactionDb } from "../../db/tenant-db.ts";
import { runInOwnTransaction } from "../../db/tenant-db-scoped-rebind.ts";
import {
  access,
  createEntity,
  createSystemUser,
  createTextField,
  defineFeature,
  type HandlerContext,
  HookPhases,
  type SessionUser,
} from "../../engine/index.ts";
import {
  failNotFound,
  isKumikoError,
  UnprocessableError,
  writeFailure,
} from "../../errors/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { generateId } from "../../utils/index.ts";
import { pipelineStage, plainText } from "./pipeline-stage.ts";

const { admin } = TestUsers;

const noteEntity = createEntity({ name: "note", table: "ctx_notes", fields: { label: plainText } });
// Only a system user reads the token.
const privileged = { read: access.privileged, write: access.privileged };
const text = { personal: false, reason: "test_fixture", required: true } as const;
const secretEntity = createEntity({
  name: "secret",
  table: "ctx_secrets",
  fields: { owner: plainText, token: createTextField({ ...text, access: privileged }) },
});
const noteTable = buildEntityTable(noteEntity);
const secretTable = buildEntityTable(secretEntity);
const notes = createEventStoreExecutor(noteTable, noteEntity, { entityName: "note" });
const secrets = createEventStoreExecutor(secretTable, secretEntity, { entityName: "secret" });

const hooked: string[] = [];
/** What the afterCommit hook of the next saved note does. */
let afterSave: ((ctx: HandlerContext, noteId: string) => Promise<unknown>) | undefined;
const notified: { readonly path: string; readonly type: string }[] = [];
const phases: string[] = [];
beforeEach(() => {
  for (const log of [hooked, notified, phases]) log.length = 0;
  afterSave = undefined;
});

// Only the in-transaction notify gets a delivery pool, so the argument tells the two paths apart.
const notifyFactory: NotifyFactory = (_user, _tenantId, _jobs, deliveryDb) => async (type) => {
  notified.push({ path: deliveryDb === undefined ? "afterCommit" : "inTransaction", type });
  return { kind: "dispatched", deliveries: [] };
};

const memberSchema = z.object({ namespace: z.enum(["events", "dispatch"]), member: z.string() });
type Member = z.infer<typeof memberSchema>;
// The phase contexts lack these members at the type level, so they are reached by name; a denied
// member throws before it looks at its arguments.
async function callMember(ctx: object, { namespace, member }: Member): Promise<void> {
  const owner: unknown = Reflect.get(ctx, namespace);
  const surface = typeof owner === "object" && owner !== null ? Reflect.get(owner, member) : null;
  if (typeof surface !== "function") throw new Error(`ctx.${namespace}.${member} is no function`);
  await surface.call(owner);
}

const probeFeature = defineFeature("ctxProbe", (r) => {
  const byAdmin = { access: { roles: ["Admin"] } };
  const bySystem = { access: { roles: access.privileged } };
  const asSystem = (reason: string) => ({
    ...byAdmin,
    escapeHatch: { reason: `test fixture: ${reason}`, grants: ["systemIdentity"] as const },
  });
  const note = r.entity(noteEntity);
  const secret = r.entity(secretEntity);

  r.writeHandler({
    name: "note:create",
    schema: z.object({ label: z.string() }),
    ...byAdmin,
    handler: ({ payload, user }, ctx) => notes.create(payload, user, ctx.db),
  });
  r.writeHandler({
    name: "secret:create",
    schema: z.object({ owner: z.string(), token: z.string() }),
    ...bySystem,
    handler: ({ payload, user }, ctx) => secrets.create(payload, user, ctx.db),
  });
  r.queryHandler({
    name: "secret:by-owner",
    schema: z.object({ owner: z.string() }),
    ...bySystem,
    handler: async ({ payload }, ctx) => (await selectMany(ctx.db, secretTable, payload))[0],
  });
  r.writeHandler({
    name: "note:create-with-secret",
    schema: z.object({ label: z.string(), fail: z.boolean() }),
    ...asSystem("writeAs(SYSTEM) creates the secret for the caller"),
    handler: async ({ payload: { label, fail }, user }, ctx) => {
      const created = await notes.create({ label }, user, ctx.db);
      const system = createSystemUser(user.tenantId);
      const secretRow = { owner: user.id, token: "top-secret" };
      const inner = await ctx.dispatch.writeAs(system, "ctx-probe:write:secret:create", secretRow);
      if (!inner.isSuccess) return inner;
      return fail ? writeFailure(new UnprocessableError("intentional_failure")) : created;
    },
  });
  r.queryHandler({
    name: "note:peek-secret",
    schema: z.object({ owner: z.string() }),
    ...asSystem("queryAs(SYSTEM) reads the privileged token field"),
    handler: ({ payload, user: { tenantId } }, ctx) =>
      ctx.dispatch.queryAs(createSystemUser(tenantId), "ctx-probe:query:secret:by-owner", payload),
  });

  r.hook({
    type: "postSave",
    target: { allOf: note },
    handler: async ({ data }) => {
      hooked.push(`note:${data["label"]}`);
    },
  });
  r.hook({
    type: "postSave",
    target: { allOf: secret },
    handler: async ({ data }) => {
      hooked.push(`secret:${data["owner"]}`);
    },
  });
  r.hook({
    type: "postSave",
    target: { allOf: note },
    phase: HookPhases.afterCommit,
    handler: async ({ id }, ctx) => {
      const act = afterSave;
      afterSave = undefined;
      // Hooks are typed against AppContext; at runtime it is the HandlerContext. @cast-boundary
      await act?.(ctx as unknown as HandlerContext, String(id));
    },
  });

  const reached = async () => {
    phases.push("handler");
    return { isSuccess: true as const, data: {} };
  };
  const phase = (name: string, ctx: { readonly db: { readonly outsideTransaction?: unknown } }) =>
    phases.push(`${name}, outsideTransaction: ${ctx.db.outsideTransaction !== undefined}`);
  r.writeHandler({
    name: "note:reserve-before-transaction",
    schema: memberSchema,
    ...byAdmin,
    reserveBeforeTransaction: async ({ payload }, ctx) => {
      phase("reserveBeforeTransaction", ctx);
      await callMember(ctx, memberSchema.parse(payload));
      return undefined;
    },
    handler: reached,
  });
  r.writeHandler({
    name: "note:before-transaction",
    schema: memberSchema,
    ...byAdmin,
    beforeTransaction: async ({ payload }, ctx) => {
      phase("beforeTransaction", ctx);
      await callMember(ctx, payload);
      return { isSuccess: true as const, data: undefined };
    },
    handler: reached,
  });

  r.queryHandler({
    name: "note:missing",
    schema: z.object({ id: z.string() }),
    access: { roles: ["anonymous", "Admin"] },
    handler: async ({ payload }) => failNotFound("thing", payload.id),
  });
  return {
    signaled: r.defineEvent("user.signaled", z.object({ userId: z.uuid() }), { piiFields: "none" }),
    echo: r.queryHandler({
      name: "note:echoValue",
      schema: z.object({ value: z.string() }),
      ...byAdmin,
      handler: async ({ payload }) => ({ echoed: payload.value }),
    }),
  };
});
const { echo, signaled } = probeFeature.exports;
type Echo = { readonly echoed: string };
const echoContract = queryContract<{ readonly value: string }, Echo>(
  "ctx-probe:query:note:echo-value",
);
const MISSING = "ctx-probe:query:note:missing";

const stage = pipelineStage({
  features: [probeFeature],
  events: { "user.welcomed": z.object({ userId: z.uuid(), email: z.email() }) },
  extraContext: { _notifyFactory: notifyFactory },
  extraRoutes: [
    {
      method: "GET",
      path: "/public/missing-thing",
      entry: "anonymous",
      handler: async (c, deps) =>
        c.json(await deps.systemQuery(MISSING, { id: "x" }, admin.tenantId)),
    },
  ],
});
const { stack } = stage;
type Script = (ctx: HandlerContext, user: SessionUser) => Promise<unknown>;
const queryOf = (script: Script) => ({ ...stage.commandOf(script), type: "stage:query:run" });
const labels = async () => (await stage.rows(noteTable)).map((row) => row["label"]).toSorted();
const writes = (name: string, payload: object) =>
  stack.http.write(`ctx-probe:write:${name}`, payload, admin);
const statusOf = (error: unknown) => (isKumikoError(error) ? error.httpStatus : error);
const createOutside = (label: string, ctx: HandlerContext, user: SessionUser) =>
  runInOwnTransaction(requireOutsideTransactionDb(ctx), (db) => notes.create({ label }, user, db));

test("events, dispatch, auth, obs and db.outsideTransaction work in one handler", async () => {
  const answer = await stage.inHandler(async (ctx, user) => {
    const outer = await notes.create({ label: "outer" }, ctx.user, ctx.db);
    if (!outer.isSuccess) return outer;
    await ctx.events.unsafeAppend({
      aggregateId: outer.data.id,
      aggregateType: "note",
      blindAppendReason: "test fixture appends an independent fact; ordering is not under test",
      type: "stage:event:user-welcomed",
      payload: { userId: user.id, email: "welcome@test.de" },
    });
    const inner = await ctx.dispatch.write("ctx-probe:write:note:create", { label: "inner" });
    ctx.obs.log.info("ctx namespaces probe");
    const outsideRows = await runInOwnTransaction(requireOutsideTransactionDb(ctx), (db) =>
      selectMany(db, noteTable, {}),
    );
    return {
      noteId: outer.data.id,
      innerOk: inner.isSuccess,
      claims: await ctx.auth.resolveClaims(ctx.user),
      logChild: typeof ctx.obs.log.child,
      metricsInc: typeof ctx.obs.metrics.inc,
      tracerPresent: ctx.obs.tracer !== undefined,
      hasOutsideHandle: hasOutsideTransactionDb(ctx),
      outsideRows,
    };
  });

  expect(answer).toEqual({
    noteId: expect.any(String),
    innerOk: true,
    claims: {},
    logChild: "function",
    metricsInc: "function",
    tracerPresent: true,
    hasOutsideHandle: true,
    // Not bound to the handler's transaction, whose rows it cannot see yet.
    outsideRows: [],
  });
  expect(await labels()).toEqual(["inner", "outer"]);
  const [outer] = await stage.rows(noteTable, { label: "outer" });
  const stream = await storedEvents(stack.db, { aggregateId: outer?.["id"] });
  expect(stream.map(({ type }) => type)).toEqual(["note.created", "stage:event:user-welcomed"]);
});

describe("ctx.dispatch", () => {
  test("queryAs(system) returns a field that the caller cannot read", async () => {
    expect((await writes("note:create-with-secret", { label: "n", fail: false })).status).toBe(200);
    const owner = { owner: admin.id };
    const direct = await stack.http.queryErr("ctx-probe:query:secret:by-owner", owner, admin);
    expect(direct.httpStatus).toBe(403);
    const peeked = await stack.http.queryOk("ctx-probe:query:note:peek-secret", owner, admin);
    expect(peeked).toMatchObject({ ...owner, token: "top-secret" });
  });

  test("writeAs commits with the outer write, each hook fires once", async () => {
    const response = await writes("note:create-with-secret", { label: "kept", fail: false });
    expect(await response.json()).toMatchObject({ isSuccess: true });
    expect(await labels()).toEqual(["kept"]);
    expect(await stage.rows(secretTable)).toHaveLength(1);
    expect(hooked.toSorted()).toEqual(["note:kept", `secret:${admin.id}`]);
  });

  test("writeAs rolls back with the outer write, no hook fires", async () => {
    const response = await writes("note:create-with-secret", { label: "lost", fail: true });
    expect(await response.json()).toMatchObject({ isSuccess: false });
    expect(await labels()).toStrictEqual([]);
    expect(await stage.rows(secretTable)).toEqual([]);
    expect(hooked).toEqual([]);
  });

  test.each<[string, (ctx: HandlerContext) => Promise<unknown>]>([
    ["its name", (ctx) => ctx.dispatch.query("ctx-probe:query:note:echo-value", { value: "x" })],
    [
      "a contract",
      async (ctx) => {
        const { echoed }: Echo = await ctx.dispatch.query(echoContract, { value: "x" });
        return { echoed };
      },
    ],
    [
      "the typed ref another feature exports",
      async (ctx) => {
        const { echoed }: Echo = await ctx.dispatch.query(echo, { value: "x" });
        return { echoed };
      },
    ],
  ])("query reaches a handler by %s", async (_how, script) => {
    expect(await stage.inHandler<Echo>(script)).toEqual({ echoed: "x" });
    expect(await stage.inQuery<Echo>(script)).toEqual({ echoed: "x" });
  });
});

describe("a failure that a query handler returns", () => {
  test("is the status of /api/query", async () => {
    expect((await stack.http.queryErr(MISSING, { id: "x" }, admin)).httpStatus).toBe(404);
  });

  test("rejects ctx.dispatch.query", async () => {
    const caught = await stage.inQuery((ctx) =>
      ctx.dispatch.query(MISSING, { id: "x" }).then(() => "resolved", statusOf),
    );
    expect(caught).toBe(404);
  });

  test("is the status of an extra route that does not catch it", async () => {
    expect((await stack.app.request("/public/missing-thing")).status).toBe(404);
  });
});

describe("ctx.db.outsideTransaction", () => {
  test.each<[string, Script]>([
    [
      "in runInOwnTransaction survives a throwing handler",
      async (ctx, user) => {
        await createOutside("outside", ctx, user);
        throw new Error("handler fails after the outside transaction committed");
      },
    ],
    [
      "directly survives a returned failure",
      async (ctx, user) => {
        await notes.create({ label: "outside" }, user, requireOutsideTransactionDb(ctx));
        return writeFailure(new UnprocessableError("intentional_failure"));
      },
    ],
  ])("a write %s", async (_how, writeOutsideAndFail) => {
    const response = await stage.attempt(async (ctx, user) => {
      await notes.create({ label: "inside" }, user, ctx.db);
      return writeOutsideAndFail(ctx, user);
    });
    expect(await response.json()).toMatchObject({ isSuccess: false });
    expect(await labels()).toEqual(["outside"]);
  });
});

describe("a request whose client is already gone", () => {
  async function sendAborted(path: "write" | "query", body: object): Promise<Response> {
    const token = await stack.jwt.sign(admin);
    const request = new Request(`http://test.local/api/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
      signal: AbortSignal.abort(),
    });
    return stack.app.request(request);
  }

  test("still commits a write, inside and outside its transaction", async () => {
    const command = stage.commandOf(async (ctx, user) => {
      await ctx.db.selectMany(noteTable, {});
      await notes.create({ label: "inside" }, user, ctx.db);
      await createOutside("outside", ctx, user);
      return { signalSeen: ctx.lifecycle.signal !== undefined };
    });
    const response = await sendAborted("write", command);
    expect(await response.json()).toMatchObject({ isSuccess: true, data: { signalSeen: false } });
    expect(await labels()).toEqual(["inside", "outside"]);
  });

  test("commits a write once when it is repeated under the same request id", async () => {
    const command = stage.commandOf(async (ctx, user) => {
      // The insert alone would ignore the signal, a read would not.
      await ctx.db.selectMany(noteTable, {});
      return notes.create({ label: "retried" }, user, ctx.db);
    });
    const body = { ...command, requestId: "retry-under-abort-1" };
    expect(await (await sendAborted("write", body)).json()).toMatchObject({ isSuccess: true });
    expect(await (await sendAborted("write", body)).json()).toMatchObject({ isSuccess: true });
    expect(await labels()).toEqual(["retried"]);
  });

  test.each<[number, string, Script]>([
    [499, "it reads the db", (ctx) => selectMany(ctx.db, noteTable)],
    [500, "it fails on its own", () => Promise.reject(new Error("unrelated boom"))],
  ])("answers a query with %i when %s", async (status, _why, script) => {
    expect((await sendAborted("query", queryOf(script))).status).toBe(status);
  });
});

describe("effects after the commit", () => {
  const notifyInQuery = (rollBack: boolean) =>
    stage.attempt(async (ctx) => {
      const { type, payload } = queryOf(async (inner) => {
        await inner.notify?.("nfy-probe", { route: { email: "probe@example.com" } });
        return { afterCommit: typeof inner.lifecycle.afterCommit };
      });
      const seenInQuery = await ctx.dispatch.query(type, payload);
      if (rollBack) throw new Error("outer write fails after the bridged notify");
      return seenInQuery;
    });

  test("a notify in a nested query waits for the commit and is sent once", async () => {
    const response = await notifyInQuery(false);
    // The nested query itself has no commit to schedule on.
    const data = { afterCommit: "undefined" };
    expect(await response.json()).toMatchObject({ isSuccess: true, data });
    expect(notified).toEqual([{ path: "afterCommit", type: "nfy-probe" }]);
  });

  test("a rolled-back write leaves no notification behind", async () => {
    expect((await notifyInQuery(true)).status).toBe(500);
    expect(notified).toEqual([]);
  });

  // Errors after the commit are only logged, so the landed row is the proof, not the 200.
  test("an afterCommit hook can write, and that write has hooks of its own", async () => {
    let echoOf = "";
    afterSave = (ctx, noteId) => {
      echoOf = `echo of ${noteId}`;
      return ctx.dispatch.write("ctx-probe:write:note:create", { label: echoOf });
    };
    expect((await writes("note:create", { label: "echo-me" })).status).toBe(200);
    const [original] = await stage.rows(noteTable, { label: "echo-me" });
    expect(echoOf).toBe(`echo of ${original?.["id"]}`);
    expect(await labels()).toEqual([`echo of ${original?.["id"]}`, "echo-me"].toSorted());
    expect(hooked.toSorted()).toEqual([`note:${echoOf}`, "note:echo-me"].toSorted());
  });

  test("a hook has a logger and no commit to wait for; effects of its write run", async () => {
    const seen: string[] = [];
    afterSave = async (ctx) => {
      ctx.obs.log.info("postSave hook reads the context log");
      seen.push(typeof ctx.obs.log.child, typeof ctx.lifecycle.afterCommit);
      const { type, payload } = stage.commandOf(async (inner) => {
        const effect = async () => {
          seen.push("effect ran");
        };
        if (inner.lifecycle.afterCommit) inner.lifecycle.afterCommit(effect);
        else await effect();
      });
      await ctx.dispatch.write(type, payload);
    };
    expect((await writes("note:create", { label: "hooked" })).status).toBe(200);
    expect(seen).toEqual(["function", "undefined", "effect ran"]);
  });
});

describe("ctx.events only stores declared events", () => {
  const userId = generateId();
  const welcome = { userId, email: "welcome@test.de" };
  const appendToUser = (type: string, payload: unknown) =>
    stage.attempt((ctx) =>
      ctx.events.unsafeAppend({
        aggregateId: userId,
        aggregateType: "user",
        blindAppendReason: "test fixture appends an independent fact; ordering is not under test",
        type,
        payload,
      }),
    );

  test("defineEvent answers with the qualified name that the registry knows", () => {
    expect(signaled.name).toBe("ctx-probe:event:user-signaled");
    expect(stack.registry.getEvent(signaled.name)).toBeDefined();
  });

  test("a valid event lands on the stream of its aggregate", async () => {
    const type = "stage:event:user-welcomed";
    expect((await appendToUser(type, welcome)).status).toBe(200);
    expect(await storedEvents(stack.db, { aggregateType: "user" })).toEqual([
      expect.objectContaining({ type, aggregateId: userId, version: 1, payload: welcome }),
    ]);
  });

  test.each<[string, number, string, unknown]>([
    ["an unknown name", 500, "stage:event:not-registered", welcome],
    ["a wrong payload", 400, "stage:event:user-welcomed", { userId, email: "not-an-email" }],
    // System events skip the schema, so only the object check keeps an array out of the log.
    ["an array as payload", 500, "kumiko:system:test-array-payload", [userId]],
    ["an event of another feature", 500, signaled.name, { userId }],
  ])("%s is rejected with %i and not stored", async (_what, status, type, payload) => {
    expect((await appendToUser(type, payload)).status).toBe(status);
    expect(await storedEvents(stack.db, {})).toEqual([]);
  });
});

// The member-resolution phase is pinned in member-resolution-read-only.test.ts, without a stack.
describe("a phase that must not write", () => {
  const EVENT_MEMBERS: readonly Member[] = [
    "append",
    "unsafeAppend",
    "tryAppend",
    "fetchForWriting",
    "archive",
    "restore",
    "snapshot",
  ].map((member) => ({ namespace: "events", member }));
  const WRITING_MEMBERS: readonly Member[] = [
    ...EVENT_MEMBERS,
    { namespace: "dispatch", member: "write" },
    { namespace: "dispatch", member: "writeAs" },
  ];

  describe.each([
    ["reserveBeforeTransaction", "reserve-before-transaction"],
    ["beforeTransaction", "before-transaction"],
  ])("%s", (phase, handler) => {
    test.each(WRITING_MEMBERS)("denies ctx.$namespace.$member", async (target) => {
      const { namespace, member } = target;
      const error = await stack.http.writeErr(`ctx-probe:write:note:${handler}`, target, admin);
      expect(error.httpStatus).toBe(500);
      const denied = `ctx.${namespace}.${member} is not available before the transaction`;
      expect(error.message).toContain(denied);
      // The handler itself never ran.
      expect(phases).toEqual([`${phase}, outsideTransaction: true`]);
      expect(await storedEvents(stack.db, {})).toEqual([]);
    });
  });

  test.each(EVENT_MEMBERS)("a query denies ctx.events.$member", async (target) => {
    const { type, payload } = queryOf((ctx) => callMember(ctx, target));
    const error = await stack.http.queryErr(type, payload, admin);
    expect(error.httpStatus).toBe(500);
    const denied = `ctx.events.${target.member} is not available without an open transaction`;
    expect(error.message).toContain(denied);
    expect(await storedEvents(stack.db, {})).toEqual([]);
  });

  test("a write handler without such a phase commits", async () => {
    expect((await writes("note:create", { label: "ok" })).status).toBe(200);
    expect(await labels()).toEqual(["ok"]);
  });
});
