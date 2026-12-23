import { beforeEach, describe, expect, test } from "bun:test";
import {
  expectErrorIncludes,
  setupTestStackForSuite,
  sharedUserEntity,
  sharedUserTable,
} from "@cosmicdrift/kumiko-testing/helpers";
import { SEARCH_INDEXED_EVENT_TYPE } from "@cosmicdrift/kumiko-types/search-indexed-event-type";
import * as z from "zod";
import { createEventStoreExecutor } from "../db/event-store-executor.ts";
import { selectMany } from "../db/query.ts";
import {
  defineFeature,
  type EntityId,
  type HandlerContext,
  type SaveContext,
  type SessionUser,
} from "../engine/index.ts";
import { UnprocessableError, writeFailure } from "../errors/index.ts";
import { eventsTable } from "../event-store/index.ts";
import { createTestUser, TestUsers } from "../seeding/seed-users.ts";

// --- Entities ---

const userEntity = sharedUserEntity;
const userTable = sharedUserTable;

// --- Feature-level hook log (not a system hook, tracked separately) ---

const featurePostSaveLog: SaveContext[] = [];

// --- Feature definition ---

function userExecutor({ services }: { services: { searchAdapter?: unknown } }) {
  return createEventStoreExecutor(userTable, userEntity, {
    entityName: "user",
    ...(services.searchAdapter
      ? { searchAdapter: services.searchAdapter as import("../search/index.ts").SearchAdapter }
      : {}),
  });
}

// Single source of truth for the user-created domain-event name + payload.
// ctx.events.append writes this onto the user aggregate's own stream. The MSP
// below picks it up via the event-dispatcher after commit.
let USER_CREATED_EVENT: string;

// Declared at module level so tests can reset + assert against the MSP capture across describes.
const domainEventSubscriberCalls: Array<{ type: string; payload: unknown }> = [];

async function emitUserCreated(
  ctx: Pick<HandlerContext, "events">,
  id: EntityId,
  email: string,
): Promise<void> {
  await ctx.events.unsafeAppend({
    aggregateId: String(id),
    blindAppendReason: "test fixture appends an independent fact; ordering is not under test",
    aggregateType: "user",
    type: USER_CREATED_EVENT,
    payload: { id, email },
  });
}

const createSchema = z.object({
  email: z.email(),
  firstName: z.string().optional(),
  lastName: z.string().optional(),
});
const emailOnly = z.object({ email: z.email() });
const byId = z.object({ id: z.uuid() });
const adminOnly = { roles: ["Admin"] } as const;
const anyUser = { openToAll: { reason: "test handler callable by any signed-in test user" } };

const userFeature = defineFeature("users", (r) => {
  const user = r.entity(userEntity);

  const userCreated = r.defineEvent("user.created", z.object({ id: z.any(), email: z.string() }), {
    piiFields: "none",
  });
  USER_CREATED_EVENT = userCreated.name;

  r.multiStreamProjection({
    name: "user-created-capture",
    apply: {
      [userCreated.name]: async (event) => {
        domainEventSubscriberCalls.push({ type: event.type, payload: event.payload });
      },
    },
  });

  const createHandler = r.writeHandler({
    name: "user:create",
    schema: createSchema,
    handler: async (event, ctx) => userExecutor(ctx).create(event.payload, event.user, ctx.db),
    access: adminOnly,
  });

  // Separate from `user:create` so the CRUD-only tests don't bump the stream version past what
  // the client sees in the response.
  r.writeHandler({
    name: "user:create-and-signal",
    schema: createSchema,
    handler: async (event, ctx) => {
      const result = await userExecutor(ctx).create(event.payload, event.user, ctx.db);
      if (result.isSuccess) {
        await emitUserCreated(ctx, result.data.id, event.payload.email);
      }
      return result;
    },
    access: adminOnly,
  });

  // Controlled failure: writes the row and appends a domain event, then returns isSuccess:false.
  r.writeHandler({
    name: "user:create-rollback",
    schema: emailOnly,
    handler: async (event, ctx) => {
      const created = await userExecutor(ctx).create(event.payload, event.user, ctx.db);
      if (created.isSuccess) {
        await emitUserCreated(ctx, created.data.id, event.payload.email);
      }
      return writeFailure(new UnprocessableError("intentional_rollback"));
    },
    access: adminOnly,
  });

  // Uncaught throw after TWO appends: a different dispatcher branch than isSuccess:false.
  r.writeHandler({
    name: "user:create-throw",
    schema: emailOnly,
    handler: async (event, ctx) => {
      const created = await userExecutor(ctx).create(event.payload, event.user, ctx.db);
      if (!created.isSuccess) return created;
      await emitUserCreated(ctx, created.data.id, event.payload.email);
      await emitUserCreated(ctx, created.data.id, `${event.payload.email}.secondary`);
      throw new Error("unexpected_handler_failure");
    },
    access: adminOnly,
  });

  r.writeHandler({
    name: "user:update",
    schema: z.object({
      id: z.uuid(),
      version: z.number().optional(),
      changes: z.record(z.string(), z.unknown()),
    }),
    handler: async (event, ctx) => userExecutor(ctx).update(event.payload, event.user, ctx.db),
    access: adminOnly,
  });

  r.writeHandler({
    name: "user:delete",
    schema: byId,
    handler: async (event, ctx) => userExecutor(ctx).delete(event.payload, event.user, ctx.db),
    access: adminOnly,
  });

  r.queryHandler({
    name: "user:list",
    schema: z.object({
      search: z.string().optional(),
      limit: z.number().optional(),
      sort: z.string().optional(),
      sortDirection: z.enum(["asc", "desc"]).optional(),
    }),
    handler: async (query, ctx) => userExecutor(ctx).list(query.payload, query.user, ctx.db),
    access: anyUser,
  });

  r.queryHandler({
    name: "user:detail",
    schema: byId,
    handler: async (query, ctx) => userExecutor(ctx).detail(query.payload, query.user, ctx.db),
    access: anyUser,
  });

  r.hook({
    type: "postSave",
    target: { allOf: user },
    handler: async (result) => {
      featurePostSaveLog.push(result);
    },
  });

  r.hook({
    type: "validation",
    target: createHandler,
    handler: (data) => {
      if (data["email"] === "banned@evil.com") return [{ field: "email", error: "banned_domain" }];
      return null;
    },
  });
});

// --- Stack + Users ---

const adminUser = TestUsers.admin;
const guestUser = createTestUser({ id: 2, roles: ["Guest"] });
const otherTenantAdmin = createTestUser({
  id: 3,
  tenantId: "00000000-0000-4000-8000-000000000002",
});

const stack = setupTestStackForSuite(() => ({ features: [userFeature] }));

beforeEach(async () => {
  // Drain FIRST, then reset: otherwise the dispatcher replays earlier tests' events.
  await stack.eventDispatcher?.runOnce();
  stack.events.reset();
  featurePostSaveLog.length = 0;
  domainEventSubscriberCalls.length = 0;
});

const createUser = (payload: z.input<typeof createSchema>, requestId?: string) =>
  stack.http.writeOk("users:write:user:create", payload, adminUser, requestId);
const updateUser = (id: unknown, changes: Record<string, unknown>) => ({
  id,
  version: 1,
  changes,
});
const userDetail = (id: unknown, user: SessionUser = adminUser) =>
  stack.http.queryOk<Record<string, unknown> | null>("users:query:user:detail", { id }, user);
const listUsers = (payload: Record<string, unknown>) =>
  stack.http.queryOk<{ rows: Record<string, unknown>[] }>(
    "users:query:user:list",
    payload,
    adminUser,
  );
const drain = async () => stack.eventDispatcher?.runOnce();

async function postCreate(email: string, user: SessionUser, requestId?: string) {
  const token = await stack.jwt.sign(user);
  return stack.app.request("/api/write", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(requestId ? { "X-Request-ID": requestId } : {}),
    },
    body: JSON.stringify({ type: "users:write:user:create", payload: { email } }),
  });
}

describe("full stack: CRUD", () => {
  test("create and read back", async () => {
    const data = await createUser({ email: "marc@test.de", firstName: "Marc", lastName: "Test" });
    expect(data["isNew"]).toBe(true);

    expect(await userDetail(data["id"])).toMatchObject({ email: "marc@test.de", version: 1 });
  });

  test("soft delete removes from queries", async () => {
    const created = await createUser({ email: "del@test.de" });

    const del = await stack.http.writeOk(
      "users:write:user:delete",
      { id: created["id"] },
      adminUser,
    );
    expect(del).toBeDefined();

    expect(await userDetail(created["id"])).toBeNull();
  });
});

describe("full stack: SaveContext changes + previous", () => {
  test("update returns exact changes and previous state", async () => {
    const created = await createUser({
      email: "ctx@test.de",
      firstName: "Before",
      lastName: "Keep",
    });

    const updated = await stack.http.writeOk<{
      isNew: boolean;
      changes: { firstName: string };
      previous: { firstName: string; lastName: string };
      data: { firstName: string };
    }>("users:write:user:update", updateUser(created["id"], { firstName: "After" }), adminUser);

    expect(updated.changes).toEqual({ firstName: "After" });
    expect(updated).toMatchObject({
      isNew: false,
      previous: { firstName: "Before", lastName: "Keep" },
      data: { firstName: "After" },
    });
  });
});

describe("full stack: optimistic locking", () => {
  test("stale version returns version_conflict", async () => {
    const created = await createUser({ email: "lock@test.de" });
    const v2 = updateUser(created["id"], { firstName: "V2" });
    await stack.http.writeOk("users:write:user:update", v2, adminUser);

    const stale = updateUser(created["id"], { firstName: "Stale" });
    const error = await stack.http.writeErr("users:write:user:update", stale, adminUser);

    expect(error.code).toBe("version_conflict");
  });
});

describe("full stack: lifecycle pipeline — system hooks fire", () => {
  test("feature postSave hook receives SaveContext", async () => {
    await createUser({ email: "hook@test.de", firstName: "Hooked" });

    expect(featurePostSaveLog).toMatchObject([{ data: { email: "hook@test.de" }, isNew: true }]);
  });

  test("SSE broadcast fires on create (via async event-dispatcher)", async () => {
    await createUser({ email: "sse@test.de" });
    // SSE is an async dispatcher subscriber: drain deterministically instead of sleeping.
    await drain();

    // Two consumers push to the broker and their order is not fixed: the entity signal and the
    // signal of the search index that took the write in.
    const signals = stack.events.sse.toSorted((x, y) => x.type.localeCompare(y.type));
    expect(signals.map((signal) => signal.type)).toEqual(["search.indexed", "user.created"]);
    const [indexed, created] = signals;
    expect(created?.data["id"]).toBeDefined();
    expect(indexed?.data["id"]).toBe(created?.data["id"]);
    expect(indexed?.data["aggregateType"]).toBe("user");
  });

  test("SSE broadcast fires on update (via async event-dispatcher)", async () => {
    const created = await createUser({ email: "sse-upd@test.de" });
    // Drain the create event first, then reset + update.
    await drain();
    stack.events.reset();

    const change = updateUser(created["id"], { firstName: "SSE" });
    await stack.http.writeOk("users:write:user:update", change, adminUser);
    await drain();

    const updateEvent = stack.events.sse.find((e) => e.type === "user.updated");
    expect(updateEvent).toBeDefined();
    // Signal only: no field values (payload) travel through the broker.
    expect(updateEvent?.data).not.toHaveProperty("payload");
    expect(updateEvent?.data).toMatchObject({
      id: created["id"],
      aggregateType: "user",
      version: 2,
    });
  });

  test("search index updated via async event-dispatcher after create", async () => {
    await createUser({ email: "indexed@test.de", firstName: "Indexed" });
    await drain();

    const results = await stack.search.search("00000000-0000-4000-8000-000000000001", "indexed", {
      filterType: "user",
    });
    expect(results.some((r) => r.entityType === "user")).toBe(true);
  });
});

describe("full stack: auth + access + validation", () => {
  test("unauthenticated → 401", async () => {
    const res = await stack.app.request("/api/write", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "users:write:user:create", payload: { email: "x@x.de" } }),
    });
    expect(res.status).toBe(401);
  });

  test("guest → access denied", async () => {
    const payload = { email: "guest@test.de" };
    const error = await stack.http.writeErr("users:write:user:create", payload, guestUser);
    expect(error.code).toBe("access_denied");
  });

  test("other tenant cannot see data", async () => {
    const created = await createUser({ email: "secret@test.de" });

    expect(await userDetail(created["id"], otherTenantAdmin)).toBeNull();
  });

  test("validation hook rejects banned domain", async () => {
    const payload = { email: "banned@evil.com" };
    const error = await stack.http.writeErr("users:write:user:create", payload, adminUser);
    expectErrorIncludes(error, "banned_domain");
  });

  test("queryOk throws on a query error response instead of returning undefined", async () => {
    await expect(userDetail("not-a-uuid")).rejects.toThrow(/validation_error/);
  });

  test("queryErr asserts + returns the structured error for a failing query", async () => {
    const error = await stack.http.queryErr(
      "users:query:user:detail",
      { id: "not-a-uuid" },
      adminUser,
    );
    expect(error.code).toBe("validation_error");
    expect(error.httpStatus).toBe(400);
  });
});

describe("full stack: search + sort", () => {
  test("search finds via SearchAdapter", async () => {
    await createUser({ email: "findable@test.de", firstName: "Findable" });
    // Search indexing is async: drain before querying.
    await drain();

    const res = await listUsers({ search: "findable" });
    expect(res.rows.some((r) => r["email"] === "findable@test.de")).toBe(true);
  });

  test("sort by lastName ASC", async () => {
    await createUser({ email: "sz@test.de", lastName: "Zebra" });
    await createUser({ email: "sa@test.de", lastName: "Alpha" });

    const res = await listUsers({ sort: "lastName", sortDirection: "asc" });

    const names = res.rows.map((r) => r["lastName"]).filter(Boolean);
    expect(names).toEqual([...names].sort());
  });
});

describe("full stack: SSE route", () => {
  test("requires auth", async () => {
    expect((await stack.app.request("/api/sse")).status).toBe(401);
  });

  test("returns event stream", async () => {
    const token = await stack.jwt.sign(adminUser);
    const res = await stack.app.request("/api/sse", {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
  });
});

describe("full stack: idempotency", () => {
  test("duplicate requestId returns cached result, no double insert", async () => {
    const first = await createUser({ email: "idem@test.de" }, "idem-fullstack-001");
    // Same requestId: the cached result comes back, no second user is created.
    const second = await createUser({ email: "idem@test.de" }, "idem-fullstack-001");
    expect(second["id"]).toBe(first["id"]);
  });

  test("different requestIds create separate records", async () => {
    const first = await createUser({ email: "idem-a@test.de" }, "idem-a");
    const second = await createUser({ email: "idem-b@test.de" }, "idem-b");
    expect(first["id"]).not.toBe(second["id"]);
  });
});

describe("full stack: request context", () => {
  test("response contains X-Request-ID header", async () => {
    const res = await postCreate("reqid@test.de", adminUser);
    expect(res.status).toBe(200);
    expect(res.headers.get("X-Request-ID")).toBeDefined();
    expect(res.headers.get("X-Request-ID")?.length).toBeGreaterThan(0);
  });

  test("echoes back client-provided X-Request-ID", async () => {
    const res = await postCreate("echoid@test.de", adminUser, "client-req-42");
    expect(res.headers.get("X-Request-ID")).toBe("client-req-42");
  });

  test("error responses include requestId", async () => {
    const res = await postCreate("denied@test.de", guestUser, "err-req-99");
    const body = (await res.json()) as { isSuccess: boolean; error: { requestId?: string } };
    expect(body.isSuccess).toBe(false);
    expect(body.error.requestId).toBe("err-req-99");
  });
});

describe("full stack: health", () => {
  test("GET /health", async () => {
    expect(await (await stack.app.request("/health")).json()).toEqual({ status: "ok" });
  });
});

// The appended event lands on the user aggregate's own stream and reaches MSP consumers after
// commit: user row, event, postSave, SSE and search commit or roll back together.
describe("full stack: ctx.events.append via event-dispatcher", () => {
  // The events table is shared across tests, so filter by type AND payload.email.
  async function domainEventsForEmail(email: string) {
    const rows = await selectMany(stack.db, eventsTable, {
      aggregateType: "user",
      type: USER_CREATED_EVENT,
    });
    return rows.filter((r) => (r["payload"] as { email?: string }).email === email);
  }

  test("commit path: row, event, postSave, SSE, search, subscriber are consistent", async () => {
    const data = await stack.http.writeOk(
      "users:write:user:create-and-signal",
      { email: "emit-happy@test.de", firstName: "Happy", lastName: "Path" },
      adminUser,
    );
    expect(data["isNew"]).toBe(true);
    const userId = data["id"] as string;

    // Domain event committed on the SAME aggregate stream as the CRUD event.
    const domainRows = await domainEventsForEmail("emit-happy@test.de");
    expect(domainRows).toHaveLength(1);
    expect(domainRows[0]).toMatchObject({
      tenantId: adminUser.tenantId,
      type: USER_CREATED_EVENT,
      aggregateType: "user",
      aggregateId: userId,
    });
    expect(domainRows[0]?.["payload"]).toMatchObject({ id: userId, email: "emit-happy@test.de" });

    // Feature postSave ran inline; subscriber and system consumers wait for the dispatcher.
    expect(featurePostSaveLog).toMatchObject([{ kind: "save", id: userId, isNew: true }]);
    expect(domainEventSubscriberCalls).toHaveLength(0);
    await drain();

    // One signal for the row, named after its newest event, and one once the search index holds
    // it; consumers run concurrently, so the two frames have no fixed order.
    const userFrames = stack.events.sse.filter((e) => e.data["id"] === userId);
    expect(userFrames.map((frame) => frame.type).sort()).toEqual(
      [USER_CREATED_EVENT, SEARCH_INDEXED_EVENT_TYPE].sort(),
    );
    const searchHits = await stack.search.search(adminUser.tenantId, "emit-happy");
    expect(searchHits.map((h) => h.entityId)).toContain(userId);

    expect(domainEventSubscriberCalls).toMatchObject([
      { type: USER_CREATED_EVENT, payload: { id: userId, email: "emit-happy@test.de" } },
    ]);
  });

  // An uncaught Error is auto-wrapped to InternalError.
  test.each<[string, string, string, object]>([
    [
      "handler returns isSuccess:false after append+insert",
      "users:write:user:create-rollback",
      "emit-rollback",
      { code: "unprocessable", details: { reason: "intentional_rollback" } },
    ],
    [
      "uncaught throw after two appends",
      "users:write:user:create-throw",
      "emit-throw",
      { code: "internal_error" },
    ],
  ])(
    "rollback path: %s → no user, no event, no side-effects",
    async (_name, type, local, error) => {
      const email = `${local}@test.de`;
      const res = await stack.http.write(type, { email }, adminUser);
      expect(await res.json()).toMatchObject({ isSuccess: false, error });

      const users = await listUsers({ search: local });
      expect(users.rows.some((u) => u["email"] === email)).toBe(false);

      // Every append of the handler rolled back with the transaction.
      expect(await domainEventsForEmail(email)).toHaveLength(0);
      expect(await domainEventsForEmail(`${email}.secondary`)).toHaveLength(0);

      expect(featurePostSaveLog).toHaveLength(0);
      await drain();
      expect(await stack.search.search(adminUser.tenantId, local)).toHaveLength(0);
      expect(domainEventSubscriberCalls).toHaveLength(0);
    },
  );
});
