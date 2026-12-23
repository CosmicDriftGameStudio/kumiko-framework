// Contexts without an open transaction (stream/top-level query handlers, perCommand handlers) send
// ctx.dispatch.write through their own top-level command, and their ctx.db / event-store writes throw.

import { beforeEach, describe, expect, test } from "bun:test";
import { resetTestTables, setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { defineUnmanagedTable } from "../../db/entity-table-meta.ts";
import { createEventStoreExecutor } from "../../db/event-store-executor.ts";
import { executeRawQuery } from "../../db/queries/raw-sql.ts";
import { selectMany } from "../../db/query.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import {
  createEntity,
  createTextField,
  defineFeature,
  defineWriteHandler,
} from "../../engine/index.ts";
import { UnprocessableError, writeFailure } from "../../errors/index.ts";
import { eventsTable } from "../../event-store/index.ts";
import { createTestUser, testTenantId } from "../../seeding/seed-users.ts";

const noteEntity = createEntity({
  name: "note",
  table: "per_command_notes",
  fields: { title: createTextField({ required: true, personal: false, reason: "test_fixture" }) },
});
const noteTable = buildEntityTable(noteEntity);
const noteExecutor = createEventStoreExecutor(noteTable, noteEntity, { entityName: "note" });

const plainTable = defineUnmanagedTable({
  tableName: "per_command_plain",
  columns: [
    { name: "id", pgType: "uuid", notNull: true, primaryKey: true },
    { name: "tenant_id", pgType: "uuid", notNull: true },
    { name: "title", pgType: "text", notNull: true },
  ],
});

const FEATURE = "per-cmd";
const type = (kind: "write" | "query" | "stream", name: string) => `${FEATURE}:${kind}:${name}`;

type Deferred = { promise: Promise<void>; resolve: () => void };
function deferred(): Deferred {
  let resolve: () => void = () => {};
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

const afterCommitTitles: string[] = [];
const beforeCalls: string[] = [];
let phaseEntered = deferred();
let phaseGate = deferred();

let failAlwaysCalls = 0;

const titlePayload = z.object({ title: z.string() });
const adminTitle = { schema: titlePayload, access: { roles: ["Admin"] } } as const;
const userTitle = { schema: titlePayload, access: { roles: ["User"] } } as const;
const NO_TRANSACTION = "writes are not available without an open transaction";
const ok = () => ({ isSuccess: true as const, data: {} });
const sneakyNoteEvent = (aggregateId: string) => ({
  aggregateId,
  blindAppendReason: "test fixture appends an independent fact; ordering is not under test",
  aggregateType: "note",
  type: "note.created",
  payload: { title: "sneaky" },
});

const feature = defineFeature(FEATURE, (r) => {
  const note = r.entity(noteEntity);

  r.hook({
    type: "postSave",
    target: { allOf: note },
    handler: async (result) => {
      afterCommitTitles.push(String(result.data["title"]));
    },
  });

  r.writeHandler({
    name: "create-note",
    ...adminTitle,
    handler: async (event, ctx) =>
      noteExecutor.create({ title: event.payload.title }, ctx.user, ctx.db),
  });

  r.writeHandler(
    defineWriteHandler({
      name: "create-note-prepared",
      ...adminTitle,
      beforeTransaction: async (event) => {
        beforeCalls.push(event.payload.title);
        phaseEntered.resolve();
        await phaseGate.promise;
        return { isSuccess: true as const, data: { token: `prepared-${event.payload.title}` } };
      },
      handler: async (event, ctx) =>
        noteExecutor.create({ title: event.prepared.token }, ctx.user, ctx.db),
    }),
  );

  r.writeHandler({
    name: "orchestrate",
    ...adminTitle,
    transaction: "perCommand",
    handler: async (event, ctx) => {
      const { title } = event.payload;
      const first = await ctx.dispatch.write(type("write", "create-note-prepared"), { title });
      if (!first.isSuccess) return first;
      return ctx.dispatch.write(type("write", "create-note"), { title: `${title}-plain` });
    },
  });

  r.writeHandler({
    name: "orchestrate-db-write",
    ...adminTitle,
    transaction: "perCommand",
    handler: async (event, ctx) => {
      await noteExecutor.create({ title: event.payload.title }, ctx.user, ctx.db);
      return ok();
    },
  });

  r.writeHandler({
    name: "orchestrate-for-tenant-write",
    schema: z.object({ targetTenant: z.number() }),
    access: { roles: ["Admin", "SystemAdmin"] },
    transaction: "perCommand",
    handler: async (event, ctx) => {
      const target = ctx.tenants.writeTarget?.(testTenantId(event.payload.targetTenant));
      if (!target) throw new Error("forTenant is expected in a write handler context");
      await noteExecutor.create({ title: "via-for-tenant" }, ctx.user, target.db);
      return ok();
    },
  });

  r.writeHandler({
    name: "orchestrate-read",
    ...adminTitle,
    transaction: "perCommand",
    handler: async (_event, ctx) => {
      const rows = await selectMany<{ title: string }>(ctx.db, noteTable, {});
      return { isSuccess: true as const, data: { titles: rows.map((row) => row.title) } };
    },
  });

  r.writeHandler({
    name: "nest-per-command",
    ...adminTitle,
    handler: async (event, ctx) => {
      const { title } = event.payload;
      const created = await noteExecutor.create({ title }, ctx.user, ctx.db);
      if (!created.isSuccess) return created;
      return ctx.dispatch.write(type("write", "orchestrate"), { title });
    },
  });

  r.writeHandler({
    name: "before-db-write",
    ...adminTitle,
    beforeTransaction: async (event, ctx) => {
      await noteExecutor.create({ title: event.payload.title }, ctx.user, ctx.db);
      return { isSuccess: true as const, data: undefined };
    },
    handler: async () => ok(),
  });

  r.writeHandler({
    name: "reserve-db-write",
    ...adminTitle,
    reserveBeforeTransaction: async (event, ctx) => {
      const { title } = titlePayload.parse(event.payload);
      await noteExecutor.create({ title }, ctx.user, ctx.db);
      return undefined;
    },
    handler: async () => ok(),
  });

  r.writeHandler({
    name: "reserve-for-tenant",
    ...adminTitle,
    reserveBeforeTransaction: async (event, ctx) => {
      const { title } = titlePayload.parse(event.payload);
      const target = ctx.tenants.writeTarget?.(ctx.user.tenantId);
      if (!target) throw new Error("forTenant is expected in a write handler context");
      await noteExecutor.create({ title }, ctx.user, target.db);
      return undefined;
    },
    handler: async () => ok(),
  });

  r.writeHandler({
    name: "fail-always",
    ...adminTitle,
    handler: async () => {
      failAlwaysCalls += 1;
      return writeFailure(new UnprocessableError("always_fails"));
    },
  });

  r.writeHandler({
    name: "orchestrate-partial",
    ...adminTitle,
    transaction: "perCommand",
    handler: async (event, ctx) => {
      const { title } = event.payload;
      const first = await ctx.dispatch.write(type("write", "create-note"), { title });
      if (!first.isSuccess) return first;
      return ctx.dispatch.write(type("write", "fail-always"), { title });
    },
  });

  r.streamHandler({
    name: "stream-user-write",
    ...userTitle,
    handler: async function* (query, ctx) {
      const res = await ctx.dispatch.write(type("write", "create-note"), query.payload);
      yield res.isSuccess ? "written" : `rejected:${res.error.code}`;
    },
  });

  r.streamHandler({
    name: "stream-write-as-other",
    ...adminTitle,
    handler: async function* (query, ctx) {
      try {
        const target = type("write", "create-note");
        const res = await ctx.dispatch.writeAs(otherAdmin, target, query.payload);
        yield res.isSuccess ? "written" : `rejected:${res.error.code}`;
      } catch (error) {
        yield `threw:${error instanceof Error ? error.message : "unknown"}`;
      }
    },
  });

  r.streamHandler({
    name: "stream-write-per-command",
    ...adminTitle,
    handler: async function* (query, ctx) {
      const res = await ctx.dispatch.write(type("write", "orchestrate"), query.payload);
      yield res.isSuccess ? "written" : "write-failed";
    },
  });

  r.queryHandler({
    name: "query-user-write",
    ...userTitle,
    handler: async (query, ctx) => ctx.dispatch.write(type("write", "create-note"), query.payload),
  });

  r.streamHandler({
    name: "stream-write",
    ...adminTitle,
    handler: async function* (query, ctx) {
      const res = await ctx.dispatch.write(type("write", "create-note"), query.payload);
      yield res.isSuccess ? "written" : "write-failed";
    },
  });

  r.streamHandler({
    name: "stream-db-write",
    ...adminTitle,
    handler: async function* (query, ctx) {
      await noteExecutor.create({ title: query.payload.title }, ctx.user, ctx.db);
      yield "written";
    },
  });

  r.streamHandler({
    name: "stream-insert-one",
    ...adminTitle,
    handler: async function* (query, ctx) {
      await ctx.db.insertOne(plainTable, { title: query.payload.title });
      yield "written";
    },
  });

  r.streamHandler({
    name: "stream-append",
    ...adminTitle,
    handler: async function* (_query, ctx) {
      await ctx.events.unsafeAppend(sneakyNoteEvent("00000000-0000-4000-8000-000000000002"));
      yield "appended";
    },
  });

  r.queryHandler({
    name: "query-write",
    ...adminTitle,
    handler: async (query, ctx) => ctx.dispatch.write(type("write", "create-note"), query.payload),
  });

  r.queryHandler({
    name: "query-db-write",
    ...adminTitle,
    handler: async (query, ctx) => {
      await noteExecutor.create({ title: query.payload.title }, ctx.user, ctx.db);
      return {};
    },
  });

  r.queryHandler({
    name: "query-append",
    ...adminTitle,
    handler: async (_query, ctx) => {
      await ctx.events.unsafeAppend(sneakyNoteEvent("00000000-0000-4000-8000-000000000003"));
      return {};
    },
  });
});

const userOf = (id: number, role: string) =>
  createTestUser({ id, tenantId: testTenantId(9502), roles: [role] });
const admin = userOf(1, "Admin");
const otherAdmin = userOf(2, "Admin");
const plainUser = userOf(3, "User");
const systemAdmin = userOf(4, "SystemAdmin");

const stack = setupTestStackForSuite(() => ({ features: [feature] }));

beforeEach(async () => {
  await resetTestTables(stack.db, [noteTable, eventsTable]);
  afterCommitTitles.length = 0;
  beforeCalls.length = 0;
  failAlwaysCalls = 0;
  phaseEntered = deferred();
  phaseGate = deferred();
});

async function noteTitles(): Promise<string[]> {
  const rows = await selectMany<{ title: string }>(stack.db, noteTable, {});
  return rows.map((row) => row.title).sort();
}

async function consumeStream(name: string, title: string, user = admin): Promise<string> {
  const headers = { Authorization: `Bearer ${await stack.jwt.sign(user)}` };
  const request = { type: type("stream", name), payload: { title } };
  return (await stack.http.raw("POST", "/api/stream", request, headers)).text();
}

async function idleInTransactionCount(): Promise<number> {
  const rows = await executeRawQuery<{ count: number }>(
    stack.db,
    `SELECT count(*)::int AS count FROM pg_stat_activity
      WHERE datname = current_database() AND state = 'idle in transaction'`,
  );
  return rows[0]?.count ?? -1;
}

const writeAsAdmin = (name: string, title: string) =>
  stack.http.writeOk(type("write", name), { title }, admin);
const writeError = (name: string, title: string) =>
  stack.http.writeErr(type("write", name), { title }, admin);
const queryError = (name: string) =>
  stack.http.queryErr(type("query", name), { title: "x" }, admin);

describe("perCommand handler", () => {
  test("a command with beforeTransaction runs its phase with no transaction open, then commits", async () => {
    const pending = writeAsAdmin("orchestrate", "a");
    await phaseEntered.promise;

    expect(beforeCalls).toEqual(["a"]);
    expect(await idleInTransactionCount()).toBe(0);
    expect(await noteTitles()).toEqual([]);

    phaseGate.resolve();
    await pending;

    expect(await noteTitles()).toEqual(["a-plain", "prepared-a"]);
    expect([...afterCommitTitles].sort()).toEqual(["a-plain", "prepared-a"]);
  });

  test("ctx.db reads work, ctx.db writes throw", async () => {
    await writeAsAdmin("create-note", "seed");

    expect(await writeAsAdmin("orchestrate-read", "x")).toMatchObject({ titles: ["seed"] });
    const error = await writeError("orchestrate-db-write", "x");
    expect(error.httpStatus).toBe(500);
    expect(error.message).toContain(NO_TRANSACTION);
    expect(await noteTitles()).toEqual(["seed"]);
  });

  test.each<[string, number]>([
    ["own tenant", 9502],
    ["foreign tenant", 9503],
  ])("a write through forTenant on the %s throws and persists nothing", async (_, targetTenant) => {
    const command = type("write", "orchestrate-for-tenant-write");
    const error = await stack.http.writeErr(command, { targetTenant }, systemAdmin);

    expect(error.httpStatus).toBe(500);
    expect(error.message).toContain(NO_TRANSACTION);
    expect(await noteTitles()).toEqual([]);
  });

  test("as a nested ctx.dispatch.write it is rejected and the outer write rolls back", async () => {
    const error = await writeError("nest-per-command", "n");

    expect(error.httpStatus).toBe(500);
    expect(error.message).toContain(`transaction: "perCommand"`);
    expect(await noteTitles()).toEqual([]);
  });

  test("inside a multi-command batch it is rejected with 422 and nothing is written", async () => {
    const commands = [
      { type: type("write", "create-note"), payload: { title: "first" } },
      { type: type("write", "orchestrate-read"), payload: { title: "second" } },
    ];
    const res = await stack.http.batch(commands, admin);

    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({
      error: { details: { reason: "per_command_handler_in_batch" } },
    });
    expect(await noteTitles()).toEqual([]);
  });

  test("a single-command batch is allowed", async () => {
    phaseGate.resolve();
    const command = { type: type("write", "orchestrate"), payload: { title: "solo" } };
    const res = await stack.http.batch([command], admin);
    expect(res.status).toBe(200);
    expect(await noteTitles()).toEqual(["prepared-solo", "solo-plain"]);
  });
});

describe("ctx.dispatch.write without an open transaction", () => {
  test("a stream handler's write commits on its own and fires the afterCommit hook", async () => {
    expect(await consumeStream("stream-write", "streamed")).toContain("written");
    expect(await noteTitles()).toEqual(["streamed"]);
    expect(afterCommitTitles).toEqual(["streamed"]);
  });

  test("a top-level query handler's write commits on its own and fires the afterCommit hook", async () => {
    await stack.http.queryOk(type("query", "query-write"), { title: "queried" }, admin);

    expect(await noteTitles()).toEqual(["queried"]);
    expect(afterCommitTitles).toEqual(["queried"]);
  });
});

describe("ctx.db writes without an open transaction", () => {
  test("a stream handler's executor create and insertOne throw, nothing is written", async () => {
    expect(await consumeStream("stream-db-write", "x")).toContain(NO_TRANSACTION);
    expect(await consumeStream("stream-insert-one", "y")).toContain(
      `ctx.db.insertOne: ${NO_TRANSACTION}`,
    );
    expect(await noteTitles()).toEqual([]);
  });

  test("a top-level query handler's executor create throws, nothing is written", async () => {
    expect((await queryError("query-db-write")).message).toContain(NO_TRANSACTION);
    expect(await noteTitles()).toEqual([]);
  });

  test("event appends in stream and query handlers throw", async () => {
    const rejection = "ctx.events.unsafeAppend is not available without an open transaction";
    expect(await consumeStream("stream-append", "x")).toContain(rejection);
    expect((await queryError("query-append")).message).toContain(rejection);
    expect(await selectMany(stack.db, eventsTable, {})).toEqual([]);
  });

  test("reserveBeforeTransaction keeps writing through forTenant", async () => {
    await writeAsAdmin("reserve-for-tenant", "reserved");

    expect(await noteTitles()).toEqual(["reserved"]);
  });

  test("beforeTransaction and reserveBeforeTransaction cannot write through ctx.db", async () => {
    const before = await writeError("before-db-write", "b");
    const reserve = await writeError("reserve-db-write", "r");

    expect(before.message).toContain(NO_TRANSACTION);
    expect(reserve.message).toContain(NO_TRANSACTION);
    expect(await noteTitles()).toEqual([]);
  });
});

describe("ctx.dispatch.write keeps the caller's gates without an open transaction", () => {
  test("a non-admin stream handler cannot write to an admin-only handler", async () => {
    const body = await consumeStream("stream-user-write", "sneaky", plainUser);

    expect(body).toContain("rejected:access_denied");
    expect(await noteTitles()).toEqual([]);
  });

  test("a non-admin top-level query handler cannot write to an admin-only handler", async () => {
    const command = type("query", "query-user-write");
    const res = await stack.http.query(command, { title: "sneaky" }, plainUser);

    expect(JSON.stringify(await res.json())).toContain("access_denied");
    expect(await noteTitles()).toEqual([]);
  });

  test("a stream handler cannot writeAs another user without a system scope", async () => {
    expect(await consumeStream("stream-write-as-other", "switched")).not.toContain("written");
    expect(await noteTitles()).toEqual([]);
  });
});

describe("perCommand partial commits", () => {
  test("a failing second write keeps the first committed and fails the outer result", async () => {
    const error = await writeError("orchestrate-partial", "kept");

    expect(error.message).toContain("always_fails");
    expect(await noteTitles()).toEqual(["kept"]);
  });

  test("a repeated request id replays the cached failure without another write", async () => {
    const command = type("write", "orchestrate-partial");
    const send = async () => {
      const res = await stack.http.write(
        command,
        { title: "once" },
        admin,
        "per-command-partial-1",
      );
      return res.json() as Promise<{ isSuccess: boolean; error?: { message?: string } }>;
    };

    const first = await send();
    const second = await send();

    expect(first.isSuccess).toBe(false);
    expect(second.isSuccess).toBe(false);
    expect(second.error?.message).toEqual(first.error?.message);
    expect(failAlwaysCalls).toBe(1);
    expect(await noteTitles()).toEqual(["once"]);
  });

  test("a stream handler may call a perCommand handler and its inner writes commit", async () => {
    phaseGate.resolve();
    expect(await consumeStream("stream-write-per-command", "s")).toContain("written");
    expect(await noteTitles()).toEqual(["prepared-s", "s-plain"]);
  });
});
