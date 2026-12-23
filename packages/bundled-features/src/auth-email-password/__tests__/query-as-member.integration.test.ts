// ctx.dispatch.queryAsMember in Handler-, Hook- and Job-Context. Real HTTP + a real
// BullMQ worker via setupTestStack — never createTestDispatcher.

import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import type { SchemaTable } from "@cosmicdrift/kumiko-framework/db";
import {
  asRawClient,
  deriveEntityTableMeta,
  entityTableFromRegistry,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import type {
  EntityId,
  HandlerContext,
  SessionUser,
  TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  createEntity,
  createTextField,
  defineEntityCreateHandler,
  defineEntityListHandler,
  defineFeature,
  from,
  HookPhases,
  SYSTEM_ROLE,
} from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createTestEnvelopeCipher,
  resetTestTables,
  seedRow,
  setupTestStackForSuite,
  waitFor,
} from "@cosmicdrift/kumiko-testing/helpers";
import { unsafeCreateEntityTable } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { tenantLifecycleFeatures } from "../../__tests__/feature-bundles.ts";
import { tenantComplianceProfileTable } from "../../compliance-profiles/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { hashPassword } from "../../shared/index.ts";
import {
  TenantHandlers,
  type TenantLifecycleStatus,
  tenantMembershipsTable,
} from "../../tenant/index.ts";
import { tenantTable } from "../../tenant/schema/tenant.ts";
import { seedTenantMembership, updateTenantViaEventStore } from "../../tenant/testing.ts";
import { resetTenantLifecycleGateCacheForTests } from "../../tenant-lifecycle/lifecycle-gate.ts";
import { createUserFeature, USER_STATUS, UserHandlers, userTable } from "../../user/index.ts";
import { updateUserViaEventStore } from "../../user/testing.ts";
import { createAuthEmailPasswordFeature } from "../feature.ts";
import { AuthHandlers } from "../web/constants.ts";

// ── Test fixture: an owner-scoped entity + probe handlers/hooks/job ────────

const noteEntity = createEntity({
  name: "note",
  table: "qam_notes",
  fields: {
    ownerId: createTextField({ personal: false, reason: "test_fixture" }),
    body: createTextField({ personal: false, reason: "test_fixture", required: true }),
  },
  access: {
    read: { Admin: "all", User: from("user:id", "ownerId") },
    write: { Admin: "all", User: from("user:id", "ownerId") },
  },
});

// Unmanaged store: the runtime ES-write lock would deny a direct write on the
// event-fed note table before the DB-level READ ONLY guard under test is reached.
const guardNoteEntity = createEntity({
  name: "guardNote",
  table: "store_qam_guard_notes",
  fields: {
    body: createTextField({ personal: false, reason: "test_fixture", required: true }),
  },
  access: { read: { Admin: "all" }, write: { Admin: "all" } },
});
const guardNoteTable = deriveEntityTableMeta(guardNoteEntity, {
  source: "unmanaged",
});

// Needs stack.registry — assigned in beforeAll.
let noteTable: SchemaTable;

const hookNoteAEntity = createEntity({
  name: "hookNoteA",
  table: "qam_hook_note_a",
  fields: { label: createTextField({ personal: false, reason: "test_fixture", required: true }) },
});
const hookNoteBEntity = createEntity({
  name: "hookNoteB",
  table: "qam_hook_note_b",
  fields: { label: createTextField({ personal: false, reason: "test_fixture", required: true }) },
});

function errorReason(details: unknown): string | undefined {
  if (!details || typeof details !== "object" || !("reason" in details)) return undefined;
  return typeof details.reason === "string" ? details.reason : undefined;
}

const authClaimsCalls: string[] = [];
// Shared slot is safe: tests within this file run serially (bun:test default).
let hookTargetUserId = "";
const hookNoHatchOutcomes: Array<{ readonly threw: boolean }> = [];
const hookWithHatchResults: unknown[] = [];
const jobQueryAsMemberResults: unknown[] = [];

const WHOAMI_QN = "queryasmemberprobe:query:whoami";
const NOTE_LIST_QN = "queryasmemberprobe:query:note:list";
const TRIES_WRITE_QN = "queryasmemberprobe:query:tries-write";
const TRIES_APPEND_EVENT_QN = "queryasmemberprobe:query:tries-append-event";
const TRIES_FETCH_FOR_WRITING_QN = "queryasmemberprobe:query:tries-fetch-for-writing";
const TRIES_JOB_RUNNER_QN = "queryasmemberprobe:query:tries-job-runner";
const PROBE_ENTITY_ID = crypto.randomUUID() as EntityId;
const TRIES_SEARCH_REMOVE_QN = "queryasmemberprobe:query:tries-search-remove";
const TRIES_REDIS_WRITE_QN = "queryasmemberprobe:query:tries-redis-write";
const READS_SEARCH_REDIS_CACHE_QN = "queryasmemberprobe:query:reads-search-redis-cache";
const TRIES_DB_WRITE_QN = "queryasmemberprobe:query:tries-db-write";
const TRIES_UNSAFE_RAW_WRITE_QN = "queryasmemberprobe:query:tries-unsafe-raw-write";
const TRIES_READ_WRITE_RESET_QN = "queryasmemberprobe:query:tries-read-write-reset";
const NESTED_DB_WRITE_QN = "queryasmemberprobe:query:nested-db-write";
const TRIES_SELECT_FOR_UPDATE_QN = "queryasmemberprobe:query:tries-select-for-update";
const TRIES_COMMIT_THEN_WRITE_QN = "queryasmemberprobe:query:tries-commit-then-write";
const TRIES_RAW_SELECT_QN = "queryasmemberprobe:query:tries-raw-select";
const NESTED_RAW_SELECT_QN = "queryasmemberprobe:query:nested-raw-select";
const TRIES_QUERY_AS_QN = "queryasmemberprobe:query:tries-query-as";
const READ_AS_MEMBER_QUERY_QN = "queryasmemberprobe:query:read-as-member-query";
const SYSTEM_SCOPE_READ_AS_MEMBER_QN = "queryasmembersystemscope:write:read-as-member";

const PROBE = { schema: z.object({}), access: { roles: ["Admin", "User"] } };

const probeFeature = defineFeature("queryasmemberprobe", (r) => {
  r.entity(noteEntity);
  r.entity(hookNoteAEntity);
  r.entity(hookNoteBEntity);

  r.writeHandler(defineEntityCreateHandler("note", noteEntity, { access: { roles: ["Admin"] } }));
  r.queryHandler(
    defineEntityListHandler("note", noteEntity, { access: { roles: ["Admin", "User"] } }),
  );

  r.queryHandler({
    name: "whoami",
    ...PROBE,
    handler: async (query) => ({
      id: query.user.id,
      roles: query.user.roles,
      claims: query.user.claims ?? null,
      sid: query.user.sid ?? null,
      origin: query.user.origin ?? null,
    }),
  });

  // Target for the read-only-enforcement tests: a query handler reached via
  // ctx.dispatch.queryAsMember that tries to write.
  r.queryHandler({
    name: "tries-write",
    ...PROBE,
    handler: async (_query, ctx) =>
      ctx.dispatch.write("queryasmemberprobe:write:note:create", { body: "nope" }),
  });
  r.queryHandler({
    name: "tries-append-event",
    ...PROBE,
    handler: async (_query, ctx) => {
      await ctx.events.unsafeAppend({
        aggregateId: crypto.randomUUID(),
        expectedVersion: 0,
        aggregateType: "qam-probe",
        type: "queryasmemberprobe:event:nope",
        payload: {},
      });
      return { ok: true };
    },
  });
  r.queryHandler({
    name: "tries-fetch-for-writing",
    ...PROBE,
    handler: async (_query, ctx) => {
      const handle = await ctx.events.fetchForWriting({
        aggregateId: crypto.randomUUID(),
        aggregateType: "qam-probe",
      });
      await handle.appendOne({ type: "queryasmemberprobe:event:nope", payload: {} });
      return { ok: true };
    },
  });
  r.queryHandler({
    name: "tries-job-runner",
    ...PROBE,
    handler: async (_query, ctx) => {
      const jobRunner = ctx.services.jobRunner as
        | { dispatch: (name: string, payload: Record<string, unknown>) => Promise<string> }
        | undefined;
      if (!jobRunner) return { ran: false };
      await jobRunner.dispatch("queryasmemberprobe:job:noop", {});
      return { ran: true };
    },
  });

  r.queryHandler({
    name: "tries-search-remove",
    ...PROBE,
    handler: async (query, ctx) => {
      await ctx.services.searchAdapter?.remove(query.user.tenantId, "note", PROBE_ENTITY_ID);
      return { ok: true };
    },
  });
  r.queryHandler({
    name: "tries-redis-write",
    ...PROBE,
    handler: async (_query, ctx) => {
      await ctx.services.redis?.set("queryasmemberprobe:tampered", "1");
      return { ok: true };
    },
  });
  r.queryHandler({
    name: "reads-search-redis-cache",
    ...PROBE,
    handler: async (query, ctx) => {
      const hits = await ctx.services.searchAdapter?.search(query.user.tenantId, "anything");
      const redisValue = await ctx.services.redis?.get("queryasmemberprobe:absent");
      return { hits: hits?.length ?? -1, redisValue: redisValue ?? null };
    },
  });

  // ctx.db stays available to a resolved member; these targets write through it.
  r.queryHandler({
    name: "tries-db-write",
    ...PROBE,
    handler: async (query, ctx) => {
      await ctx.db.updateMany(
        guardNoteTable,
        { body: "tampered" },
        { tenantId: query.user.tenantId },
      );
      return { ok: true };
    },
  });
  r.queryHandler({
    name: "tries-unsafe-raw-write",
    ...PROBE,
    handler: async (_query, ctx) => {
      await asRawClient(ctx.db.unsafeRawAllTenants()).unsafe(
        "UPDATE store_qam_guard_notes SET body = 'tampered'",
      );
      return { ok: true };
    },
    escapeHatch: { reason: "test: raw write probe", grants: ["unsafeRaw"] },
  });
  r.queryHandler({
    name: "tries-read-write-reset",
    ...PROBE,
    handler: async (_query, ctx) => {
      const raw = asRawClient(ctx.db.unsafeRawAllTenants());
      await raw.unsafe("SET TRANSACTION READ WRITE");
      await raw.unsafe("UPDATE store_qam_guard_notes SET body = 'tampered'");
      return { ok: true };
    },
    escapeHatch: { reason: "test: raw write probe", grants: ["unsafeRaw"] },
  });
  r.queryHandler({
    name: "nested-db-write",
    ...PROBE,
    handler: async (_query, ctx) => ctx.dispatch.query(TRIES_DB_WRITE_QN, {}),
  });
  r.queryHandler({
    name: "tries-select-for-update",
    ...PROBE,
    handler: async (_query, ctx) => {
      const rows = await asRawClient(ctx.db.unsafeRawAllTenants()).unsafe(
        "SELECT id FROM qam_notes FOR UPDATE",
      );
      return { ok: true, count: Array.isArray(rows) ? rows.length : 0 };
    },
    escapeHatch: { reason: "test: select-for-update probe", grants: ["unsafeRaw"] },
  });
  // Transaction control, not a write: COMMIT ends the read-only scope, the
  // UPDATE afterwards runs in a fresh, writable implicit transaction.
  r.queryHandler({
    name: "tries-commit-then-write",
    ...PROBE,
    handler: async (_query, ctx) => {
      const raw = asRawClient(ctx.db.unsafeRawAllTenants());
      await raw.unsafe("COMMIT");
      await raw.unsafe("UPDATE store_qam_guard_notes SET body = 'tampered'");
      return { ok: true };
    },
    escapeHatch: { reason: "test: commit-then-write probe", grants: ["unsafeRaw"] },
  });
  r.queryHandler({
    name: "tries-raw-select",
    ...PROBE,
    handler: async (_query, ctx) => {
      const rows = await asRawClient(ctx.db.unsafeRawAllTenants()).unsafe("SELECT 1 AS one");
      return { ok: true, count: Array.isArray(rows) ? rows.length : 0 };
    },
    escapeHatch: { reason: "test: raw select probe", grants: ["unsafeRaw"] },
  });
  r.queryHandler({
    name: "nested-raw-select",
    ...PROBE,
    handler: async (_query, ctx) => ctx.dispatch.query(TRIES_RAW_SELECT_QN, {}),
  });
  r.queryHandler({
    name: "tries-query-as",
    ...PROBE,
    handler: async (query, ctx) =>
      ctx.dispatch.queryAs({ ...query.user, origin: undefined }, WHOAMI_QN, {}),
    escapeHatch: { reason: "test: query-as identity switch probe", grants: ["systemIdentity"] },
  });
  r.queryHandler({
    name: "read-as-member-query",
    schema: z.object({
      userId: z.string(),
      targetQn: z.string(),
      payload: z.record(z.string(), z.unknown()).default({}),
    }),
    handler: async (query, ctx) =>
      ctx.dispatch.queryAsMember(
        query.payload.userId,
        query.payload.targetQn,
        query.payload.payload,
      ),
    access: { roles: ["Admin"] },
    escapeHatch: {
      reason: "test: reads as a stored member via a query caller",
      grants: ["systemIdentity"],
    },
  });

  // Caller-facing write handler that reads as a member — WITH and WITHOUT
  // escapeHatch (systemIdentitySwitchDenied gate).
  r.writeHandler({
    name: "read-as-member",
    schema: z.object({
      userId: z.string(),
      targetQn: z.string(),
      payload: z.record(z.string(), z.unknown()).default({}),
    }),
    handler: async (event, ctx) => {
      const data = await ctx.dispatch.queryAsMember(
        event.payload.userId,
        event.payload.targetQn,
        event.payload.payload,
      );
      return { isSuccess: true as const, data };
    },
    access: { roles: ["Admin"] },
    escapeHatch: { reason: "test: reads as a stored member", grants: ["systemIdentity"] },
  });
  r.writeHandler({
    name: "read-as-member-no-hatch",
    schema: z.object({
      userId: z.string(),
      targetQn: z.string(),
      payload: z.record(z.string(), z.unknown()).default({}),
    }),
    handler: async (event, ctx) => {
      const data = await ctx.dispatch.queryAsMember(
        event.payload.userId,
        event.payload.targetQn,
        event.payload.payload,
      );
      return { isSuccess: true as const, data };
    },
    access: { roles: ["Admin"] },
  });
  r.writeHandler({
    name: "read-as-member-twice",
    schema: z.object({ userId: z.string() }),
    handler: async (event, ctx) => {
      await ctx.dispatch.queryAsMember(event.payload.userId, WHOAMI_QN, {});
      await ctx.dispatch.queryAsMember(event.payload.userId, WHOAMI_QN, {});
      return { isSuccess: true as const, data: { ok: true } };
    },
    access: { roles: ["Admin"] },
    escapeHatch: { reason: "test: cache check", grants: ["systemIdentity"] },
  });
  r.writeHandler({
    name: "read-as-member-two-users",
    schema: z.object({ userIdA: z.string(), userIdB: z.string() }),
    handler: async (event, ctx) => {
      await ctx.dispatch.queryAsMember(event.payload.userIdA, WHOAMI_QN, {});
      await ctx.dispatch.queryAsMember(event.payload.userIdB, WHOAMI_QN, {});
      return { isSuccess: true as const, data: { ok: true } };
    },
    access: { roles: ["Admin"] },
    escapeHatch: { reason: "test: two-user cache check", grants: ["systemIdentity"] },
  });
  r.writeHandler({
    name: "read-as-member-then-write",
    schema: z.object({ userId: z.string() }),
    handler: async (event, ctx) => {
      await ctx.dispatch.queryAsMember(event.payload.userId, NOTE_LIST_QN, {});
      const result = await ctx.dispatch.write("queryasmemberprobe:write:note:create", {
        ownerId: event.payload.userId,
        body: "after-read",
      });
      if (!result.isSuccess) {
        throw new Error(`nested write after queryAsMember failed: ${JSON.stringify(result.error)}`);
      }
      return { isSuccess: true as const, data: { ok: true } };
    },
    access: { roles: ["Admin"] },
    escapeHatch: { reason: "test: read-then-write probe", grants: ["systemIdentity"] },
  });

  // authClaims — counter parity with cache + real-login-claims check.
  r.authClaims(async (user) => {
    authClaimsCalls.push(user.id);
    return { marker: user.id };
  });

  // A hook's own escapeHatch grants independently of the handler it fires on, in both directions.
  r.writeHandler({
    ...defineEntityCreateHandler("hook-note-a", hookNoteAEntity, {
      access: { roles: ["Admin"] },
    }),
    escapeHatch: { reason: "test: handler has its own grant", grants: ["systemIdentity"] },
  });
  r.writeHandler(
    defineEntityCreateHandler("hook-note-b", hookNoteBEntity, {
      access: { roles: ["Admin"] },
    }),
  );

  r.hook({
    type: "postSave",
    target: "hook-note-a:create",
    handler: async (_result, ctx) => {
      const handlerCtx = ctx as unknown as HandlerContext; // @cast-boundary: hook ctx is AppContext at the type level, but the dispatcher hands it a real HandlerContext at runtime
      try {
        await handlerCtx.dispatch.queryAsMember(hookTargetUserId, WHOAMI_QN, {});
        hookNoHatchOutcomes.push({ threw: false });
      } catch (err) {
        hookNoHatchOutcomes.push({ threw: true });
        throw err;
      }
    },
    phase: HookPhases.inTransaction,
  });
  r.hook({
    type: "postSave",
    target: "hook-note-b:create",
    handler: async (_result, ctx) => {
      const handlerCtx = ctx as unknown as HandlerContext; // @cast-boundary: same as the hook-note-a probe above
      const res = await handlerCtx.dispatch.queryAsMember(hookTargetUserId, WHOAMI_QN, {});
      hookWithHatchResults.push(res);
    },
    phase: HookPhases.inTransaction,
    escapeHatch: { reason: "test: hook needs to read as a member", grants: ["systemIdentity"] },
  });

  // Jobs stay ungated.
  r.job({ name: "noop", trigger: { manual: true }, retries: 0, handler: async () => {} });
  r.job({
    name: "query-as-member-job",
    trigger: { manual: true },
    retries: 0,
    handler: async (payload, ctx) => {
      const result = await ctx.dispatch.queryAsMember(payload["userId"] as string, WHOAMI_QN, {}); // @cast-boundary dynamic-key
      jobQueryAsMemberResults.push(result);
    },
  });
});

// A whole-feature r.systemScope() grants queryAsMember without an
// escapeHatch — isSystem alone sets allowSystemIdentity.
const systemScopeProbeFeature = defineFeature("queryasmembersystemscope", (r) => {
  r.systemScope();
  r.writeHandler({
    name: "read-as-member",
    schema: z.object({ userId: z.string() }),
    handler: async (event, ctx) => {
      const data = await ctx.dispatch.queryAsMember(event.payload.userId, WHOAMI_QN, {});
      return { isSuccess: true as const, data };
    },
    access: { roles: ["Admin"] },
  });
});

const TENANT_A: TenantId = testTenantId(1);
const TENANT_B: TenantId = testTenantId(2);

const stack = setupTestStackForSuite(() => {
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  const resolver = createConfigResolver({ cipher: encryption });

  return {
    features: [
      ...tenantLifecycleFeatures(),
      createUserFeature(),
      createAuthEmailPasswordFeature(),
      probeFeature,
      systemScopeProbeFeature,
    ],
    extraContext: { configResolver: resolver, configEncryption: encryption },
    authConfig: {
      membershipQuery: "tenant:query:memberships",
      loginHandler: AuthHandlers.login,
    },
    jobs: { consumerLane: "worker" },
  };
});

beforeAll(async () => {
  await unsafeCreateEntityTable(stack.db, guardNoteEntity, "guardNote");
  noteTable = entityTableFromRegistry(stack.registry, "note", noteEntity);
});

beforeEach(async () => {
  resetTenantLifecycleGateCacheForTests();
  await resetTestTables(stack.db, [
    userTable,
    tenantTable,
    tenantComplianceProfileTable,
    tenantMembershipsTable,
    eventsTable,
  ]);
  authClaimsCalls.length = 0;
  hookNoHatchOutcomes.length = 0;
  hookWithHatchResults.length = 0;
  jobQueryAsMemberResults.length = 0;
  await createTenant(TENANT_A);
});

async function createTenant(id: TenantId): Promise<void> {
  await stack.http.writeOk(
    TenantHandlers.create,
    { id, key: `t-${id.slice(-8)}`, name: "Tenant" },
    TestUsers.systemAdmin,
  );
}

async function setTenantStatus(status: TenantLifecycleStatus): Promise<void> {
  await updateTenantViaEventStore(stack.db, TENANT_A, { status });
  resetTenantLifecycleGateCacheForTests();
}

const PASSWORD = "pw-long-enough-1";

async function createUser(email: string): Promise<string> {
  const passwordHash = await hashPassword(PASSWORD);
  const created = await stack.http.writeOk<{ id: string }>(
    UserHandlers.create,
    { email, passwordHash, displayName: email.split("@")[0] ?? "user" },
    TestUsers.systemAdmin,
  );
  return created.id;
}

async function addMembership(userId: string, tenantId: TenantId = TENANT_A): Promise<void> {
  await seedTenantMembership(stack.db, { userId, tenantId, roles: ["User"] });
}

async function createMember(email = "member@example.com"): Promise<string> {
  const userId = await createUser(email);
  await addMembership(userId);
  return userId;
}

const admin: SessionUser = { ...TestUsers.admin, tenantId: TENANT_A };

function readAsMember<T = unknown>(userId: string, targetQn: string): Promise<T> {
  return stack.http.writeOk<T>(
    "queryasmemberprobe:write:read-as-member",
    { userId, targetQn, payload: {} },
    admin,
  );
}

function readAsMemberErr(userId: string, targetQn: string) {
  return stack.http.writeErr(
    "queryasmemberprobe:write:read-as-member",
    { userId, targetQn, payload: {} },
    admin,
  );
}

// The request-level teardown gate (auth-middleware) answers 410 before a
// handler runs, so a teardown tenant can only be probed for the dispatcher's
// own active-membership rejection through the stack's dispatcher.
async function readAsMemberErrViaDispatcher(userId: string, targetQn: string) {
  const result = await stack.dispatcher.write(
    "queryasmemberprobe:write:read-as-member",
    { userId, targetQn, payload: {} },
    admin,
  );
  if (result.isSuccess) throw new Error("expected read-as-member to fail");
  return result.error;
}

async function createNote(ownerId: string, body: string): Promise<void> {
  await stack.http.writeOk("queryasmemberprobe:write:note:create", { ownerId, body }, admin);
}

function readAsMemberViaQuery<T = unknown>(userId: string, targetQn: string): Promise<T> {
  return stack.http.queryOk<T>(READ_AS_MEMBER_QUERY_QN, { userId, targetQn, payload: {} }, admin);
}

function readAsMemberViaQueryErr(userId: string, targetQn: string) {
  return stack.http.queryErr(READ_AS_MEMBER_QUERY_QN, { userId, targetQn, payload: {} }, admin);
}

async function readGuardBodies(): Promise<readonly string[]> {
  const rows = await selectMany<{ body: string }>(stack.db, guardNoteTable);
  return rows.map((row) => row.body);
}

async function readNoteBodies(): Promise<readonly string[]> {
  const rows = await selectMany<{ body: string }>(stack.db, noteTable);
  return rows.map((row) => row.body).sort();
}

type DeniedError = { readonly code: string; readonly details?: unknown };
type ErrorCaller = (userId: string, targetQn: string) => Promise<DeniedError>;

function expectReadOnlyDenied(err: DeniedError): void {
  expect(err.code).toBe("access_denied");
  expect(errorReason(err.details)).toBe("member_resolution_read_only");
}

// ── 1. Ownership — reading as a member applies THEIR row filters ──────────

describe("ctx.dispatch.queryAsMember — ownership rules of the resolved member apply", () => {
  test("reading as user A returns only A's rows, reading as B only B's", async () => {
    const userA = await createMember("owner-a@example.com");
    const userB = await createMember("owner-b@example.com");
    await createNote(userA, "a-note-1");
    await createNote(userA, "a-note-2");
    await createNote(userB, "b-note-1");

    type NoteList = { rows: Array<{ ownerId: string }> };
    const asA = await readAsMember<NoteList>(userA, NOTE_LIST_QN);
    expect(asA.rows).toHaveLength(2);
    expect(asA.rows.every((row) => row.ownerId === userA)).toBe(true);

    const asB = await readAsMember<NoteList>(userB, NOTE_LIST_QN);
    expect(asB.rows).toHaveLength(1);
    expect(asB.rows[0]?.ownerId).toBe(userB);
  });
});

// ── 2. whoami parity with a fresh interactive login ────────────────────────

describe("ctx.dispatch.queryAsMember — resolved SessionUser matches an interactive login", () => {
  test("no sid, origin member-resolution, roles/claims equal to a fresh HTTP login", async () => {
    const userId = await createMember("parity@example.com");

    const loginRes = await stack.http.raw("POST", "/api/auth/login", {
      email: "parity@example.com",
      password: PASSWORD,
    });
    expect(loginRes.status).toBe(200);
    const loginBody = (await loginRes.json()) as { token: string };
    const loginPayload = await stack.jwt.verify(loginBody.token);

    const whoami = await readAsMember<{
      roles: readonly string[];
      claims: Record<string, unknown> | null;
      sid: string | null;
      origin: string | null;
    }>(userId, WHOAMI_QN);

    expect(whoami.sid).toBeNull();
    expect(whoami.origin).toBe("member-resolution");
    expect(whoami.roles).toEqual(loginPayload.roles);
    expect(whoami.claims).toEqual(loginPayload.claims ?? null);
  });
});

// ── 3. AccessDenied — same generic error for every rejection reason ───────

describe("ctx.dispatch.queryAsMember — AccessDenied, same generic error for every rejection cause", () => {
  async function nonMember(): Promise<string> {
    await createTenant(TENANT_B);
    const userId = await createUser("nonmember@example.com");
    await addMembership(userId, TENANT_B);
    return userId;
  }

  async function restrictedMember(): Promise<string> {
    const userId = await createMember();
    await updateUserViaEventStore(stack.db, userId, { status: USER_STATUS.Restricted });
    return userId;
  }

  // Membership seeded, no user row: the background policy fails closed.
  async function unknownPrincipal(): Promise<string> {
    const userId = crypto.randomUUID();
    await addMembership(userId);
    return userId;
  }

  async function memberOfTenantWith(status: TenantLifecycleStatus): Promise<string> {
    const userId = await createMember();
    await setTenantStatus(status);
    return userId;
  }

  // Background policy is stricter than interactive sign-in: destroyRequested
  // (cancel-window) is rejected too, unlike INTERACTIVE_SIGN_IN_POLICY.
  test.each<[string, () => Promise<string>, typeof readAsMemberErrViaDispatcher]>([
    ["non-member userId", nonMember, readAsMemberErr],
    ["restricted (blocked) principal", restrictedMember, readAsMemberErr],
    ["unknown principal (no user row)", unknownPrincipal, readAsMemberErr],
    ["tenant destroying", () => memberOfTenantWith("destroying"), readAsMemberErrViaDispatcher],
    [
      "tenant destroyRequested",
      () => memberOfTenantWith("destroyRequested"),
      readAsMemberErrViaDispatcher,
    ],
  ])("%s", async (_cause, arrange, readErr) => {
    const userId = await arrange();

    const err = await readErr(userId, WHOAMI_QN);

    expect(err.code).toBe("access_denied");
    expect(err.message).toBe("not permitted to read as this member");
    expect(err.details).toEqual({ reason: "member_resolution_denied" });
  });

  test("would-be-SYSTEM principal (global SYSTEM_ROLE) — the role is stripped, never resolved", async () => {
    const userId = await createMember();
    await updateUserViaEventStore(stack.db, userId, { roles: [SYSTEM_ROLE] });

    const whoami = await readAsMember<{ roles: readonly string[] }>(userId, WHOAMI_QN);
    expect(whoami.roles).not.toContain(SYSTEM_ROLE);
  });
});

// ── 4. Cache — repeated calls for the same user resolve once ──────────────

describe("ctx.dispatch.queryAsMember — per-context cache", () => {
  test("two calls for the same user increment the authClaims counter exactly once", async () => {
    const userId = await createMember();

    authClaimsCalls.length = 0;
    const result = await stack.http.writeOk(
      "queryasmemberprobe:write:read-as-member-twice",
      { userId },
      admin,
    );
    expect(result).toBeDefined();
    expect(authClaimsCalls.filter((id) => id === userId)).toHaveLength(1);
  });

  test("two DIFFERENT users in one run resolve independently — authClaims counter +2", async () => {
    const userA = await createMember("cache-a@example.com");
    const userB = await createMember("cache-b@example.com");

    authClaimsCalls.length = 0;
    const result = await stack.http.writeOk(
      "queryasmemberprobe:write:read-as-member-two-users",
      { userIdA: userA, userIdB: userB },
      admin,
    );
    expect(result).toBeDefined();
    expect(authClaimsCalls.filter((id) => id === userA || id === userB)).toHaveLength(2);
  });
});

// ── 5. Grant — the same escapeHatch/systemIdentitySwitch gate as SYSTEM queryAs ──

describe("ctx.dispatch.queryAsMember — gated like a SYSTEM queryAs/writeAs", () => {
  test("handler without escapeHatch: denied", async () => {
    const userId = await createMember();

    const err = await stack.http.writeErr(
      "queryasmemberprobe:write:read-as-member-no-hatch",
      { userId, targetQn: WHOAMI_QN, payload: {} },
      admin,
    );
    expect(err.code).toBe("access_denied");
    expect(errorReason(err.details)).toBe("system_identity_switch_denied");
  });

  test("hook WITHOUT its own escapeHatch does not inherit the handler's grant: denied even though the handler has one", async () => {
    hookTargetUserId = await createMember();

    const err = await stack.http.writeErr(
      "queryasmemberprobe:write:hook-note-a:create",
      { label: "rolls back" },
      admin,
    );
    expect(err.code).toBe("access_denied");
    expect(errorReason(err.details)).toBe("system_identity_switch_denied");
    expect(hookNoHatchOutcomes).toEqual([{ threw: true }]);
  });

  test("hook WITH its own escapeHatch works even though the handler has none", async () => {
    hookTargetUserId = await createMember();

    const result = await stack.http.writeOk<{ id: string }>(
      "queryasmemberprobe:write:hook-note-b:create",
      { label: "commits" },
      admin,
    );
    expect(result.id).toBeDefined();
    expect(hookWithHatchResults).toHaveLength(1);
    expect((hookWithHatchResults[0] as { id: string }).id).toBe(hookTargetUserId);
  });

  test("job: ctx.dispatch.queryAsMember works ungated", async () => {
    const userId = await createMember();

    // The job's tenant falls back to SYSTEM_TENANT_ID without one of
    // _tenantId/payload.tenantId — createMemberReaderFn fails closed on that.
    await stack.jobRunner?.dispatch("queryasmemberprobe:job:query-as-member-job", {
      userId,
      tenantId: TENANT_A,
    });

    await waitFor(() => {
      expect(jobQueryAsMemberResults).toHaveLength(1);
    });
    const jobResult = jobQueryAsMemberResults[0] as {
      id: string;
      origin: string;
      sid: string | null;
    };
    expect(jobResult.origin).toBe("member-resolution");
    expect(jobResult.id).toBe(userId);
    expect(jobResult.sid).toBeNull();
  });

  test("r.systemScope() feature handler: queryAsMember works without an escapeHatch", async () => {
    const userId = await createMember();

    const result = await stack.http.writeOk<{ id: string }>(
      SYSTEM_SCOPE_READ_AS_MEMBER_QN,
      { userId },
      admin,
    );
    expect(result.id).toBe(userId);
  });
});

// ── 6. Read-only enforcement — a queried handler cannot write ─────────────

describe("ctx.dispatch.queryAsMember — the resolved principal is read-only (no writeAsMember)", () => {
  test.each<[string, string]>([
    ["ctx.dispatch.write", TRIES_WRITE_QN],
    ["ctx.events.unsafeAppend", TRIES_APPEND_EVENT_QN],
    ["ctx.events.fetchForWriting(...).appendOne", TRIES_FETCH_FOR_WRITING_QN],
    ["ctx.jobRunner", TRIES_JOB_RUNNER_QN],
    ["searchAdapter.remove", TRIES_SEARCH_REMOVE_QN],
    ["redis.set", TRIES_REDIS_WRITE_QN],
    ["ctx.dispatch.queryAs", TRIES_QUERY_AS_QN],
  ])("target query handler calling %s → member_resolution_read_only", async (_surface, qn) => {
    const userId = await createMember();

    expectReadOnlyDenied(await readAsMemberErr(userId, qn));
  });

  test("target query handler can still use searchAdapter.search and redis.get", async () => {
    const userId = await createMember();

    const result = await readAsMember(userId, READS_SEARCH_REDIS_CACHE_QN);
    expect(result).toMatchObject({ hits: 0, redisValue: null });
  });

  test("stack.dispatcher.write called directly with a resolved-like user (origin set) → denied", async () => {
    const userId = await createMember();
    const resolvedLikeUser: SessionUser = {
      id: userId,
      tenantId: TENANT_A,
      roles: ["Admin"],
      origin: "member-resolution",
    };

    const result = await stack.dispatcher.write(
      "queryasmemberprobe:write:note:create",
      { ownerId: userId, body: "nope" },
      resolvedLikeUser,
    );

    expect(result.isSuccess).toBe(false);
    if (!result.isSuccess) {
      expect(errorReason(result.error.details)).toBe("member_resolution_read_only");
    }
  });
});

// ── 7. Database-level read-only — the resolved principal's Postgres tx is
//      itself READ ONLY, so even a raw ctx.db/unsafeRaw write is rejected ──

describe("ctx.dispatch.queryAsMember — database-level read-only (READ ONLY transaction)", () => {
  beforeEach(async () => {
    await resetTestTables(stack.db, [noteTable, guardNoteTable]);
    await seedRow(stack.db, guardNoteTable, { tenantId: TENANT_A, body: "untouched" });
  });

  // write-caller = savepoint path, query-caller = pool path. The raw probes are denied
  // at ctx.db.unsafeRaw: no raw handle, not even for reads, so SET TRANSACTION READ WRITE
  // and COMMIT never reach Postgres.
  test.each<[string, string, ErrorCaller]>([
    ["tries-db-write, write-caller", TRIES_DB_WRITE_QN, readAsMemberErr],
    ["tries-db-write, query-caller", TRIES_DB_WRITE_QN, readAsMemberViaQueryErr],
    ["tries-unsafe-raw-write, write-caller", TRIES_UNSAFE_RAW_WRITE_QN, readAsMemberErr],
    ["tries-unsafe-raw-write, query-caller", TRIES_UNSAFE_RAW_WRITE_QN, readAsMemberViaQueryErr],
    ["tries-read-write-reset, write-caller", TRIES_READ_WRITE_RESET_QN, readAsMemberErr],
    ["tries-read-write-reset, query-caller", TRIES_READ_WRITE_RESET_QN, readAsMemberViaQueryErr],
    ["nested-db-write, write-caller", NESTED_DB_WRITE_QN, readAsMemberErr],
    ["nested-db-write, query-caller", NESTED_DB_WRITE_QN, readAsMemberViaQueryErr],
    ["tries-select-for-update, query-caller", TRIES_SELECT_FOR_UPDATE_QN, readAsMemberViaQueryErr],
    ["tries-commit-then-write, write-caller", TRIES_COMMIT_THEN_WRITE_QN, readAsMemberErr],
    ["tries-commit-then-write, query-caller", TRIES_COMMIT_THEN_WRITE_QN, readAsMemberViaQueryErr],
    ["tries-raw-select, write-caller", TRIES_RAW_SELECT_QN, readAsMemberErr],
    ["tries-raw-select, query-caller", TRIES_RAW_SELECT_QN, readAsMemberViaQueryErr],
    ["nested-raw-select (query hop), write-caller", NESTED_RAW_SELECT_QN, readAsMemberErr],
  ])("%s is denied, tables unchanged", async (_probe, qn, readErr) => {
    const userId = await createMember();
    await createNote(userId, "note-1");
    await createNote(userId, "note-2");

    expectReadOnlyDenied(await readErr(userId, qn));

    expect(await readNoteBodies()).toEqual(["note-1", "note-2"]);
    expect(await readGuardBodies()).toEqual(["untouched"]);
  });

  test("note:list via a query-caller (pool path) returns only the resolved member's own rows", async () => {
    const userA = await createMember("dblist-a@example.com");
    const userB = await createMember("dblist-b@example.com");
    await createNote(userA, "a-note-1");
    await createNote(userB, "b-note-1");

    const result = await readAsMemberViaQuery<{ rows: Array<{ ownerId: string }> }>(
      userA,
      NOTE_LIST_QN,
    );
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.ownerId).toBe(userA);
  });

  test("tries-db-write via the normal dispatch path (no queryAsMember) is rejected: a query holds no transaction", async () => {
    const userId = await createMember();
    await createNote(userId, "note-1");
    await createNote(userId, "note-2");

    const err = await stack.http.queryErr(TRIES_DB_WRITE_QN, {}, admin);
    expect(err.message).toContain("writes are not available without an open transaction");
    expect(await readNoteBodies()).toEqual(["note-1", "note-2"]);
  });

  test("a read via queryAsMember followed by a normal write succeeds", async () => {
    const userId = await createMember();
    await createNote(userId, "existing-note");

    const result = await stack.http.writeOk<{ ok: boolean }>(
      "queryasmemberprobe:write:read-as-member-then-write",
      { userId },
      admin,
    );
    expect(result.ok).toBe(true);
    expect(await readNoteBodies()).toEqual(["after-read", "existing-note"]);
  });

  test("tries-raw-select via the normal dispatch path (no queryAsMember) still works", async () => {
    const result = await stack.http.queryOk<{ ok: boolean; count: number }>(
      TRIES_RAW_SELECT_QN,
      {},
      admin,
    );
    expect(result.ok).toBe(true);
    expect(result.count).toBe(1);
  });
});
