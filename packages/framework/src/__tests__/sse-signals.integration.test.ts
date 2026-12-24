// What a change sends to the open /api/sse streams: a signal without values, plus the row for
// connections that read every row like everyone else with their roles. "Nothing came" is only
// checked once a frame written later has arrived.

import { beforeEach, describe, expect, test } from "bun:test";
import {
  emptyStackBeforeEachTest,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { AccessRule } from "@cosmicdrift/kumiko-types/handlers";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import * as z from "zod";
import { requestContext } from "../api/request-context.ts";
import { SSE_ROW_MAX_BYTES, SSE_ROW_MAX_IDS_PER_LOAD } from "../api/sse-row-source.ts";
import { requiredText } from "../db/__tests__/db-stage.ts";
import { createEventStoreExecutor } from "../db/event-store-executor.ts";
import { buildEntityTable } from "../db/table-builder.ts";
import { markGeneratedEntityListFn } from "../engine/define-handler.ts";
import { createEntityExecutor, defineEntityQueryHandler } from "../engine/entity-handlers.ts";
import {
  createEntity,
  createTextField,
  defineFeature,
  from,
  type OwnershipMap,
} from "../engine/index.ts";
import type { SessionUser } from "../engine/types/index.ts";
import { createTestUser, TestUsers } from "../seeding/seed-users.ts";
import { deliverEvents, entityOverHttp, liveStreams } from "./framework-stage.ts";

const titled = (name: string) => createEntity({ name, fields: { title: requiredText } });
const readableBy = (read: OwnershipMap) =>
  createTextField({ personal: false, reason: "test_fixture", required: true, access: { read } });
const taskEntity = createEntity({
  name: "task",
  fields: { title: requiredText, secret: readableBy({ Admin: "all" }) },
});
const parcelEntity = createEntity({
  name: "parcel",
  access: { read: { Admin: "all", Driver: from("user:id", "driverId") } },
  fields: { title: requiredText, driverId: requiredText },
});
const claimedEntity = createEntity({
  name: "claimed",
  fields: {
    title: requiredText,
    ownerId: readableBy({ Admin: "all", User: from("claim:live:team", "ownerId") }),
  },
});
const wrappedEntity = titled("wrapped");

const adminOnly = { roles: ["Admin"] };
const readers = { roles: ["Admin", "User"] };
const everyone = { roles: ["anonymous", "User", "Admin", "Driver"] };
const anySignedIn = { openToAll: { reason: "test query callable by any signed-in test user" } };
const listAccess: readonly (readonly [ReturnType<typeof titled>, AccessRule])[] = [
  [taskEntity, readers],
  [parcelEntity, { roles: ["Admin", "Driver"] }],
  [titled("memo"), anySignedIn],
  [titled("hooked"), readers],
  [claimedEntity, readers],
  [titled("banner"), everyone],
  [wrappedEntity, readers],
  [titled("ledger"), adminOnly],
  [titled("headline"), adminOnly],
];

const listRuns = new Map<string, number>();
/** How the list of tasks behaves in the running test. */
let taskList: { fails?: boolean; extraFields?: Readonly<Record<string, unknown>> } = {};
let taskListScope: ReturnType<typeof requestContext.get>;

const liveFeature = defineFeature("live", (r) => {
  r.claimKey({ name: "team", type: "string" });
  for (const [entity, access] of listAccess) {
    r.crud(entity, { write: { access: adminOnly }, verbs: { list: false, detail: false } });
    const generated = defineEntityQueryHandler(`${entity.name}:list`, entity, { access });
    const observed: typeof generated.handler = async (query, ctx) => {
      listRuns.set(entity.name, (listRuns.get(entity.name) ?? 0) + 1);
      if (entity !== taskEntity) return generated.handler(query, ctx);
      taskListScope = requestContext.get();
      if (taskList.fails) throw new Error("list failed");
      const page = await generated.handler(query, ctx);
      if (!isPlainObject(page) || !Array.isArray(page["rows"])) return page;
      return { ...page, rows: page["rows"].map((row) => ({ ...row, ...taskList.extraFields })) };
    };
    // The observer passes for the generated list; "wrapped" stays what an app's own wrapper is.
    if (entity !== wrappedEntity) markGeneratedEntityListFn(observed);
    // Anonymous connections get signals only for entities a query names itself.
    const liveEntities = entity.name === "banner" ? { liveEntities: ["banner"] } : {};
    r.queryHandler({ ...generated, ...liveEntities, handler: observed });
  }
  r.hook({
    type: "postQuery",
    target: { allOf: "hooked" },
    handler: async ({ rows }) => ({ rows }),
  });
  // Only liveEntities opens the headlines to these roles: their list is for admins.
  r.queryHandler({
    name: "current-headline",
    schema: z.object({}),
    handler: async () => ({}),
    access: { roles: ["anonymous", "User"] },
    liveEntities: ["headline"],
    resultEntity: "headline",
  });
  r.writeHandler({
    name: "wrapped:create-many",
    schema: z.object({ count: z.number() }),
    handler: async ({ payload, user }, ctx) =>
      createEntityExecutor(wrappedEntity).executor.createMany(
        Array.from({ length: payload.count }, (_, index) => ({ title: `bulk ${index}` })),
        user,
        ctx.db,
      ),
    access: adminOnly,
  });
});

// Hand-written executors store this entity under its kebab name, the one clients listen for.
const urlCheckEntity = createEntity({ name: "aiURLCheck", fields: { url: requiredText } });
const urlChecksFeature = defineFeature("urlchecks", (r) => {
  r.entity(urlCheckEntity);
  r.writeHandler({
    name: "check:create",
    schema: z.object({ url: z.string() }),
    handler: async ({ payload, user }, ctx) =>
      createEventStoreExecutor(buildEntityTable(urlCheckEntity), urlCheckEntity, {
        entityName: "ai-url-check",
      }).create(payload, user, ctx.db),
    access: adminOnly,
  });
  r.queryHandler({
    name: "check:list",
    schema: z.object({}),
    handler: async () => [],
    access: adminOnly,
    liveEntities: ["aiURLCheck"],
  });
});

const { admin, user: member, otherTenant } = TestUsers;
const driver = createTestUser({ id: 7, roles: ["Driver"] });
const stack = setupTestStackForSuite(() => ({
  features: [liveFeature, urlChecksFeature],
  anonymousAccess: { defaultTenantId: admin.tenantId },
}));
emptyStackBeforeEachTest(stack);
const openSse = liveStreams(stack);

beforeEach(() => {
  listRuns.clear();
  taskList = {};
  taskListScope = undefined;
});

const SECRET = "secret-only-admins-read";
const create = (entity: string, values: Record<string, unknown>, user?: SessionUser) =>
  entityOverHttp(stack, "live", entity).create(values, user);
const createTask = (title: string) => create("task", { title, secret: SECRET });

/** All that who may not know which row changed is told. */
const bareSignal = (entity: string) => ({
  aggregateType: entity,
  eventType: `${entity}.created`,
  createdAt: expect.any(String),
});
const signalOf = (entity: string, { id }: { id: string }) => ({
  ...bareSignal(entity),
  id,
  version: 1,
});

describe("a signal with the changed row", () => {
  test("two users with the same role get it from one list query", async () => {
    const streams = [
      await openSse(member),
      await openSse(createTestUser({ id: 5, roles: ["User"] })),
    ];
    const task = await createTask("shared");
    await deliverEvents(stack);
    for (const stream of streams) {
      expect(await stream.until("task")).toEqual([
        { ...signalOf("task", task), row: expect.objectContaining({ title: "shared" }) },
      ]);
    }
    expect(listRuns.get("task")).toBe(1);
  });

  test("a field reaches only the role that may read it", async () => {
    const forMember = await openSse(member);
    const forAdmin = await openSse(admin);
    await createTask("visible");
    await deliverEvents(stack);
    const [memberSignal] = await forMember.until("task");
    expect(memberSignal?.["row"]).toMatchObject({ title: "visible" });
    expect(memberSignal?.["row"]).not.toHaveProperty("secret");
    expect(forMember.raw()).not.toContain(SECRET);
    const [adminSignal] = await forAdmin.until("task");
    expect(adminSignal?.["row"]).toMatchObject({ title: "visible", secret: SECRET });
  });

  test("a visitor gets the bare signal where a member gets the row", async () => {
    const forVisitor = await openSse();
    const forMember = await openSse(member);
    await create("banner", { title: "public-banner" });
    await deliverEvents(stack);
    expect(await forVisitor.until("banner")).toEqual([bareSignal("banner")]);
    const [memberSignal] = await forMember.until("banner");
    expect(memberSignal?.["row"]).toMatchObject({ title: "public-banner" });
  });

  test("another tenant gets its own rows only", async () => {
    const stream = await openSse(otherTenant);
    await createTask("tenant-a-only");
    await create("task", { title: "tenant-b", secret: "b-secret" }, otherTenant);
    await deliverEvents(stack);
    const signals = await stream.until("task");
    expect(signals.map((signal) => signal["row"])).toEqual([
      expect.objectContaining({ title: "tenant-b", secret: "b-secret" }),
    ]);
    expect(stream.raw()).not.toContain("tenant-a-only");
    expect(stream.raw()).not.toContain(SECRET);
  });

  test("a bigint in the row does not end the stream", async () => {
    const stream = await openSse(member);
    taskList = { extraFields: { big: 12345678901234567890n } };
    await createTask("with-bigint");
    await deliverEvents(stack);
    const [signal] = await stream.until("task");
    expect(signal?.["row"]).toMatchObject({ big: "12345678901234567890" });
  });

  test("the row is loaded in a scope of its own, not in that of the writing request", async () => {
    const stream = await openSse(member);
    await createTask("scoped");
    const { signal } = new AbortController();
    const writer = {
      requestId: "writer-request",
      correlationId: "writer-request",
      ip: "203.0.113.7",
      patId: "writer-token",
      signal,
    };
    await requestContext.run(writer, () => deliverEvents(stack));
    await stream.until("task");
    expect(taskListScope?.entryHandler?.qn).toBe("live:query:task:list");
    expect(taskListScope?.requestId).not.toBe(writer.requestId);
    expect(taskListScope?.signal).not.toBe(signal);
    expect(taskListScope?.patId).toBeUndefined();
    expect(taskListScope?.agentToolCall).toBeUndefined();
    expect(taskListScope?.ip).toBeUndefined();
  });
});

describe("a signal without the row", () => {
  const title = "not-for-the-stream";

  test.each([
    ["a role limited to its own rows", "parcel", driver, { driverId: "someone" }],
    ["a list open to all, whose handler decides about rows", "memo", member, {}],
  ])("%s: not even the id", async (_who, entity, user, rest) => {
    const stream = await openSse(user);
    await create(entity, { ...rest, title });
    await create("banner", { title: "later" });
    await deliverEvents(stack);
    await stream.until("banner");
    expect(stream.dataOf(entity)).toEqual([bareSignal(entity)]);
    expect(stream.raw()).not.toContain(title);
    expect(listRuns.has(entity)).toBe(false);
  });

  test.each([
    ["a postQuery hook on the entity", "hooked", {}],
    ["a list the app wrapped itself", "wrapped", {}],
    ["a field readable through a claim", "claimed", { ownerId: "someone" }],
  ])("%s", async (_what, entity, rest) => {
    const stream = await openSse(member);
    const created = await create(entity, { ...rest, title });
    await create("banner", { title: "later" });
    await deliverEvents(stack);
    await stream.until("banner");
    expect(stream.dataOf(entity)).toEqual([signalOf(entity, created)]);
    expect(stream.raw()).not.toContain(title);
    expect(listRuns.has(entity)).toBe(false);
  });

  test.each([
    ["a failing list query", { fails: true }],
    ["a row above the size cap", { extraFields: { big: "x".repeat(SSE_ROW_MAX_BYTES) } }],
    [
      "a row above the cap in bytes, not in characters",
      { extraFields: { big: "日".repeat(SSE_ROW_MAX_BYTES / 2) } },
    ],
  ])("%s", async (_what, behaviour) => {
    const stream = await openSse(member);
    taskList = behaviour;
    const task = await createTask(title);
    await deliverEvents(stack);
    expect(await stream.until("task")).toEqual([signalOf("task", task)]);
    expect(stream.raw()).not.toContain(title);
    expect(listRuns.get("task")).toBe(1);
  });

  test("many changes at once: one signal naming the ids, no list query", async () => {
    const stream = await openSse(member);
    const ids: string[] = [];
    for (let index = 0; index <= SSE_ROW_MAX_IDS_PER_LOAD; index++) {
      ids.push((await createTask(title)).id);
    }
    await deliverEvents(stack);
    await create("banner", { title: "later" });
    await deliverEvents(stack);
    await stream.until("banner");
    const signals = stream.dataOf("task");
    expect(signals).toHaveLength(1);
    expect(signals[0]?.["ids"]).toEqual(ids);
    expect(signals[0]).not.toHaveProperty("row");
    expect(stream.raw()).not.toContain(title);
    expect(listRuns.has("task")).toBe(false);
  });
});

describe("who gets a signal", () => {
  test.each([
    ["a member learns which row changed", member, signalOf],
    ["a visitor only learns that something changed", undefined, bareSignal],
  ])("%s, and nothing of an entity without access", async (_who, user, expected) => {
    const stream = await openSse(user);
    await create("ledger", { title: "private-ledger" });
    const headline = await create("headline", { title: "admins-list-only" });
    await deliverEvents(stack);
    expect(await stream.until("headline")).toEqual([expected("headline", headline)]);
    expect(stream.frames().map((frame) => frame.event)).toEqual(["headline"]);
    expect(stream.raw()).not.toContain("private-ledger");
    expect(stream.raw()).not.toContain("admins-list-only");
  });

  test("an entity name with an uppercase run is announced under its kebab name", async () => {
    const stream = await openSse(admin);
    const url = "https://example.test";
    await stack.http.writeOk("urlchecks:write:check:create", { url }, admin);
    await deliverEvents(stack);
    const [signal] = await stream.until("ai-url-check");
    expect(signal?.["aggregateType"]).toBe("ai-url-check");
  });
});

describe("frames one connection receives per change", () => {
  const wrapped = entityOverHttp(stack, "live", "wrapped");
  async function signalsOf(write: () => Promise<unknown>) {
    await deliverEvents(stack);
    const stream = await openSse(member);
    await write();
    await deliverEvents(stack);
    await create("banner", { title: "later" });
    await deliverEvents(stack);
    await stream.until("banner");
    return stream.dataOf("wrapped");
  }

  test.each([
    ["one update", ["changed"]],
    ["three updates before one delivery", ["one", "two", "three"]],
  ])("%s of a row: one frame", async (_what, titles) => {
    const { id } = await wrapped.create({ title: "seed" });
    const signals = await signalsOf(async () => {
      for (const [index, title] of titles.entries()) {
        await wrapped.update({ id, version: index + 1 }, { title });
      }
    });
    expect(signals).toEqual([expect.objectContaining({ id, eventType: "wrapped.updated" })]);
  });

  test("500 rows created at once: three frames, 200 ids at most in each", async () => {
    const signals = await signalsOf(() =>
      stack.http.writeOk("live:write:wrapped:create-many", { count: 500 }, admin),
    );
    expect(signals.map((signal) => [signal["ids"]].flat().length)).toEqual([200, 200, 100]);
  });
});
