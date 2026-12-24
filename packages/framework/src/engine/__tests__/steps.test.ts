import { describe, expect, mock, test } from "bun:test";
import { table, text, uuid } from "../../db/dialect.ts";
import type { EventStoreExecutor } from "../../db/event-store-executor.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import { createTenantDb } from "../../db/tenant-db.ts";
import { AccessDeniedError } from "../../errors/index.ts";
import { snapshotsTable } from "../../event-store/snapshot.ts";
import { testTenantId } from "../../seeding/seed-users.ts";
import { getStep } from "../define-step.ts";
import { resolveOptional, resolveRequired } from "../steps/_resolver-utils.ts";
import { buildAggregateAppendEventStep } from "../steps/aggregate-append-event.ts";
import { buildAggregateCreateStep } from "../steps/aggregate-create.ts";
import { buildAggregateUpdateStep } from "../steps/aggregate-update.ts";
import { buildCallFeatureStep } from "../steps/call-feature.ts";
import { buildReadFindManyStep } from "../steps/read-find-many.ts";
import { buildReadFindOneStep } from "../steps/read-find-one.ts";
import { buildUnsafeProjectionDeleteStep } from "../steps/unsafe-projection-delete.ts";
import { buildUnsafeProjectionUpsertStep } from "../steps/unsafe-projection-upsert.ts";
import type { PipelineCtx } from "../types/step.ts";
import { pipelineCtx, recordingDb, runStep } from "./_step-fixtures.ts";
import { textEntity } from "./boot-fixtures.ts";

const projection = table("test_projection", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull(),
  externalId: text("external_id").notNull().unique(),
  label: text("label"),
});
const entityTable = buildEntityTable(textEntity("stepProbe", ["title"]));

const create = mock();
const update = mock();
const executor = { create, update } as unknown as EventStoreExecutor;
const succeedWith = (data: object) => async () => ({ isSuccess: true, data });
const failWith = (error: object) => async () => ({ isSuccess: false, error });
const titleOf = (ctx: PipelineCtx) => ({ title: Reflect.get(Object(ctx.event.payload), "title") });

const appendArgs = {
  aggregateId: "abc-123",
  aggregateType: "widget",
  expectedVersion: 0,
  type: "widget:event:custom",
  payload: { note: "hello" },
};
const row = { tenantId: "t1", externalId: "e1" };
const rowResolver = () => row;
const version = () => 1;

describe("step builders", () => {
  const callArgs = { handler: "other:write:handler", payload: { key: "val" } };
  const updateArgs = { executor, id: "abc", changes: { label: "updated" } };
  const upsertArgs = { table: projection, on: ["tenantId", "externalId"], row };

  test.each([
    ["callFeature", buildCallFeatureStep("result", callArgs), callArgs],
    ["aggregate.create", buildAggregateCreateStep("result", { executor, data: {} }), { executor }],
    ["aggregate.update", buildAggregateUpdateStep("result", updateArgs), updateArgs],
    ["read.findOne", buildReadFindOneStep("result", { table: projection, where: { id: "x" } }), {}],
    [
      "read.findMany",
      buildReadFindManyStep("result", { table: projection, limit: 10 }),
      { limit: 10 },
    ],
  ])("%s keeps its args and stores its result under the given name", (kind, step, args) => {
    expect(step.kind).toBe(kind);
    expect(step.args).toMatchObject({ name: "result", ...args });
    expect(getStep(kind)?.resultKey?.({ name: "result" })).toBe("result");
  });

  test.each([
    ["aggregate.appendEvent", buildAggregateAppendEventStep(appendArgs), appendArgs],
    [
      "aggregate.appendEvent",
      buildAggregateAppendEventStep({ ...appendArgs, headers: { correlationId: "corr-1" } }),
      { headers: { correlationId: "corr-1" } },
    ],
    [
      "aggregate.update",
      buildAggregateUpdateStep("widget", { ...updateArgs, version, skipOptimisticLock: true }),
      { version, skipOptimisticLock: true },
    ],
    ["unsafeProjectionUpsert", buildUnsafeProjectionUpsertStep(upsertArgs), upsertArgs],
    [
      "unsafeProjectionUpsert",
      buildUnsafeProjectionUpsertStep({ ...upsertArgs, on: ["externalId"], row: rowResolver }),
      { on: ["externalId"], row: rowResolver },
    ],
    [
      "unsafeProjectionDelete",
      buildUnsafeProjectionDeleteStep({ table: projection, where: { id: "x" } }),
      { table: projection, where: { id: "x" } },
    ],
  ])("%s keeps its args", (kind, step, args) => {
    expect(step.kind).toBe(kind);
    expect(step.args).toMatchObject(args);
  });
});

describe("resolvers", () => {
  test.each(["hello", 42, 0, false, "", null, { key: "val" }])("%p stays as it is", (value) => {
    expect<unknown>(resolveRequired(value, pipelineCtx({}))).toEqual(value);
    expect<unknown>(resolveOptional(value, pipelineCtx({}))).toEqual(value);
  });

  test.each([
    ["resolveRequired", resolveRequired],
    ["resolveOptional", resolveOptional],
  ])("%s calls a function once with the full ctx", (_name, resolve) => {
    const ctx = pipelineCtx({ steps: { x: 1 } });
    const resolver = mock((given: PipelineCtx) => given.event.type);
    expect<unknown>(resolve(resolver, ctx)).toBe("test");
    expect<unknown>(resolver.mock.calls).toEqual([[ctx]]);
  });

  test("resolveOptional passes undefined through", () => {
    expect(resolveOptional(undefined, pipelineCtx({}))).toBeUndefined();
  });
});

describe("callFeature run", () => {
  const callWith = async (outcome: () => Promise<object>, args: object) => {
    const write = mock(outcome);
    const writeAs = mock(outcome);
    const ctx = pipelineCtx({ dispatch: { write, writeAs } });
    const result = await runStep(
      "callFeature",
      { name: "x", handler: "feat:write:h", ...args },
      ctx,
    ).catch((error: unknown) => error);
    return { result, written: write.mock.calls, writtenAs: writeAs.mock.calls };
  };
  const admin = { id: "admin-id", tenantId: "t1", roles: ["Admin"] };

  test.each<[string, object, unknown[], unknown[]]>([
    [
      "a static payload",
      { payload: { title: "hello" } },
      [["feat:write:h", { title: "hello" }]],
      [],
    ],
    ["a payload resolver", { payload: titleOf }, [["feat:write:h", { title: "from-event" }]], []],
    ["another identity", { payload: {}, as: admin }, [], [[admin, "feat:write:h", {}]]],
  ])("dispatches with %s and returns the data", async (_name, args, written, writtenAs) => {
    const outcome = await callWith(succeedWith({ id: "abc" }), args);
    expect<unknown>(outcome).toEqual({ result: { id: "abc" }, written, writtenAs });
  });

  test("keeps the WriteFailure as error cause", async () => {
    const cause = { code: "validation_error", message: "title is required", details: [] };
    const { result } = await callWith(failWith(cause), { payload: {} });
    expect(result).toMatchObject({ message: expect.stringMatching(/returned failure/), cause });
  });
});

describe("aggregate steps", () => {
  const db = {};
  const unsafeAppend = mock();
  const ctx = pipelineCtx({ db, events: { unsafeAppend } });
  const { user } = ctx.event;

  test.each([
    ["static data", { title: "hello" }, { title: "hello" }],
    ["a data resolver", titleOf, { title: "from-event" }],
  ])("create hands %s, user and db to the executor", async (_name, data, created) => {
    create.mockReset().mockImplementation(succeedWith({ id: "abc" }));
    const result = await runStep("aggregate.create", { name: "widget", executor, data }, ctx);
    expect(create.mock.calls).toEqual([[created, user, db]]);
    expect(result).toEqual({ id: "abc" });
  });

  test("update hands id, changes, user, db and the lock option to the executor", async () => {
    update.mockReset().mockImplementation(succeedWith({ id: "abc" }));
    const args = { name: "widget", executor, id: "abc", changes: { label: "updated" } };
    await runStep("aggregate.update", args, ctx);
    await runStep("aggregate.update", { ...args, skipOptimisticLock: true }, ctx);

    const [plain, unlocked] = update.mock.calls;
    expect(plain?.[0]).toMatchObject({ id: "abc", changes: { label: "updated" } });
    expect(plain?.[1]).toBe(user);
    expect(plain?.[2]).toBe(db);
    expect(unlocked?.[3]).toEqual({ skipOptimisticLock: true });
  });

  test.each([
    ["aggregate.create", create, { data: {} }],
    ["aggregate.update", update, { id: "nonexistent", changes: {} }],
  ])("%s re-throws an executor WriteFailure as a KumikoError", async (kind, method, args) => {
    method
      .mockReset()
      .mockImplementation(failWith({ code: "not_found", message: "no such widget" }));
    const run = runStep(kind, { name: "widget", executor, ...args }, ctx);
    await expect(run).rejects.toThrow(/no such widget/);
  });

  test("appendEvent appends the event, without headers unless given", async () => {
    unsafeAppend.mockReset();
    await runStep("aggregate.appendEvent", appendArgs, ctx);
    expect(unsafeAppend.mock.calls).toEqual([[appendArgs]]);
    expect(unsafeAppend.mock.calls[0]?.[0].headers).toBeUndefined();
  });

  test("appendEvent resolves id, payload and headers against the ctx", async () => {
    unsafeAppend.mockReset();
    const aggregateId = mock(() => "dynamic-id");
    const headers = mock(() => ({ key: "val" }));
    const args = { ...appendArgs, aggregateId, payload: titleOf, headers };
    await runStep("aggregate.appendEvent", args, ctx);

    expect(aggregateId).toHaveBeenCalledWith(ctx);
    expect(headers).toHaveBeenCalledWith(ctx);
    expect(unsafeAppend).toHaveBeenCalledWith(
      expect.objectContaining({
        aggregateId: "dynamic-id",
        payload: { title: "from-event" },
        headers: { key: "val" },
      }),
    );
  });
});

describe("unsafe projection steps", () => {
  const tenantId = testTenantId(1);
  const otherTenant = testTenantId(2);

  function setup(mode: "tenant" | "system") {
    const recorder = recordingDb();
    const connection = { db: recorder.rawDb, tenantId };
    const db =
      mode === "system"
        ? createTenantDb({ ...connection, mode, reason: "test: cross-tenant projection purge" })
        : createTenantDb(connection);
    return { ...recorder, ctx: pipelineCtx({ db }) };
  }

  test.each([
    ["unsafeProjectionDelete", entityTable, { where: { id: "abc" } }],
    ["unsafeProjectionUpsert", entityTable, { on: ["id"], row: { id: "x" } }],
    ["unsafeProjectionUpsert", snapshotsTable, { on: ["id"], row: { id: "x" } }],
    ["unsafeProjectionDelete", projection, { where: { tenantId: otherTenant } }],
    [
      "unsafeProjectionUpsert",
      projection,
      { on: ["tenantId", "externalId"], row: { tenantId: otherTenant, externalId: "e1" } },
    ],
  ])(
    "%s refuses an entity table, an event-store table and a foreign tenant",
    async (...testRow) => {
      const [kind, target, args] = testRow;
      const { ctx, unsafe } = setup("tenant");
      const run = runStep(kind, { table: target, ...args }, ctx);
      await expect(run).rejects.toBeInstanceOf(AccessDeniedError);
      expect(unsafe).not.toHaveBeenCalled();
    },
  );

  test("delete adds the tenant of ctx.db to a where without tenantId", async () => {
    const { ctx, statement } = setup("tenant");
    await runStep("unsafeProjectionDelete", { table: projection, where: { id: "abc" } }, ctx);
    const { sqlText, params } = statement();
    expect(sqlText).toMatch(/DELETE FROM "test_projection"/);
    expect(sqlText).toMatch(/"id" = \$1/);
    expect(sqlText).toMatch(/"tenant_id" = \$/);
    expect(params).toEqual(["abc", tenantId]);
  });

  test("delete resolves a where function against the ctx", async () => {
    const { ctx, statement } = setup("tenant");
    const where = mock(() => ({ tenantId }));
    await runStep("unsafeProjectionDelete", { table: projection, where }, ctx);
    expect(where).toHaveBeenCalledWith(ctx);
    expect(statement().params).toEqual([tenantId]);
  });

  test("a system-mode connection deletes across tenants on purpose", async () => {
    const unscoped = setup("system");
    const args = { table: projection, where: { label: "x" } };
    await runStep("unsafeProjectionDelete", args, unscoped.ctx);
    expect(unscoped.statement().sqlText).not.toMatch(/"tenant_id"/);
    expect(unscoped.statement().params).toEqual(["x"]);

    const foreign = setup("system");
    const foreignArgs = { table: projection, where: { tenantId: otherTenant } };
    await runStep("unsafeProjectionDelete", foreignArgs, foreign.ctx);
    expect(foreign.statement().params).toEqual([otherTenant]);
  });

  test("upsert updates every column but the conflict key", async () => {
    const { ctx, unsafe, statement } = setup("tenant");
    const args = { on: ["tenantId", "externalId"], row: { ...row, tenantId, label: "hello" } };
    await runStep("unsafeProjectionUpsert", { table: projection, ...args }, ctx);

    expect(unsafe).toHaveBeenCalledTimes(1);
    const { sqlText, params } = statement();
    expect(sqlText).toMatch(/INSERT INTO "test_projection"/);
    expect(sqlText).toMatch(/ON CONFLICT \("tenant_id", "external_id"\) DO UPDATE SET/);
    expect(sqlText).toMatch(/SET "label" = \$/);
    expect(sqlText).not.toMatch(/SET .*"external_id" = \$/);
    expect(params).toEqual([tenantId, "e1", "hello", "hello"]);
  });

  test.each([
    ["an unknown column", ["nonExistentColumn"], /column "nonExistentColumn" not found/],
    ["no tenantId", ["externalId"], /"tenantId" must be part of the conflict key/],
  ])("upsert refuses a conflict key with %s", async (_name, on, message) => {
    const { ctx, unsafe } = setup("tenant");
    const run = runStep("unsafeProjectionUpsert", { table: projection, on, row }, ctx);
    await expect(run).rejects.toThrow(message);
    expect(unsafe).not.toHaveBeenCalled();
  });
});
