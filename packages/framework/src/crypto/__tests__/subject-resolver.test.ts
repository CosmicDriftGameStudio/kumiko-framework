import { describe, expect, test } from "bun:test";
import {
  createEntity,
  createFileField,
  createFilesField,
  createImageField,
  createImagesField,
  createTextField,
} from "../../engine/factories.ts";
import type { TenantId } from "../../engine/types/identifiers.ts";
import { PII_ERASED_SENTINEL, type SubjectId } from "../kms-adapter.ts";
import { PII_CIPHERTEXT_PREFIX } from "../pii-ciphertext-format.ts";
import {
  collectPiiEncryptedFields,
  collectPiiSubjectFields,
  resolveEventSubject,
  resolveSubjectForField,
  SubjectResolutionError,
} from "../subject-resolver.ts";

const plainText = () => createTextField({ personal: false, reason: "test_fixture" });

const userLikeEntity = createEntity({
  name: "userLike",
  fields: {
    email: createTextField({ required: true, personal: "self", find: "none" }),
    role: plainText(),
  },
  table: "resolver_users",
  idType: "uuid",
});

const commentEntity = createEntity({
  name: "comment",
  fields: {
    body: createTextField({ personal: { of: "authorId" }, find: "none" }),
    authorId: createTextField({ personal: false, reason: "test_fixture", required: true }),
  },
  table: "resolver_comments",
});

const brandingEntity = createEntity({
  name: "branding",
  fields: { brandColor: createTextField({ personal: "tenant", find: "none" }) },
  table: "resolver_branding",
});

const ownedEntity = (name: string, table: string, whenAbsent: "tenant" | "self") =>
  createEntity({
    name,
    fields: {
      body: createTextField({ personal: { of: "authorId", whenAbsent }, find: "none" }),
      authorId: createTextField({ personal: "ref" }),
    },
    table,
  });
const nullableOwnerEntity = ownedEntity("nullableOwner", "resolver_nullable_owner", "tenant");
const selfEntity = ownedEntity("self", "resolver_self_owner", "self");

const UUID_A = "6b2f4a0e-1c9d-4f3a-9d2e-00000000000a";
const UUID_B = "6b2f4a0e-1c9d-4f3a-9d2e-00000000000b";
const ENTITY_NAME = "resolver-entity";

const user = (userId: string): SubjectId => ({ kind: "user", userId });
const tenant = (tenantId: string): SubjectId => ({ kind: "tenant", tenantId });

type FieldArgs = Parameters<typeof resolveSubjectForField>;

const resolve = (
  entity: FieldArgs[0],
  field: string,
  row: FieldArgs[2],
  options: Partial<FieldArgs[3]> = {},
) => resolveSubjectForField(entity, field, row, { entityName: ENTITY_NAME, ...options });

describe("resolveSubjectForField", () => {
  test("pii: true → the entity row itself is the user subject", () => {
    expect(resolve(userLikeEntity, "email", { id: UUID_A })).toEqual(user(UUID_A));
  });

  test("pii self-subject stringifies serial ids", () => {
    expect(resolve(userLikeEntity, "email", { id: 42 })).toEqual(user("42"));
  });

  test("userOwned → subject comes from the owner reference field", () => {
    const row = { id: UUID_A, authorId: UUID_B };
    expect(resolve(commentEntity, "body", row)).toEqual(user(UUID_B));
  });

  test("tenantOwned → subject from the row's tenantId column", () => {
    const row = { id: UUID_A, tenantId: UUID_B };
    expect(resolve(brandingEntity, "brandColor", row)).toEqual(tenant(UUID_B));
  });

  test("tenantOwned falls back to the write-time tenantId option", () => {
    const subject = resolve(brandingEntity, "brandColor", { id: UUID_A }, { tenantId: UUID_B });
    expect(subject).toEqual(tenant(UUID_B));
  });

  test("unannotated field → null (stays plaintext)", () => {
    expect(resolve(userLikeEntity, "role", { id: UUID_A })).toBeNull();
  });

  test("empty owner reference throws instead of silently falling back to plaintext", () => {
    expect(() => resolve(commentEntity, "body", { id: UUID_A })).toThrow(SubjectResolutionError);
  });

  describe("userOwned owner chain", () => {
    const fallback = { ownerFallback: { authorId: UUID_B } };

    test("owner comes from the row", () => {
      expect(resolve(nullableOwnerEntity, "body", { authorId: UUID_A })).toEqual(user(UUID_A));
    });

    test("ownerFallback supplies the owner when the row has none", () => {
      const subject = resolve(nullableOwnerEntity, "body", { authorId: null }, fallback);
      expect(subject).toEqual(user(UUID_B));
    });

    test("the row owner wins over ownerFallback", () => {
      const subject = resolve(nullableOwnerEntity, "body", { authorId: UUID_A }, fallback);
      expect(subject).toEqual(user(UUID_A));
    });

    test("whenAbsent tenant prefers the row's tenantId over the write-time tenantId", () => {
      const row = { authorId: null, tenantId: UUID_A };
      const options = { tenantId: UUID_B as TenantId };
      expect(resolve(nullableOwnerEntity, "body", row, options)).toEqual(tenant(UUID_A));
    });

    test('whenAbsent "self" keys an ownerless row on its own record subject', () => {
      const ownerless = { id: UUID_B, authorId: null };
      expect(resolve(selfEntity, "body", ownerless)).toEqual({
        kind: "record",
        entity: ENTITY_NAME,
        id: UUID_B,
      });
      const owned = { id: UUID_B, authorId: UUID_A };
      expect(resolve(selfEntity, "body", owned)).toEqual(user(UUID_A));
      expect(() => resolve(selfEntity, "body", ownerless, { ignoreWhenAbsent: true })).toThrow(
        SubjectResolutionError,
      );
      expect(() => resolve(selfEntity, "body", { authorId: null })).toThrow(
        /no id to use as the record subject/,
      );
    });

    test("without whenAbsent an empty owner throws and names the fix", () => {
      expect(() => resolve(commentEntity, "body", { id: UUID_A })).toThrow(
        /declare \{ personal: \{ of: "authorId", whenAbsent: "tenant" \} \}/,
      );
    });

    describe.each([
      ["a stored ciphertext", `${PII_CIPHERTEXT_PREFIX}AAAA`],
      ["the erased sentinel", PII_ERASED_SENTINEL],
    ])("owner column holds %s", (_label, unusableOwner) => {
      test("whenAbsent tenant falls back to the tenant subject, not keyed under the value", () => {
        const row = { authorId: unusableOwner, tenantId: UUID_A };
        expect(resolve(nullableOwnerEntity, "body", row)).toEqual(tenant(UUID_A));
      });

      test("without whenAbsent it throws SubjectResolutionError", () => {
        expect(() => resolve(commentEntity, "body", { authorId: unusableOwner })).toThrow(
          SubjectResolutionError,
        );
      });

      test("ownerFallback still supplies a real owner", () => {
        const row = { authorId: unusableOwner };
        expect(resolve(nullableOwnerEntity, "body", row, fallback)).toEqual(user(UUID_B));
      });
    });

    test("ignoreWhenAbsent throws despite a declared whenAbsent", () => {
      const row = { authorId: null, tenantId: UUID_A };
      expect(() => resolve(nullableOwnerEntity, "body", row, { ignoreWhenAbsent: true })).toThrow(
        SubjectResolutionError,
      );
    });
  });

  test.each([
    ["tenantOwned without any tenant scope", brandingEntity, "brandColor", { id: UUID_A }],
    ["pii row without id", userLikeEntity, "email", {}],
    ["unknown field name", userLikeEntity, "nope", { id: UUID_A }],
  ])("%s throws", (_case, entity, field, row) => {
    expect(() => resolve(entity, field, row)).toThrow(SubjectResolutionError);
  });
});

describe("collectPiiSubjectFields", () => {
  test("collects exactly the annotated fields", () => {
    expect(collectPiiSubjectFields(userLikeEntity)).toEqual(["email"]);
    expect(collectPiiSubjectFields(commentEntity)).toEqual(["body"]);
    expect(collectPiiSubjectFields(brandingEntity)).toEqual(["brandColor"]);
  });
});

describe("collectPiiEncryptedFields", () => {
  const mediaEntity = createEntity({
    name: "media",
    table: "resolver_media",
    fields: {
      authorId: plainText(),
      caption: createTextField({ personal: { of: "authorId" }, find: "none" }),
      attachment: createFileField({ personal: { of: "authorId" } }),
      selfie: createImageField({ personal: "self" }),
      attachments: createFilesField({ personal: { of: "authorId" } }),
      selfies: createImagesField({ personal: "self" }),
    },
  });

  test("file/image fields stay subject-annotated but are never encrypted", () => {
    expect(collectPiiSubjectFields(mediaEntity)).toEqual([
      "caption",
      "attachment",
      "selfie",
      "attachments",
      "selfies",
    ]);
    expect(collectPiiEncryptedFields(mediaEntity)).toEqual(["caption"]);
  });

  test("equals the subject fields for entities without file fields", () => {
    expect(collectPiiEncryptedFields(userLikeEntity)).toEqual(["email"]);
  });
});

const EVENT_TENANT = "6b2f4a0e-1c9d-4f3a-9d2e-0000000000e1" as TenantId;
const OF_AUTHOR = { of: "authorId" } as const;
const OR_TENANT = { of: "authorId", whenAbsent: "tenant" } as const;
const OR_SELF = { of: "authorId", whenAbsent: "self" } as const;

type EventArgs = Parameters<typeof resolveEventSubject>;

const resolveNote = (
  personal: EventArgs[1]["personal"],
  payload: EventArgs[2],
  overrides: Partial<EventArgs[3]> = {},
) =>
  resolveEventSubject("note", { personal }, payload, {
    tenantId: EVENT_TENANT,
    aggregateType: "note",
    aggregateId: UUID_B,
    ...overrides,
  });

const noteRecord: SubjectId = { kind: "record", entity: "note", id: UUID_B };

describe("resolveEventSubject", () => {
  test("personal: { of } → user subject from the named payload field", () => {
    expect(resolveNote(OF_AUTHOR, { authorId: UUID_A })).toEqual(user(UUID_A));
  });

  test("personal: { of } with a missing owner value and no whenAbsent → throws", () => {
    expect(() => resolveNote(OF_AUTHOR, { authorId: null })).toThrow(
      /carries no id and the event declares no whenAbsent fallback/,
    );
  });

  test.each([
    ["erased sentinel", PII_ERASED_SENTINEL],
    ["ciphertext", `${PII_CIPHERTEXT_PREFIX}user:x:abc`],
  ])("an owner value that is the %s is no user id", (_case, owner) => {
    expect(() => resolveNote(OF_AUTHOR, { authorId: owner })).toThrow(/carries no id/);
    expect(resolveNote(OR_TENANT, { authorId: owner })).toEqual(tenant(EVENT_TENANT));
  });

  test('whenAbsent: "plaintext" with a missing owner → null', () => {
    const personal = { of: "authorId", whenAbsent: "plaintext" } as const;
    expect(resolveNote(personal, { authorId: null })).toBeNull();
  });

  test('whenAbsent: "tenant" with a missing owner → envelope tenant', () => {
    expect(resolveNote(OR_TENANT, { authorId: null })).toEqual(tenant(EVENT_TENANT));
  });

  test('whenAbsent: "self" with a missing owner → record subject of the envelope aggregate', () => {
    expect(resolveNote(OR_SELF, { authorId: null })).toEqual(noteRecord);
  });

  test('whenAbsent: "self" with an owner → user subject', () => {
    expect(resolveNote(OR_SELF, { authorId: UUID_A })).toEqual(user(UUID_A));
  });

  test('whenAbsent: "self" rejects an aggregateType that is no shreddable record entity', () => {
    const overrides = { aggregateType: "not a/valid type" };
    expect(() => resolveNote(OR_SELF, { authorId: null }, overrides)).toThrow(/does not match/);
  });

  test('personal: "tenant" → subject from the envelope tenantId', () => {
    expect(resolveNote("tenant", {})).toEqual(tenant(EVENT_TENANT));
  });

  test('personal: "self" → record subject from the envelope aggregateType/aggregateId', () => {
    expect(resolveNote("self", {})).toEqual(noteRecord);
  });

  // The message names the pii field ("note"), not the personal mode.
  test.each([
    ['"tenant" with an empty envelope tenantId', "tenant", { tenantId: "" as TenantId }],
    ['"self" with an empty envelope aggregateId', "self", { aggregateId: "" }],
  ] as const)("personal: %s throws and names the pii field", (_case, personal, overrides) => {
    expect(() => resolveNote(personal, {}, overrides)).toThrow(/field "note"/);
  });

  test('personal: "self" with a non-record aggregateType throws — mint must not outrun shred', () => {
    expect(() => resolveNote("self", {}, { aggregateType: "v2.digest" })).toThrow(
      /field "note".*v2\.digest/s,
    );
  });
});
