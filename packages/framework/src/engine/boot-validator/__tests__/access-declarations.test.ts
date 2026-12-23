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
import { defineFeature } from "../../define-feature.ts";
import { CODEMOD_PLACEHOLDER_REASON_MARKER } from "../../escape-hatch-reason.ts";
import { createEntity, createTextField } from "../../factories.ts";
import { from } from "../../ownership.ts";
import { buildInsertSchema, buildUpdateSchema } from "../../schema-builder.ts";
import { validateAccessDeclarations } from "../access-declarations.ts";

const noteEntity = createEntity({
  name: "note",
  table: "fw2855_guard_notes",
  fields: {
    email: createTextField({ personal: "self", find: "none" }),
    title: createTextField({ personal: false, reason: "test_fixture" }),
  },
});

const openToAll = { openToAll: { reason: "any member may edit" } } as const;
const titleSchema = z.object({ title: z.string() });
const emailSchema = z.object({ email: z.string() });
const ADMIN: AccessRule = { roles: ["Admin"] };
const ACTIVE_RATE_LIMIT = { per: "ip", limit: 5, windowSeconds: 60 } as const;

function featureWithWriteHandler(
  schema: z.ZodType,
  options: Pick<WriteHandlerDef, "access" | "escapeHatch" | "rateLimit"> = { access: openToAll },
  handlerName = "note:update",
  entity: EntityDefinition = noteEntity,
) {
  return defineFeature("notes", (r) => {
    r.entity({ ...entity, name: "note" });
    r.writeHandler({
      name: handlerName,
      schema,
      handler: async () => ({ isSuccess: true as const, data: {} }),
      ...options,
    });
  });
}

type ReadHandlerOptions = Pick<QueryHandlerDef, "access" | "escapeHatch" | "rateLimit">;

function featureWithQueryHandler(options: ReadHandlerOptions, name = "note:list") {
  return defineFeature("notes", (r) => {
    r.entity(noteEntity);
    r.queryHandler({ name, schema: z.object({}), handler: async () => [], ...options });
  });
}

function featureWithStreamHandler(options: ReadHandlerOptions, name = "note:watch") {
  return defineFeature("notes", (r) => {
    r.entity(noteEntity);
    r.streamHandler({
      name,
      schema: z.object({}),
      handler: async function* () {
        yield {};
      },
      ...options,
    });
  });
}

type Feature = ReturnType<typeof defineFeature>;

function expectRejected(feature: Feature, ...patterns: RegExp[]) {
  for (const pattern of patterns) {
    expect(() => validateAccessDeclarations(feature)).toThrow(pattern);
  }
}

function expectAccepted(feature: Feature) {
  expect(() => validateAccessDeclarations(feature)).not.toThrow();
}

describe("validateAccessDeclarations", () => {
  const createNote = (access: AccessRule, schema: z.ZodType = titleSchema) =>
    featureWithWriteHandler(schema, { access }, "note:create");
  const createWithHatch = (reason: string) =>
    featureWithWriteHandler(
      titleSchema,
      { access: ADMIN, escapeHatch: { reason, grants: ["globalWrites"] } },
      "note:create",
    );
  const listWithHatch = (reason: string) =>
    featureWithQueryHandler({
      access: ADMIN,
      escapeHatch: { reason, grants: ["systemIdentity"] },
    });
  const tailWithHatch = (reason: string) =>
    featureWithStreamHandler(
      { access: { roles: ["Admin"] }, escapeHatch: { reason, grants: ["systemIdentity"] } },
      "note:tail",
    );

  // 1. openToAll reason must be non-empty.
  // 2. escapeHatch reason must be non-empty on write, query and stream handlers: query and
  //    stream can't reach db.global(), but escapeHatch lets them switch identity to SYSTEM.
  test.each<[string, Feature, RegExp[]]>([
    [
      "openToAll with an empty reason",
      createNote({ openToAll: { reason: "" } }),
      [/Feature notes/, /"note:create"/],
    ],
    [
      "openToAll with a placeholder reason",
      createNote({ openToAll: { reason: "TODO" } }),
      [/"note:create".*placeholder/],
    ],
    ["escapeHatch with an empty reason", createWithHatch(""), [/Feature notes/, /"note:create"/]],
    [
      "escapeHatch with a placeholder reason",
      createWithHatch("legacy"),
      [/"note:create".*placeholder/],
    ],
    [
      "query handler escapeHatch with an empty reason",
      listWithHatch(""),
      [/Feature notes/, /"note:list"/],
    ],
    [
      "query handler escapeHatch with the unedited codemod placeholder",
      listWithHatch(
        `note:list reads note rows across every tenant (${CODEMOD_PLACEHOLDER_REASON_MARKER})`,
      ),
      [/replace the codemod placeholder/],
    ],
    [
      "stream handler escapeHatch with an empty reason",
      tailWithHatch(""),
      [/Feature notes/, /"note:tail"/],
    ],
  ])("%s throws, naming the handler", (_name, feature, patterns) => {
    expectRejected(feature, ...patterns);
  });

  test.each<[string, Feature]>([
    [
      "openToAll with a non-empty reason",
      createNote({ openToAll: { reason: "internal signup form" } }),
    ],
    ["escapeHatch with a non-empty reason", createWithHatch("cross-tenant note import job")],
    [
      "escapeHatch with a valid grants subset",
      featureWithQueryHandler({
        access: ADMIN,
        escapeHatch: { reason: "cross-tenant note lookup", grants: ["unsafeRaw"] },
      }),
    ],
    [
      "query handler escapeHatch with a non-empty reason",
      listWithHatch("cross-tenant note lookup for auth"),
    ],
    [
      "stream handler escapeHatch with a non-empty reason",
      tailWithHatch("cross-tenant note tail for auth"),
    ],
  ])("%s boots fine", (_name, feature) => {
    expectAccepted(feature);
  });

  // 1b. malformed openToAll (from untyped sources) counts as invalid, not a crash.
  // `{ openToAll: true }` (deprecated) must fail boot too — it never grants access per isOpenToAllGranted.
  test.each([{ openToAll: false }, { openToAll: {} }, { openToAll: true }])(
    "malformed openToAll %p throws, naming the handler",
    (access) => {
      // @cast-boundary test — simulates JSON/Designer input that doesn't match the static union
      const feature = createNote(access as unknown as AccessRule);
      expectRejected(feature, /Feature notes/, /"note:create"/);
    },
  );

  test("escapeHatch with an empty grants list throws, naming the handler", () => {
    const feature = featureWithQueryHandler({
      access: ADMIN,
      // @ts-expect-error deliberately empty: the boot check covers untyped sources
      escapeHatch: { reason: "cross-tenant note lookup", grants: [] },
    });
    expectRejected(feature, /"note:list".*grants/);
  });

  test("escapeHatch with an unknown grant throws, naming the handler", () => {
    const feature = featureWithQueryHandler({
      access: ADMIN,
      // @ts-expect-error deliberately outside EscapeHatchGrant
      escapeHatch: { reason: "cross-tenant note lookup", grants: ["everything"] },
    });
    expectRejected(feature, /"note:list".*"everything"/);
  });

  // 3. openToAll write handler accepting an unbound personal-data field needs personalData.
  test("openToAll write handler with a personal-data field without personalData throws", () => {
    expectRejected(
      createNote({ openToAll: { reason: "members share contacts" } }, emailSchema),
      /Feature notes/,
      /"note:create"/,
      /"email"/,
      /personalData: "tenant-members"/,
    );
  });

  test('the same WITH personalData: "tenant-members" boots fine', () => {
    const access: AccessRule = {
      openToAll: { reason: "members share contacts", personalData: "tenant-members" },
    };
    expectAccepted(createNote(access, emailSchema));
  });

  test("an unknown personalData value from an untyped source throws", () => {
    // @cast-boundary test — simulates JSON/Designer input that doesn't match the static union
    const access = {
      openToAll: { reason: "signup", personalData: "public-intake" },
    } as unknown as AccessRule;
    expectRejected(createNote(access), /"public-intake"/);
  });

  test("the removed publicIntake flag no longer type-checks and no longer exempts", () => {
    const access: AccessRule = {
      openToAll: { reason: "members share contacts" },
      // @ts-expect-error publicIntake was replaced by openToAll.personalData
      publicIntake: true,
    };
    expectRejected(createNote(access, emailSchema), /"email"/);
  });

  test("the deprecated openToAll: true form no longer type-checks against AccessRule", () => {
    // @ts-expect-error `openToAll: true` was removed from AccessRule
    const access: AccessRule = { openToAll: true };
    expect(access).toBeDefined();
  });

  // 4. openToAll.personalData is only meaningful on a write handler.
  test.each<[string, Feature, RegExp[]]>([
    [
      "openToAll personalData on a query handler",
      featureWithQueryHandler({
        access: { openToAll: { reason: "member listing", personalData: "tenant-members" } },
      }),
      [/Feature notes/, /"note:list"/, /only access\.personalData/],
    ],
    [
      "personalData on a stream handler",
      featureWithStreamHandler({
        access: { openToAll: { reason: "member stream", personalData: "tenant-members" } },
      }),
      [/Feature notes/, /"note:watch"/],
    ],
    [
      'personalData: "public-intake" on the roles form of a stream handler',
      featureWithStreamHandler({
        access: { roles: ["anonymous"], personalData: "public-intake" },
        rateLimit: ACTIVE_RATE_LIMIT,
      }),
      [/stream handler "note:watch"/],
    ],
  ])("%s throws", (_name, feature, patterns) => {
    expectRejected(feature, ...patterns);
  });

  test("query handler without personalData boots fine", () => {
    expectAccepted(
      featureWithQueryHandler({ access: { openToAll: { reason: "member listing" } } }),
    );
  });

  test("stream handler without personalData boots fine", () => {
    expectAccepted(
      featureWithStreamHandler({ access: { openToAll: { reason: "member stream" } } }),
    );
  });

  const publicQuery = (access: AccessRule) =>
    featureWithQueryHandler({ access, rateLimit: ACTIVE_RATE_LIMIT }, "note:public");

  test("anySignedIn next to the anonymous role boots fine", () => {
    expectAccepted(publicQuery({ roles: ["anonymous"], anySignedIn: true }));
  });

  test("anySignedIn without the anonymous role throws and points at openToAll", () => {
    const feature = publicQuery({ roles: ["Admin"], anySignedIn: true });
    expectRejected(feature, /"note:public".*openToAll/);
  });

  test("an anySignedIn value other than true from an untyped source throws", () => {
    // @cast-boundary test — simulates JSON/Designer input that doesn't match the static union
    const access = { roles: ["anonymous"], anySignedIn: "yes" } as unknown as AccessRule;
    expectRejected(publicQuery(access), /only supported value is true/);
  });
});

const updateOn = (entity: EntityDefinition, schema: z.ZodType) =>
  featureWithWriteHandler(schema, { access: openToAll }, "note:update", entity);

describe("validateAccessDeclarations — personal-data fields beyond a top-level object", () => {
  test.each([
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
    [
      "nested update changes",
      z.object({ id: z.string(), version: z.number(), changes: emailSchema.partial() }),
    ],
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
  ])("openToAll write handler with a personal-data field inside a %s throws", (_label, schema) => {
    expectRejected(featureWithWriteHandler(schema), /"note:update"/, /"email"/);
  });

  test("recursive lazy schema terminates and still finds the field", () => {
    type Tree = { email?: string; children: Tree[] };
    const tree: z.ZodType<Tree> = z.lazy(() =>
      z.object({ email: z.string().optional(), children: z.array(tree) }),
    );
    expectRejected(featureWithWriteHandler(tree), /"email"/);
  });

  test("a lazy getter building a new schema on every call fails loudly, no endless loop", () => {
    const endless = (): z.ZodType => z.object({ title: z.string(), next: z.lazy(endless) });
    expectRejected(
      featureWithWriteHandler(endless()),
      /\[Feature [^\]]+\] write handler "[^"]+": .*more than 10000 nodes/,
    );
  });

  // Mirrors kumiko-credit's `update` (intersection of a refined object with { id })
  // and `bauspar:update` ({ id, version, changes }) on a tenant-trust entity.
  test("credit-style update schemas without owner binding throw", () => {
    const credit = createEntity({
      name: "note",
      table: "fw_access_pii_credit",
      fields: {
        name: createTextField({ personal: { of: "ownerUserId" }, find: "none" }),
        ownerUserId: createTextField({ required: false, personal: "ref" }),
      },
    });
    const refined = z.object({ name: z.string() }).refine((c) => c.name.length > 0);
    const intersectionUpdate = z.intersection(refined, z.object({ id: z.string() }));
    const changesUpdate = z.object({
      id: z.uuid(),
      version: z.number(),
      changes: buildUpdateSchema(credit).omit({ ownerUserId: true }),
    });
    for (const schema of [intersectionUpdate, changesUpdate]) {
      expectRejected(updateOn(credit, schema), /"name"/);
    }
  });
});

describe("validateAccessDeclarations — owner-bound personal-data fields", () => {
  function ownedNoteEntity(write: OwnershipMap | undefined) {
    return createEntity({
      name: "note",
      table: "fw_access_pii_owned_notes",
      fields: {
        name: createTextField({ personal: { of: "ownerUserId" }, find: "none" }),
        ownerUserId: createTextField({ required: false, personal: "ref" }),
        assigneeId: createTextField({ required: false, personal: "ref" }),
      },
      ...(write && { access: { read: write, write } }),
    });
  }

  const ownerBound: OwnershipMap = { Member: from("user:id", "ownerUserId") };
  const createSchema = z.object({ name: z.string() });
  const updateSchema = z.object({
    id: z.string(),
    version: z.number(),
    changes: z.object({ name: z.string() }).partial(),
  });

  test.each([
    ["create", createSchema],
    ["update", updateSchema],
  ])("%s with every write role bound to the field's owner boots fine", (_name, schema) => {
    const multiRole: OwnershipMap = { ...ownerBound, Viewer: from("user:id", "ownerUserId") };
    for (const map of [ownerBound, multiRole]) {
      expectAccepted(updateOn(ownedNoteEntity(map), schema));
    }
  });

  test.each<[string, OwnershipMap | undefined]>([
    ["no access.write", undefined],
    ["empty access.write", {}],
    ['an "all" rule', { Member: "all" }],
    ['an owner rule plus an "all" role', { ...ownerBound, TenantAdmin: "all" }],
    ["an owner rule on a different column", { Member: from("user:id", "assigneeId") }],
    ["a user:tenantId rule on the owner column", { Member: from("user:tenantId", "ownerUserId") }],
    ["a claim rule on the owner column", { Member: from("claim:crm:ownerUserId", "ownerUserId") }],
    ["a where rule", { Member: { kind: "where", where: () => ({ sqlText: "TRUE", params: [] }) } }],
  ])("owner-annotated field on an entity with %s still throws", (_label, map) => {
    expectRejected(updateOn(ownedNoteEntity(map), createSchema), /"name"/);
  });

  test.each([
    ["self", createTextField({ personal: "self", find: "none" })],
    ["record-owned", createTextField({ personal: { of: "id" }, find: "none" })],
  ])("a %s field is not exempted by an owner-bound write map", (_label, field) => {
    const entity = createEntity({
      name: "note",
      table: "fw_access_pii_mixed_notes",
      fields: { email: field, ownerUserId: createTextField({ required: false, personal: "ref" }) },
      access: { write: ownerBound },
    });
    expectRejected(updateOn(entity, emailSchema), /"email"/);
  });

  test("a handler with escapeHatch is not exempted — it can write around the executor", () => {
    const feature = featureWithWriteHandler(
      createSchema,
      { access: openToAll, escapeHatch: { reason: "bulk import", grants: ["globalWrites"] } },
      "note:update",
      ownedNoteEntity(ownerBound),
    );
    expectRejected(feature, /"name"/);
  });

  test("a handler not mapped to a single entity is not exempted (fail-closed)", () => {
    const feature = defineFeature("notes", (r) => {
      r.entity(ownedNoteEntity(ownerBound));
      r.entity({ ...noteEntity, name: "memo" });
      r.writeHandler(stubWrite("submit", { schema: createSchema, access: openToAll }));
    });
    expect(feature.handlerEntityMappings["submit"]).toBeUndefined();
    expectRejected(feature, /"name"/);
  });

  test("an insert schema built from the owner-bound entity boots fine", () => {
    const entity = ownedNoteEntity(ownerBound);
    const schema = buildInsertSchema(entity).omit({ ownerUserId: true, assigneeId: true });
    expectAccepted(featureWithWriteHandler(schema, { access: openToAll }, "note:create", entity));
  });
});

describe("validateAccessDeclarations — self-bound personal-data fields", () => {
  const selfBound: OwnershipMap = { Member: from("user:id", "id") };

  function profileEntity(write: OwnershipMap | undefined) {
    return createEntity({
      table: "fw_access_pii_profiles",
      fields: {
        displayName: createTextField({ personal: "self", find: "none" }),
        bio: createTextField({ personal: { of: "id" }, find: "none" }),
      },
      ...(write && { access: { write } }),
      name: "note",
    });
  }

  const profileUpdate = z.object({
    id: z.string(),
    version: z.number(),
    changes: z.object({ displayName: z.string(), bio: z.string() }).partial(),
  });

  test('self and record-owned fields with every write role from("user:id", "id") boot fine', () => {
    const multiRole: OwnershipMap = { ...selfBound, Viewer: from("user:id", "id") };
    for (const map of [selfBound, multiRole]) {
      expectAccepted(updateOn(profileEntity(map), profileUpdate));
    }
  });

  test.each<[string, OwnershipMap | undefined]>([
    ["no access.write", undefined],
    ["an owner rule on another column", { Member: from("user:id", "ownerUserId") }],
    ['a from("user:id", "id") rule plus an "all" role', { ...selfBound, TenantAdmin: "all" }],
  ])("a self field on an entity with %s still throws", (_label, map) => {
    expectRejected(updateOn(profileEntity(map), profileUpdate), /"displayName"/);
  });

  test("a self-bound entity in an r.systemScope() feature is not exempted", () => {
    const feature = defineFeature("notes", (r) => {
      r.systemScope();
      r.entity(profileEntity(selfBound));
      r.writeHandler(stubWrite("note:update", { schema: profileUpdate, access: openToAll }));
    });
    expectRejected(feature, /"displayName"/);
  });
});

describe("validateAccessDeclarations — anonymous (roles-form) personal-data intake", () => {
  const signup = (access: AccessRule, rateLimit?: WriteHandlerDef["rateLimit"]) =>
    featureWithWriteHandler(
      emailSchema,
      { access, ...(rateLimit && { rateLimit }) },
      "note:signup",
    );
  const publicIntake: AccessRule = { roles: ["anonymous"], personalData: "public-intake" };

  test("an anonymous write handler with a personal-data field without personalData throws", () => {
    expectRejected(
      signup({ roles: ["anonymous"] }),
      /Feature notes/,
      /"note:signup"/,
      /"email"/,
      /personalData: "public-intake"/,
    );
  });

  test('the same handler WITH personalData: "public-intake" boots fine', () => {
    expectAccepted(signup(publicIntake));
  });

  test('personalData: "public-intake" with rateLimit { disabled: true } throws', () => {
    const feature = signup(publicIntake, { disabled: true, reason: "test" });
    expectRejected(feature, /"note:signup".*rateLimit/);
  });

  test('personalData: "public-intake" with an active ip rateLimit boots fine', () => {
    expectAccepted(signup(publicIntake, ACTIVE_RATE_LIMIT));
  });

  // Anonymous callers share one user.id, so from("user:id", ...) binds no one.
  test("an owner-bound personal-data field is not exempted for an anonymous handler", () => {
    const ownedByCaller: OwnershipMap = { Member: from("user:id", "ownerUserId") };
    const entity = createEntity({
      name: "note",
      table: "fw2885_guard_anon_owned",
      fields: {
        name: createTextField({ personal: { of: "ownerUserId" }, find: "none" }),
        ownerUserId: createTextField({ required: false, personal: "ref" }),
      },
      access: { write: ownedByCaller },
    });
    const signupOwned = (access: AccessRule) =>
      defineFeature("notes", (r) => {
        r.entity(entity);
        r.writeHandler(
          stubWrite("note:signup", { schema: z.object({ name: z.string() }), access }),
        );
      });
    const anonymousFeature = signupOwned({ roles: ["anonymous"] });
    expect(anonymousFeature.handlerEntityMappings["note:signup"]).toBe("note");
    expectRejected(anonymousFeature, /"name"/);

    // Control: the same owner-bound entity/schema via openToAll IS exempted, so the throw above is override-specific.
    expectAccepted(signupOwned({ openToAll: { reason: "members share contacts" } }));
  });

  const createNote = (access: AccessRule) =>
    featureWithWriteHandler(titleSchema, { access }, "note:create");

  test('personalData: "public-intake" on roles without "anonymous" throws', () => {
    const feature = createNote({ roles: ["Admin"], personalData: "public-intake" });
    expectRejected(feature, /"note:create"/, /anonymous/);
  });

  test('personalData: "tenant-members" on the roles form throws', () => {
    // @cast-boundary test — simulates JSON/Designer input that doesn't match the static union
    const access = { roles: ["anonymous"], personalData: "tenant-members" };
    expectRejected(createNote(access as unknown as AccessRule), /"tenant-members"/);
  });

  describe("query handlers", () => {
    const probe = (access: AccessRule, rateLimit: ReadHandlerOptions["rateLimit"]) =>
      featureWithQueryHandler({ access, rateLimit }, "note:probe");

    test('"public-intake" with anonymous roles and an active rateLimit boots fine', () => {
      expectAccepted(probe(publicIntake, ACTIVE_RATE_LIMIT));
    });

    test('personalData: "public-intake" without the anonymous role throws', () => {
      const access: AccessRule = { roles: ["Admin"], personalData: "public-intake" };
      expectRejected(probe(access, ACTIVE_RATE_LIMIT), /query handler "note:probe".*anonymous/);
    });

    test('personalData: "public-intake" with rateLimit { disabled: true } throws', () => {
      const feature = probe(publicIntake, { disabled: true, reason: "test" });
      expectRejected(feature, /query handler "note:probe".*rateLimit/);
    });
  });

  test("a non-anonymous roles handler accepting a personal-data field does not throw", () => {
    expectAccepted(featureWithWriteHandler(emailSchema, { access: ADMIN }, "note:create"));
  });

  test('personalData: "tenant-members" no longer type-checks on the roles form', () => {
    // @ts-expect-error "tenant-members" is only valid on openToAll, not the roles form
    const access: AccessRule = { roles: ["anonymous"], personalData: "tenant-members" };
    expect(access).toBeDefined();
  });

  test("an unrecognised personalData string does not type-check on the roles form", () => {
    // @ts-expect-error only "public-intake" is a valid roles-form personalData value
    const access: AccessRule = { roles: ["anonymous"], personalData: "whatever" };
    expect(access).toBeDefined();
  });
});
