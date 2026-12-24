import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import type {
  EntityFieldDefinition,
  EntityIndexDef,
  FieldDefinition,
} from "@cosmicdrift/kumiko-types/fields";
import type { BootWarning } from "../boot-validator/boot-warning.ts";
import { validateBoot } from "../boot-validator.ts";
import { defineFeature } from "../define-feature.ts";
import {
  createBooleanField,
  createDateField,
  createEmbeddedField,
  createEntity,
  createFileField,
  createFilesField,
  createImageField,
  createImagesField,
  createJsonbField,
  createLocatedTimestampField,
  createLongTextField,
  createMultiSelectField,
  createNumberField,
  createSelectField,
  createTextField,
  createTimestampField,
  createTzField,
} from "../factories.ts";
import { stubQuery } from "./boot-fixtures.ts";
import { plaintextText } from "./plaintext-fields.ts";

type EntitySpec = Parameters<typeof createEntity>[0];
type Fields = EntitySpec["fields"];
type Retention = NonNullable<EntitySpec["retention"]>;

// The factories cannot express the rejected shapes (two subjects, no personal stance), so
// these tests cast raw literals to prove the boot-validator still throws.
const raw = (literal: object) => literal as EntityFieldDefinition;

const self = createTextField({ personal: "self", find: "none" });
const tenant = createTextField({ personal: "tenant", find: "none" });
const ref = createTextField({ personal: "ref" });
const business = createTextField({ personal: false, reason: "is_business_data" });
const bodyOf = (of: string, whenAbsent?: "tenant" | "self") =>
  createLongTextField({ personal: { of, ...(whenAbsent && { whenAbsent }) }, find: "none" });
const userRef = { type: "reference", entity: "user" } as const;

const ENV = {
  FILE_STORAGE_PROVIDER: "local",
  KUMIKO_SECRETS_MASTER_KEY_V1: Buffer.from("0123456789abcdef0123456789abcdef").toString("base64"),
};

/** Boots the entity "thing" next to "user" and "employee", which reference fields may target. */
const booting = (fields: Fields, rest: Partial<EntitySpec> = {}) => {
  const feature = defineFeature("test", (r) => {
    r.entity(createEntity({ name: "user", fields: { email: self } }));
    r.entity(createEntity({ name: "employee", fields: { name: business } }));
    r.queryHandler(stubQuery("user:list"));
    r.queryHandler(stubQuery("employee:list"));
    r.entity(createEntity({ name: "thing", fields, ...rest }));
  });
  return () => validateBoot([feature], { env: ENV });
};
const warningsOf = (fields: Fields, rest?: Partial<EntitySpec>) => booting(fields, rest)().warnings;
const warning = (kind: BootWarning["kind"], message: string) => ({
  kind,
  feature: "test",
  message: expect.stringContaining(message),
});
const unannotated = (message: string) => [warning("pii/unannotated-personal-name", message)];

let warnSpy: ReturnType<typeof spyOn>;

beforeEach(() => {
  warnSpy = spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  warnSpy.mockRestore();
});

describe("validateBoot — PII annotations", () => {
  const street = { type: "text", allowPlaintext: "is_business_data" } as const;

  test.each<[string, Fields]>([
    ["a self text field", { email: self }],
    ["a tenant text field", { brandColor: tenant }],
    ["a secret text field", { apiToken: createTextField({ personal: "self", find: "secret" }) }],
    // Text is accepted next to reference: event sourcing carries user ids as text by convention.
    ["an owner in a text field", { body: bodyOf("authorId", "tenant"), authorId: plaintextText }],
    ["an owner in a reference field", { body: bodyOf("author", "tenant"), author: userRef }],
    ["a number field", { gross: createNumberField({ personal: "self" }) }],
    ["a select field", { diet: createSelectField({ options: ["vegan"], personal: "self" }) }],
    [
      "a multiSelect field",
      { diet: createMultiSelectField({ options: ["vegan"], personal: "self" }) },
    ],
    ["a date field", { dateOfBirth: createDateField({ personal: "self" }) }],
    ["a timestamp field", { lastLoginAt: createTimestampField({ personal: "self" }) }],
    ["a tz field", { homeTz: createTzField({ personal: "self" }) }],
    ["a locatedTimestamp field", { startsAt: createLocatedTimestampField({ personal: "self" }) }],
    [
      "a sensitive field with encrypted",
      { apiToken: { ...plaintextText, sensitive: true, encrypted: true } },
    ],
    ["an embedded text with a stance", { address: createEmbeddedField({ street }) }],
    // Boolean fields have no PiiAnnotations at compile time; the runtime stays silent.
    ["pii on a boolean", { isPublic: raw({ ...createBooleanField(), pii: true }) }],
  ])("%s boots", (_name, fields) => {
    expect(booting(fields)).not.toThrow();
  });

  test.each<[RegExp, Fields]>([
    [
      /multiple subject-key annotations/,
      { confused: raw({ ...plaintextText, pii: true, tenantOwned: true }) },
    ],
    // The event log needs ciphertext-at-rest.
    [
      /sensitive: true.*without ciphertext-at-rest/,
      { apiToken: { ...plaintextText, sensitive: true } },
    ],
    [/personal\.of "ghostField" but no such field exists/, { body: bodyOf("ghostField") }],
    [
      /must be a reference or text \(userId\) field, got type "boolean"/,
      { body: bodyOf("isPublic"), isPublic: { type: "boolean" } },
    ],
    [
      /embedded and carries a personal annotation/,
      { address: createEmbeddedField({ street }, { personal: "self" }) },
    ],
    [
      /text sub-field "street" without a stance/,
      { address: createEmbeddedField({ street: { type: "text" } }) },
    ],
  ])("%p: rejects %j", (message, fields) => {
    expect(booting(fields)).toThrow(message);
  });
});

describe("validateBoot — a nullable owner needs whenAbsent", () => {
  const owned = (whenAbsent?: "tenant" | "self", required = false, rest?: Partial<EntitySpec>) =>
    booting(
      { body: bodyOf("authorId", whenAbsent), authorId: { ...plaintextText, required } },
      rest,
    );

  test("a required owner, whenAbsent tenant and whenAbsent self boot", () => {
    expect(owned(undefined, true)).not.toThrow();
    expect(owned("tenant")).not.toThrow();
    expect(owned("self")).not.toThrow();
  });

  test("a nullable owner without whenAbsent throws and names every fix", () => {
    expect(owned()).toThrow(
      /"authorId" is not required.*Declare \{ personal: \{ of: "authorId", whenAbsent: "tenant" \} \}.*or make "authorId" required: true/,
    );
    expect(owned()).toThrow(/whenAbsent: "tenant".*whenAbsent: "self"/);
  });

  test('whenAbsent "self" on a serial-id entity throws (record key is unshreddable)', () => {
    expect(owned("self", false, { idType: "serial" })).toThrow(/"body".*whenAbsent: "self"/);
  });

  test('whenAbsent "plaintext" throws — entity fields have no plaintext fallback', () => {
    const body = {
      ...bodyOf("authorId", "tenant"),
      userOwned: { ownerField: "authorId", whenAbsent: "plaintext" },
    } as const;
    const feature = defineFeature("test", (r) => {
      // @ts-expect-error the types reject whenAbsent "plaintext"; the boot check is the runtime backstop
      r.entity({ name: "comment", fields: { body, authorId: plaintextText } });
    });
    expect(() => validateBoot([feature])).toThrow(/only support whenAbsent: "tenant" or "self"/);
  });
});

describe("validateBoot — personal-name warnings", () => {
  const number = createNumberField();

  test("an owner reference to another entity than user warns", () => {
    const fields = {
      body: bodyOf("employeeId", "tenant"),
      employeeId: { type: "reference", entity: "employee" },
    } as const;
    expect(warningsOf(fields)).toEqual([
      warning(
        "pii/owner-not-user-reference",
        '[Feature test] personal.of "employeeId" on entity "thing" targets reference "employee"',
      ),
    ]);
  });

  test.each<[string, string]>([
    ["email", "PII-typical name"],
    ["displayName", "PII-typical name"],
    ["body", "user-content-typical name"],
    ["authorId", "user-reference-typical name"],
  ])("an unannotated field called %s warns about its %s", (field, hint) => {
    const message = `[Feature test] Field "${field}" on entity "thing" has a ${hint}`;
    expect(warningsOf({ [field]: number })).toEqual(unannotated(message));
    expect(warnSpy.mock.calls.join()).toContain(message);
  });

  test.each<[string, Fields]>([
    ["a ref stance on authorId", { authorId: ref }],
    ["a business-data stance", { name: business }],
    ["a self stance on email", { email: self }],
    // "name" alone is too broad (product.name, tenant.name).
    ['a plain "name" field', { name: number }],
    ["a personal file", { pdfFile: createFileField({ personal: "self" }) }],
    [
      "a business-data file",
      { pdfFile: createFileField({ personal: false, reason: "is_business_data" }) },
    ],
  ])("%s warns about nothing", (_name, fields) => {
    expect(warningsOf(fields)).toEqual([]);
  });

  test("a user reference warns unless a personal.of names it", () => {
    const fields = { body: bodyOf("ownerId", "tenant"), authorId: userRef, ownerId: userRef };
    expect(warningsOf(fields)).toEqual(
      unannotated('Field "authorId" on entity "thing" has a user-reference-typical name'),
    );
  });

  test.each([
    ["file", createFileField()],
    ["image", createImageField()],
    ["files", createFilesField()],
    ["images", createImagesField()],
  ] as const)("an unannotated %s field warns", (_type, pdfFile) => {
    expect(warningsOf({ pdfFile })).toEqual(
      unannotated(
        '[Feature test] File field "pdfFile" on entity "thing" has no personal annotation',
      ),
    );
  });
});

describe("validateBoot — text fields without a personal stance", () => {
  // A PII-typical name does not replace the stance, an empty allowPlaintext is none.
  test.each<[string, string, object]>([
    ["title", "text", { required: true }],
    ["title", "longText", { required: true }],
    ["email", "text", {}],
    ["title", "text", { allowPlaintext: "" }],
  ])("%s: a raw %s literal with %j throws", (field, type, rest) => {
    expect(booting({ [field]: raw({ type, ...rest }) })).toThrow(
      `[Feature test] Field "${field}" on entity "thing" (type "${type}") declares no personal stance`,
    );
  });

  test.each<[string, FieldDefinition]>([
    ["self", self],
    ["tenant", tenant],
    ["ref", ref],
    ["of", createTextField({ personal: { of: "ownerId" }, find: "none" })],
    ["false with reason", business],
    ["longText self", createLongTextField({ personal: "self", find: "none" })],
    ["longText false", createLongTextField({ personal: false, reason: "is_business_data" })],
  ])("the %s stance from the factory boots", (_name, title) => {
    const ownerId = createTextField({ personal: "ref", required: true });
    expect(booting({ title, ownerId })).not.toThrow();
  });
});

describe("validateBoot — retention", () => {
  const retaining = (retention: Retention, fields: Fields = { note: business }) =>
    booting(fields, { retention });
  const hardDelete = (keepFor: string, reference?: string): Retention => ({
    keepFor,
    strategy: "hardDelete",
    ...(reference && { reference }),
  });

  test("retention.reference may name a declared field or the framework createdAt", () => {
    const seen = { lastSeenAt: { type: "timestamp" } } as const;
    expect(retaining(hardDelete("30d", "lastSeenAt"), seen)).not.toThrow();
    expect(retaining(hardDelete("30d", "createdAt"))).not.toThrow();
    expect(retaining(hardDelete("30d", "ghostField"))).toThrow(
      /retention\.reference "ghostField" does not exist/,
    );
  });

  test.each(["30d", "10y", "6m", "1w", "24h"])("retention.keepFor %s is silent", (keepFor) => {
    expect(retaining(hardDelete(keepFor))().warnings).toEqual([]);
  });

  test('retention.keepFor with invalid format "30days" fails the boot', () => {
    expect(retaining(hardDelete("30days"))).toThrow(/keepFor="30days" has an invalid format/);
  });

  const blockDelete = (fields: Fields) =>
    retaining({ keepFor: "10y", strategy: "blockDelete" }, fields)().warnings;

  test.each<[string, Fields]>([
    ["self", { invoiceNumber: business, customer: self }],
    ["self next to a ref", { author: ref, customer: self }],
    [
      "of next to a ref",
      {
        author: ref,
        customer: createTextField({
          personal: { of: "author", whenAbsent: "tenant" },
          find: "none",
        }),
      },
    ],
    ["tenant next to a ref", { author: ref, customer: tenant }],
  ])("blockDelete warns when a personal field (%s) has no anonymize", (_name, fields) => {
    const warnings = blockDelete(fields);
    expect(warnings).toEqual([
      warning(
        "retention/block-delete-without-anonymize",
        'strategy="blockDelete" but no field has an anonymize-function',
      ),
    ]);
    expect(warnings[0]?.message).toContain(
      "the data-retention cron anonymizes nothing and the row keeps its PII",
    );
    expect(warnings[0]?.message).not.toContain("Forget will return error");
  });

  const anonymize = () => "[ANONYMIZED]";
  test.each<[string, Fields]>([
    ["no personal field", { reference: business }],
    ["only a ref field", { author: ref }],
    [
      "a personal field with anonymize",
      { customer: createTextField({ personal: "self", find: "none", anonymize }) },
    ],
  ])("blockDelete with %s warns about nothing", (_name, fields) => {
    expect(blockDelete(fields)).toEqual([]);
  });
});

describe("validateBoot — lookupable / blind-index", () => {
  test.each(["exact", "fuzzy"] as const)("find: %s on a personal text field boots", (find) => {
    expect(booting({ email: createTextField({ personal: "self", find }) })).not.toThrow();
  });

  test.each<[RegExp, Fields]>([
    [/find:.*without a subject annotation/, { slug: raw({ ...plaintextText, lookupable: true }) }],
    [
      /only apply to text fields/,
      { bio: raw({ ...bodyOf("owner", "tenant"), lookupable: true }), owner: plaintextText },
    ],
    [/sortable/, { email: createTextField({ personal: "self", find: "none", sortable: true }) }],
    [
      /sensitive.*searchable/,
      { hash: raw({ ...plaintextText, pii: true, sensitive: true, searchable: true }) },
    ],
  ])("%p: rejects %j", (message, fields) => {
    expect(booting(fields)).toThrow(message);
  });
});

describe("validateBoot — writeOnly fields", () => {
  const secret = createTextField({ personal: "tenant", find: "secret", writeOnly: true });

  test("writeOnly on a find: secret text field passes", () => {
    expect(booting({ apiKey: secret })).not.toThrow();
  });

  test.each<[string, object]>([
    [
      "writeOnly: true } without { sensitive: true }",
      createTextField({ personal: "tenant", find: "none", writeOnly: true }),
    ],
    [
      "only applies to text fields",
      { type: "longText", required: false, writeOnly: true, allowPlaintext: "test_fixture" },
    ],
    ["writeOnly: true } with { default }", { ...secret, default: "x" }],
    ["writeOnly: true } with { searchable }", { ...secret, searchable: true }],
    ["writeOnly: true } with { sortable }", { ...secret, sortable: true }],
    ["writeOnly: true } with { filterable }", { ...secret, filterable: true }],
    ["writeOnly: true } with { lookupable }", { ...secret, lookupable: true }],
  ])("rejects %j: %j", (message, field) => {
    expect(booting({ apiKey: raw(field) })).toThrow(message);
  });
});

// A `personal` jsonb field is stored as a ciphertext JSON string — the boot
// validator must refuse every use that reads inside the column.
describe("validateBoot — personal jsonb fields", () => {
  const personal = createJsonbField({ personal: "tenant" });
  const plain = createJsonbField({ personal: false, reason: "test_fixture" });
  const indexed = (input: FieldDefinition, ...indexes: EntityIndexDef[]) =>
    booting({ label: business, input }, { indexes });

  test("a personal jsonb field boots, an unannotated one may be indexed", () => {
    expect(booting({ input: personal })).not.toThrow();
    expect(indexed(plain, { columns: ["label", "input"] })).not.toThrow();
    expect(indexed(personal, { columns: ["input"] })).toThrow(
      /personal jsonb field used in an entity index/,
    );
  });

  test.each<[string, string]>([
    ["sortable", "sortable"],
    ["filterable", "filterable"],
    ["searchable", "searchable"],
    ["lookupable", "blind-index"],
  ])("a personal jsonb field with %s throws, naming %s", (flag, message) => {
    expect(booting({ input: raw({ ...personal, [flag]: true }) })).toThrow(message);
  });

  test("personal on the custom-fields column throws", () => {
    expect(booting({ customFields: personal })).toThrow(/custom-fields jsonb column/);
  });
});
