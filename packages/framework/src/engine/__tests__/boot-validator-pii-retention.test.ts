import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import type {
  EntityFieldDefinition,
  EntityLongTextFieldDef,
  EntityTextFieldDef,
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

// The factories cannot express the rejected shapes (two subjects, no personal stance), so
// these tests cast raw literals to prove the boot-validator still throws.
const rawField = <T>(f: T) => f as unknown as EntityTextFieldDef;
const rawLongTextField = <T>(f: T) => f as unknown as EntityLongTextFieldDef;

type EntitySpec = Parameters<typeof createEntity>[0];
type Fields = EntitySpec["fields"];

const boot = (name: string, fields: Fields, rest: Partial<EntitySpec> = {}) =>
  validateBoot([
    defineFeature("test", (r) => {
      r.entity(createEntity({ name, fields, ...rest }));
    }),
  ]);

// A reference field needs a list query on its target, or the reference validator fails first.
const bootWithReferenceTarget = (target: string, targetFields: Fields, entity: EntitySpec) =>
  validateBoot([
    defineFeature("test", (r) => {
      r.entity(createEntity({ name: target, fields: targetFields }));
      r.queryHandler(stubQuery(`${target}:list`));
      r.entity(createEntity(entity));
    }),
  ]);

const ownedBody = (of: string) =>
  createLongTextField({ personal: { of, whenAbsent: "tenant" }, find: "none" });
const businessText = createTextField({ personal: false, reason: "is_business_data" });

let warnSpy: ReturnType<typeof spyOn>;

const warnCall = (...parts: string[]) =>
  warnSpy.mock.calls.find((args: unknown[]) =>
    parts.every((part) => String(args[0]).includes(part)),
  );

function silenceConsoleWarn() {
  beforeEach(() => {
    warnSpy = spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    warnSpy.mockRestore();
  });
}

describe("validateBoot — PII annotations", () => {
  silenceConsoleWarn();

  test.each<[string, string, Fields]>([
    ["pii on a text field", "user", { email: createTextField({ personal: "self", find: "none" }) }],
    [
      "tenantOwned on a text field",
      "branding",
      { brandColor: createTextField({ personal: "tenant", find: "none" }) },
    ],
    [
      "sensitive with a pii subject annotation",
      "vault",
      { apiToken: createTextField({ personal: "self", find: "secret" }) },
    ],
    [
      "userOwned.ownerField on a text field (ES userId-by-convention)",
      "comment",
      { body: ownedBody("authorId"), authorId: { ...plaintextText } },
    ],
    ["pii on a number field", "payslip", { gross: createNumberField({ personal: "self" }) }],
    [
      "pii on a select field",
      "profile",
      { gender: createSelectField({ options: ["male", "female"] as const, personal: "self" }) },
    ],
    [
      "pii on a multiSelect field",
      "profile",
      { diet: createMultiSelectField({ options: ["vegan", "halal"] as const, personal: "self" }) },
    ],
    ["pii on a date field", "profile", { dateOfBirth: createDateField({ personal: "self" }) }],
    [
      "pii on a timestamp field",
      "session",
      { lastLoginAt: createTimestampField({ personal: "self" }) },
    ],
    ["pii on a tz field", "profile", { homeTz: createTzField({ personal: "self" }) }],
    [
      "pii on a locatedTimestamp field",
      "shift",
      { startsAt: createLocatedTimestampField({ personal: "self" }) },
    ],
    [
      "embedded field whose text sub-fields state a plaintext stance",
      "order",
      {
        customerAddress: createEmbeddedField({
          street: { type: "text", allowPlaintext: "is_business_data" },
        }),
      },
    ],
    [
      // Boolean fields have no PiiAnnotations at compile time; the runtime stays silent.
      "pii on a boolean field is ignored at runtime",
      "thing",
      {
        isPublic: { ...createBooleanField(), pii: true } as ReturnType<typeof createBooleanField>,
      },
    ],
  ])("%s boots", (_name, entity, fields) => {
    expect(() => boot(entity, fields)).not.toThrow();
  });

  test("userOwned with valid ownerField on reference passes", () => {
    expect(() =>
      bootWithReferenceTarget(
        "user",
        { email: createTextField({ personal: "self", find: "none" }) },
        {
          name: "comment",
          fields: { body: ownedBody("authorId"), authorId: { type: "reference", entity: "user" } },
        },
      ),
    ).not.toThrow();
  });

  test.each<[string, Fields, RegExp]>([
    [
      "multiple subject annotations on the same field",
      { confused: rawField({ ...plaintextText, pii: true, tenantOwned: true }) },
      /multiple subject-key annotations/,
    ],
    [
      // The event log needs ciphertext-at-rest.
      "naked sensitive (no pii/encrypted)",
      { apiToken: { ...plaintextText, sensitive: true } },
      /sensitive: true.*without ciphertext-at-rest/,
    ],
    [
      "userOwned.ownerField pointing to a non-existent field",
      { body: createLongTextField({ personal: { of: "ghostField" }, find: "none" }) },
      /personal\.of "ghostField" but no such field exists/,
    ],
    [
      "userOwned.ownerField pointing to a non-id-capable field",
      {
        body: createLongTextField({ personal: { of: "isPublic" }, find: "none" }),
        isPublic: { type: "boolean" },
      },
      /must be a reference or text \(userId\) field, got type "boolean"/,
    ],
    [
      "a personal annotation on an embedded field",
      {
        customerAddress: createEmbeddedField(
          { street: { type: "text", allowPlaintext: "test_fixture" } },
          { personal: "self" },
        ),
      },
      /embedded and carries a personal annotation/,
    ],
    [
      "a text sub-field of an embedded field without a stance",
      { customerAddress: createEmbeddedField({ street: { type: "text" } }) },
      /text sub-field "street" without a stance/,
    ],
  ])("%s throws", (_name, fields, error) => {
    expect(() => boot("thing", fields)).toThrow(error);
  });

  test("sensitive with encrypted passes", () => {
    process.env["KUMIKO_SECRETS_MASTER_KEY_V1"] = Buffer.from(
      "0123456789abcdef0123456789abcdef",
    ).toString("base64");
    try {
      expect(() =>
        boot("vault", { apiToken: { ...plaintextText, sensitive: true, encrypted: true } }),
      ).not.toThrow();
    } finally {
      delete process.env["KUMIKO_SECRETS_MASTER_KEY_V1"];
    }
  });

  describe("nullable owner needs whenAbsent", () => {
    const commentBoot = (
      body: EntityLongTextFieldDef,
      owner: Partial<EntityTextFieldDef> = {},
      rest: Partial<EntitySpec> = {},
    ) => boot("comment", { body, authorId: { ...plaintextText, ...owner } }, rest);
    const bodyWithoutFallback = createLongTextField({
      personal: { of: "authorId" },
      find: "none",
    });
    const selfBody = createLongTextField({
      personal: { of: "authorId", whenAbsent: "self" },
      find: "none",
    });

    test("nullable owner without whenAbsent throws and names the fix", () => {
      expect(() => commentBoot(bodyWithoutFallback)).toThrow(
        /"authorId" is not required.*Declare \{ personal: \{ of: "authorId", whenAbsent: "tenant" \} \}.*or make "authorId" required: true/,
      );
    });

    test("nullable owner with whenAbsent tenant passes", () => {
      expect(() => commentBoot(ownedBody("authorId"))).not.toThrow();
    });

    test('nullable owner with whenAbsent "self" passes; the fix hint names both values', () => {
      expect(() => commentBoot(selfBody)).not.toThrow();
      expect(() => commentBoot(bodyWithoutFallback)).toThrow(
        /whenAbsent: "tenant".*whenAbsent: "self"/,
      );
    });

    test('whenAbsent "self" on a serial-id entity throws (record key is unshreddable)', () => {
      expect(() => commentBoot(selfBody, {}, { idType: "serial" })).toThrow(
        /"body".*whenAbsent: "self"/,
      );
    });

    test("required owner without whenAbsent passes", () => {
      expect(() => commentBoot(bodyWithoutFallback, { required: true })).not.toThrow();
    });

    test('whenAbsent "plaintext" throws — entity fields have no plaintext fallback', () => {
      const resolved = ownedBody("authorId");
      const feature = defineFeature("test", (r) => {
        r.entity({
          name: "comment",
          fields: {
            body: {
              ...resolved,
              // @ts-expect-error the types reject whenAbsent "plaintext"; the boot check is the runtime backstop
              userOwned: { ownerField: "authorId", whenAbsent: "plaintext" },
            },
            authorId: { ...plaintextText },
          },
        });
      });
      expect(() => validateBoot([feature])).toThrow(/only support whenAbsent: "tenant" or "self"/);
    });
  });

  type Kind = BootWarning["kind"];
  const warningsOfKind = (kind: Kind, result: ReturnType<typeof validateBoot>) =>
    result.warnings.filter((warning) => warning.kind === kind);
  const warning = (kind: Kind, message: string) => ({
    kind,
    feature: "test",
    message: expect.stringContaining(message),
  });

  test("userOwned.ownerField referencing non-user entity warns", () => {
    const result = bootWithReferenceTarget(
      "employee",
      { name: { ...plaintextText } },
      {
        name: "personalNote",
        fields: {
          body: ownedBody("employeeId"),
          employeeId: { type: "reference", entity: "employee" },
        },
      },
    );
    expect(warningsOfKind("pii/owner-not-user-reference", result)).toEqual([
      warning(
        "pii/owner-not-user-reference",
        '[Feature test] personal.of "employeeId" on entity "personalNote" targets reference "employee"',
      ),
    ]);
  });

  test.each([
    ["email", 'Field "email" on entity "thing" has a PII-typical name'],
    ["body", 'Field "body" on entity "thing" has a user-content-typical name'],
    ["authorId", 'Field "authorId" on entity "thing" has a user-reference-typical name'],
  ])("name heuristic warns for an unannotated %s field", (field, message) => {
    const result = boot("thing", { [field]: createNumberField() });
    expect(warningsOfKind("pii/unannotated-personal-name", result)).toEqual([
      warning("pii/unannotated-personal-name", `[Feature test] ${message}`),
    ]);
  });

  test.each<[string, string, Fields, string]>([
    [
      "subjectRef on authorId",
      "thing",
      { authorId: createTextField({ personal: "ref" }) },
      "user-reference-typical name",
    ],
    ["an allowPlaintext marker", "company", { name: businessText }, "PII-typical name"],
    [
      "pii on an email field",
      "user",
      { email: createTextField({ personal: "self", find: "none" }) },
      "PII-typical name",
    ],
    [
      // "name" alone is too broad (product.name, tenant.name).
      'a plain "name" field',
      "product",
      { name: createNumberField() },
      "PII-typical name",
    ],
  ])("%s does not trigger the heuristic warning", (_name, entity, fields, text) => {
    boot(entity, fields);
    expect(warnCall(text)).toBeUndefined();
  });

  test("displayName stays in the PII hints", () => {
    boot("person", { displayName: createNumberField() });
    expect(warnCall("PII-typical name")).toBeDefined();
  });

  const bootCommentOwnedBy = (ownerField: "authorId" | "ownerId") =>
    bootWithReferenceTarget(
      "user",
      { email: createTextField({ personal: "self", find: "none" }) },
      {
        name: "comment",
        fields: {
          body: ownedBody(ownerField),
          authorId: { type: "reference", entity: "user" },
          ownerId: { type: "reference", entity: "user" },
        },
      },
    );
  const referenceHint = (field: string) =>
    warnCall(`Field "${field}"`, "user-reference-typical name");

  test("an owner field named by personal.of does not trigger the user-reference warning", () => {
    bootCommentOwnedBy("authorId");
    expect(referenceHint("authorId")).toBeUndefined();
    expect(warnCall('Field "authorId"')).toBeUndefined();
  });

  test("a user-reference-named field not named by any personal.of still warns", () => {
    bootCommentOwnedBy("ownerId");
    expect(referenceHint("authorId")).toBeDefined();
    expect(referenceHint("ownerId")).toBeUndefined();
  });

  describe("text fields without a personal stance", () => {
    const bootBilling = (fields: Fields) =>
      validateBoot([
        defineFeature("billing", (r) => {
          r.entity(createEntity({ name: "invoice", fields }));
        }),
      ]);

    test.each(["text", "longText"])(
      "a raw { type: %s } literal throws naming feature, entity and field",
      (type) => {
        expect(() => bootBilling({ title: rawField({ type, required: true }) })).toThrow(
          new RegExp(
            `\\[Feature billing\\] Field "title" on entity "invoice" \\(type "${type}"\\) declares no personal stance`,
          ),
        );
      },
    );

    test.each<[string, string, unknown]>([
      ["a PII-typical name does not replace the stance", "email", { type: "text" }],
      ["an empty allowPlaintext is no stance", "title", { type: "text", allowPlaintext: "" }],
    ])("%s", (_name, field, literal) => {
      expect(() => bootBilling({ [field]: rawField(literal) })).toThrow(
        /declares no personal stance/,
      );
    });

    test.each<[string, FieldDefinition]>([
      ["self", createTextField({ personal: "self", find: "none" })],
      ["tenant", createTextField({ personal: "tenant", find: "none" })],
      ["ref", createTextField({ personal: "ref" })],
      ["of", createTextField({ personal: { of: "ownerId" }, find: "none" })],
      ["false with reason", businessText],
      ["longText self", createLongTextField({ personal: "self", find: "none" })],
      ["longText false", createLongTextField({ personal: false, reason: "is_business_data" })],
    ])("the %s stance from the factory boots", (_name, title) => {
      const ownerId = createTextField({ personal: "ref", required: true });
      expect(() => bootBilling({ title, ownerId })).not.toThrow();
    });
  });

  describe("file fields without a personal annotation", () => {
    const bootStatement = (field: FieldDefinition) =>
      validateBoot(
        [
          defineFeature("test", (r) => {
            r.entity(
              createEntity({
                name: "statement",
                fields: { pdfFile: field as EntityFieldDefinition },
              }),
            );
          }),
        ],
        { env: { FILE_STORAGE_PROVIDER: "local" } },
      );

    test.each([
      ["file", createFileField()],
      ["image", createImageField()],
      ["files", createFilesField()],
      ["images", createImagesField()],
    ] as const)("warns for an unannotated %s field", (_type, field) => {
      expect(warningsOfKind("pii/unannotated-personal-name", bootStatement(field))).toEqual([
        warning(
          "pii/unannotated-personal-name",
          '[Feature test] File field "pdfFile" on entity "statement" has no personal annotation',
        ),
      ]);
    });

    test.each([
      ["a personal annotation", createFileField({ personal: "self" })],
      [
        "an explicit business-data stance",
        createFileField({ personal: false, reason: "is_business_data" }),
      ],
    ])("%s silences the warning", (_name, field) => {
      bootStatement(field);
      expect(warnCall("File field")).toBeUndefined();
    });
  });
});

describe("validateBoot — retention", () => {
  silenceConsoleWarn();

  const noAnonymize = 'strategy="blockDelete" but no field has an anonymize-function';
  const bootBlockDelete = (entity: string, fields: Fields) =>
    boot(entity, fields, { retention: { keepFor: "10y", strategy: "blockDelete" } });

  test.each<[string, Fields, string]>([
    ["a declared field", { lastSeenAt: { type: "timestamp" } }, "lastSeenAt"],
    ["the framework createdAt", { note: { ...plaintextText } }, "createdAt"],
  ])("retention.reference pointing to %s passes", (_name, fields, reference) => {
    const retention = { keepFor: "30d", strategy: "hardDelete", reference } as const;
    expect(() => boot("session", fields, { retention })).not.toThrow();
  });

  test("retention.reference pointing to non-existent field throws", () => {
    const retention = { keepFor: "30d", strategy: "hardDelete", reference: "ghostField" } as const;
    expect(() => boot("thing", { note: { ...plaintextText } }, { retention })).toThrow(
      /retention\.reference "ghostField" does not exist/,
    );
  });

  test("blockDelete without any anonymize-fields warns", () => {
    bootBlockDelete("invoice", {
      invoiceNumber: businessText,
      customerName: createTextField({ personal: "self", find: "none" }),
    });
    const call = warnCall(noAnonymize);
    expect(call).toBeDefined();
    expect(String(call?.[0])).toContain(
      "the data-retention cron anonymizes nothing and the row keeps its PII",
    );
    expect(String(call?.[0])).not.toContain("Forget will return error");
  });

  test.each<[string, Fields]>([
    ["no subject-annotated field", { reference: businessText }],
    [
      "at least one anonymize-field",
      {
        invoiceNumber: businessText,
        customerName: createTextField({
          personal: "self",
          find: "none",
          anonymize: () => "[ANONYMIZED]",
        }),
      },
    ],
  ])("blockDelete with %s stays silent", (_name, fields) => {
    bootBlockDelete("lease", fields);
    expect(warnCall(noAnonymize)).toBeUndefined();
  });

  test("blockDelete with only a subjectRef field does not warn about a delete hook", () => {
    bootBlockDelete("lease", { authorId: createTextField({ personal: "ref" }) });
    expect(warnCall(noAnonymize)).toBeUndefined();
    expect(warnCall("EXT_USER_DATA delete hook")).toBeUndefined();
  });

  test.each([
    ["self", createTextField({ personal: "self", find: "none" })],
    [
      "userOwned",
      createTextField({ personal: { of: "authorId", whenAbsent: "tenant" }, find: "none" }),
    ],
    ["tenantOwned", createTextField({ personal: "tenant", find: "none" })],
  ])("blockDelete warns when subjectRef coexists with anonymizable %s field", (_name, field) => {
    bootBlockDelete("lease", {
      authorId: createTextField({ personal: "ref" }),
      subjectField: field,
    });
    expect(warnCall(noAnonymize)).toBeDefined();
  });

  test('retention.keepFor with invalid format "30days" fails the boot', () => {
    const retention = { keepFor: "30days", strategy: "hardDelete" } as const;
    expect(() => boot("thing", { note: businessText }, { retention })).toThrow(
      /keepFor="30days" has an invalid format/,
    );
  });

  test.each(["30d", "10y", "6m", "1w", "24h"])("retention.keepFor %s is silent", (keepFor) => {
    boot("thing", { note: businessText }, { retention: { keepFor, strategy: "hardDelete" } });
    expect(warnCall("has an invalid format")).toBeUndefined();
  });
});

describe("validateBoot — lookupable / blind-index", () => {
  test.each<[string, Fields]>([
    [
      "lookupable on a subject-annotated text field",
      { email: createTextField({ personal: "self", find: "exact" }) },
    ],
    [
      "searchable combined with a subject annotation",
      { displayName: createTextField({ personal: "self", find: "fuzzy" }) },
    ],
  ])("%s passes", (_name, fields) => {
    expect(() => boot("user", fields)).not.toThrow();
  });

  test.each<[string, Fields, RegExp]>([
    [
      "lookupable without a subject annotation",
      { slug: rawField({ ...plaintextText, lookupable: true }) },
      /find:.*without a subject annotation/,
    ],
    [
      "lookupable on a non-text field",
      {
        bio: rawLongTextField({ ...ownedBody("ownerId"), lookupable: true }),
        ownerId: { ...plaintextText, required: true },
      },
      /only apply to text fields/,
    ],
    [
      "sortable combined with a subject annotation",
      { email: createTextField({ personal: "self", find: "none", sortable: true }) },
      /sortable/,
    ],
    [
      "searchable combined with sensitive",
      {
        passwordHash: rawField({
          ...plaintextText,
          pii: true,
          sensitive: true,
          searchable: true,
        }),
      },
      /sensitive.*searchable/,
    ],
  ])("%s throws", (_name, fields, error) => {
    expect(() => boot("user", fields)).toThrow(error);
  });
});

describe("validateBoot — writeOnly fields", () => {
  const bootWith = (field: EntityTextFieldDef | EntityLongTextFieldDef | Record<string, unknown>) =>
    boot("conn", { apiKey: field as EntityTextFieldDef });

  test("writeOnly on a find: secret text field passes", () => {
    expect(() =>
      bootWith(createTextField({ personal: "tenant", find: "secret", writeOnly: true })),
    ).not.toThrow();
  });

  test("writeOnly without sensitive throws", () => {
    expect(() =>
      bootWith(createTextField({ personal: "tenant", find: "none", writeOnly: true })),
    ).toThrow(/writeOnly: true } without { sensitive: true }/);
  });

  test("writeOnly on a non-text field throws", () => {
    expect(() =>
      bootWith({
        type: "longText",
        required: false,
        writeOnly: true,
        allowPlaintext: "test_fixture",
      }),
    ).toThrow(/only applies to text fields/);
  });

  test.each([
    ["default", "x"],
    ["searchable", true],
    ["sortable", true],
    ["filterable", true],
    ["lookupable", true],
  ])("writeOnly combined with %s throws", (flag, value) => {
    const secret = createTextField({ personal: "tenant", find: "secret", writeOnly: true });
    expect(() => bootWith({ ...secret, [flag]: value })).toThrow(
      new RegExp(`writeOnly: true } with { ${flag} }`),
    );
  });
});
