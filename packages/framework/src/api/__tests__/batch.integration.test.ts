import { beforeEach, describe, expect, test } from "bun:test";
import {
  emptyStackBeforeEachTest,
  setupTestStackForSuite,
  waitFor,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { deriveEntityTableMeta } from "../../db/entity-table-meta.ts";
import { selectMany } from "../../db/query.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import { defineEntityCreateHandler } from "../../engine/entity-handlers.ts";
import {
  createEntity,
  createTextField,
  defineFeature,
  HookPhases,
  type SaveContext,
} from "../../engine/index.ts";
import { UnprocessableError, writeFailure } from "../../errors/index.ts";
import { RedisKeys } from "../../pipeline/redis-keys.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { refusalOf, send } from "./api-stage.ts";

const { admin } = TestUsers;
const access = { roles: ["Admin"] };
const requiredText = () =>
  createTextField({ personal: false, reason: "test_fixture", required: true });

const itemEntity = createEntity({
  name: "item",
  table: "batch_items",
  fields: { name: requiredText() },
});
const itemTable = buildEntityTable(itemEntity);
const auditEntity = createEntity({
  name: "audit",
  table: "batch_audit",
  fields: { action: requiredText(), itemId: requiredText() },
});
const auditTable = deriveEntityTableMeta(auditEntity, { source: "unmanaged" });

/** Items with these names make a hook misbehave. */
const SLOW_IN_TRANSACTION = "slow";
const BREAKS_AFTER_COMMIT = "breaks-after-commit";
const OVERLAPS_AFTER_COMMIT = "overlaps-after-commit";

// The item names each kind of hook saw. A rollback does not take them back.
const hookRuns = { inTransaction: [""], afterCommit: [""], behindBreakingHook: [""] };
let overlap: string[] = [];
beforeEach(() => {
  for (const names of Object.values(hookRuns)) names.length = 0;
  overlap = [];
});

const nameOf = ({ data }: SaveContext) => String(data["name"]);

const feature = defineFeature("batch", (r) => {
  const item = r.entity(itemEntity);
  r.storeTable(auditTable, { reason: "written by a hook, to see that it rolls back" });
  r.writeHandler(defineEntityCreateHandler("item", itemEntity, { access }));

  const schema = z.object({});
  const refuse = async () => writeFailure(new UnprocessableError("intentional_failure"));
  r.writeHandler({ name: "item:fail", schema, access, handler: refuse });
  const crash = async () => {
    throw new Error("handler_crashed");
  };
  r.writeHandler({ name: "item:throw", schema, access, handler: crash });

  r.hook({
    type: "postSave",
    target: { allOf: item },
    phase: HookPhases.inTransaction,
    handler: async (saved, ctx) => {
      hookRuns.inTransaction.push(nameOf(saved));
      if (nameOf(saved) === SLOW_IN_TRANSACTION) await Bun.sleep(250);
      if (!ctx.db || !("insertOne" in ctx.db)) return;
      await ctx.db.insertOne(auditTable, { action: "item_saved", itemId: saved.id });
    },
  });
  const afterCommit = (handle: (name: string) => Promise<void>) =>
    r.hook({
      type: "postSave",
      target: { allOf: item },
      handler: (saved: SaveContext) => handle(nameOf(saved)),
    });
  afterCommit(async (name) => void hookRuns.afterCommit.push(name));
  afterCommit(async (name) => {
    if (name === BREAKS_AFTER_COMMIT) throw new Error("afterCommit_boom");
  });
  afterCommit(async (name) => void hookRuns.behindBreakingHook.push(name));
  const slowAfterCommit = (hook: string) =>
    afterCommit(async (name) => {
      if (name !== OVERLAPS_AFTER_COMMIT) return;
      overlap.push(`${hook} starts`);
      await Bun.sleep(80);
      overlap.push(`${hook} ends`);
    });
  slowAfterCommit("A");
  slowAfterCommit("B");
});

const stack = setupTestStackForSuite(() => ({ features: [feature] }));
emptyStackBeforeEachTest(stack);

const command = (verb: string, name = verb) => ({
  type: `batch:write:item:${verb}`,
  payload: { name },
});
const create = (name: string) => command("create", name);

async function batch(commands: ReturnType<typeof command>[], requestId?: string) {
  const response = await stack.http.batch(commands, admin, requestId);
  return { status: response.status, body: await response.json() };
}

async function stored() {
  const items = await selectMany<{ name: string }>(stack.db, itemTable);
  const audits = await selectMany<{ action: string }>(stack.db, auditTable);
  return {
    items: items.map(({ name }) => name).sort(),
    audits: audits.map(({ action }) => action),
  };
}

const NOTHING = { items: [], audits: [] };

describe("POST /api/batch", () => {
  test("no commands, no results", async () => {
    expect(await batch([])).toEqual({ status: 200, body: { isSuccess: true, results: [] } });
  });

  test("commands that are no list are refused", async () => {
    const answer = await send(stack, "POST /api/batch", {
      as: admin,
      body: { commands: "not-an-array" },
    });
    expect(await refusalOf(answer)).toBe("400 validation_error errors.validation.failed");
  });

  test("every command is stored and runs the hooks of both phases, in order", async () => {
    const names = ["alpha", "beta", "gamma"];
    const { status, body } = await batch(names.map(create));
    expect(status).toBe(200);
    expect(body.isSuccess).toBe(true);
    expect(body.results.map((result: { isSuccess: boolean }) => result.isSuccess)).toEqual([
      true,
      true,
      true,
    ]);
    expect(hookRuns).toMatchObject({ inTransaction: names, afterCommit: names });
    expect(await stored()).toEqual({
      items: names,
      audits: ["item_saved", "item_saved", "item_saved"],
    });
  });

  test.each([
    ["fail", 422, { code: "unprocessable", details: { reason: "intentional_failure" } }],
    ["throw", 500, { code: "internal_error" }],
  ])("item:%s in the middle rolls everything back", async (verb, status, error) => {
    await batch([create("stored-before")]);
    const before = await stored();
    hookRuns.inTransaction.length = 0;
    hookRuns.afterCommit.length = 0;

    const answer = await batch([create("rolled-back"), command(verb), create("never-runs")]);
    expect(answer).toMatchObject({ status, body: { isSuccess: false, failedIndex: 1, error } });
    expect(hookRuns).toMatchObject({ inTransaction: ["rolled-back"], afterCommit: [] });
    expect(before).toEqual({ items: ["stored-before"], audits: ["item_saved"] });
    expect(await stored()).toEqual(before);
  });

  test("afterCommit hooks run side by side", async () => {
    expect((await batch([create(OVERLAPS_AFTER_COMMIT)])).status).toBe(200);
    expect(overlap).toHaveLength(4);
    expect(overlap.slice(0, 2).sort()).toEqual(["A starts", "B starts"]);
  });

  test("a throwing afterCommit hook stops neither the batch nor the hooks behind it", async () => {
    const { status, body } = await batch([create(BREAKS_AFTER_COMMIT)]);
    expect([status, body.isSuccess]).toEqual([200, true]);
    expect((await stored()).items).toEqual([BREAKS_AFTER_COMMIT]);
    expect(hookRuns.behindBreakingHook).toEqual([BREAKS_AFTER_COMMIT]);
  });
});

describe("POST /api/batch again with the same requestId", () => {
  test("answers from the cache and stores nothing twice", async () => {
    const first = await batch([create("once")], "rid-repeated");
    expect(first.body).toMatchObject({ isSuccess: true, results: [{ isSuccess: true }] });
    const second = await batch([create("once")], "rid-repeated");
    expect(second.body).toMatchObject({ isSuccess: true, results: first.body.results });
    expect((await stored()).items).toEqual(["once"]);
    expect(hookRuns).toMatchObject({ inTransaction: ["once"], afterCommit: ["once"] });
  });

  test("answers a failure from the cache too", async () => {
    const commands = [create("rolled-back"), command("fail")];
    const first = await batch(commands, "rid-failed");
    const second = await batch(commands, "rid-failed");
    expect(first).toMatchObject({ status: 422, body: { isSuccess: false, failedIndex: 1 } });
    // Only the request id and timestamp of the envelope are new.
    const { code, details } = first.body.error;
    expect(second).toMatchObject({
      status: 422,
      body: { isSuccess: false, failedIndex: 1, error: { code, details } },
    });
    expect(hookRuns).toMatchObject({ inTransaction: ["rolled-back"], afterCommit: [] });
    expect(await stored()).toEqual(NOTHING);
  });

  test("waits for the first one while that still runs", async () => {
    const commands = [create(SLOW_IN_TRANSACTION)];
    const first = batch(commands, "rid-parallel");
    await waitFor(() => hookRuns.inTransaction.length === 1);
    const second = await batch(commands, "rid-parallel");
    const { body } = await first;
    expect(body.isSuccess).toBe(true);
    expect(second.body).toMatchObject({ isSuccess: true, results: body.results });
    expect((await stored()).items).toEqual([SLOW_IN_TRANSACTION]);
    expect(hookRuns).toMatchObject({
      inTransaction: [SLOW_IN_TRANSACTION],
      afterCommit: [SLOW_IN_TRANSACTION],
    });
  });

  test("runs again when the cached answer is unreadable", async () => {
    const requestId = "rid-corrupt";
    const cacheKey = `${RedisKeys.idempotency}${admin.tenantId}:${admin.id}:${requestId}`;
    // Counter-proof that this is the key the guard reads: a readable entry is answered as it is.
    const cached = { isSuccess: true, results: [{ seeded: true }] };
    await stack.redis.redis.set(cacheKey, JSON.stringify(cached), "EX", 60);
    expect((await batch([create("not-run")], requestId)).body).toEqual(cached);
    expect(await stored()).toEqual(NOTHING);
    expect(hookRuns.inTransaction).toEqual([]);

    await stack.redis.redis.set(cacheKey, "{not-json", "EX", 60);
    const { status, body } = await batch([create("after-corrupt")], requestId);
    expect([status, body.isSuccess]).toEqual([200, true]);
    expect((await stored()).items).toEqual(["after-corrupt"]);
    expect(hookRuns.inTransaction).toEqual(["after-corrupt"]);
  });
});

describe("POST /api/write runs in a transaction of its own", () => {
  test("the item is stored together with what its hook wrote", async () => {
    await stack.http.writeOk("batch:write:item:create", { name: "single" }, admin);
    expect(await stored()).toEqual({ items: ["single"], audits: ["item_saved"] });
  });

  test("a crashing handler stores nothing", async () => {
    await stack.http.writeOk("batch:write:item:create", { name: "survivor" }, admin);
    const crashed = await stack.http.write("batch:write:item:throw", {}, admin);
    expect(crashed.status).toBe(500);
    expect(await crashed.json()).toMatchObject({ isSuccess: false });
    expect(await stored()).toEqual({ items: ["survivor"], audits: ["item_saved"] });
  });
});
