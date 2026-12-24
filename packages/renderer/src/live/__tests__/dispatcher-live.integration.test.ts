// The live dispatcher against the real HTTP routes: request envelope, cookies and CSRF header on
// the way in, typed results and errors on the way out.

import { describe, expect, test } from "bun:test";
import {
  buildEntityTable,
  createEventStoreExecutor,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createTextField,
  defineFeature,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import { setupTestStackForSuite, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { liveSession } from "./live-stage.ts";

const itemEntity = createEntity({
  name: "item",
  table: "dispatcher_live_items",
  fields: { name: createTextField({ personal: false, reason: "test_fixture", required: true }) },
});
const itemTable = buildEntityTable(itemEntity);
const access = { roles: ["Admin"] };

const itemFeature = defineFeature("dlive", (r) => {
  r.entity(itemEntity);
  r.writeHandler({
    name: "item:create",
    schema: z.object({ name: z.string().min(1) }),
    handler: async (event, ctx) => {
      const crud = createEventStoreExecutor(itemTable, itemEntity, { entityName: "item" });
      return crud.create(event.payload, event.user, ctx.db);
    },
    access,
  });
  r.queryHandler({
    name: "item:list",
    schema: z.object({}).optional(),
    handler: async (_event, ctx) => selectMany(ctx.db, itemTable),
    access,
  });
  r.streamHandler({
    name: "item:tail",
    schema: z.object({ count: z.number().int().min(0) }),
    handler: async function* (query) {
      for (let i = 0; i < query.payload.count; i++) yield { i, name: `n-${i}` };
    },
    access,
  });
});

const stack = setupTestStackForSuite(() => ({ features: [itemFeature] }));

const CREATE = "dlive:write:item:create";
const TAIL = "dlive:stream:item:tail";
const creates = (...names: string[]) => names.map((name) => ({ type: CREATE, payload: { name } }));

async function storedNames({ tenantId }: SessionUser): Promise<string[]> {
  const rows = await selectMany<{ name: string }>(stack.db, itemTable, { tenantId });
  return rows.map(({ name }) => name).sort();
}

describe("dispatcher-live against the Kumiko server", () => {
  test("a write is stored and a query returns it", async () => {
    const admin = userOfNewTenant(["Admin"]);
    const session = liveSession(stack, admin);
    expect(await session.write(CREATE, { name: "hello-live" })).toMatchObject({ isSuccess: true });
    expect(await storedNames(admin)).toEqual(["hello-live"]);
    expect(await session.query("dlive:query:item:list", {})).toMatchObject({
      isSuccess: true,
      data: [{ name: "hello-live" }],
    });
  });

  test("a validation failure is a typed error with the field issues", async () => {
    const admin = userOfNewTenant(["Admin"]);
    expect(await liveSession(stack, admin).write(CREATE, { name: "" })).toMatchObject({
      isSuccess: false,
      error: { code: "validation_error", details: { fields: [{ path: "name" }] } },
    });
  });

  test("a write without the CSRF token is refused by the server", async () => {
    const admin = userOfNewTenant(["Admin"]);
    const session = liveSession(stack, admin, { sendsCsrf: false });
    expect(await session.write(CREATE, { name: "no-csrf" })).toMatchObject({
      isSuccess: false,
      error: { code: "csrf_token_mismatch" },
    });
    expect(await storedNames(admin)).toEqual([]);
  });

  test("a batch stores every write", async () => {
    const admin = userOfNewTenant(["Admin"]);
    const result = await liveSession(stack, admin).batch(creates("a", "b", "c"));
    expect(result.isSuccess).toBe(true);
    expect(await storedNames(admin)).toEqual(["a", "b", "c"]);
  });

  test("a failure inside a batch names its index and rolls back the writes before it", async () => {
    const admin = userOfNewTenant(["Admin"]);
    const result = await liveSession(stack, admin).batch(creates("ok-1", "", "never-runs"));
    expect(result).toMatchObject({ isSuccess: false, failedIndex: 1 });
    expect(await storedNames(admin)).toEqual([]);
  });

  test("a stream yields every chunk and then completes", async () => {
    const session = liveSession(stack, userOfNewTenant(["Admin"]));
    expect(await Array.fromAsync(session.stream(TAIL, { count: 3 }))).toEqual([
      { i: 0, name: "n-0" },
      { i: 1, name: "n-1" },
      { i: 2, name: "n-2" },
    ]);
  });

  // Both fail after the SSE headers are flushed: the client sees an error frame, not an HTTP
  // status. Aborting is covered in the unit tests, because the in-memory response is often fully
  // buffered before an abort lands.
  test.each([
    ["User", 1, "access_denied"],
    ["Admin", -1, "validation_error"],
  ])("a stream of a %s with count %i throws %s", async (role, count, code) => {
    const session = liveSession(stack, userOfNewTenant([role]));
    await expect(Array.fromAsync(session.stream(TAIL, { count }))).rejects.toMatchObject({ code });
  });
});
