// One feature through the whole stack: a write with everything that follows it (hooks, events,
// search, SSE), what stops it, and what a request gets back besides its data.

import { beforeEach, describe, expect, test } from "bun:test";
import {
  colleagueOf,
  emptyStackBeforeEachTest,
  expectErrorIncludes,
  setupTestStackForSuite,
  sharedUserEntity,
  storedEvents,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import { SEARCH_INDEXED_EVENT_TYPE } from "@cosmicdrift/kumiko-types/search-indexed-event-type";
import * as z from "zod";
import { entityStore, written } from "../db/__tests__/db-stage.ts";
import {
  defineFeature,
  type HandlerContext,
  type SaveContext,
  type SessionUser,
} from "../engine/index.ts";
import { UnprocessableError, writeFailure } from "../errors/index.ts";
import { TestUsers } from "../seeding/seed-users.ts";
import { deliverEvents, entityOverHttp } from "./framework-stage.ts";

const USER_CREATED = "users:event:user-created";
const postSaves: SaveContext[] = [];
const projected: unknown[] = [];

const access = { roles: ["Admin"] };
const newUser = z.object({ email: z.email() });
type NewUser = z.infer<typeof newUser>;

const feature = defineFeature("users", (r) => {
  r.crud(sharedUserEntity, {
    write: { access },
    read: { access: { openToAll: { reason: "test handler callable by any signed-in user" } } },
  });
  r.defineEvent("user.created", z.object({ id: z.uuid(), email: z.string() }), {
    piiFields: "none",
  });
  r.multiStreamProjection({
    name: "user-created-capture",
    apply: { [USER_CREATED]: async ({ payload }) => void projected.push(payload) },
  });

  /** Creates the user and appends one event per email to its stream. */
  async function createAndSignal(
    ctx: HandlerContext,
    user: SessionUser,
    { email }: NewUser,
    signalled: readonly string[],
  ) {
    const created = await users.executor.create({ email }, user, ctx.db);
    const { id } = await written(Promise.resolve(created));
    for (const signal of signalled) {
      await ctx.events.unsafeAppend({
        aggregateId: String(id),
        blindAppendReason: "test fixture appends an independent fact; ordering is not under test",
        aggregateType: "user",
        type: USER_CREATED,
        payload: { id, email: signal },
      });
    }
    return created;
  }
  r.writeHandler({
    name: "user:create-and-signal",
    schema: newUser,
    access,
    handler: ({ payload, user }, ctx) => createAndSignal(ctx, user, payload, [payload.email]),
  });
  r.writeHandler({
    name: "user:create-rollback",
    schema: newUser,
    access,
    handler: async ({ payload, user }, ctx) => {
      await createAndSignal(ctx, user, payload, [payload.email]);
      return writeFailure(new UnprocessableError("intentional_rollback"));
    },
  });
  // A throw takes another way out of the dispatcher than a returned failure.
  r.writeHandler({
    name: "user:create-throw",
    schema: newUser,
    access,
    handler: async ({ payload, user }, ctx) => {
      await createAndSignal(ctx, user, payload, [payload.email, `${payload.email}.secondary`]);
      throw new Error("unexpected_handler_failure");
    },
  });
  r.hook({
    type: "postSave",
    target: { allOf: "user" },
    handler: async (saved) => void postSaves.push(saved),
  });
  r.hook({
    type: "validation",
    target: "user:create",
    handler: ({ email }) =>
      email === "banned@evil.com" ? [{ field: "email", error: "banned_domain" }] : null,
  });
});

const { admin } = TestUsers;
const CREATE = "users:write:user:create";
const stack = setupTestStackForSuite(() => ({ features: [feature] }));
emptyStackBeforeEachTest(stack);
const users = entityStore(stack, sharedUserEntity);
const overHttp = entityOverHttp(stack, "users", "user");

beforeEach(() => {
  postSaves.length = 0;
  projected.length = 0;
});

/** The signals for browsers so far; several consumers send them, so their order is not fixed. */
const signals = () =>
  stack.events.sse.toSorted((left, right) => left.type.localeCompare(right.type));
const found = async (term: string) =>
  (await stack.search.search(admin.tenantId, term, { filterType: "user" })).map(
    ({ entityId }) => entityId,
  );
const emails = async (payload: Record<string, unknown> = {}) =>
  (await overHttp.list(admin, payload)).rows.map(({ email }) => email);

describe("a write and what follows it", () => {
  test("create, update and delete, each with its answer and its hook", async () => {
    const created = await stack.http.writeOk<{ id: string }>(
      CREATE,
      { email: "marc@test.de", firstName: "Before", lastName: "Keep" },
      admin,
    );
    const { id } = created;
    expect(created).toMatchObject({ isNew: true });
    expect(postSaves).toMatchObject([
      { kind: "save", id, isNew: true, data: { email: "marc@test.de" } },
    ]);
    expect(await overHttp.detail(id)).toMatchObject({ email: "marc@test.de", version: 1 });

    const update = { id, version: 1, changes: { firstName: "After" } };
    const updated = await stack.http.writeOk("users:write:user:update", update, admin);
    expect(updated["changes"]).toEqual({ firstName: "After" });
    expect(updated).toMatchObject({
      isNew: false,
      previous: { firstName: "Before", lastName: "Keep" },
      data: { firstName: "After" },
    });

    // The same version again: somebody else was faster.
    const stale = { ...update, changes: { firstName: "Stale" } };
    const error = await stack.http.writeErr("users:write:user:update", stale, admin);
    expect(error.code).toBe("version_conflict");
    expect(await overHttp.detail(id)).toMatchObject({ firstName: "After", version: 2 });

    expect(await overHttp.delete(id)).toBe(id);
    expect(await overHttp.detail(id)).toBeNull();
  });

  test("browsers get a signal without values, the search index the row", async () => {
    const row = await overHttp.create({ email: "indexed@test.de", firstName: "Findable" });
    await deliverEvents(stack);
    expect(signals()).toMatchObject([
      { type: SEARCH_INDEXED_EVENT_TYPE, data: { id: row.id, aggregateType: "user" } },
      { type: "user.created", data: { id: row.id, aggregateType: "user" } },
    ]);
    expect(await found("findable")).toEqual([row.id]);
    expect(await emails({ search: "findable" })).toEqual(["indexed@test.de"]);

    stack.events.reset();
    await overHttp.update(row, { firstName: "Renamed" });
    await deliverEvents(stack);
    const updated = signals().find(({ type }) => type === "user.updated");
    expect(updated?.data).toMatchObject({ id: row.id, aggregateType: "user", version: 2 });
    expect(updated?.data).not.toHaveProperty("payload");
    expect(JSON.stringify(stack.events.sse)).not.toContain("Renamed");
  });

  test("a list sorts by a field", async () => {
    await overHttp.create({ email: "sz@test.de", lastName: "Zebra" });
    await overHttp.create({ email: "sa@test.de", lastName: "Alpha" });
    expect(await emails({ sort: "lastName", sortDirection: "asc" })).toEqual([
      "sa@test.de",
      "sz@test.de",
    ]);
  });

  test("an event the handler appends commits with the row and arrives after it", async () => {
    const email = "emit-happy@test.de";
    const { id } = await stack.http.writeOk<{ id: string }>(
      "users:write:user:create-and-signal",
      { email },
      admin,
    );
    expect(await users.events({ type: USER_CREATED })).toMatchObject([
      { tenantId: admin.tenantId, aggregateId: id, version: 2, payload: { id, email } },
    ]);
    expect(postSaves).toMatchObject([{ kind: "save", id, isNew: true }]);
    // The hook ran with the write; everything else waits for the event dispatcher.
    expect(projected).toStrictEqual([]);

    await deliverEvents(stack);
    expect(projected).toEqual([{ id, email }]);
    // One signal for the row, named after its newest event, and one from the search index.
    expect(signals().map(({ type, data }) => [type, data["id"]])).toEqual([
      [SEARCH_INDEXED_EVENT_TYPE, id],
      [USER_CREATED, id],
    ]);
    expect(await found("emit-happy")).toEqual([id]);
  });

  test.each([
    {
      failure: "a returned failure",
      verb: "create-rollback",
      error: { code: "unprocessable", details: { reason: "intentional_rollback" } },
    },
    { failure: "a throw", verb: "create-throw", error: { code: "internal_error" } },
  ])("$failure takes back the row, every event and all that follows", async ({ verb, error }) => {
    const email = `emit-${verb}@test.de`;
    const response = await stack.http.write(`users:write:user:${verb}`, { email }, admin);
    expect(await response.json()).toMatchObject({ isSuccess: false, error });
    await deliverEvents(stack);
    expect({
      rows: await users.rows(),
      events: await storedEvents(stack.db, {}),
      postSaves,
      projected,
      signals: signals(),
      found: await found(verb),
    }).toEqual({ rows: [], events: [], postSaves: [], projected: [], signals: [], found: [] });
  });
});

describe("what stops a request", () => {
  test("no sign-in answers 401, for a write and for live updates", async () => {
    const write = { type: CREATE, payload: { email: "x@x.de" } };
    expect((await stack.http.raw("POST", "/api/write", write)).status).toBe(401);
    expect((await stack.http.raw("GET", "/api/sse")).status).toBe(401);
    expect(await users.rows()).toEqual([]);
  });

  test("a role without access and a validation hook refuse the write", async () => {
    const guest = colleagueOf(admin, ["Guest"]);
    const denied = await stack.http.writeErr(CREATE, { email: "guest@test.de" }, guest);
    expect(denied.code).toBe("access_denied");
    const banned = await stack.http.writeErr(CREATE, { email: "banned@evil.com" }, admin);
    expectErrorIncludes(banned, "banned_domain");
    expect(await users.rows()).toEqual([]);
  });

  test("another tenant does not find the row", async () => {
    const { id } = await overHttp.create({ email: "secret@test.de" });
    expect(await overHttp.detail(id, userOfNewTenant(["Admin"]))).toBeNull();
    expect(await overHttp.detail(id)).toMatchObject({ email: "secret@test.de" });
  });

  test("a refused query fails queryOk and comes back from queryErr", async () => {
    await expect(overHttp.detail("not-a-uuid")).rejects.toThrow(/validation_error/);
    const payload = { id: "not-a-uuid" };
    expect(await stack.http.queryErr("users:query:user:detail", payload, admin)).toMatchObject({
      code: "validation_error",
      httpStatus: 400,
    });
  });
});

describe("what comes with an answer", () => {
  test("a repeated requestId gets the first answer, another one a new row", async () => {
    const create = (email: string, requestId: string) =>
      stack.http.writeOk<{ id: string }>(CREATE, { email }, admin, requestId);
    const first = await create("idem@test.de", "idem-1");
    expect((await create("idem@test.de", "idem-1")).id).toBe(first.id);
    expect(await users.rows()).toHaveLength(1);
    expect((await create("idem-b@test.de", "idem-2")).id).not.toBe(first.id);
    expect(await users.rows()).toHaveLength(2);
  });

  test("X-Request-ID: made up when missing, repeated when sent, also in an error", async () => {
    const post = (user: SessionUser, headers: Record<string, string>) =>
      stack.http.writeWithHeaders(CREATE, { email: "reqid@test.de" }, user, headers);
    const made = await post(admin, {});
    expect(made.status).toBe(200);
    expect(made.headers.get("X-Request-ID")).toMatch(/./);

    const sent = await post(admin, { "X-Request-ID": "client-req-42" });
    expect(sent.headers.get("X-Request-ID")).toBe("client-req-42");

    const guest = colleagueOf(admin, ["Guest"]);
    const refused = await post(guest, { "X-Request-ID": "err-req-99" });
    expect(await refused.json()).toMatchObject({
      isSuccess: false,
      error: { requestId: "err-req-99" },
    });
  });

  test("live updates are an event stream, and /health answers without sign-in", async () => {
    const headers = { Authorization: `Bearer ${await stack.jwt.sign(admin)}` };
    const live = await stack.http.raw("GET", "/api/sse", undefined, headers);
    expect(live.status).toBe(200);
    expect(live.headers.get("content-type")).toContain("text/event-stream");
    await live.body?.cancel();
    const health = await stack.http.raw("GET", "/health");
    expect(await health.json()).toEqual({ status: "ok" });
  });
});
