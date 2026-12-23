// ctx.dispatch.queryAs/ctx.dispatch.writeAs to anyone but the caller itself (or a role subset) needs
// r.systemScope() or { escapeHatch }. Real HTTP calls + setupTestStack — never createTestDispatcher.

import { beforeEach, describe, expect, test } from "bun:test";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { createEventStoreExecutor } from "../../db/event-store-executor.ts";
import { selectMany } from "../../db/index.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import {
  createEntity,
  createSystemUser,
  createTextField,
  defineFeature,
  defineWriteHandler,
  HookPhases,
  stepsPipeline,
} from "../../engine/index.ts";
import type { HandlerContext, SessionUser } from "../../engine/types/index.ts";
import { createTestUser, TestUsers } from "../../seeding/seed-users.ts";

const user = TestUsers.user;
const colleague = (id: number, roles: string[]) =>
  createTestUser({ id, tenantId: user.tenantId, roles });
const otherUserNoRole = colleague(50, ["User"]);
const otherUserWithAdminRole = colleague(51, ["Admin"]);
const multiRoleUser = colleague(52, ["User", "Editor"]);

const WHOAMI_WRITE = "idswitch-probe:write:whoami-write";
const WHOAMI_QUERY = "idswitch-probe:query:whoami";

const userOnly = { roles: ["User"] };
const noInput = z.object({});

const systemOf = (caller: SessionUser) => createSystemUser(caller.tenantId);

const foreignTenantTwin = (caller: SessionUser): SessionUser => ({
  ...caller,
  tenantId: TestUsers.otherTenant.tenantId,
});

const writingAs =
  (identity: (caller: SessionUser) => SessionUser, target = WHOAMI_WRITE) =>
  async (event: { user: SessionUser }, ctx: HandlerContext) =>
    ctx.dispatch.writeAs(identity(event.user), target, {});

const queryingAs =
  (identity: (caller: SessionUser) => SessionUser, target = WHOAMI_QUERY) =>
  async (query: { user: SessionUser }, ctx: HandlerContext) =>
    ctx.dispatch.queryAs(identity(query.user), target, {});

const resolveOwnMembership = async (query: { user: SessionUser }, ctx: HandlerContext) =>
  ctx.auth.resolveActiveMembership(query.user.id, query.user.tenantId);

function errorReason(details: unknown): string | undefined {
  if (!details || typeof details !== "object" || !("reason" in details)) return undefined;
  return typeof details.reason === "string" ? details.reason : undefined;
}

const hookThingEntity = createEntity({
  name: "hookThing",
  table: "idswitch_hook_things",
  fields: {
    label: createTextField({ personal: false, reason: "test_fixture", required: true }),
  },
});
const hookThingTable = buildEntityTable(hookThingEntity);
const hookThingExecutor = createEventStoreExecutor(hookThingTable, hookThingEntity, {
  entityName: "hookThing",
});

const createHookThing = async (
  event: { payload: { label: string }; user: SessionUser },
  ctx: HandlerContext,
) => hookThingExecutor.create(event.payload, event.user, ctx.db);

const hookNoEscapeHatchOutcomes: Array<{ readonly threw: boolean }> = [];
const hookWithEscapeHatchOutcomes: Array<{ readonly ok: boolean }> = [];
const hookForeignNoEscapeHatchOutcomes: Array<{ readonly threw: boolean }> = [];
const authClaimsSwitchOutcomes: Array<{
  readonly selfOk: boolean;
  readonly foreignReason: string | undefined;
}> = [];

const writeFromHook = (ctx: object, identity: SessionUser) =>
  (ctx as unknown as HandlerContext).dispatch.writeAs(identity, WHOAMI_WRITE, {});

const recordingDenialHook =
  (outcomes: Array<{ readonly threw: boolean }>, identity: SessionUser) =>
  async (_result: unknown, ctx: object) => {
    try {
      await writeFromHook(ctx, identity);
      outcomes.push({ threw: false });
    } catch (err) {
      outcomes.push({ threw: true });
      throw err;
    }
  };

// r.step.callFeature({ as }) is gated like ctx.dispatch.writeAs by the handler's escapeHatch.
const stepCallAsColleague = (
  name: string,
  hatch: Pick<Parameters<typeof defineWriteHandler>[0], "escapeHatch">,
) =>
  defineWriteHandler({
    name,
    schema: noInput,
    access: userOnly,
    ...hatch,
    perform: stepsPipeline<Record<string, never>, { roles: readonly string[] }>(({ r: step }) => [
      step.step.callFeature("inner", {
        handler: WHOAMI_WRITE,
        payload: () => ({}),
        as: otherUserNoRole,
      }),
      step.step.return(({ steps }) => ({
        isSuccess: true as const,
        data: steps["inner"] as { roles: readonly string[] },
      })),
    ]),
  });

const probeFeature = defineFeature("idswitch-probe", (r) => {
  r.entity(hookThingEntity);
  r.requires.step("callFeature");

  // --- r.authClaims hook: queryAs reaches only the claims user itself ---
  r.authClaims(async (claimsUser, ctx) => {
    const self = await ctx.queryAs(claimsUser, WHOAMI_QUERY, {});
    let foreignReason: string | undefined;
    try {
      await ctx.queryAs(foreignTenantTwin(claimsUser), WHOAMI_QUERY, {});
    } catch (err) {
      foreignReason = errorReason((err as { details?: unknown }).details);
    }
    authClaimsSwitchOutcomes.push({ selfOk: self !== undefined, foreignReason });
    return {};
  });

  r.writeHandler(stepCallAsColleague("step-call-as-colleague-no-hatch", {}));
  r.writeHandler(
    stepCallAsColleague("step-call-as-colleague-with-hatch", {
      escapeHatch: { reason: "test: step acts as a named colleague", grants: ["systemIdentity"] },
    }),
  );

  // --- Targets ---
  r.queryHandler({
    name: "whoami",
    schema: noInput,
    handler: async (query) => ({
      roles: query.user.roles,
      tenantId: query.user.tenantId,
    }),
    access: { roles: ["system", "User"] },
  });

  r.writeHandler({
    name: "whoami-write",
    schema: noInput,
    handler: async (event) => ({
      isSuccess: true as const,
      data: { roles: event.user.roles, tenantId: event.user.tenantId },
    }),
    access: { roles: ["system", "User"] },
  });

  r.queryHandler({
    name: "admin-only",
    schema: noInput,
    handler: async () => ({ ok: true }),
    access: { roles: ["Admin"] },
  });

  // --- ctx.auth.resolveActiveMembership: gated the same as a SYSTEM queryAs/writeAs ---
  r.queryHandler({
    name: "resolve-active-membership-no-hatch",
    schema: noInput,
    handler: resolveOwnMembership,
    access: userOnly,
  });

  r.queryHandler({
    name: "resolve-active-membership-with-hatch",
    schema: noInput,
    handler: resolveOwnMembership,
    access: userOnly,
    escapeHatch: { reason: "test: needs SYSTEM to resolve membership", grants: ["systemIdentity"] },
  });

  // --- escapeHatch.grants narrows what the declaration unlocks ---
  r.writeHandler({
    name: "write-as-system-raw-only-hatch",
    schema: noInput,
    handler: writingAs(systemOf),
    access: userOnly,
    escapeHatch: { reason: "test: raw reads only", grants: ["unsafeRaw"] },
  });

  r.queryHandler({
    name: "query-as-system-raw-only-hatch",
    schema: noInput,
    handler: queryingAs(systemOf),
    access: userOnly,
    escapeHatch: { reason: "test: raw reads only", grants: ["unsafeRaw"] },
  });

  r.queryHandler({
    name: "query-as-system-identity-grant-hatch",
    schema: noInput,
    handler: queryingAs(systemOf),
    access: userOnly,
    escapeHatch: { reason: "test: needs SYSTEM", grants: ["systemIdentity"] },
  });

  // --- Direct SYSTEM switch: gated by the CALLING handler's own escapeHatch ---
  r.writeHandler({
    name: "write-as-system-no-hatch",
    schema: noInput,
    handler: writingAs(systemOf),
    access: userOnly,
  });

  r.writeHandler({
    name: "write-as-system-with-hatch",
    schema: noInput,
    handler: writingAs(systemOf),
    access: userOnly,
    escapeHatch: { reason: "test: needs SYSTEM to look itself up", grants: ["systemIdentity"] },
  });

  r.queryHandler({
    name: "query-as-system-no-hatch",
    schema: noInput,
    handler: queryingAs(systemOf),
    access: userOnly,
  });

  r.queryHandler({
    name: "query-as-system-with-hatch",
    schema: noInput,
    handler: queryingAs(systemOf),
    access: userOnly,
    escapeHatch: { reason: "test: needs SYSTEM to look itself up", grants: ["systemIdentity"] },
  });

  // --- Non-SYSTEM switch: only the caller itself (or a role subset) is free ---
  r.queryHandler({
    name: "query-as-self",
    schema: z.object({ roles: z.array(z.string()).optional() }),
    handler: async (query, ctx) =>
      ctx.dispatch.queryAs(
        query.payload.roles ? { ...query.user, roles: query.payload.roles } : query.user,
        WHOAMI_QUERY,
        {},
      ),
    access: userOnly,
  });

  r.queryHandler({
    name: "query-as-normal-user",
    schema: noInput,
    handler: queryingAs(() => otherUserWithAdminRole, "idswitch-probe:query:admin-only"),
    access: userOnly,
  });

  r.queryHandler({
    name: "query-as-normal-user-with-hatch",
    schema: z.object({ granted: z.boolean() }),
    handler: async (query, ctx) =>
      ctx.dispatch.queryAs(
        query.payload.granted ? otherUserWithAdminRole : otherUserNoRole,
        "idswitch-probe:query:admin-only",
        {},
      ),
    access: userOnly,
    escapeHatch: {
      reason: "test: reads admin-only data as a named colleague",
      grants: ["systemIdentity"],
    },
  });

  r.writeHandler({
    name: "write-as-foreign-tenant",
    schema: noInput,
    handler: writingAs(foreignTenantTwin),
    access: userOnly,
  });

  r.writeHandler({
    name: "write-as-foreign-tenant-with-hatch",
    schema: noInput,
    handler: writingAs(foreignTenantTwin),
    access: userOnly,
    escapeHatch: {
      reason: "test: acts for the same user inside a second tenant",
      grants: ["systemIdentity"],
    },
  });

  // Reached through outer-with-hatch as a colleague — must not inherit the outer grant.
  r.writeHandler({
    name: "inner-foreign-no-hatch",
    schema: noInput,
    handler: writingAs(foreignTenantTwin),
    access: userOnly,
  });

  r.writeHandler({
    name: "outer-as-colleague-with-hatch",
    schema: noInput,
    handler: writingAs(() => otherUserNoRole, "idswitch-probe:write:inner-foreign-no-hatch"),
    access: userOnly,
    escapeHatch: { reason: "test: outer acts as a colleague", grants: ["systemIdentity"] },
  });

  // --- Nested: no transitive grant ---
  r.writeHandler({
    name: "inner-no-hatch",
    schema: noInput,
    handler: writingAs(systemOf),
    access: { roles: ["system"] },
  });

  r.writeHandler({
    name: "inner-with-hatch",
    schema: noInput,
    handler: writingAs(systemOf),
    access: { roles: ["system"] },
    escapeHatch: { reason: "test: inner needs SYSTEM", grants: ["systemIdentity"] },
  });

  r.writeHandler({
    name: "outer-with-hatch",
    schema: z.object({ innerHasHatch: z.boolean() }),
    handler: async (event, ctx) =>
      ctx.dispatch.writeAs(
        systemOf(event.user),
        event.payload.innerHasHatch
          ? "idswitch-probe:write:inner-with-hatch"
          : "idswitch-probe:write:inner-no-hatch",
        {},
      ),
    access: userOnly,
    escapeHatch: { reason: "test: outer needs SYSTEM", grants: ["systemIdentity"] },
  });

  // --- Hooks: gated independently of the handler they fire on ---
  r.writeHandler({
    name: "hook-target-with-hatch",
    schema: z.object({ label: z.string() }),
    handler: createHookThing,
    access: userOnly,
    escapeHatch: { reason: "test: handler needs SYSTEM", grants: ["systemIdentity"] },
  });

  r.writeHandler({
    name: "hook-target-without-hatch",
    schema: z.object({ label: z.string() }),
    handler: createHookThing,
    access: userOnly,
  });

  // Hook on the WITH-hatch handler, but the hook itself declares NO
  // escapeHatch — must NOT inherit the handler's grant.
  r.hook({
    type: "postSave",
    target: "hook-target-with-hatch",
    handler: recordingDenialHook(hookNoEscapeHatchOutcomes, createSystemUser(user.tenantId)),
    phase: HookPhases.inTransaction,
  });

  // Hook on the WITHOUT-hatch handler, but the hook itself DOES declare
  // escapeHatch — must reach SYSTEM even though the handler can't.
  r.hook({
    type: "postSave",
    target: "hook-target-without-hatch",
    handler: async (_result, ctx) => {
      const res = await writeFromHook(ctx, createSystemUser(user.tenantId));
      hookWithEscapeHatchOutcomes.push({ ok: res.isSuccess });
    },
    phase: HookPhases.inTransaction,
    escapeHatch: { reason: "test: hook needs SYSTEM", grants: ["systemIdentity"] },
  });

  r.writeHandler({
    name: "hook-foreign-target-with-hatch",
    schema: z.object({ label: z.string() }),
    handler: createHookThing,
    access: userOnly,
    escapeHatch: { reason: "test: handler acts cross-tenant", grants: ["systemIdentity"] },
  });

  r.hook({
    type: "postSave",
    target: "hook-foreign-target-with-hatch",
    handler: recordingDenialHook(hookForeignNoEscapeHatchOutcomes, foreignTenantTwin(user)),
    phase: HookPhases.inTransaction,
  });
});

const systemScopeFeature = defineFeature("idswitch-probe-system", (r) => {
  r.systemScope();

  r.writeHandler({
    name: "write-as-system",
    schema: noInput,
    handler: writingAs(systemOf),
    access: { roles: ["Admin"] },
  });

  r.writeHandler({
    name: "write-as-foreign-tenant",
    schema: noInput,
    handler: writingAs((caller) => ({ ...foreignTenantTwin(caller), roles: ["User"] })),
    access: { roles: ["Admin"] },
  });
});

const stack = setupTestStackForSuite(() => ({ features: [probeFeature, systemScopeFeature] }));

beforeEach(() => {
  hookNoEscapeHatchOutcomes.length = 0;
  hookWithEscapeHatchOutcomes.length = 0;
  hookForeignNoEscapeHatchOutcomes.length = 0;
  authClaimsSwitchOutcomes.length = 0;
});

type Identity = { roles: readonly string[]; tenantId: string };

describe("switching to SYSTEM — gated by the calling handler's escapeHatch", () => {
  test.each([
    ["writeAs without escapeHatch", "writeErr", "write:write-as-system-no-hatch"],
    ["queryAs without escapeHatch", "queryErr", "query:query-as-system-no-hatch"],
    ["writeAs with grants: [unsafeRaw]", "writeErr", "write:write-as-system-raw-only-hatch"],
    ["queryAs with grants: [unsafeRaw]", "queryErr", "query:query-as-system-raw-only-hatch"],
    [
      "ctx.auth.resolveActiveMembership without escapeHatch",
      "queryErr",
      "query:resolve-active-membership-no-hatch",
    ],
  ] as const)("%s fails with access_denied", async (_title, send, handler) => {
    const err = await stack.http[send](`idswitch-probe:${handler}`, {}, user);
    expect(err.code).toBe("access_denied");
  });

  test.each([
    ["writeAs with escapeHatch", "writeOk", "write:write-as-system-with-hatch"],
    ["queryAs with escapeHatch", "queryOk", "query:query-as-system-with-hatch"],
    [
      "queryAs with grants: [systemIdentity]",
      "queryOk",
      "query:query-as-system-identity-grant-hatch",
    ],
  ] as const)("%s succeeds", async (_title, send, handler) => {
    const result = await stack.http[send]<Identity>(`idswitch-probe:${handler}`, {}, user);
    expect(result.roles).toContain("system");
  });

  // No membershipQuery is wired here, so the call passes the gate and fails downstream.
  test("ctx.auth.resolveActiveMembership with escapeHatch passes the gate", async () => {
    const err = await stack.http.queryErr(
      "idswitch-probe:query:resolve-active-membership-with-hatch",
      {},
      user,
    );
    expect(err.code).not.toBe("access_denied");
  });
});

describe("ctx.dispatch.queryAs/writeAs to a non-SYSTEM identity", () => {
  test.each([
    ["the caller itself", {}, ["User", "Editor"]],
    ["a subset of the caller's roles", { roles: ["User"] }, ["User"]],
  ])("switching to %s is free", async (_title, payload, roles) => {
    const result = await stack.http.queryOk<Identity>(
      "idswitch-probe:query:query-as-self",
      payload,
      multiRoleUser,
    );
    expect(result.roles).toEqual(roles);
    expect(result.tenantId).toBe(multiRoleUser.tenantId);
  });

  test.each([
    [
      "an additional role without escapeHatch",
      "queryErr",
      "query:query-as-self",
      { roles: ["User", "Admin"] },
      multiRoleUser,
    ],
    // The target user could read admin-only; the caller still may not become them.
    ["a foreign user id without escapeHatch", "queryErr", "query:query-as-normal-user", {}, user],
    // outer-with-hatch -> colleague -> inner-no-hatch: the outer grant is not transitive.
    [
      "cross-tenant writeAs nested below a granted switch",
      "writeErr",
      "write:outer-as-colleague-with-hatch",
      {},
      user,
    ],
    [
      "r.step.callFeature as a colleague without escapeHatch",
      "writeErr",
      "write:step-call-as-colleague-no-hatch",
      {},
      user,
    ],
  ] as const)("%s is denied", async (_title, send, handler, payload, caller) => {
    const err = await stack.http[send](`idswitch-probe:${handler}`, payload, caller);
    expect(err.code).toBe("access_denied");
    expect(errorReason(err.details)).toBe("identity_switch_denied");
  });

  test("writeAs with a foreign tenantId without escapeHatch answers 403 access_denied", async () => {
    const err = await stack.http.writeErr("idswitch-probe:write:write-as-foreign-tenant", {}, user);
    expect(err.httpStatus).toBe(403);
    expect(err.code).toBe("access_denied");
    expect(errorReason(err.details)).toBe("identity_switch_denied");
    expect(JSON.stringify(err)).not.toContain(TestUsers.otherTenant.tenantId);
  });

  test("writeAs with a foreign tenantId WITH escapeHatch runs in that tenant", async () => {
    const result = await stack.http.writeOk<Identity>(
      "idswitch-probe:write:write-as-foreign-tenant-with-hatch",
      {},
      user,
    );
    expect(result.tenantId).toBe(TestUsers.otherTenant.tenantId);
  });

  test("WITH escapeHatch the target's own access check still denies a user without role", async () => {
    const err = await stack.http.queryErr(
      "idswitch-probe:query:query-as-normal-user-with-hatch",
      { granted: false },
      user,
    );
    expect(err.code).toBe("access_denied");
    expect(errorReason(err.details)).not.toBe("identity_switch_denied");
  });

  test("WITH escapeHatch: allowed when the target user has the role", async () => {
    const result = await stack.http.queryOk<{ ok: boolean }>(
      "idswitch-probe:query:query-as-normal-user-with-hatch",
      { granted: true },
      user,
    );
    expect(result.ok).toBe(true);
  });

  test("r.step.callFeature as a colleague WITH escapeHatch runs", async () => {
    const result = await stack.http.writeOk<Identity>(
      "idswitch-probe:write:step-call-as-colleague-with-hatch",
      {},
      user,
    );
    expect(result.roles).toEqual(otherUserNoRole.roles);
  });
});

describe("r.systemScope() feature — no escapeHatch needed", () => {
  test("writeAs with a foreign tenantId succeeds from a systemScope handler", async () => {
    const result = await stack.http.writeOk<Identity>(
      "idswitch-probe-system:write:write-as-foreign-tenant",
      {},
      TestUsers.admin,
    );
    expect(result.tenantId).toBe(TestUsers.otherTenant.tenantId);
  });

  test("writeAs(SYSTEM) succeeds from a systemScope handler", async () => {
    const result = await stack.http.writeOk<Identity>(
      "idswitch-probe-system:write:write-as-system",
      {},
      TestUsers.admin,
    );
    expect(result.roles).toContain("system");
  });
});

describe("nested identity switches — no transitive grant", () => {
  test("outer-with-hatch -> inner-no-hatch -> target: overall fails with access_denied", async () => {
    const err = await stack.http.writeErr(
      "idswitch-probe:write:outer-with-hatch",
      { innerHasHatch: false },
      user,
    );
    expect(err.code).toBe("access_denied");
  });

  test("outer-with-hatch -> inner-with-hatch -> target: succeeds (control)", async () => {
    const result = await stack.http.writeOk<Identity>(
      "idswitch-probe:write:outer-with-hatch",
      { innerHasHatch: true },
      user,
    );
    expect(result.roles).toContain("system");
  });
});

describe("hooks are gated independently of the handler they fire on", () => {
  // The hook runs inside the write's transaction: its denial must undo the write.
  test.each([
    ["SYSTEM", "hook-target-with-hatch", "should-roll-back", hookNoEscapeHatchOutcomes],
    [
      "cross-tenant",
      "hook-foreign-target-with-hatch",
      "should-roll-back-foreign",
      hookForeignNoEscapeHatchOutcomes,
    ],
  ])(
    "hook WITHOUT escapeHatch does not inherit the handler's grant for a %s writeAs",
    async (_title, handler, label, outcomes) => {
      const err = await stack.http.writeErr(`idswitch-probe:write:${handler}`, { label }, user);
      expect(err.code).toBe("access_denied");
      expect(outcomes).toEqual([{ threw: true }]);
      expect(await selectMany(stack.db, hookThingTable, { label })).toEqual([]);
    },
  );

  test("hook WITH escapeHatch reaches SYSTEM even when the handler itself has none", async () => {
    const result = await stack.http.writeOk<{ id: string }>(
      "idswitch-probe:write:hook-target-without-hatch",
      { label: "should-commit" },
      user,
    );
    expect(result.id).toBeDefined();
    expect(hookWithEscapeHatchOutcomes).toEqual([{ ok: true }]);
  });
});

describe("r.authClaims hook context — queryAs only reaches the claims user itself", () => {
  test("queryAs(self) passes, queryAs(foreign tenant) is denied", async () => {
    await stack.dispatcher.resolveAuthClaims(user);

    expect(authClaimsSwitchOutcomes).toEqual([
      { selfOk: true, foreignReason: "identity_switch_denied" },
    ]);
  });
});
