// ctx.dispatch.queryAs/writeAs as anyone but the caller (or the caller with fewer roles) needs
// r.systemScope() or a systemIdentity grant, declared by the very handler or hook that switches.
import { beforeEach, describe, expect, test } from "bun:test";
import { colleagueOf } from "@cosmicdrift/kumiko-testing/helpers";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import * as z from "zod";
import {
  createSystemUser,
  defineFeature,
  defineWriteHandler,
  type HandlerContext,
  type SessionUser,
  stepsPipeline,
} from "../../engine/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { asWriteResult, pipelineStage, widgetExecutor } from "./pipeline-stage.ts";

const { user } = TestUsers;
const otherTenantId = TestUsers.otherTenant.tenantId;
const colleague = colleagueOf(user, ["User"]);
const adminColleague = colleagueOf(user, ["Admin"]);
const editor = colleagueOf(user, ["User", "Editor"]);
const systemOf = ({ tenantId }: SessionUser) => createSystemUser(tenantId);
const abroad = (caller: SessionUser): SessionUser => ({ ...caller, tenantId: otherTenantId });

const WHOAMI = { write: "idswitch:write:whoami", query: "idswitch:query:whoami" };
const access = { roles: ["system", "User", "Admin"] };
const schema = z.object({});
const DENIED = { code: "access_denied", details: { reason: "identity_switch_denied" } };
const SYSTEM_DENIED = {
  code: "access_denied",
  details: { reason: "system_identity_switch_denied" },
};

type IdentityOf = (caller: SessionUser) => SessionUser;
type Verb = "write" | "query";
type Dispatch = Pick<HandlerContext["dispatch"], "writeAs" | "queryAs">;
type Step = (ctx: HandlerContext, user: SessionUser) => Promise<unknown>;
type HookStep = (dispatch: Dispatch) => Promise<unknown>;

// What the handlers of this test do, in the order they are reached.
let steps: Step[] = [];
let inHook: { declared?: HookStep; undeclared?: HookStep } = {};
type QueryAs = (user: SessionUser, query: string, payload: unknown) => Promise<unknown>;
let claimsQuery: (queryAs: QueryAs, user: SessionUser) => Promise<unknown>;

const switchTo =
  (identityOf: IdentityOf, verb: Verb = "write"): Step =>
  ({ dispatch }, caller) =>
    dispatch[`${verb}As`](identityOf(caller), WHOAMI[verb], {});
const readAsAdminOnly =
  (identity: SessionUser): Step =>
  ({ dispatch }) =>
    dispatch.queryAs(identity, "idswitch:query:admin-only", {});
const ownMembership: Step = ({ auth }, { id, tenantId }) =>
  auth.resolveActiveMembership(id, tenantId);

const declarations = {
  undeclared: {},
  "raw-only": { escapeHatch: { reason: "test: raw reads only", grants: ["unsafeRaw"] } },
  declared: { escapeHatch: { reason: "test: needs SYSTEM", grants: ["systemIdentity"] } },
} as const;

const switchFeature = defineFeature("idswitch", (r) => {
  r.requires.step("callFeature");
  const identity = ({ roles, tenantId }: SessionUser) => ({ roles, tenantId });
  r.queryHandler({
    name: "whoami",
    schema,
    access,
    handler: async (query) => identity(query.user),
  });
  r.writeHandler({
    name: "whoami",
    schema,
    access,
    handler: async (event) => ({ isSuccess: true, data: identity(event.user) }),
  });
  r.queryHandler({
    name: "admin-only",
    schema,
    access: { roles: ["Admin"] },
    handler: async () => ({ ok: true }),
  });

  for (const [name, declaration] of Object.entries(declarations)) {
    r.queryHandler({
      name,
      schema,
      access,
      ...declaration,
      handler: async (query, ctx) => steps.shift()?.(ctx, query.user),
    });
    r.writeHandler({
      name,
      schema,
      access,
      ...declaration,
      handler: async (event, ctx) => asWriteResult(await steps.shift()?.(ctx, event.user)),
    });
    r.writeHandler(
      defineWriteHandler({
        name: `${name}-step`,
        schema,
        access,
        ...declaration,
        perform: stepsPipeline(({ r: { step } }) => [
          step.callFeature("inner", {
            handler: WHOAMI.write,
            payload: () => ({}),
            as: colleague,
          }),
          step.return(({ steps: done }) => ({ isSuccess: true, data: done["inner"] })),
        ]),
      }),
    );
  }

  for (const name of ["undeclared", "declared"] as const) {
    r.hook({
      type: "postSave",
      target: { allOf: "widget" },
      phase: "inTransaction",
      ...declarations[name],
      handler: async (_saved, { dispatch }) => {
        await inHook[name]?.(dispatch);
      },
    });
  }
  r.authClaims(async (claimsUser, { queryAs }) => {
    await claimsQuery(queryAs, claimsUser);
    return {};
  });
});

const stage = pipelineStage({ features: [switchFeature] });
const { stack } = stage;
beforeEach(() => {
  steps = [];
  inHook = {};
});

type Name = keyof typeof declarations | "undeclared-step" | "declared-step";
function run(verb: Verb, name: Name, script: readonly Step[], caller: SessionUser = user) {
  steps = [...script];
  return stack.http[`${verb}Ok`]<unknown>(`idswitch:${verb}:${name}`, {}, caller);
}
function refusal(verb: Verb, name: Name, script: readonly Step[], caller: SessionUser = user) {
  steps = [...script];
  return stack.http[`${verb}Err`](`idswitch:${verb}:${name}`, {}, caller);
}

describe.each<[Verb]>([["write"], ["query"]])("%sAs", (verb) => {
  const { tenantId } = user;
  test.each<[string, IdentityOf, object, object]>([
    ["SYSTEM", systemOf, { roles: ["system"], tenantId }, SYSTEM_DENIED],
    ["a colleague", () => adminColleague, { roles: ["Admin"], tenantId }, DENIED],
    ["the caller in another tenant", abroad, { roles: ["User"], tenantId: otherTenantId }, DENIED],
  ])("%s needs a systemIdentity grant", async (_who, identityOf, seen, denied) => {
    const script = [switchTo(identityOf, verb)];
    for (const name of ["undeclared", "raw-only"] as const) {
      const refused = await refusal(verb, name, script);
      expect(refused).toMatchObject({ ...denied, httpStatus: 403 });
      expect(JSON.stringify(refused)).not.toContain(otherTenantId);
    }
    expect(await run(verb, "declared", script)).toEqual(seen);
  });

  test("the caller with the same or fewer roles is free, with more it is not", async () => {
    const withRoles = (...roles: string[]) => [switchTo((caller) => ({ ...caller, roles }), verb)];
    for (const roles of [["User", "Editor"], ["User"]]) {
      const seen = await run(verb, "undeclared", withRoles(...roles), editor);
      expect(seen).toEqual({ roles, tenantId });
    }
    const refused = await refusal(verb, "undeclared", withRoles("User", "Admin"), editor);
    expect(refused).toMatchObject(DENIED);
  });

  test("SYSTEM and another tenant are open to a feature with r.systemScope()", async () => {
    const { admin } = TestUsers;
    const call = verb === "write" ? stage.system.inHandler : stage.system.inQuery;
    expect(await call<unknown>(switchTo(systemOf, verb), admin)).toEqual({
      roles: ["system"],
      tenantId: admin.tenantId,
    });
    expect(await call<unknown>(switchTo(abroad, verb), admin)).toEqual({
      roles: admin.roles,
      tenantId: otherTenantId,
    });
  });
});

test("the target's own access check still applies to the assumed identity", async () => {
  const asAdmin = [readAsAdminOnly(adminColleague)];
  // The colleague may read it, but the caller may not become them.
  expect(await refusal("query", "undeclared", asAdmin)).toMatchObject(DENIED);
  expect(await run("query", "declared", asAdmin)).toEqual({ ok: true });

  const { code, details } = await refusal("query", "declared", [readAsAdminOnly(colleague)]);
  expect(code).toBe("access_denied");
  expect(isPlainObject(details) && details["reason"]).not.toBe("identity_switch_denied");
});

test("r.step.callFeature as a colleague needs the grant as well", async () => {
  expect(await refusal("write", "undeclared-step", [])).toMatchObject(DENIED);
  expect(await run("write", "declared-step", [])).toEqual({
    roles: ["User"],
    tenantId: user.tenantId,
  });
});

// No membershipQuery is wired here: the call passes the gate and fails behind it.
test("ctx.auth.resolveActiveMembership needs the grant as well", async () => {
  expect(await refusal("query", "undeclared", [ownMembership])).toMatchObject(SYSTEM_DENIED);
  expect((await refusal("query", "declared", [ownMembership])).code).not.toBe("access_denied");
});

test.each<[string, IdentityOf, IdentityOf, object]>([
  ["SYSTEM, by a handler running as SYSTEM", systemOf, systemOf, SYSTEM_DENIED],
  ["another tenant, by a handler running as a colleague", () => colleague, abroad, DENIED],
])("a grant does not reach nested handlers: %s", async (_case, outerAs, innerAs, denied) => {
  const nested = (inner: Name): Step[] => [
    ({ dispatch }, caller) => dispatch.writeAs(outerAs(caller), `idswitch:write:${inner}`, {}),
    switchTo(innerAs),
  ];
  expect(await refusal("write", "declared", nested("undeclared"))).toMatchObject(denied);
  expect(await run("write", "declared", nested("declared"))).toBeDefined();
});

describe("a postSave hook", () => {
  const save: Step = ({ db }, caller) => widgetExecutor.create({ name: "saved" }, caller, db);

  test.each<[string, SessionUser, object]>([
    ["SYSTEM", systemOf(user), SYSTEM_DENIED],
    ["another tenant", abroad(user), DENIED],
  ])("needs its own grant for %s, whatever its handler has", async (_who, identity, denied) => {
    const body: HookStep = (dispatch) => dispatch.writeAs(identity, WHOAMI.write, {});

    inHook = { undeclared: body };
    expect(await refusal("write", "declared", [save])).toMatchObject(denied);
    expect(await stage.widgetNames()).toEqual([]);

    const answers: unknown[] = [];
    inHook = { declared: async (dispatch) => answers.push(await body(dispatch)) };
    await run("write", "undeclared", [save]);
    const { roles, tenantId } = identity;
    expect(answers).toEqual([{ isSuccess: true, data: { roles, tenantId } }]);
    expect(await stage.widgetNames()).toEqual(["saved"]);
  });
});

test("an r.authClaims hook only queries as the user it resolves", async () => {
  claimsQuery = async (queryAs, self) => {
    expect(await queryAs(self, WHOAMI.query, {})).toEqual({
      roles: self.roles,
      tenantId: self.tenantId,
    });
    await expect(queryAs(abroad(self), WHOAMI.query, {})).rejects.toMatchObject(DENIED);
  };
  expect.assertions(2);
  await stack.dispatcher.resolveAuthClaims(user);
});
