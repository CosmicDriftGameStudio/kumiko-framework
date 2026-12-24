import { describe, expect, test } from "bun:test";
import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import type {
  AccessRule,
  QueryHandlerDef,
  WriteHandlerDef,
} from "@cosmicdrift/kumiko-types/handlers";
import type { OwnershipMap } from "@cosmicdrift/kumiko-types/ownership";
import * as z from "zod";
import { stubWrite } from "../../__tests__/boot-fixtures.ts";
import { plaintextText } from "../../__tests__/plaintext-fields.ts";
import { defineFeature } from "../../define-feature.ts";
import { CODEMOD_PLACEHOLDER_REASON_MARKER } from "../../escape-hatch-reason.ts";
import { createEntity, createTextField } from "../../factories.ts";
import { from } from "../../ownership.ts";
import { buildInsertSchema, buildUpdateSchema } from "../../schema-builder.ts";
import type { FeatureDefinition } from "../../types/index.ts";
import { validateAccessDeclarations } from "../access-declarations.ts";

const noteEntity = createEntity({
  name: "note",
  table: "fw2855_guard_notes",
  fields: { email: createTextField({ personal: "self", find: "none" }), title: plaintextText },
});

const openToAll = { openToAll: { reason: "any member may edit" } } as const;
const forMembers = {
  openToAll: { reason: "members share", personalData: "tenant-members" },
} as const;
const publicIntake = { roles: ["anonymous"], personalData: "public-intake" } as const;
const ADMIN: AccessRule = { roles: ["Admin"] };
const ANONYMOUS: AccessRule = { roles: ["anonymous"] };
const PER_IP = { per: "ip", limit: 5, windowSeconds: 60 } as const;
const UNLIMITED = { disabled: true, reason: "test" } as const;

const titleSchema = z.object({ title: z.string() });
const emailSchema = z.object({ email: z.string() });
const nameSchema = z.object({ name: z.string() });

type WriteOptions = Pick<WriteHandlerDef, "access" | "escapeHatch" | "rateLimit"> & {
  readonly schema?: z.ZodType;
  readonly entity?: EntityDefinition;
  readonly name?: string;
};
type ReadOptions = Pick<QueryHandlerDef, "access" | "escapeHatch" | "rateLimit">;

const writing = ({ entity = noteEntity, ...options }: WriteOptions) =>
  defineFeature("notes", (r) => {
    r.entity(entity);
    const handler = async () => ({ isSuccess: true as const, data: {} });
    r.writeHandler({ name: "note:update", schema: titleSchema, handler, ...options });
  });

const querying = (options: ReadOptions) =>
  defineFeature("notes", (r) => {
    r.entity(noteEntity);
    r.queryHandler({
      name: "note:list",
      schema: z.object({}),
      handler: async () => [],
      ...options,
    });
  });

const streaming = (options: ReadOptions) =>
  defineFeature("notes", (r) => {
    r.entity(noteEntity);
    const handler = async function* () {
      yield {};
    };
    r.streamHandler({ name: "note:watch", schema: z.object({}), handler, ...options });
  });

type RejectedCase = [name: string, feature: FeatureDefinition, ...patterns: RegExp[]];

function itRejects(cases: readonly RejectedCase[]) {
  test.each<RejectedCase>([...cases])("rejects %s", (_name, feature, ...patterns) => {
    for (const pattern of patterns) {
      expect(() => validateAccessDeclarations(feature)).toThrow(pattern);
    }
  });
}

function itAccepts(cases: readonly [name: string, feature: FeatureDefinition][]) {
  test.each([...cases])("accepts %s", (_name, feature) => {
    expect(() => validateAccessDeclarations(feature)).not.toThrow();
  });
}

const UPDATE = /\[Feature notes\] write handler "note:update"/;
const LIST = /\[Feature notes\] query handler "note:list"/;
const WATCH = /\[Feature notes\] stream handler "note:watch"/;

describe("reasons", () => {
  const openWith = (reason: string) => writing({ access: { openToAll: { reason } } });
  const writeHatch = (reason: string) =>
    writing({ access: ADMIN, escapeHatch: { reason, grants: ["globalWrites"] } });
  // Query and stream handlers can't reach db.global(), but the hatch lets them switch to SYSTEM.
  const asSystem = (reason: string): ReadOptions => ({
    access: ADMIN,
    escapeHatch: { reason, grants: ["systemIdentity"] },
  });

  itRejects([
    ["openToAll with an empty reason", openWith(""), UPDATE],
    ["openToAll with a placeholder reason", openWith("TODO"), /"note:update".*placeholder/],
    ["a write escapeHatch with an empty reason", writeHatch(""), UPDATE],
    ["a write escapeHatch with a placeholder", writeHatch("legacy"), /"note:update".*placeholder/],
    ["a query escapeHatch with an empty reason", querying(asSystem("")), LIST],
    [
      "a query escapeHatch with the unedited codemod placeholder",
      querying(asSystem(`reads across tenants (${CODEMOD_PLACEHOLDER_REASON_MARKER})`)),
      /replace the codemod placeholder/,
    ],
    ["a stream escapeHatch with an empty reason", streaming(asSystem("")), WATCH],
  ]);

  itAccepts([
    ["openToAll with a reason", openWith("internal signup form")],
    ["a write escapeHatch with a reason", writeHatch("cross-tenant note import job")],
    ["a query escapeHatch with a reason", querying(asSystem("cross-tenant note lookup for auth"))],
    ["a stream escapeHatch with a reason", streaming(asSystem("cross-tenant note tail for auth"))],
    [
      "an escapeHatch with another grant",
      querying({
        access: ADMIN,
        escapeHatch: { reason: "cross-tenant note lookup", grants: ["unsafeRaw"] },
      }),
    ],
  ]);
});

// The type forbids each of these; the boot check covers JSON and Designer input.
describe("declarations from untyped sources", () => {
  const reason = "cross-tenant note lookup";
  // @ts-expect-error openToAll takes a reason
  const openToAllFalse: AccessRule = { openToAll: false };
  // @ts-expect-error openToAll takes a reason
  const openToAllEmpty: AccessRule = { openToAll: {} };
  // @ts-expect-error `openToAll: true` was removed from AccessRule, it never grants access
  const openToAllTrue: AccessRule = { openToAll: true };
  // @ts-expect-error publicIntake was replaced by openToAll.personalData
  const publicIntakeFlag: AccessRule = { ...openToAll, publicIntake: true };
  // @ts-expect-error "public-intake" is only valid on the roles form
  const openPublicIntake: AccessRule = { openToAll: { reason, personalData: "public-intake" } };
  // @ts-expect-error "tenant-members" is only valid on openToAll, not the roles form
  const rolesForMembers: AccessRule = { roles: ["anonymous"], personalData: "tenant-members" };
  // @ts-expect-error only "public-intake" is a valid roles-form personalData value
  const rolesForWhatever: AccessRule = { roles: ["anonymous"], personalData: "whatever" };
  // @ts-expect-error only true is a valid value
  const anySignedInYes: AccessRule = { roles: ["anonymous"], anySignedIn: "yes" };
  // @ts-expect-error at least one grant
  const noGrants: ReadOptions["escapeHatch"] = { reason, grants: [] };
  // @ts-expect-error outside EscapeHatchGrant
  const unknownGrant: ReadOptions["escapeHatch"] = { reason, grants: ["everything"] };

  itRejects([
    ["openToAll: false", writing({ access: openToAllFalse }), UPDATE],
    ["openToAll: {}", writing({ access: openToAllEmpty }), UPDATE],
    ["openToAll: true", writing({ access: openToAllTrue }), UPDATE],
    [
      "personal data behind the removed publicIntake flag",
      writing({ access: publicIntakeFlag, schema: emailSchema }),
      /"email"/,
    ],
    ["public-intake on openToAll", writing({ access: openPublicIntake }), /"public-intake"/],
    ["tenant-members on roles", writing({ access: rolesForMembers }), /"tenant-members"/],
    ["an unknown personalData on roles", writing({ access: rolesForWhatever }), /"whatever"/],
    [
      "an anySignedIn value other than true",
      querying({ access: anySignedInYes, rateLimit: PER_IP }),
      /only supported value is true/,
    ],
    [
      "an empty grants list",
      querying({ access: ADMIN, escapeHatch: noGrants }),
      /"note:list".*grants/,
    ],
    [
      "an unknown grant",
      querying({ access: ADMIN, escapeHatch: unknownGrant }),
      /"note:list".*"everything"/,
    ],
  ]);
});

describe("personalData and anySignedIn", () => {
  const anonymousIntake = { access: publicIntake, rateLimit: PER_IP };
  const adminIntake = { access: { ...publicIntake, roles: ["Admin"] }, rateLimit: PER_IP };
  const unlimitedIntake = { access: publicIntake, rateLimit: UNLIMITED };
  const anySignedIn = true as const;

  itRejects([
    [
      "openToAll with a personal-data field but no personalData",
      writing({ access: openToAll, schema: emailSchema }),
      UPDATE,
      /"email"/,
      /personalData: "tenant-members"/,
    ],
    [
      "anonymous with a personal-data field but no personalData",
      writing({ access: ANONYMOUS, schema: emailSchema }),
      UPDATE,
      /"email"/,
      /personalData: "public-intake"/,
    ],
    [
      "tenant-members on a query handler",
      querying({ access: forMembers }),
      LIST,
      /only access\.personalData/,
    ],
    ["tenant-members on a stream handler", streaming({ access: forMembers }), WATCH],
    ["public-intake on a stream handler", streaming(anonymousIntake), WATCH],
    ["public-intake without anonymous on a write", writing(adminIntake), UPDATE, /anonymous/],
    [
      "public-intake without anonymous on a query",
      querying(adminIntake),
      /query handler "note:list".*anonymous/,
    ],
    [
      "public-intake without a rate limit on a write",
      writing({ ...unlimitedIntake, schema: emailSchema }),
      /"note:update".*rateLimit/,
    ],
    [
      "public-intake without a rate limit on a query",
      querying(unlimitedIntake),
      /query handler "note:list".*rateLimit/,
    ],
    [
      "anySignedIn without the anonymous role, pointing at openToAll",
      querying({ access: { roles: ["Admin"], anySignedIn }, rateLimit: PER_IP }),
      /"note:list".*openToAll/,
    ],
  ]);

  itAccepts([
    ["tenant-members on a write", writing({ access: forMembers, schema: emailSchema })],
    ["public-intake on a write", writing({ ...anonymousIntake, schema: emailSchema })],
    [
      "public-intake with an undeclared rate limit, another rule demands one",
      writing({ access: publicIntake, schema: emailSchema }),
    ],
    ["public-intake on a query", querying(anonymousIntake)],
    ["an openToAll query without personalData", querying({ access: openToAll })],
    ["an openToAll stream without personalData", streaming({ access: openToAll })],
    ["personal data behind a known role", writing({ access: ADMIN, schema: emailSchema })],
    [
      "anySignedIn next to the anonymous role",
      querying({ access: { roles: ["anonymous"], anySignedIn }, rateLimit: PER_IP }),
    ],
  ]);
});

describe("a personal-data field beyond a top-level object is found", () => {
  type Tree = { email?: string; children: Tree[] };
  const tree: z.ZodType<Tree> = z.lazy(() =>
    z.object({ email: z.string().optional(), children: z.array(tree) }),
  );

  test.each<[string, z.ZodType]>([
    ["intersection", z.intersection(emailSchema, z.object({ id: z.string() }))],
    ["union", z.union([emailSchema, titleSchema])],
    [
      "discriminated union",
      z.discriminatedUnion("kind", [
        z.object({ kind: z.literal("a"), email: z.string() }),
        z.object({ kind: z.literal("b"), title: z.string() }),
      ]),
    ],
    ["transform", emailSchema.transform((v) => v)],
    ["preprocess", z.preprocess((v) => v, emailSchema)],
    ["pipe", z.unknown().pipe(emailSchema)],
    ["readonly", emailSchema.readonly()],
    ["catch", emailSchema.catch({ email: "" })],
    ["wrapper around intersection", z.intersection(emailSchema, z.object({})).optional()],
    ["nested update changes", z.object({ id: z.string(), changes: emailSchema.partial() })],
    ["array of objects", z.object({ entries: z.array(emailSchema) })],
    ["record of objects", z.object({ byId: z.record(z.string(), emailSchema) })],
    ["map value", z.object({ byKey: z.map(z.string(), emailSchema) })],
    ["map key", z.object({ byKey: z.map(emailSchema, z.string()) })],
    ["set of objects", z.object({ items: z.set(emailSchema) })],
    ["xor", z.xor([emailSchema, titleSchema])],
    ["tuple item", z.tuple([emailSchema])],
    ["tuple rest", z.tuple([z.string()], emailSchema)],
    ["prefault", emailSchema.prefault({ email: "" })],
    ["nonoptional", emailSchema.optional().nonoptional()],
    ["promise", z.promise(emailSchema)],
    ["catchall", z.object({ id: z.string() }).catchall(emailSchema)],
    [
      "lazy",
      z.object({ inner: z.lazy(() => z.object({ email: z.string().nullable().default(null) })) }),
    ],
    ["recursive lazy", tree],
  ])("%s", (_label, schema) => {
    const boot = () => validateAccessDeclarations(writing({ access: openToAll, schema }));
    expect(boot).toThrow(UPDATE);
    expect(boot).toThrow(/"email"/);
  });

  const endless = (): z.ZodType => z.object({ title: z.string(), next: z.lazy(endless) });
  itRejects([
    [
      "a lazy getter that builds a new schema on every call, instead of looping forever",
      writing({ access: openToAll, schema: endless() }),
      /\[Feature [^\]]+\] write handler "[^"]+": .*more than 10000 nodes/,
    ],
  ]);
});

const changesOf = (changes: z.ZodType) =>
  z.object({ id: z.string(), version: z.number(), changes });

describe("owner-bound personal-data fields", () => {
  const ownerRef = createTextField({ required: false, personal: "ref" });
  const ownedNote = (write?: OwnershipMap) =>
    createEntity({
      name: "note",
      table: "fw_access_pii_owned_notes",
      fields: {
        name: createTextField({ personal: { of: "ownerUserId" }, find: "none" }),
        ownerUserId: ownerRef,
        assigneeId: ownerRef,
      },
      ...(write && { access: { write } }),
    });
  const owner = from("user:id", "ownerUserId");
  const ownerBound: OwnershipMap = { Member: owner };
  const ownedByCaller = ownedNote(ownerBound);
  const open = (entity: EntityDefinition, schema: z.ZodType = nameSchema) =>
    writing({ access: openToAll, entity, schema });

  const twoOwnerRoles = ownedNote({ Member: owner, Viewer: owner });
  const ownedUpdate = changesOf(nameSchema.partial());
  itAccepts([
    ["a create with one owner-bound role", open(ownedByCaller)],
    ["an update with one owner-bound role", open(ownedByCaller, ownedUpdate)],
    ["a create with every role owner-bound", open(twoOwnerRoles)],
    ["an update with every role owner-bound", open(twoOwnerRoles, ownedUpdate)],
    [
      "an insert schema built from the entity",
      open(
        ownedByCaller,
        buildInsertSchema(ownedByCaller).omit({ ownerUserId: true, assigneeId: true }),
      ),
    ],
  ]);

  // Both shapes occur in kumiko-credit (`update`) and bauspar (`update` with changes).
  const refined = nameSchema.refine((c) => c.name.length > 0);
  const creditUpdate = z.intersection(refined, z.object({ id: z.string() }));
  const bausparUpdate = changesOf(buildUpdateSchema(ownedNote()).omit({ ownerUserId: true }));
  itRejects([
    ["no access.write", open(ownedNote()), /"name"/],
    ["an intersection update without access.write", open(ownedNote(), creditUpdate), /"name"/],
    ["a changes update without access.write", open(ownedNote(), bausparUpdate), /"name"/],
    ["an empty access.write", open(ownedNote({})), /"name"/],
    ['an "all" rule', open(ownedNote({ Member: "all" })), /"name"/],
    [
      'an owner rule plus an "all" role',
      open(ownedNote({ Member: owner, TenantAdmin: "all" })),
      /"name"/,
    ],
    [
      "an owner rule on a different column",
      open(ownedNote({ Member: from("user:id", "assigneeId") })),
      /"name"/,
    ],
    [
      "a user:tenantId rule on the owner column",
      open(ownedNote({ Member: from("user:tenantId", "ownerUserId") })),
      /"name"/,
    ],
    [
      "a claim rule on the owner column",
      open(ownedNote({ Member: from("claim:crm:ownerUserId", "ownerUserId") })),
      /"name"/,
    ],
    [
      "a where rule",
      open(
        ownedNote({ Member: { kind: "where", where: () => ({ sqlText: "TRUE", params: [] }) } }),
      ),
      /"name"/,
    ],
    [
      "an escapeHatch: it can write around the executor",
      writing({
        access: openToAll,
        entity: ownedByCaller,
        schema: nameSchema,
        escapeHatch: { reason: "bulk import", grants: ["globalWrites"] },
      }),
      /"name"/,
    ],
  ]);

  test("a handler not mapped to a single entity is not exempted (fail-closed)", () => {
    const feature = defineFeature("notes", (r) => {
      r.entity(ownedByCaller);
      r.entity({ ...noteEntity, name: "memo" });
      r.writeHandler(stubWrite("submit", { schema: nameSchema, access: openToAll }));
    });
    expect(feature.handlerEntityMappings["submit"]).toBeUndefined();
    expect(() => validateAccessDeclarations(feature)).toThrow(/"name"/);
  });

  test("anonymous callers share one user.id, so an owner rule binds none of them", () => {
    const anonymous = writing({ access: ANONYMOUS, entity: ownedByCaller, schema: nameSchema });
    expect(anonymous.handlerEntityMappings["note:update"]).toBe("note");
    expect(() => validateAccessDeclarations(anonymous)).toThrow(/"name"/);
  });
});

describe("self-bound personal-data fields", () => {
  const profile = (write?: OwnershipMap) =>
    createEntity({
      name: "note",
      table: "fw_access_pii_profiles",
      fields: {
        displayName: createTextField({ personal: "self", find: "none" }),
        bio: createTextField({ personal: { of: "id" }, find: "none" }),
        ownerUserId: createTextField({ required: false, personal: "ref" }),
      },
      ...(write && { access: { write } }),
    });
  const self = from("user:id", "id");
  const schema = changesOf(z.object({ displayName: z.string(), bio: z.string() }).partial());
  const open = (write?: OwnershipMap) =>
    writing({ access: openToAll, entity: profile(write), schema });

  itAccepts([
    ["one self-bound role", open({ Member: self })],
    ["every role self-bound", open({ Member: self, Viewer: self })],
  ]);

  const otherColumn = profile({ Member: from("user:id", "ownerUserId") });
  const onlyBio = z.object({ bio: z.string() });
  itRejects([
    ["no access.write", open(), /"displayName"/],
    ['a self rule plus an "all" role', open({ Member: self, TenantAdmin: "all" }), /"displayName"/],
    [
      "a self field with an owner rule on another column",
      writing({ access: openToAll, entity: otherColumn, schema }),
      /"displayName"/,
    ],
    [
      "a record-owned field with an owner rule on another column",
      writing({ access: openToAll, entity: otherColumn, schema: onlyBio }),
      /"bio"/,
    ],
    [
      "an r.systemScope() feature",
      defineFeature("notes", (r) => {
        r.systemScope();
        r.entity(profile({ Member: self }));
        r.writeHandler(stubWrite("note:update", { schema, access: openToAll }));
      }),
      /"displayName"/,
    ],
  ]);
});
