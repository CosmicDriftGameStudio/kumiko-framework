import { describe, expect, test } from "bun:test";
import type { SourceFile } from "ts-morph";
import {
  findGlobalUserWritesMissingMembershipCheck,
  findMembershipMintsMissingStrip,
  findRoleInputHandlers,
  findUntestedRoleHandlers,
} from "../guard-tenant-escalation";
import { memoryProject } from "./source-fixtures";

type Files = Record<string, string>;

const src = (path: string) => `/r/packages/bundled-features/src/${path}`;
const sources = (files: Files): SourceFile[] => memoryProject(files).getSourceFiles();

const PREAMBLE = `
declare function defineWriteHandler(cfg: unknown): unknown;
declare const r: { writeHandler(cfg: unknown): unknown };
declare function fetchOne(...a: unknown[]): Promise<unknown>;
declare function isSystemAdminActor(u: unknown): boolean;
declare function denyIfTargetBeyondAdminReach(...a: unknown[]): Promise<unknown>;
declare const access: { admin: string[]; systemAdmin: string[] };
declare const tenantMembershipsTable: unknown;
declare const userTable: unknown;
declare const z: any;
`;

/** A write handler; `name` and `access` are source text, `access: ""` omits the property. */
function handler(opts: {
  name?: string;
  schema?: string;
  access?: string;
  body?: string;
  register?: string;
}): string {
  const access = opts.access ?? "{ roles: access.admin }";
  return `
${opts.register ?? "export const h = defineWriteHandler"}({
	name: ${opts.name ?? '"restrict-account"'},
	schema: ${opts.schema ?? "z.object({ userId: z.string().uuid() })"},
	${access && `access: ${access},`}
	handler: async (event: any, ctx: any) => {
		${opts.body ?? ""}
		return { isSuccess: true, data: {} };
	},
});
`;
}

const RAW = "ctx.db.unsafeRawAllTenants()";
const readUser = (db = RAW) => `await fetchOne(${db}, userTable, { id: event.payload.userId });`;

const roleHandler = (name: string, fields: string, register?: string) =>
  PREAMBLE +
  handler({
    name: `"${name}"`,
    schema: `z.object({ ${fields} })`,
    access: '{ roles: ["SystemAdmin"] }',
    register,
  });

const ADD_MEMBER = roleHandler("addMember", "userId: z.string(), roles: z.array(z.string())");
const CREATE_USER = roleHandler("user:create", "email: z.string(), roles: z.array(z.string())");
const REGISTRAR = roleHandler("member:add", "roles: z.array(z.string())", "r.writeHandler");

const namedTest = (title: string, ...voids: string[]) =>
  `test("${title}", () => { ${voids.map((v) => `void ${v};`).join(" ")} });`;

describe("Check A: role-input handlers need an escalation test", () => {
  test.each<[string, Files, string[]]>([
    [
      "a role-input handler with no escalation test",
      { [src("foo/handlers/add.write.ts")]: ADD_MEMBER },
      ["addMember"],
    ],
    // Regression for the weak-name-match class of the original incident: t.includes(f) matched
    // every test file that contained "createTestStack()" (substring "create") AND mentioned
    // "SystemAdmin" somewhere, without any single test exercising the combination.
    [
      "only a raw substring in an unrelated test (word-boundary regression)",
      {
        [src("user/handlers/create.write.ts")]: CREATE_USER,
        [src("unrelated/__tests__/admin.integration.test.ts")]: `
const stack = createTestStack();
${namedTest("some unrelated admin check", '"SystemAdmin"', "stack")}
`,
      },
      ["user:create"],
    ],
    [
      "a test without a reserved-role literal does not count as coverage",
      {
        [src("foo/handlers/add.write.ts")]: ADD_MEMBER,
        [src("foo/__tests__/foo.test.ts")]: namedTest(
          "addMember happy path",
          '"addMember"',
          '"Admin"',
        ),
      },
      ["addMember"],
    ],
    [
      "an r.writeHandler role-input handler without a test",
      { [src("member/handlers/add.write.ts")]: REGISTRAR },
      ["member:add"],
    ],
  ])("flags: %s", (_name, files, expected) => {
    expect(findUntestedRoleHandlers(sources(files)).map((h) => h.name)).toEqual(expected);
  });

  test.each<[string, Files]>([
    [
      "a test references the handler name + a reserved role",
      {
        [src("foo/handlers/add.write.ts")]: ADD_MEMBER,
        [src("foo/__tests__/foo.integration.test.ts")]: namedTest(
          "addMember rejects reserved roles",
          '"SystemAdmin"',
          '"addMember"',
        ),
      },
    ],
    [
      "a colon-named handler matched via its last segment (user:create -> create)",
      {
        [src("user/handlers/create.write.ts")]: CREATE_USER,
        [src("auth/__tests__/multi-roles.integration.test.ts")]: namedTest(
          "create blocks reserved roles",
          "UserHandlers.create",
          '"SystemAdmin"',
        ),
      },
    ],
    [
      "an r.writeHandler with a test naming the handler and a reserved role",
      {
        [src("member/handlers/add.write.ts")]: REGISTRAR,
        [src("member/__tests__/add.integration.test.ts")]: namedTest(
          "member:add rejects reserved roles",
          '"SystemAdmin"',
          '"add"',
        ),
      },
    ],
  ])("passes when %s", (_name, files) => {
    expect(findUntestedRoleHandlers(sources(files))).toEqual([]);
  });

  test.each<[string, string, string[]]>([
    [
      "ignores write handlers without a role/roles field",
      roleHandler("setThing", "title: z.string(), body: z.string()"),
      [],
    ],
    [
      "resolves an outlined schema const (schema: FooSchema shape)",
      `${PREAMBLE}
const AddMemberSchema = z.object({ userId: z.string(), roles: z.array(z.string()) });
${handler({ name: '"addMember"', schema: "AddMemberSchema" })}`,
      ["addMember"],
    ],
  ])("%s", (_name, source, expected) => {
    const found = findRoleInputHandlers(sources({ [src("foo/handlers/add.write.ts")]: source }));
    expect(found.map((h) => h.name)).toEqual(expected);
  });
});

describe("Check B: membership-derived JWT mints must strip reserved roles", () => {
  const mint = (declarations: string, session: string) => `
${declarations}
declare const globalRoles: string[];
declare const chosen: { roles: string[]; tenantId: string };
type SessionUser = { id: string; tenantId: string; roles: readonly string[] };
const session: SessionUser = { id: "u", tenantId: chosen.tenantId, roles: ${session} };
`;
  const merged = (membershipRoles: string) =>
    `Array.from(new Set([...globalRoles, ...${membershipRoles}]))`;
  const unstripped = mint("", merged("chosen.roles"));
  const LOGIN = src("auth/handlers/login.write.ts");

  test.each<[string, string, string]>([
    ["a membership merge mint that skips the strip", LOGIN, unstripped],
    [
      "an auth-session result minted from invitationRole without strip",
      src("auth/handlers/invite.write.ts"),
      `
declare const invitationRole: string;
declare const userId: string;
declare const invitationTenantId: string;
const r = { kind: "auth-session" as const, session: { id: userId, tenantId: invitationTenantId, roles: [invitationRole] } };
`,
    ],
    [
      "a strip mentioned only in a comment does not count",
      LOGIN,
      `// stripForbiddenMembershipRoles runs elsewhere
${mint("", "[...globalRoles, ...chosen.roles]")}`,
    ],
  ])("flags: %s", (_name, path, source) => {
    expect(findMembershipMintsMissingStrip(sources({ [path]: source }))).toHaveLength(1);
  });

  test.each<[string, string, string]>([
    [
      "the mint calls stripForbiddenMembershipRoles",
      LOGIN,
      mint(
        "declare const stripForbiddenMembershipRoles: (r: readonly string[]) => readonly string[];",
        merged("stripForbiddenMembershipRoles(chosen.roles)"),
      ),
    ],
    [
      "a buildSessionRoles call counts as the strip",
      LOGIN,
      mint(
        "declare const buildSessionRoles: (g: string[], m: string[]) => string[];",
        "buildSessionRoles(globalRoles, chosen.roles)",
      ),
    ],
    [
      "a constant-role mint (no membership source — signup-confirm shape)",
      src("auth/handlers/signup-confirm.write.ts"),
      `
declare const INITIAL_SIGNUP_ROLES: readonly string[];
declare const provisioned: { userId: string; tenantId: string };
type SessionUser = { id: string; tenantId: string; roles: readonly string[] };
const session: SessionUser = { id: provisioned.userId, tenantId: provisioned.tenantId, roles: [...INITIAL_SIGNUP_ROLES] };
`,
    ],
    [
      "a session reconstructed from JWT claims (payload.roles, not membership)",
      "/r/packages/framework/src/api/auth-middleware.ts",
      `
declare const payload: { id: string; tenantId: string; roles: string[] };
type SessionUser = { id: string; tenantId: string; roles: readonly string[] };
const user: SessionUser = { id: payload.id, tenantId: payload.tenantId, roles: payload.roles };
`,
    ],
    ["test files are ignored", src("auth/__tests__/login.test.ts"), unstripped],
    [
      "mint and membership patterns inside comments are ignored",
      "/r/packages/guards/src/guard-doc.ts",
      `
/**
 * Mints \`kind: "auth-session"\` from membership.roles.
 */
export const noop = 1;
`,
    ],
  ])("passes: %s", (_name, path, source) => {
    expect(findMembershipMintsMissingStrip(sources({ [path]: source }))).toHaveLength(0);
  });
});

describe("Check C: TenantAdmin user writes through a global db accessor need a membership check", () => {
  const GATE = `if (!isSystemAdminActor(event.user)) { await fetchOne(${RAW}, tenantMembershipsTable, { userId: event.payload.userId, tenantId: event.user.tenantId }); }`;
  const ungated = PREAMBLE + handler({ body: readUser() });
  const gated = PREAMBLE + handler({ body: `${GATE}\n${readUser()}` });
  const reading = (body: string) => PREAMBLE + handler({ body });
  const RESTRICT = src("user-data-rights/handlers/restrict-account.write.ts");
  const LIFT = src("user-data-rights/handlers/lift-restriction.write.ts");
  const FOO = src("foo/handlers/scoped.write.ts");
  const userNames = (path: string, source: string) =>
    findGlobalUserWritesMissingMembershipCheck(sources({ [path]: source })).map((g) => g.name);

  test.each<[string, string, string, string]>([
    ["the ungated handler", RESTRICT, ungated, "restrict-account"],
    // `name` is fallback-labeled, not a skip precondition (factory-built handlers).
    [
      "a non-literal `name` expression (toggle-enabled.write.ts shape)",
      src("tenant/handlers/toggle-enabled.write.ts"),
      `${PREAMBLE}declare const enable: boolean;
${handler({ name: 'enable ? "enable" : "disable"', body: readUser() })}`,
      "toggle-enabled.write.ts",
    ],
    [
      "the user read via ctx.db.global(userTable)",
      RESTRICT,
      reading("await ctx.db.global(userTable).fetchOne({ id: event.payload.userId });"),
      "restrict-account",
    ],
    [
      "the user read via ctx.db.unsafeRaw()",
      RESTRICT,
      reading(readUser("ctx.db.unsafeRaw()")),
      "restrict-account",
    ],
    [
      "a bare denyIfTargetBeyondAdminReach call, return value never consumed (no-op gate)",
      RESTRICT,
      reading(`await denyIfTargetBeyondAdminReach(event, ctx);\n${readUser()}`),
      "restrict-account",
    ],
    // The real handler is openToAll with a runtime isAdminActor() gate, not access.admin —
    // keying the check on the access preset alone would have missed the very bug it exists for.
    [
      "an openToAll handler with a payload userId",
      RESTRICT,
      PREAMBLE + handler({ access: "{ roles: undefined, openToAll: true }", body: readUser() }),
      "restrict-account",
    ],
    [
      "only the ungated one when a file holds both handlers",
      FOO,
      gated +
        handler({
          name: '"ungated-twin"',
          body: readUser(),
          register: "export const h2 = defineWriteHandler",
        }),
      "ungated-twin",
    ],
    [
      "an ungated r.writeHandler user write",
      RESTRICT,
      PREAMBLE + handler({ body: readUser(), register: "r.writeHandler" }),
      "restrict-account",
    ],
  ])("flags: %s", (_name, path, source, expected) => {
    expect(userNames(path, source)).toEqual([expected]);
  });

  test.each<[string, string, string]>([
    ["the lift-restriction membership gate", LIFT, gated],
    [
      "gated via denyIfTargetBeyondAdminReach with its return value consumed",
      LIFT,
      reading(`const outside = await denyIfTargetBeyondAdminReach(${RAW}, event.user, event.payload.userId);
if (outside) return outside;
${readUser()}`),
    ],
    ...["access.systemAdmin", "access.system", "access.privileged"].map(
      (roles): [string, string, string] => [
        `platform-wide-only handlers (${roles}), no tenant to cross`,
        src("sessions/handlers/revoke.write.ts"),
        PREAMBLE + handler({ access: `{ roles: ${roles} }`, body: readUser() }),
      ],
    ),
    ["handlers staying inside the tenant-filtered ctx.db", FOO, reading(readUser("ctx.db"))],
    // engine/access.ts treats undefined access as unreachable.
    [
      "a handler with no access property at all (deny-all)",
      FOO,
      PREAMBLE + handler({ access: "", body: readUser() }),
    ],
    [
      "handlers that don't target another user by id",
      FOO,
      PREAMBLE + handler({ schema: "z.object({ reason: z.string() })", body: readUser() }),
    ],
    ["test files", src("foo/__tests__/restrict.test.ts"), ungated],
    // Not a user-row read (cancel-invitation.write.ts shape).
    [
      "a unsafeRawAllTenants() read against an unrelated global table",
      src("user-data-rights/handlers/cancel-invitation.write.ts"),
      `${PREAMBLE}declare const tenantInvitationsTable: unknown;
${handler({
  name: '"cancel-invitation"',
  schema: "z.object({ invitationId: z.string(), userId: z.string().uuid() })",
  body: `await fetchOne(${RAW}, tenantInvitationsTable, { id: event.payload.invitationId });`,
})}`,
    ],
  ])("passes: %s", (_name, path, source) => {
    expect(userNames(path, source)).toEqual([]);
  });
});
