import { beforeEach, describe, expect, test } from "bun:test";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { createEventStoreExecutor } from "../../db/event-store-executor.ts";
import { asRawClient, selectMany } from "../../db/query.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import {
  createEntity,
  createSystemUser,
  createTextField,
  defineFeature,
  defineWriteHandler,
  HookPhases,
  stepsPipeline,
  type WriteResult,
} from "../../engine/index.ts";
import type { HandlerContext } from "../../engine/types/index.ts";
import type { PipelineCtx } from "../../engine/types/step.ts";
import { eventsTable } from "../../event-store/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";

// A nested ctx.dispatch.write runs inside the outer handler's transaction. When it fails
// after its event and projection are written (inTransaction hook throws, SQL
// error), the outer handler may swallow the failure result and commit — the
// inner write must still be undone, and the outer tx must stay usable.

function labelEntity(name: string, table: string) {
  return createEntity({
    name,
    table,
    fields: {
      label: createTextField({ personal: false, reason: "test_fixture", required: true }),
    },
  });
}

const outerEntity = labelEntity("outer", "nws_outers");
const outerTable = buildEntityTable(outerEntity);

const innerEntity = labelEntity("inner", "nws_inners");
const innerTable = buildEntityTable(innerEntity);
const innerCrud = createEventStoreExecutor(innerTable, innerEntity, { entityName: "inner" });

const midEntity = labelEntity("mid", "nws_mids");
const midTable = buildEntityTable(midEntity);
const midCrud = createEventStoreExecutor(midTable, midEntity, { entityName: "mid" });

// Inner hook rejects any label carrying this marker; tests isolate themselves by unique label prefixes.
const REJECTED_MARKER = "rejected";

const admin = TestUsers.admin;

const afterCommitLog: string[] = [];
let lastInnerResult: WriteResult | undefined;
let lastHookWriteResult: WriteResult | undefined;
let lastParallelResults: { rejected: WriteResult; kept: WriteResult } | undefined;

const nestedFeature = defineFeature("nws", (r) => {
  r.requires.step("callFeature");
  const inner = r.entity(innerEntity);
  const mid = r.entity(midEntity);
  r.entity(outerEntity);

  r.writeHandler({
    name: "inner:create",
    schema: z.object({ label: z.string() }),
    handler: async (event, ctx) => innerCrud.create(event.payload, event.user, ctx.db),
    access: { roles: ["Admin"] },
  });

  r.writeHandler({
    name: "mid:create",
    schema: z.object({ label: z.string() }),
    handler: async (event, ctx) => midCrud.create(event.payload, event.user, ctx.db),
    access: { roles: ["Admin"] },
  });

  r.writeHandler({
    name: "inner:create-then-sql-error",
    schema: z.object({ label: z.string() }),
    handler: async (event, ctx) => {
      await innerCrud.create(event.payload, event.user, ctx.db);
      await asRawClient(ctx.db.unsafeRawAllTenants()).unsafe("SELECT 1 FROM nws_no_such_table");
      return { isSuccess: true as const, data: {} };
    },
    access: { roles: ["Admin"] },
    escapeHatch: {
      reason: "test fixture: provoke a SQL error inside a nested write",
      grants: ["unsafeRaw"],
    },
  });

  r.writeHandler({
    name: "outer:create",
    schema: z.object({ label: z.string(), innerHandler: z.string(), innerLabel: z.string() }),
    handler: async (event, ctx) => {
      const crud = createEventStoreExecutor(outerTable, outerEntity, { entityName: "outer" });
      const created = await crud.create({ label: event.payload.label }, event.user, ctx.db);
      if (!created.isSuccess) return created;

      lastInnerResult = await ctx.dispatch.write(`nws:write:${event.payload.innerHandler}`, {
        label: event.payload.innerLabel,
      });

      return crud.create({ label: `${event.payload.label}-after` }, event.user, ctx.db);
    },
    access: { roles: ["Admin"] },
  });

  // ctx.dispatch.writeAs goes through the gated identity switch; the handler swallows the inner result.
  r.writeHandler({
    name: "outer:write-as",
    schema: z.object({ label: z.string(), innerLabel: z.string() }),
    handler: async (event, ctx) => {
      lastInnerResult = await ctx.dispatch.writeAs(
        createSystemUser(event.user.tenantId),
        "nws:write:inner:create",
        { label: event.payload.innerLabel },
      );
      const crud = createEventStoreExecutor(outerTable, outerEntity, { entityName: "outer" });
      return crud.create({ label: event.payload.label }, event.user, ctx.db);
    },
    access: { roles: ["Admin"] },
    escapeHatch: {
      reason: "test fixture: write as system inside a nested savepoint",
      grants: ["systemIdentity"],
    },
  });

  // The workflow step variant: callFeature throws on a failed inner write.
  r.writeHandler(
    defineWriteHandler({
      name: "outer:call-feature",
      schema: z.object({ innerLabel: z.string() }),
      access: { roles: ["Admin"] },
      perform: stepsPipeline<{ innerLabel: string }, Record<string, never>>(({ r: step }) => [
        step.step.callFeature("inner", {
          handler: "nws:write:inner:create",
          payload: ({ event }: PipelineCtx<{ innerLabel: string }>) => ({
            label: event.payload.innerLabel,
          }),
        }),
        step.step.return(() => ({ isSuccess: true as const, data: {} })),
      ]),
    }),
  );

  // Both writes start in the same tick on the one transaction connection.
  r.writeHandler({
    name: "outer:parallel",
    schema: z.object({ label: z.string() }),
    handler: async (event, ctx) => {
      const [rejected, kept] = await Promise.all([
        ctx.dispatch.write("nws:write:inner:create", {
          label: `${event.payload.label}-${REJECTED_MARKER}`,
        }),
        ctx.dispatch.write("nws:write:inner:create", { label: `${event.payload.label}-kept` }),
      ]);
      lastParallelResults = { rejected, kept };
      return { isSuccess: true as const, data: {} };
    },
    access: { roles: ["Admin"] },
  });

  r.hook({
    type: "postSave",
    target: { allOf: inner },
    handler: async (result) => {
      if (String(result.data["label"]).includes(REJECTED_MARKER)) {
        throw new Error("inner write rejected");
      }
    },
    phase: HookPhases.inTransaction,
  });

  // Second nesting level: mid's in-transaction hook writes an inner row and swallows its failure.
  r.hook({
    type: "postSave",
    target: { allOf: mid },
    handler: async (result, ctx) => {
      // Hooks are typed against AppContext; the runtime object is the full HandlerContext. @cast-boundary
      const handlerCtx = ctx as unknown as HandlerContext;
      lastHookWriteResult = await handlerCtx.dispatch.write("nws:write:inner:create", {
        label: `${result.data["label"]}-${REJECTED_MARKER}`,
      });
    },
    phase: HookPhases.inTransaction,
  });

  r.hook({
    type: "postSave",
    target: { allOf: mid },
    handler: async (result) => {
      afterCommitLog.push(`mid:${result.data["label"]}`);
    },
  });

  r.hook({
    type: "postSave",
    target: { allOf: inner },
    handler: async (result) => {
      afterCommitLog.push(`inner:${result.data["label"]}`);
    },
  });
});

async function eventsMentioning(marker: string) {
  const rows = await selectMany(stack.db, eventsTable);
  return (rows as Array<Record<string, unknown>>).filter((row) =>
    JSON.stringify(row["payload"]).includes(marker),
  );
}

async function labelsOf(
  table: typeof outerTable | typeof innerTable | typeof midTable,
  prefix: string,
): Promise<string[]> {
  const rows = await selectMany<Record<string, unknown>>(stack.db, table);
  return rows
    .map((row) => String(row["label"]))
    .filter((label) => label.startsWith(prefix))
    .sort();
}

const stack = setupTestStackForSuite(() => ({ features: [nestedFeature] }));

beforeEach(async () => {
  afterCommitLog.length = 0;
  lastInnerResult = undefined;
  lastHookWriteResult = undefined;
  lastParallelResults = undefined;
  await stack.redis.flushNamespace();
});

async function isSuccessOf(handler: string, payload: Record<string, unknown>): Promise<unknown> {
  const res = await stack.http.write(`nws:write:${handler}`, payload, admin);
  return (await res.json()).isSuccess;
}

const createOuter = (label: string, innerHandler: string, innerLabel: string) =>
  isSuccessOf("outer:create", { label, innerHandler, innerLabel });

async function expectNoInnerWrite(prefix: string, marker: string): Promise<void> {
  expect(await labelsOf(innerTable, prefix)).toEqual([]);
  expect(await eventsMentioning(marker)).toHaveLength(0);
}

async function expectOneInnerWrite(label: string, prefix: string): Promise<void> {
  expect(await labelsOf(innerTable, prefix)).toEqual([label]);
  expect(await eventsMentioning(label)).toHaveLength(1);
}

describe("nested ctx.dispatch.write failure is confined to a savepoint", () => {
  test.each([
    ["a throwing inTransaction hook", "t1", "inner:create", "t1-rejected"],
    ["a SQL error", "t2", "inner:create-then-sql-error", "t2-sql-victim"],
  ])(
    "%s in the inner write undoes its event and projection, the outer tx stays usable and commits",
    async (_failure, id, innerHandler, innerLabel) => {
      expect(await createOuter(`${id}-outer`, innerHandler, innerLabel)).toBe(true);

      expect(lastInnerResult?.isSuccess).toBe(false);
      await expectNoInnerWrite(`${id}-`, innerLabel);
      expect(await labelsOf(outerTable, `${id}-outer`)).toEqual([
        `${id}-outer`,
        `${id}-outer-after`,
      ]);
      expect(afterCommitLog).toEqual([]);
    },
  );

  test("a successful inner write is committed and its afterCommit hook runs exactly once", async () => {
    expect(await createOuter("t3-outer", "inner:create", "t3-kept")).toBe(true);

    expect(lastInnerResult?.isSuccess).toBe(true);
    await expectOneInnerWrite("t3-kept", "t3-");
    expect(afterCommitLog).toEqual(["inner:t3-kept"]);
  });

  test("a failed write nested two levels deep is undone while the middle write and outer commit", async () => {
    expect(await createOuter("t4-outer", "mid:create", "t4-mid")).toBe(true);

    expect(lastInnerResult?.isSuccess).toBe(true);
    expect(lastHookWriteResult?.isSuccess).toBe(false);
    await expectNoInnerWrite("t4-", "t4-mid-rejected");
    expect(await labelsOf(midTable, "t4-")).toEqual(["t4-mid"]);
    expect(await eventsMentioning("t4-mid")).toHaveLength(1);
    expect(await labelsOf(outerTable, "t4-outer")).toEqual(["t4-outer", "t4-outer-after"]);
    expect(afterCommitLog).toEqual(["mid:t4-mid"]);
  });

  test("parallel nested writes are serialized: the failing one cannot discard the other's rows", async () => {
    expect(await isSuccessOf("outer:parallel", { label: "t5" })).toBe(true);

    expect(lastParallelResults?.rejected.isSuccess).toBe(false);
    expect(lastParallelResults?.kept.isSuccess).toBe(true);
    await expectOneInnerWrite("t5-kept", "t5-");
    expect(await eventsMentioning("t5-rejected")).toHaveLength(0);
    expect(afterCommitLog).toEqual(["inner:t5-kept"]);
  });

  test("ctx.dispatch.writeAs nests in a savepoint: a rejected inner write leaves no row, event or afterCommit", async () => {
    const payload = { label: "t6-outer", innerLabel: "t6-rejected" };
    expect(await isSuccessOf("outer:write-as", payload)).toBe(true);

    expect(lastInnerResult?.isSuccess).toBe(false);
    await expectNoInnerWrite("t6-", "t6-rejected");
    expect(await labelsOf(outerTable, "t6-outer")).toEqual(["t6-outer"]);
    expect(afterCommitLog).toEqual([]);
  });

  test("the callFeature step leaves no inner row, event or afterCommit when the inner write is rejected", async () => {
    expect(await isSuccessOf("outer:call-feature", { innerLabel: "t7-rejected" })).toBe(false);

    await expectNoInnerWrite("t7-", "t7-rejected");
    expect(afterCommitLog).toEqual([]);
  });

  test("the callFeature step commits an accepted inner write exactly once", async () => {
    expect(await isSuccessOf("outer:call-feature", { innerLabel: "t8-kept" })).toBe(true);

    await expectOneInnerWrite("t8-kept", "t8-");
    expect(afterCommitLog).toEqual(["inner:t8-kept"]);
  });
});
