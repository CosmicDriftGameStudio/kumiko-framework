// ctx.dispatch.queryAsMember: a handler, hook or job reads with the rights of a stored member,
// and nothing it reaches that way can write.

import { beforeAll, describe, expect, test } from "bun:test";
import {
  asRawClient,
  deriveEntityTableMeta,
  entityTableFromRegistry,
  insertOne,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createTextField,
  defineEntityCreateHandler,
  defineEntityListHandler,
  defineFeature,
  from,
  type HandlerContext,
  HookPhases,
  type SessionUser,
  SYSTEM_ROLE,
} from "@cosmicdrift/kumiko-framework/engine";
import { seedRow, userOfNewTenant, waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import { unsafeCreateEntityTable } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { type Account, storedAccount, storedTenant } from "../../__tests__/account-stage.ts";
import { tenantLifecycleFeatures } from "../../__tests__/feature-bundles.ts";
import type { TenantLifecycleStatus } from "../../tenant/index.ts";
import { seedTenantMembership, updateTenantViaEventStore } from "../../tenant/testing.ts";
import { resetTenantLifecycleGateCacheForTests } from "../../tenant-lifecycle/lifecycle-gate.ts";
import { createUserFeature, USER_STATUS, UserQueries, userTable } from "../../user/index.ts";
import { updateUserViaEventStore } from "../../user/testing.ts";
import { authStackForSuite } from "./auth-stage.ts";

const text = { personal: false, reason: "test_fixture" } as const;
const OWN_ROWS = { Admin: "all", User: from("user:id", "ownerId") } as const;

const noteEntity = createEntity({
  name: "note",
  table: "qam_notes",
  fields: { ownerId: createTextField(text), body: createTextField({ ...text, required: true }) },
  access: { read: OWN_ROWS, write: OWN_ROWS },
});
const labelled = (name: string, table: string) =>
  createEntity({ name, table, fields: { label: createTextField({ ...text, required: true }) } });
const hookNoteA = labelled("hookNoteA", "qam_hook_note_a");
const hookNoteB = labelled("hookNoteB", "qam_hook_note_b");

// Unmanaged: on a table fed by events the write lock would refuse before the READ ONLY
// transaction under test is reached.
const guardEntity = createEntity({
  name: "guardNote",
  table: "store_qam_guard_notes",
  fields: { body: createTextField({ ...text, required: true }) },
  access: { read: { Admin: "all" }, write: { Admin: "all" } },
});
const guardTable = deriveEntityTableMeta(guardEntity, { source: "unmanaged" });
const TAMPER = "UPDATE store_qam_guard_notes SET body = 'tampered'";

const probe = (name: string) => `qam-probe:query:${name}`;
const systemProbe = (name: string) => `qam-system:query:${name}`;
const WHOAMI = probe("whoami");
const NOTE_LIST = probe("note:list");
const NOTE_CREATE = "qam-probe:write:note:create";

const claimsResolvedFor: string[] = [];
/** What the hooks and the job got for a user, "denied" when the call threw. */
const readsOutsideHandlers: { readonly userId: string; readonly result: unknown }[] = [];
const readsFor = (userId: string) =>
  readsOutsideHandlers.filter((read) => read.userId === userId).map(({ result }) => result);

const probeQuery = (
  name: string,
  run: (ctx: HandlerContext, user: SessionUser) => Promise<unknown>,
) => ({
  name,
  schema: z.object({}),
  access: { roles: ["Admin", "User"] },
  handler: async ({ user }: { user: SessionUser }, ctx: HandlerContext) => run(ctx, user),
});
const rawSqlProbe = (name: string, ...statements: string[]) => ({
  ...probeQuery(name, async (ctx) => {
    const raw = asRawClient(ctx.db.unsafeRawAllTenants());
    const results: unknown[] = [];
    for (const statement of statements) results.push(await raw.unsafe(statement));
    return { rows: results.at(-1) };
  }),
  escapeHatch: { reason: "test: raw write probe", grants: ["unsafeRaw"] as const },
});

const readSchema = z.object({ userIds: z.array(z.string()), target: z.string() });
type Read = { readonly payload: z.infer<typeof readSchema> };
async function readAsMembers({ payload }: Read, ctx: HandlerContext) {
  const results: unknown[] = [];
  for (const userId of payload.userIds) {
    results.push(await ctx.dispatch.queryAsMember(userId, payload.target, {}));
  }
  return results;
}
const reader = {
  name: "read-as-member",
  schema: readSchema,
  access: { roles: ["Admin"] },
};
const readingWrite = async (event: Read, ctx: HandlerContext) => ({
  isSuccess: true as const,
  data: await readAsMembers(event, ctx),
});
const mayReadAsMember = {
  reason: "test: reads as a stored member",
  grants: ["systemIdentity"] as const,
};

const probeFeature = defineFeature("qam-probe", (r) => {
  r.entity(noteEntity);
  r.entity(hookNoteA);
  r.entity(hookNoteB);
  const onlyAdmin = { access: { roles: ["Admin"] } };
  r.writeHandler(defineEntityCreateHandler("note", noteEntity, onlyAdmin));
  r.queryHandler(
    defineEntityListHandler("note", noteEntity, { access: { roles: ["Admin", "User"] } }),
  );
  r.authClaims(async ({ id }) => {
    claimsResolvedFor.push(id);
    return { marker: id };
  });

  r.queryHandler(
    probeQuery("whoami", async (_ctx, { id, roles, claims = null, sid = null, origin = null }) => ({
      id,
      roles,
      claims,
      sid,
      origin,
    })),
  );
  r.queryHandler(
    probeQuery("reads-search-and-redis", async ({ services }, { tenantId }) => ({
      hits: (await services.searchAdapter?.search(tenantId, "anything"))?.length,
      redisValue: await services.redis?.get("qam-probe:absent"),
    })),
  );

  r.queryHandler(probeQuery("write", (ctx) => ctx.dispatch.write(NOTE_CREATE, { body: "nope" })));
  const stream = () => ({ aggregateId: crypto.randomUUID(), aggregateType: "qam-probe" });
  const event = { type: "qam-probe:event:nope", payload: {} };
  r.queryHandler(
    probeQuery("append-event", async (ctx) =>
      ctx.events.unsafeAppend({ ...stream(), ...event, expectedVersion: 0 }),
    ),
  );
  r.queryHandler(
    probeQuery("fetch-for-writing", async (ctx) =>
      (await ctx.events.fetchForWriting(stream())).appendOne(event),
    ),
  );
  r.queryHandler(
    probeQuery("job-runner", async (ctx) => {
      const jobRunner = ctx.services.jobRunner as
        | { dispatch: (name: string, payload: Record<string, unknown>) => Promise<string> }
        | undefined;
      return jobRunner?.dispatch("qam-probe:job:noop", {});
    }),
  );
  r.queryHandler(
    probeQuery("search-remove", async ({ services }, { tenantId }) =>
      services.searchAdapter?.remove(tenantId, "note", crypto.randomUUID()),
    ),
  );
  r.queryHandler(
    probeQuery("redis-set", async ({ services }) => services.redis?.set("qam-probe:tampered", "1")),
  );
  r.queryHandler({
    ...probeQuery("query-as", (ctx, user) =>
      ctx.dispatch.queryAs({ ...user, origin: undefined }, WHOAMI, {}),
    ),
    escapeHatch: { reason: "test: query-as identity switch probe", grants: ["systemIdentity"] },
  });

  r.queryHandler(
    probeQuery("db-write", async (ctx, { tenantId }) =>
      ctx.db.updateMany(guardTable, { body: "tampered" }, { tenantId }),
    ),
  );
  r.queryHandler(probeQuery("nested-db-write", (ctx) => ctx.dispatch.query(probe("db-write"), {})));
  r.queryHandler(rawSqlProbe("raw-write", TAMPER));
  r.queryHandler(rawSqlProbe("read-write-reset", "SET TRANSACTION READ WRITE", TAMPER));
  // COMMIT ends the read-only scope, the statement after it would run in a writable one.
  r.queryHandler(rawSqlProbe("commit-then-write", "COMMIT", TAMPER));
  r.queryHandler(rawSqlProbe("select-for-update", "SELECT id FROM qam_notes FOR UPDATE"));
  r.queryHandler(rawSqlProbe("raw-select", "SELECT 1 AS one"));
  r.queryHandler(
    probeQuery("nested-raw-select", (ctx) => ctx.dispatch.query(probe("raw-select"), {})),
  );

  r.writeHandler({ ...reader, handler: readingWrite, escapeHatch: mayReadAsMember });
  r.writeHandler({ ...reader, name: "read-without-hatch", handler: readingWrite });
  r.queryHandler({ ...reader, handler: readAsMembers, escapeHatch: mayReadAsMember });
  r.writeHandler({
    ...reader,
    name: "read-then-write",
    handler: async (read: Read, ctx) => {
      await readAsMembers(read, ctx);
      return ctx.dispatch.write(NOTE_CREATE, { body: "after-read" });
    },
    escapeHatch: mayReadAsMember,
  });

  // A hook has a grant of its own, whatever the handler it runs in may do.
  const readInHook = async (result: { data: Record<string, unknown> }, ctx: unknown) => {
    const { dispatch } = ctx as HandlerContext; // @cast-boundary: hook ctx is AppContext at the type level, but the dispatcher hands it a real HandlerContext at runtime
    const userId = String(result.data["label"]);
    try {
      const member = await dispatch.queryAsMember(userId, WHOAMI, {});
      readsOutsideHandlers.push({ userId, result: member });
    } catch (error) {
      readsOutsideHandlers.push({ userId, result: "denied" });
      throw error;
    }
  };
  r.writeHandler({
    ...defineEntityCreateHandler("hook-note-a", hookNoteA, onlyAdmin),
    escapeHatch: { reason: "test: handler has its own grant", grants: ["systemIdentity"] },
  });
  r.hook({
    type: "postSave",
    target: "hook-note-a:create",
    handler: readInHook,
    phase: HookPhases.inTransaction,
  });
  r.writeHandler(defineEntityCreateHandler("hook-note-b", hookNoteB, onlyAdmin));
  r.hook({
    type: "postSave",
    target: "hook-note-b:create",
    handler: readInHook,
    phase: HookPhases.inTransaction,
    escapeHatch: { reason: "test: hook needs to read as a member", grants: ["systemIdentity"] },
  });

  const manual = { trigger: { manual: true }, retries: 0 } as const;
  r.job({ ...manual, name: "noop", handler: async () => {} });
  r.job({
    ...manual,
    name: "read-as-member",
    handler: async (payload, ctx) => {
      const userId = String(payload["userId"]);
      const result = await ctx.dispatch.queryAsMember(userId, WHOAMI, {});
      readsOutsideHandlers.push({ userId, result });
    },
  });
});

const REASON = "test: system-scope probe";
function systemDbOf({ systemDb }: HandlerContext) {
  if (!systemDb) throw new Error("expected ctx.systemDb on a systemScope() handler");
  return systemDb;
}

const systemFeature = defineFeature("qam-system", (r) => {
  r.systemScope();
  // The system scope grants the read, without an escape hatch.
  r.writeHandler({ ...reader, handler: readingWrite });
  r.queryHandler(
    probeQuery("user-rows", async (ctx, { id }) => {
      const db = systemDbOf(ctx).acknowledgeCrossTenant(REASON);
      return selectMany<{ id: string }>(db, userTable, { id });
    }),
  );
  r.queryHandler(
    probeQuery("raw", async (ctx) => {
      systemDbOf(ctx).unsafeRaw(REASON);
      return { ok: true };
    }),
  );
  r.queryHandler(
    probeQuery("outside-transaction", async (ctx) => {
      try {
        systemDbOf(ctx).outsideTransaction.acknowledgeCrossTenant(REASON);
        return "opened";
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
    }),
  );
  r.queryHandler(
    probeQuery("write", async (ctx) => {
      const db = systemDbOf(ctx).acknowledgeCrossTenant(REASON);
      return insertOne(db, guardTable, { tenantId: db.tenantId, body: "tampered" });
    }),
  );
});

const { stack, signIn, accountInNewTenant } = authStackForSuite({
  identity: [...tenantLifecycleFeatures(), createUserFeature()],
  features: [probeFeature, systemFeature],
  jobs: { consumerLane: "worker" },
});

beforeAll(() => unsafeCreateEntityTable(stack.db, guardEntity, "guardNote"));

const adminOf = ({ tenantId }: Pick<Account, "tenantId">): SessionUser => ({
  ...userOfNewTenant(["Admin"]),
  tenantId,
});
const colleague = ({ tenantId }: Account) => storedAccount(stack, { tenants: [tenantId] });

const READ_AS_MEMBER = "qam-probe:write:read-as-member";
const SYSTEM_READ_AS_MEMBER = "qam-system:write:read-as-member";
const readOf = ({ id }: Account, target: string) => ({ userIds: [id], target });
const DENIED = { code: "access_denied" };
const READ_ONLY = { ...DENIED, details: { reason: "member_resolution_read_only" } };

/** The two ways into the read: in a savepoint of the write, or on a connection from the pool. */
const callers = {
  "a write handler": {
    read: (member: Account, target: string) =>
      stack.http.writeOk<unknown[]>(READ_AS_MEMBER, readOf(member, target), adminOf(member)),
    fail: (member: Account, target: string) =>
      stack.http.writeErr(READ_AS_MEMBER, readOf(member, target), adminOf(member)),
  },
  "a query handler": {
    read: (member: Account, target: string) =>
      stack.http.queryOk<unknown[]>(
        probe("read-as-member"),
        readOf(member, target),
        adminOf(member),
      ),
    fail: (member: Account, target: string) =>
      stack.http.queryErr(probe("read-as-member"), readOf(member, target), adminOf(member)),
  },
};
const { read: readAs, fail: failAs } = callers["a write handler"];

const createNote = (owner: Account, body: string) =>
  stack.http.writeOk(NOTE_CREATE, { ownerId: owner.id, body }, adminOf(owner));
async function storedNotes({ tenantId }: Account) {
  const table = entityTableFromRegistry(stack.registry, "note", noteEntity);
  const rows = await selectMany<{ body: string }>(stack.db, table, { tenantId });
  return rows.map(({ body }) => body).sort();
}
/** A member with a row that every write probe tries to change. */
async function memberWithGuardedRow() {
  const member = await accountInNewTenant();
  await seedRow(stack.db, guardTable, { tenantId: member.tenantId, body: "untouched" });
  const guarded = async () => {
    const rows = await selectMany<{ body: string }>(stack.db, guardTable);
    return [...new Set(rows.map(({ body }) => body))];
  };
  return { member, guarded };
}

describe("the member that is read as", () => {
  test.each(Object.entries(callers))("sees only its own rows from %s", async (_title, { read }) => {
    const first = await accountInNewTenant();
    const second = await colleague(first);
    await createNote(first, "a-note-1");
    await createNote(first, "a-note-2");
    await createNote(second, "b-note-1");

    const ownersSeenBy = async (member: Account) => {
      const [list] = await read(member, NOTE_LIST);
      return z
        .object({ rows: z.array(z.object({ ownerId: z.string() })) })
        .parse(list)
        .rows.map(({ ownerId }) => ownerId);
    };
    expect(await ownersSeenBy(first)).toEqual([first.id, first.id]);
    expect(await ownersSeenBy(second)).toEqual([second.id]);
  });

  test("has the roles and claims of a login, but no session", async () => {
    const member = await accountInNewTenant();
    const { claims } = await signIn(member);
    expect(claims.claims).toBeDefined();
    expect(await readAs(member, WHOAMI)).toEqual([
      {
        id: member.id,
        roles: claims.roles,
        claims: claims.claims,
        sid: null,
        origin: "member-resolution",
      },
    ]);
  });

  test("never gets the system role", async () => {
    const member = await accountInNewTenant();
    await updateUserViaEventStore(stack.db, member.id, { roles: [SYSTEM_ROLE] });
    expect(await readAs(member, WHOAMI)).toMatchObject([{ roles: ["User"] }]);
  });

  test("is resolved once per run, every further one on its own", async () => {
    const first = await accountInNewTenant();
    const second = await colleague(first);
    const userIds = [first.id, first.id, second.id];
    await stack.http.writeOk(READ_AS_MEMBER, { userIds, target: WHOAMI }, adminOf(first));
    const resolved = claimsResolvedFor.filter((id) => userIds.includes(id));
    expect(resolved).toEqual([first.id, second.id]);
  });
});

describe("reading as somebody", () => {
  const blocked = async () => {
    const member = await accountInNewTenant();
    await updateUserViaEventStore(stack.db, member.id, { status: USER_STATUS.Restricted });
    return member;
  };
  const withoutUserRow = async () => {
    const member = { ...userOfNewTenant(["User"]), tenantId: await storedTenant(stack), email: "" };
    const { id: userId, tenantId, roles } = member;
    await seedTenantMembership(stack.db, { userId, tenantId, roles });
    return member;
  };
  const inTenant = async (status: TenantLifecycleStatus) => {
    const member = await accountInNewTenant();
    await updateTenantViaEventStore(stack.db, member.tenantId, { status });
    resetTenantLifecycleGateCacheForTests();
    return member;
  };
  // Over HTTP a tenant in teardown is answered with 410 before any handler runs.
  const failInDispatcher = async (member: Account, target: string) => {
    const read = readOf(member, target);
    const result = await stack.dispatcher.write(READ_AS_MEMBER, read, adminOf(member));
    return result.isSuccess ? undefined : result.error;
  };

  // Stricter than a login, which still works while the destruction can be cancelled.
  test.each([
    [
      "who is no member",
      async () => ({ ...(await accountInNewTenant()), tenantId: await storedTenant(stack) }),
      failAs,
    ],
    ["who is blocked", blocked, failAs],
    ["without a user row", withoutUserRow, failAs],
    ["in a tenant being destroyed", () => inTenant("destroying"), failInDispatcher],
    ["in a tenant about to be destroyed", () => inTenant("destroyRequested"), failInDispatcher],
  ])("%s is denied with the same answer", async (_title, arrange, fail) => {
    const { code, message, details } = { ...(await fail(await arrange(), WHOAMI)) };
    expect({ code, message, details }).toEqual({
      code: "access_denied",
      message: "not permitted to read as this member",
      details: { reason: "member_resolution_denied" },
    });
  });

  const switchDenied = { ...DENIED, details: { reason: "system_identity_switch_denied" } };

  test("needs an escape hatch in the handler", async () => {
    const member = await accountInNewTenant();
    const type = "qam-probe:write:read-without-hatch";
    const error = await stack.http.writeErr(type, readOf(member, WHOAMI), adminOf(member));
    expect(error).toMatchObject(switchDenied);
  });

  test("needs one in the hook, that of its handler does not count", async () => {
    const member = await accountInNewTenant();
    const type = "qam-probe:write:hook-note-a:create";
    const error = await stack.http.writeErr(type, { label: member.id }, adminOf(member));
    expect(error).toMatchObject(switchDenied);
    expect(readsFor(member.id)).toEqual(["denied"]);
  });

  test("works in a hook that has one, in a handler without", async () => {
    const member = await accountInNewTenant();
    const type = "qam-probe:write:hook-note-b:create";
    const created = await stack.http.writeOk<{ id: string }>(
      type,
      { label: member.id },
      adminOf(member),
    );
    expect(created.id).toBeDefined();
    expect(readsFor(member.id)).toMatchObject([{ id: member.id }]);
  });

  test("works in a job without one", async () => {
    const { id: userId, tenantId } = await accountInNewTenant();
    // Without a tenant id the job runs in the system tenant, where nobody is a member.
    await stack.jobRunner?.dispatch("qam-probe:job:read-as-member", { userId, tenantId });
    await waitFor(() => expect(readsFor(userId)).toHaveLength(1));
    expect(readsFor(userId)).toMatchObject([
      { id: userId, origin: "member-resolution", sid: null },
    ]);
  });

  test("works in a feature with system scope without one", async () => {
    const member = await accountInNewTenant();
    const read = readOf(member, WHOAMI);
    const result = await stack.http.writeOk(SYSTEM_READ_AS_MEMBER, read, adminOf(member));
    expect(result).toMatchObject([{ id: member.id }]);
  });
});

describe("a query reached as a member", () => {
  test.each([
    "write",
    "append-event",
    "fetch-for-writing",
    "job-runner",
    "search-remove",
    "redis-set",
    "query-as",
  ])("cannot %s", async (name) => {
    expect(await failAs(await accountInNewTenant(), probe(name))).toMatchObject(READ_ONLY);
  });

  test("can still search and read from redis", async () => {
    const result = await readAs(await accountInNewTenant(), probe("reads-search-and-redis"));
    expect(result).toEqual([{ hits: 0, redisValue: null }]);
  });

  test("cannot write even when its user is handed to the dispatcher", async () => {
    const { id, tenantId } = await accountInNewTenant();
    const user: SessionUser = { id, tenantId, roles: ["Admin"], origin: "member-resolution" };
    const result = await stack.dispatcher.write(NOTE_CREATE, { ownerId: id, body: "nope" }, user);
    expect(result).toMatchObject({ isSuccess: false, error: { details: READ_ONLY.details } });
  });

  // Its transaction is READ ONLY. The raw probes get no raw handle at all, not even to read.
  describe.each(Object.entries(callers))("from %s", (_title, { fail }) => {
    test.each([
      "db-write",
      "nested-db-write",
      "raw-write",
      "read-write-reset",
      "commit-then-write",
      "select-for-update",
      "raw-select",
      "nested-raw-select",
    ])("cannot do a %s in the database", async (name) => {
      const { member, guarded } = await memberWithGuardedRow();
      await createNote(member, "note-1");
      expect(await fail(member, probe(name))).toMatchObject(READ_ONLY);
      expect(await storedNotes(member)).toEqual(["note-1"]);
      expect(await guarded()).toEqual(["untouched"]);
    });
  });

  test("leaves the handler free to write afterwards", async () => {
    const member = await accountInNewTenant();
    await createNote(member, "existing-note");
    const type = "qam-probe:write:read-then-write";
    await stack.http.writeOk(type, readOf(member, NOTE_LIST), adminOf(member));
    expect(await storedNotes(member)).toEqual(["after-read", "existing-note"]);
  });
});

describe("the same query asked directly", () => {
  test("cannot write either, a query has no transaction", async () => {
    const { member, guarded } = await memberWithGuardedRow();
    const error = await stack.http.queryErr(probe("db-write"), {}, adminOf(member));
    expect(error.message).toContain("writes are not available without an open transaction");
    expect(await guarded()).toEqual(["untouched"]);
  });

  test("can select with raw SQL", async () => {
    const result = await stack.http.queryOk(probe("raw-select"), {}, userOfNewTenant(["Admin"]));
    expect(result).toEqual({ rows: [{ one: 1 }] });
  });
});

describe("a query with system scope reached as a member", () => {
  const noOutsideSource =
    "systemScope() outsideTransaction check failed: " +
    "no outside-transaction database source is configured for this dispatch.";
  const readInSystem = (member: Account, target: string) =>
    stack.http.writeOk<unknown[]>(SYSTEM_READ_AS_MEMBER, readOf(member, target), adminOf(member));

  test("reads user rows and its own user, but not outside the transaction", async () => {
    const member = await accountInNewTenant();
    const { id, email } = member;
    expect(await readInSystem(member, systemProbe("user-rows"))).toMatchObject([[{ id }]]);
    expect(await readInSystem(member, UserQueries.me)).toMatchObject([{ id, email }]);
    const outside = await readInSystem(member, systemProbe("outside-transaction"));
    expect(outside).toEqual([noOutsideSource]);
  });

  test.each(["raw", "write"])("cannot do a %s", async (name) => {
    const { member, guarded } = await memberWithGuardedRow();
    const read = readOf(member, systemProbe(name));
    const error = await stack.http.writeErr(SYSTEM_READ_AS_MEMBER, read, adminOf(member));
    expect(error).toMatchObject(READ_ONLY);
    expect(await guarded()).toEqual(["untouched"]);
  });
});
