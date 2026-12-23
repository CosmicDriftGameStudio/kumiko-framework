import { beforeEach, describe, expect, test } from "bun:test";
import { resetTestTables, setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { createEventStoreExecutor } from "../../db/event-store-executor.ts";
import { selectMany } from "../../db/query.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import { requireOutsideTransactionDb } from "../../db/tenant-db.ts";
import { runInOwnTransaction } from "../../db/tenant-db-scoped-rebind.ts";
import {
  access,
  createEntity,
  createNumberField,
  createSystemUser,
  createTextField,
  defineFeature,
  HookPhases,
} from "../../engine/index.ts";
import type { HandlerContext } from "../../engine/types/index.ts";
import { UnprocessableError, writeFailure } from "../../errors/index.ts";
import { eventsTable } from "../../event-store/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";

// Two entities: `bag` (outer) + `secret` (inner). The outer handler calls
// the inner via ctx.dispatch.queryAs / ctx.dispatch.writeAs. We verify:
//   - ctx.dispatch.query / ctx.dispatch.write run under the CURRENT user (field-access filters)
//   - ctx.dispatch.queryAs(systemUser) bypasses field-access read filters
//   - A writeAs inside a failing outer write rolls back with the outer tx
//   - afterCommit hooks from writeAs fire exactly once on outer commit

const text = { personal: false, reason: "test_fixture", required: true } as const;
const bagEntity = createEntity({
  name: "bag",
  table: "ctx_bags",
  fields: { label: createTextField(text), counter: createNumberField({ default: 0 }) },
});
const bagTable = buildEntityTable(bagEntity);

// The system-only token proves that queryAs(system) reads what a plain query cannot.
const secretEntity = createEntity({
  name: "secret",
  table: "ctx_secrets",
  fields: {
    owner: createTextField(text),
    token: createTextField({
      ...text,
      access: { read: access.privileged, write: access.privileged },
    }),
  },
});
const secretTable = buildEntityTable(secretEntity);

// Kept apart from `secret` so the afterCommit echo stays clear of the privileged-access cases.
const echoEntity = createEntity({
  name: "echo",
  table: "ctx_echoes",
  fields: { bagId: createTextField(text) },
});
const echoTable = buildEntityTable(echoEntity);

const bags = createEventStoreExecutor(bagTable, bagEntity, { entityName: "bag" });
const secrets = createEventStoreExecutor(secretTable, secretEntity, { entityName: "secret" });
const echoes = createEventStoreExecutor(echoTable, echoEntity, { entityName: "echo" });

const admin = TestUsers.admin;

const afterCommitLog: string[] = [];

let afterCommitHookShouldEchoBag = false;
const echoedBagIds: string[] = [];

const byAdmin = { access: { roles: ["Admin"] } };
const labelled = { schema: z.object({ label: z.string() }), ...byAdmin };

const bridgeFeature = defineFeature("ctxbridge", (r) => {
  const bag = r.entity(bagEntity);
  const secret = r.entity(secretEntity);
  const echo = r.entity(echoEntity);

  r.writeHandler({
    name: "bag:create",
    ...labelled,
    handler: async (event, ctx) => bags.create(event.payload, event.user, ctx.db),
  });

  r.writeHandler({
    name: "secret:create",
    schema: z.object({ owner: z.string(), token: z.string() }),
    handler: async (event, ctx) => secrets.create(event.payload, event.user, ctx.db),
    access: { roles: access.privileged },
  });

  r.queryHandler({
    name: "secret:by-owner",
    schema: z.object({ owner: z.string() }),
    handler: async (query, ctx) => {
      const rows = await selectMany(ctx.db, secretTable);
      return rows.find((r) => r["owner"] === query.payload.owner) ?? null;
    },
    access: { roles: access.privileged },
  });

  r.writeHandler({
    name: "bag:create-with-secret",
    schema: z.object({ label: z.string(), token: z.string(), fail: z.boolean().optional() }),
    handler: async (event, ctx) => {
      const { label, token, fail } = event.payload;
      const created = await bags.create({ label }, event.user, ctx.db);
      if (!created.isSuccess) return created;

      const secretRes = await ctx.dispatch.writeAs(
        createSystemUser(event.user.tenantId),
        "ctxbridge:write:secret:create",
        { owner: event.user.id, token },
      );
      if (!secretRes.isSuccess) return secretRes;

      return fail ? writeFailure(new UnprocessableError("intentional_failure")) : created;
    },
    ...byAdmin,
    escapeHatch: {
      reason: "test fixture: writeAs(SYSTEM) creates the secret for the caller",
      grants: ["systemIdentity"],
    },
  });

  r.writeHandler({
    name: "bag:create-outside-tx-then-fail",
    ...labelled,
    handler: async (event, ctx) => {
      const { label } = event.payload;
      await bags.create({ label: `${label}-inside-tx` }, event.user, ctx.db);
      const outside = requireOutsideTransactionDb(ctx);
      await bags.create({ label: `${label}-outside-tx` }, event.user, outside);
      return writeFailure(new UnprocessableError("intentional_failure"));
    },
  });

  // A throw (not a failure result) is the other rollback path.
  r.writeHandler({
    name: "bag:outside-transaction-then-throw",
    ...labelled,
    handler: async (event, ctx) => {
      const { label } = event.payload;
      await bags.create({ label: `${label}-inside-tx` }, event.user, ctx.db);
      await runInOwnTransaction(requireOutsideTransactionDb(ctx), (txDb) =>
        bags.create({ label: `${label}-outside-tx` }, event.user, txDb),
      );
      throw new Error("handler fails after the outside transaction committed");
    },
  });

  r.queryHandler({
    name: "bag:peek-secret",
    schema: z.object({ owner: z.string() }),
    handler: async (query, ctx) =>
      ctx.dispatch.queryAs(
        createSystemUser(query.user.tenantId),
        "ctxbridge:query:secret:by-owner",
        { owner: query.payload.owner },
      ),
    ...byAdmin,
    escapeHatch: {
      reason: "test fixture: queryAs(SYSTEM) reads the privileged token field",
      grants: ["systemIdentity"],
    },
  });

  r.writeHandler({
    name: "bag:create-signal-probe",
    ...labelled,
    handler: async (event, ctx) => {
      const { label } = event.payload;
      await ctx.db?.selectMany(bagTable, {});
      await bags.create({ label: `${label}-inside-tx` }, event.user, ctx.db);
      await runInOwnTransaction(requireOutsideTransactionDb(ctx), (txDb) =>
        bags.create({ label: `${label}-outside-tx` }, event.user, txDb),
      );
      return { isSuccess: true as const, data: { signalSeen: ctx.lifecycle.signal !== undefined } };
    },
  });

  // ctx.db.selectMany hits signal.throwIfAborted().
  r.queryHandler({
    name: "bag:list-signal-probe",
    schema: z.object({}),
    handler: async (_query, ctx) => selectMany(ctx.db, bagTable),
    ...byAdmin,
  });

  // Never touches ctx.db, so a pre-aborted signal must still 500.
  r.queryHandler({
    name: "bag:query-boom",
    schema: z.object({}),
    handler: async () => {
      throw new Error("unrelated boom");
    },
    ...byAdmin,
  });

  // The pre-write ctx.db read makes the retry test discriminating: the insert ignores the signal.
  r.writeHandler({
    name: "bag:create-plain",
    ...labelled,
    handler: async (event, ctx) => {
      await ctx.db?.selectMany(bagTable, {});
      return bags.create(event.payload, event.user, ctx.db);
    },
  });

  r.writeHandler({
    name: "echo:create",
    schema: z.object({ bagId: z.string() }),
    handler: async (event, ctx) => echoes.create(event.payload, event.user, ctx.db),
    ...byAdmin,
  });

  r.hook({
    type: "postSave",
    target: { allOf: bag },
    handler: async (result) => {
      afterCommitLog.push(`bag:${result.data["label"]}`);
    },
  });

  // Writes a second entity to prove the afterCommit ctx.db is live, not the committed tx.
  r.hook({
    type: "postSave",
    target: { allOf: bag },
    handler: async (result, ctx) => {
      if (!afterCommitHookShouldEchoBag) return;
      const bagId = String(result.id);
      // Hooks are typed against AppContext (no bridge), but the runtime
      // object is always the full HandlerContext — see the comment on
      // AppContext in @cosmicdrift/kumiko-types/handlers. @cast-boundary
      const handlerCtx = ctx as unknown as HandlerContext;
      const echoRes = await handlerCtx.dispatch.write("ctxbridge:write:echo:create", { bagId });
      if (echoRes.isSuccess) echoedBagIds.push(bagId);
    },
    phase: HookPhases.afterCommit,
  });

  r.hook({
    type: "postSave",
    target: { allOf: echo },
    handler: async (result) => {
      afterCommitLog.push(`echo:${result.data["bagId"]}`);
    },
  });

  r.hook({
    type: "postSave",
    target: { allOf: secret },
    handler: async (result) => {
      afterCommitLog.push(`secret:${result.data["owner"]}`);
    },
  });
});

const stack = setupTestStackForSuite(() => ({ features: [bridgeFeature] }));

beforeEach(async () => {
  afterCommitLog.length = 0;
  afterCommitHookShouldEchoBag = false;
  echoedBagIds.length = 0;
  await resetTestTables(stack.db, [bagTable, secretTable, echoTable, eventsTable]);
  // Entity ids restart per test; without the flush the event-dedup cache silently skips hooks.
  await stack.redis.flushNamespace();
});

async function succeeds(name: string, payload: object): Promise<boolean> {
  const res = await stack.http.write(`ctxbridge:write:${name}`, payload, admin);
  return (await res.json()).isSuccess;
}

const bagLabels = async () =>
  (await selectMany(stack.db, bagTable)).map((row) => row["label"]).sort();

async function abortedRequest(path: "write" | "query", body: object): Promise<() => Request> {
  const controller = new AbortController();
  controller.abort();
  const token = await stack.jwt.sign(admin);
  const init = {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
    signal: controller.signal,
  };
  return () => new Request(`http://test.local/api/${path}`, init);
}

describe("ctx.dispatch.query / ctx.dispatch.queryAs", () => {
  test("queryAs(system) returns fields that the caller's role cannot read", async () => {
    const payload = { label: "outer", token: "top-secret" };
    expect(await succeeds("bag:create-with-secret", payload)).toBe(true);

    const query = "ctxbridge:query:bag:peek-secret";
    const peeked = await stack.http.queryOk(query, { owner: admin.id }, admin);
    expect(peeked).toMatchObject({ owner: admin.id, token: "top-secret" });
  });
});

describe("ctx.dispatch.writeAs shares the outer transaction", () => {
  const failing = { token: "discarded", fail: true };

  test("failure in outer write rolls back the writeAs insert too", async () => {
    const payload = { label: "rolled-back", ...failing };
    expect(await succeeds("bag:create-with-secret", payload)).toBe(false);

    expect(await selectMany(stack.db, bagTable)).toHaveLength(0);
    expect(await selectMany(stack.db, secretTable)).toHaveLength(0);
  });

  test("success: both writes persist, both afterCommit hooks fire exactly once", async () => {
    const payload = { label: "committed", token: "kept" };
    expect(await succeeds("bag:create-with-secret", payload)).toBe(true);

    expect(await selectMany(stack.db, bagTable)).toHaveLength(1);
    expect(await selectMany(stack.db, secretTable)).toHaveLength(1);
    expect(afterCommitLog.sort()).toEqual([`bag:committed`, `secret:${admin.id}`]);
  });

  test("rollback: inner secret hook does NOT fire when outer write fails", async () => {
    const payload = { label: "ignored", ...failing };
    expect(await succeeds("bag:create-with-secret", payload)).toBe(false);

    expect(afterCommitLog).toEqual([]);
  });
});

describe("ctx.db.outsideTransaction", () => {
  test.each<[string, string, string]>([
    ["in runInOwnTransaction, handler throws", "outside-transaction-then-throw", "outside"],
    ["directly, handler returns a failure", "create-outside-tx-then-fail", "probe"],
  ])("a write %s, survives the rollback", async (_, name, label) => {
    expect(await succeeds(`bag:${name}`, { label })).toBe(false);

    expect(await bagLabels()).toEqual([`${label}-outside-tx`]);
  });

  test("an already-aborted request signal still commits both ctx.db and runInOwnTransaction writes", async () => {
    const request = await abortedRequest("write", {
      type: "ctxbridge:write:bag:create-signal-probe",
      payload: { label: "signal-probe" },
    });

    const res = await stack.app.request(request());

    expect(await res.json()).toMatchObject({ isSuccess: true, data: { signalSeen: false } });
    expect(await bagLabels()).toEqual(["signal-probe-inside-tx", "signal-probe-outside-tx"]);
  });

  test("an already-aborted signal doesn't stop idempotent retries from committing", async () => {
    const request = await abortedRequest("write", {
      type: "ctxbridge:write:bag:create-plain",
      payload: { label: "retried" },
      requestId: "retry-under-abort-1",
    });

    const first = await stack.app.request(request());
    const second = await stack.app.request(request());

    expect((await first.json()).isSuccess).toBe(true);
    expect((await second.json()).isSuccess).toBe(true);
    expect(await selectMany(stack.db, bagTable)).toHaveLength(1);
  });
});

describe("query dispatch surfaces a client abort as 499, not a server fault", () => {
  test.each<[string, string, number]>([
    ["499s instead of 500ing", "list-signal-probe", 499],
    ["still 500s when the handler fails for an unrelated reason", "query-boom", 500],
  ])("a pre-aborted signal %s", async (_, name, status) => {
    const type = `ctxbridge:query:bag:${name}`;
    const request = await abortedRequest("query", { type, payload: {} });

    const res = await stack.app.request(request());

    expect(res.status).toBe(status);
  });
});

describe("afterCommit hook context is usable for real DB work", () => {
  test("a postSave afterCommit hook can write a second entity via ctx.dispatch.write", async () => {
    afterCommitHookShouldEchoBag = true;

    expect(await succeeds("bag:create", { label: "echo-me" })).toBe(true);

    // afterCommit errors are only logged, so the landed row is the proof, not the 200.
    expect(echoedBagIds).toHaveLength(1);
    const [expectedBagId] = echoedBagIds;
    if (!expectedBagId) throw new Error("echoedBagIds[0] missing");
    const rows = await selectMany(stack.db, echoTable);
    expect(rows).toHaveLength(1);
    expect((rows[0] as { bagId: string }).bagId).toBe(expectedBagId);
    // The nested write ran as its own batch, so ITS afterCommit hooks fired too.
    expect(afterCommitLog).toContain(`echo:${expectedBagId}`);
  });
});
