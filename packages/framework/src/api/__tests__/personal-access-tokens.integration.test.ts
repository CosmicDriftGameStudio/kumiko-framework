// A personal access token stays in its own tenant and on the dispatch routes. Every case also
// sends the same call with a normal session, which must pass.

import { describe, expect, test } from "bun:test";
import {
  probeWriteHandler,
  setupTestStackForSuite,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { selectMany } from "../../db/query.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import {
  createEntity,
  createSystemUser,
  createTextField,
  defineEntityCreateHandler,
  defineEntityListHandler,
  defineEntityUpdateHandler,
  defineFeature,
  defineQueryHandler,
  type HandlerContext,
  type SessionUser,
} from "../../engine/index.ts";
import { AccessDeniedError } from "../../errors/index.ts";
import { append, eventsTable } from "../../event-store/index.ts";
import { runAsAgentToolCallEntry } from "../request-context.ts";
import {
  ACCESS_DENIED,
  type DispatchEntry,
  dispatch,
  OTHER_TENANT,
  okBody,
  probeQueryHandler,
  refusalOf,
  send,
} from "./api-stage.ts";

const REASON = "token-session probe for a cross-tenant door";
const crossTenantReads = { reason: REASON, grants: ["crossTenantReads"] } as const;
const unsafeRaw = { reason: REASON, grants: ["unsafeRaw"] } as const;
const systemIdentity = { reason: REASON, grants: ["systemIdentity"] } as const;

const admins = { access: { roles: ["Admin"] } };
// A convention handler with escapeHatch reaches every tenant, so only an operator may call it.
const operatorsEverywhere = {
  access: { roles: ["SystemAdmin"] },
  escapeHatch: { reason: REASON },
};

const title = createTextField({ required: true, personal: false, reason: "test_fixture" });
const noteEntity = createEntity({ name: "note", table: "pat_notes", fields: { title } });
const hookedEntity = createEntity({ name: "hooked", table: "pat_hooked", fields: { title } });
const catalogEntity = createEntity({
  name: "catalog",
  table: "pat_catalog",
  tenancy: "global",
  systemStream: true,
  fields: { title },
});
const noteTable = buildEntityTable(noteEntity);
const hookedTable = buildEntityTable(hookedEntity);

const empty = z.object({});
const mayNameTenant = z.object({ tenantIdOverride: z.string().optional() });

const tokenFeature = defineFeature("token", (r) => {
  r.entity(noteEntity);
  r.writeHandler(defineEntityCreateHandler("note", noteEntity, admins));
  r.writeHandler(defineEntityUpdateHandler("note", noteEntity, operatorsEverywhere));
  r.queryHandler(defineEntityListHandler("note", noteEntity, operatorsEverywhere));

  r.queryHandler(
    defineQueryHandler({
      ...admins,
      name: "count-everywhere",
      schema: empty,
      escapeHatch: crossTenantReads,
      handler: async (_query, ctx) => ({ count: await ctx.crossTenantReads.count(noteTable) }),
    }),
  );
  r.queryHandler({
    ...admins,
    name: "raw",
    schema: empty,
    escapeHatch: unsafeRaw,
    handler: async (_query, ctx) => {
      ctx.db.unsafeRawAllTenants();
      return { reachedRaw: true };
    },
  });
  r.writeHandler({
    ...admins,
    name: "raw",
    schema: empty,
    escapeHatch: unsafeRaw,
    handler: async (_event, ctx) => {
      ctx.db.unsafeRawAllTenants();
      return { isSuccess: true, data: { reachedRaw: true } };
    },
  });
  // Shaped like a report: its own tenant, unless a SystemAdmin names another one.
  r.queryHandler({
    name: "report",
    schema: mayNameTenant,
    access: { roles: ["Admin", "SystemAdmin"] },
    escapeHatch: crossTenantReads,
    handler: async (_query, ctx) => {
      const notes = await ctx.db.selectMany<{ title: string }>(noteTable, {});
      return { titles: notes.map((note) => note.title) };
    },
  });
  r.writeHandler(
    probeWriteHandler("report", mayNameTenant, async () => ({ ran: true }), [
      "Admin",
      "SystemAdmin",
    ]),
  );

  r.queryHandler({
    ...probeQueryHandler("plain", []),
    access: { openToAll: { reason: "probe target of the identity switch" } },
  });
  // The grant opens the switch, a token still stays in its tenant.
  r.queryHandler({
    ...admins,
    name: "switch-identity",
    schema: z.object({ into: z.enum(["own tenant", "other tenant"]) }),
    escapeHatch: systemIdentity,
    handler: async (query, ctx) => {
      const tenant = query.payload.into === "own tenant" ? query.user.tenantId : OTHER_TENANT;
      return ctx.dispatch.queryAs(createSystemUser(tenant), "token:query:plain", {});
    },
  });
  r.queryHandler({
    ...admins,
    name: "projection-everywhere",
    schema: empty,
    escapeHatch: systemIdentity,
    handler: async (_query, ctx) =>
      ctx.dispatch.queryProjection("token:projection:none", { unsafeAllTenants: true }),
  });

  r.entity(hookedEntity);
  r.writeHandler(defineEntityCreateHandler("hooked", hookedEntity, admins));
  r.hook({
    type: "postSave",
    target: "hooked:create",
    phase: "inTransaction",
    escapeHatch: unsafeRaw,
    handler: async (_result, ctx) => {
      // Hooks are typed against AppContext, the runtime object is a HandlerContext. @cast-boundary
      (ctx as unknown as HandlerContext).db.unsafeRawAllTenants();
    },
  });

  r.queryHandler(probeQueryHandler("not-granted", ["Admin"]));
  r.httpRoute({
    method: "GET",
    path: "/private",
    anonymous: false,
    handler: (c) => c.json({ ok: true }),
  });
});

const systemFeature = defineFeature("system-scope", (r) => {
  r.systemScope();
  r.queryHandler(probeQueryHandler("ping", ["Admin"]));
  r.entity(catalogEntity);
  r.writeHandler(defineEntityCreateHandler("catalog", catalogEntity, admins));
  r.queryHandler(defineEntityListHandler("catalog", catalogEntity, admins));
});

// Every handler except "not-granted", so a refusal comes from the tenant rule, not from this list.
const GRANTED = [
  "token:write:note:create",
  "token:write:note:update",
  "token:query:note:list",
  "token:write:hooked:create",
  "token:query:count-everywhere",
  "token:query:raw",
  "token:write:raw",
  "token:query:report",
  "token:write:report",
  "token:query:plain",
  "token:query:switch-identity",
  "token:query:projection-everywhere",
  "system-scope:query:ping",
  "system-scope:query:catalog:list",
];

const usersByToken = new Map<string, SessionUser>();

/** Somebody of a new tenant, with a session (`user`) and with a token of the same account. */
function accountWithToken(...roles: string[]) {
  const user = userOfNewTenant(roles);
  const tokenId = crypto.randomUUID();
  const token = `kpat_${tokenId}`;
  const tokenUser = { ...user, pat: { tokenId, scopes: [], allowedQns: GRANTED } };
  usersByToken.set(token, tokenUser);
  return { user, token, tokenId, tokenUser };
}

const stack = setupTestStackForSuite(() => ({
  features: [tokenFeature, systemFeature],
  extraRoutes: [
    { method: "GET", path: "/api/extra", entry: "user", handler: (c) => c.json({ ok: true }) },
  ],
  authConfig: {
    // Nobody signs in here, so the membership query is never asked.
    membershipQuery: "token:query:nonexistent",
    tokenVerifier: async (token) => usersByToken.get(token) ?? null,
  },
}));

const createNote = (user: SessionUser, title: string) =>
  stack.http.writeOk("token:write:note:create", { title }, user);

describe("a token on the doors to other tenants", () => {
  const TENANT_BOUND = `${ACCESS_DENIED} (token_session_tenant_bound)`;
  const ADMIN = ["Admin"];
  const OPERATOR = ["Admin", "SystemAdmin"];
  const elsewhere = { tenantIdOverride: OTHER_TENANT };

  test.each<[string, string[], DispatchEntry, string, object]>([
    ["crossTenantReads", ADMIN, "query", "token:query:count-everywhere", {}],
    ["a feature of system scope", ADMIN, "query", "system-scope:query:ping", {}],
    ["tenantIdOverride in a query", OPERATOR, "query", "token:query:report", elsewhere],
    ["tenantIdOverride in a write", OPERATOR, "write", "token:write:report", elsewhere],
    ["a convention list everywhere", OPERATOR, "query", "token:query:note:list", {}],
    [
      "the system's identity in another tenant",
      ADMIN,
      "query",
      "token:query:switch-identity",
      { into: "other tenant" },
    ],
  ])("%s: refused, a session passes", async (_door, roles, entry, type, payload) => {
    const { user, token } = accountWithToken(...roles);
    expect(await refusalOf(await dispatch(stack, entry, type, payload, { token }))).toBe(
      TENANT_BOUND,
    );
    const bySession = await dispatch(stack, entry, type, payload, { as: user });
    expect(await refusalOf(bySession)).toBe("200");
  });

  test.each<[DispatchEntry]>([["query"], ["write"]])(
    "unsafeRaw in a %s: refused, a session passes",
    async (entry) => {
      const { user, token } = accountWithToken("Admin");
      const raw = (call: { token: string } | { as: SessionUser }) =>
        dispatch(stack, entry, `token:${entry}:raw`, {}, call);
      expect(await refusalOf(await raw({ token }))).toBe(ACCESS_DENIED);
      expect(await refusalOf(await raw({ as: user }))).toBe("200");
    },
  );

  test("a convention update everywhere: refused without a change, a session passes", async () => {
    const { user, token } = accountWithToken("Admin", "SystemAdmin");
    const { id } = await createNote(user, "before");
    const titles = async () => {
      const notes = await selectMany<{ title: string }>(stack.db, noteTable, { id });
      return notes.map((note) => note.title);
    };
    const type = "token:write:note:update";
    const patch = { id, version: 1, changes: { title: "after" } };
    expect(await refusalOf(await dispatch(stack, "write", type, patch, { token }))).toBe(
      TENANT_BOUND,
    );
    expect(await titles()).toEqual(["before"]);
    await okBody(await dispatch(stack, "write", type, patch, { as: user }));
    expect(await titles()).toEqual(["after"]);
  });

  test("a hook with unsafeRaw: refused and nothing stored, a session passes", async () => {
    const { user, token } = accountWithToken("Admin");
    const stored = () => selectMany(stack.db, hookedTable, { tenantId: user.tenantId });
    const create = (call: { token: string } | { as: SessionUser }) =>
      dispatch(stack, "write", "token:write:hooked:create", { title: "t" }, call);
    expect(await refusalOf(await create({ token }))).toBe(ACCESS_DENIED);
    expect(await stored()).toEqual([]);
    await okBody(await create({ as: user }));
    expect(await stored()).toHaveLength(1);
  });

  test("a global catalog of a system-scope feature: refused, a session sees it", async () => {
    const { user, token } = accountWithToken("Admin");
    await stack.http.writeOk("system-scope:write:catalog:create", { title: "shared" }, user);
    const list = "system-scope:query:catalog:list";
    expect(await refusalOf(await dispatch(stack, "query", list, {}, { token }))).toBe(TENANT_BOUND);
    const bySession = await okBody(await dispatch(stack, "query", list, {}, { as: user }));
    expect(bySession).toMatchObject({ data: { rows: [{ title: "shared" }] } });
  });

  test("an X-Tenant header that names another tenant is refused, its own passes", async () => {
    const { user, token } = accountWithToken("Admin");
    const naming = (tenantId: string) =>
      dispatch(
        stack,
        "query",
        "token:query:plain",
        {},
        { token, headers: { "x-tenant": tenantId } },
      );
    expect(await refusalOf(await naming(OTHER_TENANT))).toBe(
      "400 tenant_mismatch auth.errors.tenantMismatch",
    );
    expect(await refusalOf(await naming(user.tenantId))).toBe("200");
  });

  test("in its own tenant a token reads and switches identity", async () => {
    const { user, token } = accountWithToken("Admin");
    await createNote(user, "own");
    await createNote(accountWithToken("Admin").user, "of another tenant");
    const report = (payload: object) =>
      dispatch(stack, "query", "token:query:report", payload, { token });
    expect(await okBody(await report({}))).toMatchObject({ data: { titles: ["own"] } });
    expect(await refusalOf(await report(elsewhere))).toBe(TENANT_BOUND);

    const into = { into: "own tenant" };
    const switched = await dispatch(stack, "query", "token:query:switch-identity", into, { token });
    expect(await okBody(switched)).toMatchObject({ data: { ok: true } });
  });
});

// No request is open here, so only the user's own `pat` can keep the doors shut.
describe("a token user dispatched outside a request", () => {
  const { user, tokenUser } = accountWithToken("Admin");

  test.each([
    ["a feature of system scope", "system-scope:query:ping", {}],
    ["crossTenantReads", "token:query:count-everywhere", {}],
    ["unsafeRaw", "token:query:raw", {}],
    [
      "the system's identity in another tenant",
      "token:query:switch-identity",
      { into: "other tenant" },
    ],
  ])("%s: refused, a session user passes", async (_door, type, payload) => {
    const refused = stack.dispatcher.query(type, payload, tokenUser);
    await expect(refused).rejects.toBeInstanceOf(AccessDeniedError);
    expect(await stack.dispatcher.query(type, payload, user)).toBeDefined();
  });

  test("a projection of all tenants is refused", async () => {
    const read = stack.dispatcher.query("token:query:projection-everywhere", {}, tokenUser);
    await expect(read).rejects.toBeInstanceOf(AccessDeniedError);
  });

  test("a hook with unsafeRaw is refused and stores nothing", async () => {
    const create = "token:write:hooked:create";
    const result = await stack.dispatcher.write(create, { title: "x" }, tokenUser);
    expect(result).toMatchObject({ isSuccess: false, error: { code: "access_denied" } });
    const { tenantId } = tokenUser;
    expect(await selectMany(stack.db, hookedTable, { tenantId })).toEqual([]);
  });
});

describe("what a token may call at all", () => {
  test("a handler outside its grant is refused, a session passes", async () => {
    const { user, token } = accountWithToken("Admin");
    const call = (who: { token: string } | { as: SessionUser }) =>
      dispatch(stack, "query", "token:query:not-granted", {}, who);
    expect(await refusalOf(await call({ token }))).toBe(ACCESS_DENIED);
    expect(await refusalOf(await call({ as: user }))).toBe("200");
  });

  const DISPATCH_ONLY = `${ACCESS_DENIED} (pat_dispatcher_routes_only)`;

  test.each(["/private", "/api/extra"])("%s needs a real session", async (path) => {
    const { user, token } = accountWithToken("Admin");
    expect(await refusalOf(await send(stack, `GET ${path}`, { token }))).toBe(DISPATCH_ONLY);
    expect(await okBody(await send(stack, `GET ${path}`, { as: user }))).toEqual({ ok: true });
  });

  test("/api/sse is refused before the stream opens", async () => {
    const { token } = accountWithToken("Admin");
    expect(await refusalOf(await send(stack, "GET /api/sse", { token }))).toBe(DISPATCH_ONLY);
  });
});

describe("the channel every event carries", () => {
  test("a session, a token, an MCP call and an in-app agent each leave their own", async () => {
    const { user, token, tokenId } = accountWithToken("Admin");
    const type = "token:write:note:create";
    const byDispatcher = () => stack.dispatcher.write(type, { title: "agent" }, user);
    await createNote(user, "ui");
    await okBody(await dispatch(stack, "write", type, { title: "api" }, { token }));
    await runAsAgentToolCallEntry(byDispatcher, "mcp");
    await runAsAgentToolCallEntry(byDispatcher);

    const events = await selectMany<{ metadata: { channel?: string; patId?: string } }>(
      stack.db,
      eventsTable,
      { tenantId: user.tenantId, aggregateType: "note" },
      { orderBy: { col: "id", direction: "asc" } },
    );
    expect(events.map(({ metadata }) => [metadata.channel, metadata.patId])).toEqual([
      ["ui", undefined],
      ["api", tokenId],
      ["mcp", undefined],
      ["agent", undefined],
    ]);
  });

  test("a channel or token id supplied by the caller is dropped", async () => {
    const { id: userId, tenantId } = userOfNewTenant(["Admin"]);
    const stored = await append(stack.db, {
      aggregateId: crypto.randomUUID(),
      aggregateType: "forged",
      tenantId,
      expectedVersion: 0,
      type: "forged.created",
      payload: {},
      metadata: { userId, channel: "mcp", patId: "forged-token" },
    });
    expect(stored.metadata).toMatchObject({ userId });
    expect(stored.metadata.channel).toBeUndefined();
    expect(stored.metadata.patId).toBeUndefined();
  });
});
