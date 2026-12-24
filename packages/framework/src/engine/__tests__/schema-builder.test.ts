import { describe, expect, test } from "bun:test";
import * as z from "zod";
import {
  createBooleanField,
  createDateField,
  createEmbeddedField,
  createEmbeddedListField,
  createEntity,
  createFileField,
  createFilesField,
  createImageField,
  createImagesField,
  createLocatedTimestampField,
  createMoneyField,
  createMultiSelectField,
  createNumberField,
  createReferenceField,
  createSelectField,
  createTextField,
  createTimestampField,
} from "../factories.ts";
import { handlerFieldReference } from "../handler-field-references.ts";
import { buildInsertSchema, buildUpdateSchema, fieldToZod } from "../schema-builder.ts";
import type { FieldDefinition } from "../types/fields.ts";

type TextOptions = {
  readonly required?: boolean;
  readonly format?: "email" | "url" | "iban" | "month";
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly writeOnly?: true;
  readonly sensitive?: true;
};

const UUID_1 = "00000000-0000-4000-8000-000000000001";
const UUID_2 = "00000000-0000-4000-8000-000000000002";
const lineList = createEmbeddedListField;
const required = { required: true } as const;
const requiredText = { type: "text", required: true } as const;

const text = (options: TextOptions = {}) =>
  createTextField({ ...options, personal: false, reason: "test_fixture" });
const options = ["de", "en", "fr"] as const;
const select = createSelectField({ options });
const selectWithDefault = createSelectField({ options, default: "de" });
const tags = (rest: { required?: true; default?: ["a"] } = {}) =>
  createMultiSelectField({ options: ["a", "b", "c"] as const, ...rest });
const eur = (amount: number) => ({ amount, currency: "EUR" });
const urlOfLength = (length: number) => "https://b.de/".padEnd(length, "a");

function entityOf(fields: Record<string, FieldDefinition>) {
  return createEntity({ name: "entity", table: "Test", fields, defaultCurrency: "EUR" });
}

type SchemaBuilder = typeof buildInsertSchema | typeof buildUpdateSchema;

/** The values the schema of a one-field entity accepts; `undefined` stands for an omitted key. */
function acceptedBy(build: SchemaBuilder, field: FieldDefinition, values: readonly unknown[]) {
  const schema = build(entityOf({ value: field }));
  return values.filter((value) => schema.safeParse(value === undefined ? {} : { value }).success);
}

type FieldCase = [
  name: string,
  field: FieldDefinition,
  valid: readonly unknown[],
  invalid: readonly unknown[],
];

describe("buildInsertSchema", () => {
  test.each<FieldCase>([
    ["required text", text(required), ["test@test.de"], [""]],
    ["optional text", text(), [undefined], []],
    ["text with maxLength", text({ maxLength: 5 }), ["hello"], ["toolong"]],
    ["optional text with minLength", text({ minLength: 6 }), ["123456", ""], ["123"]],
    ["required text with minLength", text({ minLength: 6, required: true }), [], [""]],
    ["required email", text({ format: "email", required: true }), ["a@b.de"], ["not-an-email"]],
    ["optional email", text({ format: "email" }), ["", "a@b.de"], ["   ", "not-email"]],
    ["optional url", text({ format: "url" }), ["", "https://b.de"], ["b.de"]],
    [
      "url is capped at 2048 characters, whatever maxLength says",
      text({ format: "url", maxLength: 5000 }),
      [urlOfLength(300)],
      [urlOfLength(2053)],
    ],
    ["month", text({ format: "month", required: true }), ["2026-03"], ["2026-13"]],
    ["boolean", createBooleanField(), [true], ["yes"]],
    ["boolean with default", createBooleanField({ default: true }), [undefined], []],
    ["optional select", select, ["de", "en"], ["xx"]],
    ["optional select with default", selectWithDefault, ["en"], ["xx"]],
    ["required select", createSelectField({ options, required: true }), [], [""]],
    ["multiSelect takes a subset or nothing", tags(), [["a", "b"], []], [["yellow"]]],
    ["multiSelect with default", tags({ default: ["a"] }), [undefined], []],
    ["required multiSelect", tags(required), [["a"], ["b"]], [[], undefined]],
    ["required number", createNumberField(required), [25], ["old"]],
    ["number with min", createNumberField({ min: 0 }), [0], [-1]],
    ["number with max", createNumberField({ max: 100 }), [100], [101]],
    ["number with min and max", createNumberField({ min: 1, max: 10 }), [5], [11]],
    // 400 instead of a failed DB write
    [
      "integer stays in the Postgres int4 range",
      createNumberField({ integer: true }),
      [2147483647],
      [2147483648],
    ],
    [
      "integer with a max narrower than int4",
      createNumberField({ integer: true, max: 100 }),
      [100],
      [101],
    ],
    ["date", createDateField(), ["2026-01-01", "1999-01-01"], [12345]],
    ["date with max", createDateField({ max: "2026-06-15" }), ["2026-01-01"], ["2026-12-31"]],
    ["date with min", createDateField({ min: "2026-01-01" }), ["2026-05-05"], ["2025-12-31"]],
    [
      "timestamp with min and max",
      createTimestampField({ min: "2026-01-01T00:00:00Z", max: "2026-12-31T23:59:59Z" }),
      ["2026-06-15T10:00:00Z"],
      ["2027-01-01T00:00:00Z"],
    ],
    // fileRefs are UUID-keyed, so the old serial-number shape must stay rejected
    ["file takes a fileRefId", createFileField(), [UUID_1], [42, "not-a-uuid"]],
    ["image takes a fileRefId", createImageField(), [UUID_2], [1, "photo.jpg"]],
    ["files take fileRefIds", createFilesField(), [[UUID_1, UUID_2]], [[1, 2, 3], UUID_1]],
    ["images take fileRefIds", createImagesField(), [[UUID_1]], [[10, 20], "nope"]],
    [
      "money is an object of integer minor units and a known currency",
      createMoneyField(required),
      [eur(1250), { amount: 9999, currency: "USD" }],
      [eur(12.5)],
    ],
    ["optional money", createMoneyField(), [], [{ amount: 100, currency: "FAKE" }, 1250]],
    [
      "tz knows the IANA zones",
      { type: "tz", required: true },
      ["Europe/Berlin", "UTC"],
      ["Mars/Phobos", ""],
    ],
    [
      "locatedTimestamp knows the IANA zones",
      createLocatedTimestampField(required),
      [{ at: "2026-04-03T10:00:00", tz: "Europe/Lisbon" }],
      [{ at: "2026-04-03T10:00:00", tz: "Mars/Phobos" }],
    ],
    [
      "required reference",
      createReferenceField({ entity: "site", required: true }),
      [UUID_1],
      [""],
    ],
    [
      "embedded with required and optional cells",
      createEmbeddedField({ street: requiredText, city: requiredText, country: { type: "text" } }),
      [{ street: "Hauptstr. 1", city: "Berlin" }, undefined],
      [{ street: "Hauptstr." }],
    ],
    [
      "embedded checks the cell type",
      createEmbeddedField({ zip: { type: "number" } }),
      [{ zip: 10115 }],
      [{ zip: "not-a-number" }],
    ],
    [
      "required embedded",
      createEmbeddedField({ street: { type: "text" } }, required),
      [],
      [undefined],
    ],
  ])("%s", (_name, field, valid, invalid) => {
    expect(acceptedBy(buildInsertSchema, field, valid)).toStrictEqual([...valid]);
    expect(acceptedBy(buildInsertSchema, field, invalid)).toStrictEqual([]);
  });

  test.each<FieldCase>([
    [
      "every row is checked against the cells",
      lineList({
        accountId: requiredText,
        amount: { type: "number", required: true },
        note: { type: "text" },
      }),
      [
        [
          { accountId: "bank", amount: 100 },
          { accountId: "rent", amount: -100, note: "Januar" },
        ],
      ],
      [
        [{ accountId: "bank", amount: 100 }, { accountId: "rent" }],
        [{ accountId: "bank", amount: "100" }],
        { accountId: "bank", amount: 100 },
      ],
    ],
    ["optional list", lineList({ cell: { type: "text" } }), [[], undefined], []],
    [
      "required list",
      lineList({ cell: { type: "text" } }, required),
      [[{ cell: "a" }]],
      [[], undefined],
    ],
    [
      "minItems and maxItems",
      lineList({ cell: requiredText }, { minItems: 2, maxItems: 3 }),
      [2, 3].map((length) => Array(length).fill({ cell: "a" })),
      [1, 4].map((length) => Array(length).fill({ cell: "a" })),
    ],
  ])("embedded list: %s", (_name, field, valid, invalid) => {
    expect(acceptedBy(buildInsertSchema, field, valid)).toStrictEqual([...valid]);
    expect(acceptedBy(buildInsertSchema, field, invalid)).toStrictEqual([]);
  });

  type Cell = Parameters<typeof createEmbeddedListField>[0][string];
  test.each<[Cell, readonly unknown[], readonly unknown[]]>([
    [{ type: "select", options: ["draft", "sent"], required: true }, ["sent"], ["archived"]],
    [{ type: "reference", entity: "product", required: true }, [UUID_1], ["not-a-uuid"]],
    [{ type: "timestamp", required: true }, ["2026-08-06T10:00:00Z"], ["not-a-date", "2026-08-06"]],
    // a fractional amount is the Euro-vs-Cent confusion the type exists to catch
    [
      { type: "money", required: true },
      [100, -100, Number.MAX_SAFE_INTEGER],
      [10.5, Number.MAX_SAFE_INTEGER + 1],
    ],
    // 0.1 + 0.2 is a float artifact and must pass; MAX_SAFE_INTEGER * 10^2 is unsafe
    [
      { type: "decimal", scale: 2, required: true },
      [1.25, -3.5, 0.1 + 0.2],
      [0.305, Number.MAX_SAFE_INTEGER],
    ],
  ])("embedded list cell %j", (cell, valid, invalid) => {
    const rowsOf = (values: readonly unknown[]) => values.map((value) => [{ cell: value }]);
    const accepted = (values: readonly unknown[]) =>
      acceptedBy(buildInsertSchema, lineList({ cell }), rowsOf(values));
    expect(accepted(valid)).toEqual(rowsOf(valid));
    expect(accepted(invalid)).toStrictEqual([]);
  });

  test("custom currencies replace the built-in list", () => {
    const schema = buildInsertSchema(entityOf({ price: createMoneyField() }), [
      "EUR",
      "USD",
      "BHD",
    ]);
    expect(schema.safeParse({ price: { amount: 500, currency: "BHD" } }).success).toBe(true);
    expect(schema.safeParse({ price: { amount: 500, currency: "GBP" } }).success).toBe(false);
  });

  test("combines multiple fields into one schema", () => {
    const schema = buildInsertSchema(
      entityOf({
        email: text({ required: true, format: "email" }),
        firstName: text(),
        isEnabled: createBooleanField({ default: true }),
        locale: select,
      }),
    );
    expect(schema.safeParse({ email: "a@b.de" }).data?.["isEnabled"]).toBe(true);
    expect(schema.safeParse({}).success).toBe(false);
    expect(schema.safeParse({ email: "a@b.de", isEnabled: "nope" }).success).toBe(false);
  });

  test("a checked format stores the value without surrounding whitespace", () => {
    const entity = entityOf({ email: text({ format: "email" }), iban: text({ format: "iban" }) });
    const input = { email: " a@b.de ", iban: " DE89370400440532013000 " };
    expect(buildInsertSchema(entity).safeParse(input).data).toMatchObject({
      email: "a@b.de",
      iban: "DE89370400440532013000",
    });
  });

  test("a caller id is stripped by default and kept only with allowCallerId", () => {
    const entity = entityOf({ name: text() });
    expect(buildInsertSchema(entity).parse({ name: "x", id: UUID_1 })).toEqual({ name: "x" });
    const withCallerId = buildInsertSchema(entity, undefined, [], { allowCallerId: true });
    expect(withCallerId.parse({ id: UUID_1 })).toEqual({ id: UUID_1 });
  });
});

describe("buildUpdateSchema", () => {
  test.each<FieldCase>([
    [
      "a required field may be omitted but is still validated",
      text({ required: true, format: "email" }),
      [undefined, "valid@test.de"],
      ["not-email", null],
    ],
    ["optional text", text(), [undefined, "Marc", null], []],
    ["boolean", createBooleanField(), [undefined], ["nope"]],
    // "" means unchanged: a writeOnly value is never sent back to the form
    [
      "writeOnly text with minLength",
      text({ minLength: 6, writeOnly: true, sensitive: true }),
      [""],
      ["123"],
    ],
    ["a NOT NULL jsonb-backed field rejects null", tags(), [], [null]],
    // the currency column would keep its stale value
    ["optional money rejects null", createMoneyField(), [], [null]],
  ])("%s", (_name, field, valid, invalid) => {
    expect(acceptedBy(buildUpdateSchema, field, valid)).toStrictEqual([...valid]);
    expect(acceptedBy(buildUpdateSchema, field, invalid)).toStrictEqual([]);
  });
});

// "" from an untouched <select> is a submission, not an omission: it maps to the default, or to
// an explicit null (undefined would drop out of the changes payload and silently not clear).
// An omitted field stays untouched on update: it never gets the default.
describe("unset values", () => {
  const requiredWithDefault = createSelectField({ options, default: "de", required: true });

  test.each<[string, SchemaBuilder, FieldDefinition, object, object]>([
    ["insert, select: empty", buildInsertSchema, select, { value: "" }, { value: null }],
    [
      "insert, default: empty",
      buildInsertSchema,
      selectWithDefault,
      { value: "" },
      { value: "de" },
    ],
    [
      "insert, default: null",
      buildInsertSchema,
      selectWithDefault,
      { value: null },
      { value: "de" },
    ],
    ["insert, default: omitted", buildInsertSchema, selectWithDefault, {}, { value: "de" }],
    [
      "insert, default: undefined",
      buildInsertSchema,
      selectWithDefault,
      { value: undefined },
      { value: "de" },
    ],
    ["update, select: empty", buildUpdateSchema, select, { value: "" }, { value: null }],
    ["update, select: omitted", buildUpdateSchema, select, {}, {}],
    [
      "update, default: empty",
      buildUpdateSchema,
      selectWithDefault,
      { value: "" },
      { value: "de" },
    ],
    [
      "update, default: null",
      buildUpdateSchema,
      selectWithDefault,
      { value: null },
      { value: "de" },
    ],
    ["update, default: omitted", buildUpdateSchema, selectWithDefault, {}, {}],
    [
      "update, required: empty",
      buildUpdateSchema,
      requiredWithDefault,
      { value: "" },
      { value: "de" },
    ],
    ["update, text: null", buildUpdateSchema, text(), { value: null }, { value: null }],
  ])("%s", (_name, build, field, input, parsed) => {
    expect<unknown>(build(entityOf({ value: field })).safeParse(input).data).toStrictEqual(parsed);
  });
});

describe("insert and update schema alike", () => {
  const entity = entityOf({
    jobId: createReferenceField({ entity: "job", required: true }),
    helperIds: createReferenceField({ entity: "worker", multiple: true }),
    contactId: createReferenceField({ entity: "contact" }),
    accountId: createReferenceField({ entity: "ledger:account" }),
    price: createMoneyField({ required: true, description: "The asking price." }),
    lines: lineList({ amount: { type: "money", required: true } }),
  });
  // An agent tool only sees the JSON Schema; without the unit it writes 12500 for "12,500 GBP".
  const minorUnits = { amount: { description: expect.stringContaining("minor units") } };

  describe.each([
    ["insert", buildInsertSchema(entity)],
    ["update", buildUpdateSchema(entity)],
  ])("%s", (_kind, schema) => {
    test.each([
      ["jobId", "job", false],
      ["helperIds", "worker", true],
      ["contactId", "contact", false],
      ["accountId", "ledger:account", false],
    ])("%s names the referenced entity for handler consumers", (field, target, multiple) => {
      const reference = { entity: target, by: undefined, multiple };
      expect(handlerFieldReference(schema, field)).toEqual(reference);
    });

    test("an empty optional reference reads as null", () => {
      const parsed = schema.parse({ jobId: UUID_1, contactId: "", price: eur(1) });
      expect(parsed).toMatchObject({ contactId: null });
    });

    test("the JSON Schema describes money amounts as minor units", () => {
      expect(z.toJSONSchema(schema, { io: "input" })).toMatchObject({
        properties: {
          price: { properties: minorUnits },
          lines: { items: { properties: minorUnits } },
        },
      });
    });
  });

  test("a payload field describes money amounts as minor units too", () => {
    const price = createMoneyField({ required: true, description: "The asking price." });
    const payload = z.toJSONSchema(fieldToZod(price, ["GBP"], { applyDefaults: false }));
    expect(payload).toMatchObject({ properties: minorUnits });
  });
});
