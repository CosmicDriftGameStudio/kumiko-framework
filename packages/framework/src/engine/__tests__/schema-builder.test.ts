import { describe, expect, test } from "bun:test";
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
} from "../factories.ts";
import { handlerFieldReference } from "../handler-field-references.ts";
import { buildInsertSchema, buildUpdateSchema } from "../schema-builder.ts";
import type { FieldDefinition } from "../types/fields.ts";
import { textEntity } from "./boot-fixtures.ts";

const NOT_PII = { personal: false, reason: "test_fixture" } as const;
const UUID_1 = "00000000-0000-4000-8000-000000000001";
const UUID_2 = "00000000-0000-4000-8000-000000000002";
const UUID_3 = "00000000-0000-4000-8000-000000000003";
const lineList = createEmbeddedListField;
const bankLine = (amount: number) => ({ lines: [{ accountId: "bank", amount }] });

function entityOf(fields: Record<string, FieldDefinition>) {
  return createEntity({ name: "entity", table: "Test", fields, defaultCurrency: "EUR" });
}

type SchemaCase = {
  readonly name: string;
  readonly fields: Record<string, FieldDefinition>;
  readonly currencies?: readonly string[];
  readonly valid: readonly Record<string, unknown>[];
  readonly invalid: readonly Record<string, unknown>[];
};

describe("buildInsertSchema", () => {
  test.each<SchemaCase>([
    {
      name: "required text field",
      fields: { email: createTextField({ required: true, ...NOT_PII }) },
      valid: [{ email: "test@test.de" }],
      invalid: [{ email: "" }],
    },
    {
      name: "optional text field",
      fields: { name: createTextField(NOT_PII) },
      valid: [{}],
      invalid: [],
    },
    {
      name: "text field with maxLength",
      fields: { name: createTextField({ maxLength: 5, ...NOT_PII }) },
      valid: [{ name: "hello" }],
      invalid: [{ name: "toolong" }],
    },
    {
      name: "text field with minLength",
      fields: { code: createTextField({ minLength: 6, ...NOT_PII }) },
      valid: [{ code: "123456" }],
      invalid: [{ code: "123" }],
    },
    {
      name: "email format",
      fields: { email: createTextField({ required: true, format: "email", ...NOT_PII }) },
      valid: [{ email: "a@b.de" }],
      invalid: [{ email: "not-an-email" }],
    },
    {
      name: "month format",
      fields: { period: createTextField({ required: true, format: "month", ...NOT_PII }) },
      valid: [{ period: "2026-03" }],
      invalid: [{ period: "2026-13" }],
    },
    {
      name: "boolean field",
      fields: { active: createBooleanField() },
      valid: [{ active: true }],
      invalid: [{ active: "yes" }],
    },
    {
      name: "boolean with default",
      fields: { active: createBooleanField({ default: true }) },
      valid: [{}],
      invalid: [],
    },
    {
      name: "select field",
      fields: { locale: createSelectField({ options: ["de", "en", "fr"] as const }) },
      valid: [{ locale: "de" }],
      invalid: [{ locale: "xx" }],
    },
    {
      name: "multiSelect field accepts subset",
      fields: { tags: createMultiSelectField({ options: ["red", "green", "blue"] as const }) },
      valid: [{ tags: ["red", "blue"] }],
      invalid: [{ tags: ["yellow"] }],
    },
    {
      name: "multiSelect field accepts empty array",
      fields: { tags: createMultiSelectField({ options: ["a", "b"] as const }) },
      valid: [{ tags: [] }],
      invalid: [],
    },
    {
      name: "multiSelect with default",
      fields: {
        tags: createMultiSelectField({ options: ["a", "b", "c"] as const, default: ["a"] }),
      },
      valid: [{}],
      invalid: [],
    },
    {
      name: "required multiSelect rejects empty array",
      fields: { tags: createMultiSelectField({ options: ["a", "b"] as const, required: true }) },
      valid: [{ tags: ["a"] }],
      invalid: [{ tags: [] }],
    },
    {
      name: "required multiSelect rejects missing field",
      fields: { tags: createMultiSelectField({ options: ["a", "b"] as const, required: true }) },
      valid: [{ tags: ["b"] }],
      invalid: [{}],
    },
    {
      name: "number field",
      fields: { age: createNumberField({ required: true }) },
      valid: [{ age: 25 }],
      invalid: [{ age: "old" }],
    },
    {
      name: "number field rejects below min",
      fields: { age: createNumberField({ min: 0 }) },
      valid: [{ age: 0 }],
      invalid: [{ age: -1 }],
    },
    {
      name: "number field rejects above max",
      fields: { age: createNumberField({ max: 100 }) },
      valid: [{ age: 100 }],
      invalid: [{ age: 101 }],
    },
    {
      name: "number field min+max bounds",
      fields: { age: createNumberField({ min: 1, max: 10 }) },
      valid: [{ age: 5 }],
      invalid: [{ age: 11 }],
    },
    {
      name: "integer field rejects a value outside Postgres int4 range (400, not a failed DB write)",
      fields: { attempt: createNumberField({ integer: true }) },
      valid: [{ attempt: 2147483647 }],
      invalid: [{ attempt: 2147483648 }],
    },
    {
      name: "integer field with explicit max narrower than int4 still enforces the explicit bound",
      fields: { displayOrder: createNumberField({ integer: true, max: 100 }) },
      valid: [{ displayOrder: 100 }],
      invalid: [{ displayOrder: 101 }],
    },
    {
      name: "date field",
      fields: { born: createDateField() },
      valid: [{ born: "2026-01-01" }],
      invalid: [{ born: 12345 }],
    },
    // fileRefs are UUID-keyed, so the old serial-number shape must stay rejected
    {
      name: "file field accepts UUID (fileRefId)",
      fields: { contract: createFileField() },
      valid: [{ contract: UUID_1 }],
      invalid: [{ contract: 42 }, { contract: "not-a-uuid" }],
    },
    {
      name: "image field accepts UUID (fileRefId)",
      fields: { avatar: createImageField() },
      valid: [{ avatar: UUID_2 }],
      invalid: [{ avatar: 1 }, { avatar: "photo.jpg" }],
    },
    {
      name: "files field accepts array of UUIDs",
      fields: { docs: createFilesField() },
      valid: [{ docs: [UUID_1, UUID_2] }],
      invalid: [{ docs: [1, 2, 3] }, { docs: UUID_1 }],
    },
    {
      name: "images field accepts array of UUIDs",
      fields: { photos: createImagesField() },
      valid: [{ photos: [UUID_3] }],
      invalid: [{ photos: [10, 20] }, { photos: "nope" }],
    },
    {
      name: "money field accepts { amount, currency } object",
      fields: { price: createMoneyField({ required: true }) },
      valid: [
        { price: { amount: 1250, currency: "EUR" } },
        { price: { amount: 9999, currency: "USD" } },
      ],
      invalid: [],
    },
    {
      name: "money field rejects a fractional amount, amounts are integer minor units",
      fields: { price: createMoneyField({ required: true }) },
      valid: [{ price: { amount: 1250, currency: "EUR" } }],
      invalid: [{ price: { amount: 12.5, currency: "EUR" } }],
    },
    {
      name: "money field rejects invalid currency",
      fields: { price: createMoneyField() },
      valid: [],
      invalid: [{ price: { amount: 100, currency: "FAKE" } }],
    },
    {
      name: "money field rejects plain number",
      fields: { price: createMoneyField() },
      valid: [],
      invalid: [{ price: 1250 }],
    },
    {
      name: "money field with custom currencies",
      fields: { price: createMoneyField() },
      currencies: ["EUR", "USD", "BHD"],
      valid: [{ price: { amount: 500, currency: "BHD" } }],
      invalid: [{ price: { amount: 500, currency: "GBP" } }],
    },
    {
      name: "required text rejects empty string",
      fields: { name: createTextField({ required: true, ...NOT_PII }) },
      valid: [],
      invalid: [{ name: "" }],
    },
    {
      name: "embedded field accepts object matching schema",
      fields: {
        address: createEmbeddedField({
          street: { type: "text", required: true },
          zip: { type: "text", required: true },
          city: { type: "text", required: true },
          country: { type: "text" },
        }),
      },
      valid: [{ address: { street: "Hauptstr. 1", zip: "10115", city: "Berlin" } }],
      invalid: [],
    },
    {
      name: "embedded field rejects missing required sub-field",
      fields: {
        address: createEmbeddedField({
          street: { type: "text", required: true },
          city: { type: "text", required: true },
        }),
      },
      valid: [],
      invalid: [{ address: { street: "Hauptstr." } }],
    },
    {
      name: "embedded field rejects wrong sub-field type",
      fields: { address: createEmbeddedField({ zip: { type: "number" } }) },
      valid: [{ address: { zip: 10115 } }],
      invalid: [{ address: { zip: "not-a-number" } }],
    },
    {
      name: "embedded field accepts optional sub-fields",
      fields: {
        address: createEmbeddedField({
          street: { type: "text", required: true },
          notes: { type: "text" },
        }),
      },
      valid: [{ address: { street: "Main St" } }],
      invalid: [],
    },
    {
      name: "optional embedded field can be omitted",
      fields: {
        name: createTextField({ required: true, ...NOT_PII }),
        address: createEmbeddedField({ street: { type: "text" } }),
      },
      valid: [{ name: "Test" }],
      invalid: [],
    },
    {
      name: "required embedded field cannot be omitted",
      fields: {
        address: createEmbeddedField({ street: { type: "text" } }, { required: true }),
      },
      valid: [],
      invalid: [{}],
    },
    {
      name: "embedded-list field validates every row against the schema",
      fields: {
        lines: lineList({
          accountId: { type: "text", required: true },
          amount: { type: "number", required: true },
          note: { type: "text" },
        }),
      },
      valid: [
        {
          lines: [
            { accountId: "bank", amount: 100 },
            { accountId: "rent", amount: -100, note: "Januar" },
          ],
        },
      ],
      invalid: [
        { lines: [{ accountId: "bank", amount: 100 }, { accountId: "rent" }] },
        { lines: [{ accountId: "bank", amount: "100" }] },
      ],
    },
    {
      name: "embedded-list field rejects a bare object",
      fields: { lines: lineList({ accountId: { type: "text", required: true } }) },
      valid: [],
      invalid: [{ lines: { accountId: "bank" } }],
    },
    {
      name: "select sub-field accepts a listed option, rejects an unlisted string",
      fields: {
        lines: lineList({ status: { type: "select", options: ["draft", "sent"], required: true } }),
      },
      valid: [{ lines: [{ status: "sent" }] }],
      invalid: [{ lines: [{ status: "archived" }] }],
    },
    {
      name: "reference sub-field accepts a UUID, rejects a non-UUID string",
      fields: {
        lines: lineList({ productId: { type: "reference", entity: "product", required: true } }),
      },
      valid: [{ lines: [{ productId: "550e8400-e29b-41d4-a716-446655440000" }] }],
      invalid: [{ lines: [{ productId: "not-a-uuid" }] }],
    },
    {
      name: "minItems/maxItems bound an embedded list",
      fields: {
        lines: lineList(
          { accountId: { type: "text", required: true } },
          { minItems: 2, maxItems: 3 },
        ),
      },
      valid: [
        { lines: [{ accountId: "a" }, { accountId: "b" }] },
        { lines: [{ accountId: "a" }, { accountId: "b" }, { accountId: "c" }] },
      ],
      invalid: [
        { lines: [{ accountId: "a" }] },
        { lines: [{ accountId: "a" }, { accountId: "b" }, { accountId: "c" }, { accountId: "d" }] },
      ],
    },
    // a fractional amount is the Euro-vs-Cent confusion the type exists to catch
    {
      name: "money sub-field accepts signed integer minor units, rejects fractions",
      fields: {
        lines: lineList({
          accountId: { type: "text", required: true },
          amount: { type: "money", required: true },
        }),
      },
      valid: [100, -100, Number.MAX_SAFE_INTEGER].map(bankLine),
      invalid: [10.5, Number.MAX_SAFE_INTEGER + 1].map(bankLine),
    },
    // 0.1 + 0.2 is a float artifact and must pass; MAX_SAFE_INTEGER * 10^2 is unsafe
    {
      name: "decimal sub-field bounds the value to its scale",
      fields: { items: lineList({ qty: { type: "decimal", scale: 2, required: true } }) },
      valid: [1.25, -3.5, 0.1 + 0.2].map((qty) => ({ items: [{ qty }] })),
      invalid: [0.305, Number.MAX_SAFE_INTEGER].map((qty) => ({ items: [{ qty }] })),
    },
    {
      name: "tz field validates against the IANA zone list",
      fields: { zone: { type: "tz", required: true } },
      valid: [{ zone: "Europe/Berlin" }, { zone: "UTC" }],
      invalid: [{ zone: "Mars/Phobos" }, { zone: "" }],
    },
    {
      name: "locatedTimestamp validates its tz against the IANA zone list",
      fields: { pickup: createLocatedTimestampField({ required: true }) },
      valid: [{ pickup: { at: "2026-04-03T10:00:00", tz: "Europe/Lisbon" } }],
      invalid: [{ pickup: { at: "2026-04-03T10:00:00", tz: "Mars/Phobos" } }],
    },
    {
      name: "optional select without default still validates a real value",
      fields: { locale: createSelectField({ options: ["de", "en", "fr"] as const }) },
      valid: [{ locale: "en" }],
      invalid: [{ locale: "xx" }],
    },
    {
      name: "required select rejects empty string",
      fields: {
        locale: createSelectField({ options: ["de", "en"] as const, required: true }),
      },
      valid: [],
      invalid: [{ locale: "" }],
    },
    {
      name: "optional select with default still validates a real value",
      fields: {
        locale: createSelectField({ options: ["de", "en"] as const, default: "de" }),
      },
      valid: [{ locale: "en" }],
      invalid: [{ locale: "xx" }],
    },
    {
      name: "embedded timestamp sub-field accepts an ISO datetime, rejects other strings",
      fields: { lines: lineList({ loggedAt: { type: "timestamp", required: true } }) },
      valid: [{ lines: [{ loggedAt: "2026-08-06T10:00:00Z" }] }],
      invalid: [{ lines: [{ loggedAt: "not-a-date" }] }, { lines: [{ loggedAt: "2026-08-06" }] }],
    },
  ])("$name", ({ fields, currencies, valid, invalid }) => {
    const schema = buildInsertSchema(entityOf(fields), currencies);
    expect(valid.filter((input) => !schema.safeParse(input).success)).toEqual([]);
    expect(invalid.filter((input) => schema.safeParse(input).success)).toEqual([]);
  });

  test("combines multiple fields into one schema", () => {
    const schema = buildInsertSchema(
      entityOf({
        email: createTextField({ required: true, format: "email", ...NOT_PII }),
        firstName: createTextField(NOT_PII),
        isEnabled: createBooleanField({ default: true }),
        locale: createSelectField({ options: ["de", "en"] as const }),
      }),
    );

    const result = schema.safeParse({ email: "a@b.de" });
    expect(result.success).toBe(true);
    expect(result.data?.["isEnabled"]).toBe(true);
    expect(schema.safeParse({}).success).toBe(false);
    expect(schema.safeParse({ email: "a@b.de", isEnabled: "nope" }).success).toBe(false);
  });

  test("optional embedded-list accepts an empty list, required one does not", () => {
    const cells = { accountId: { type: "text" } } as const;
    const optional = buildInsertSchema(entityOf({ lines: lineList(cells) }));
    expect(optional.safeParse({ lines: [] }).success).toBe(true);
    expect(optional.safeParse({}).success).toBe(true);

    const required = buildInsertSchema(entityOf({ lines: lineList(cells, { required: true }) }));
    expect(required.safeParse({ lines: [] }).success).toBe(false);
    expect(required.safeParse({}).success).toBe(false);
    expect(required.safeParse({ lines: [{ accountId: "bank" }] }).success).toBe(true);
  });

  // An untouched HTML <select> submits "" (or a client echoes the normalized null):
  // that means "not set" without a default and the default otherwise.
  test.each([
    {
      name: "optional select without default accepts empty string as unset (null)",
      fallback: undefined,
      inputs: [{ locale: "" }],
      parsed: [null],
    },
    {
      name: "optional select with default accepts empty string and falls back to the default",
      fallback: "de",
      inputs: [{ locale: "" }],
      parsed: ["de"],
    },
    {
      name: "optional select with default accepts null and falls back to the default",
      fallback: "de",
      inputs: [{ locale: null }],
      parsed: ["de"],
    },
    {
      name: "optional select with default applies when key omitted or undefined",
      fallback: "de",
      inputs: [{}, { locale: undefined }],
      parsed: ["de", "de"],
    },
  ] as const)("$name", ({ fallback, inputs, parsed }) => {
    const locale = createSelectField({ options: ["de", "en", "fr"] as const, default: fallback });
    const schema = buildInsertSchema(entityOf({ locale }));
    expect(inputs.map((input) => schema.safeParse(input).data?.["locale"])).toEqual([...parsed]);
  });
});

// The same schema runs in the client form controller and in the server write handler.
describe("totalsMatch", () => {
  const invoiceEntity = entityOf({
    total: createMoneyField({ required: true }),
    lines: lineList(
      { amount: { type: "money", required: true } },
      { totalsMatch: { amount: "total" } },
    ),
  });
  const eur = (amount: number) => ({ amount, currency: "EUR" });
  const lines = (...amounts: number[]) => amounts.map((amount) => ({ amount }));

  // a round total can hide a unit mix-up (3000 vs 30), a crooked amount does not
  test.each([
    [
      "accepts when the sum of line amounts equals the sibling total (both minor units)",
      { total: eur(3000), lines: lines(1000, 2000) },
    ],
    [
      "accepts a crooked total (1234.56 EUR) whose line sum matches exactly",
      { total: eur(123456), lines: lines(100000, 23456) },
    ],
  ])("%s", (_name, input) => {
    expect(buildInsertSchema(invoiceEntity).safeParse(input).success).toBe(true);
  });

  test.each([
    [
      "rejects when the sum diverges from the sibling total, issue path is the embedded field",
      { total: eur(3000), lines: lines(1000, 1500) },
      "lines",
    ],
    [
      "rejects a total that was itself entered/scaled wrong (100x too small)",
      { total: eur(1), lines: lines(10000) },
      "lines",
    ],
    [
      "rejects a sibling total in a non-default currency even when the minor units match",
      { total: { amount: 3000, currency: "USD" }, lines: lines(1000, 2000) },
      "total",
    ],
  ])("%s", (_name, input, path) => {
    const result = buildInsertSchema(invoiceEntity).safeParse(input);
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path.join("."))).toContain(path);
  });

  test.each([
    ["the embedded list", { total: eur(3000) }],
    ["the sibling total", { lines: lines(1000, 1500) }],
  ])("update payload omitting %s is rejected (totalsMatch pair incomplete)", (_name, input) => {
    expect(buildUpdateSchema(invoiceEntity).safeParse(input).success).toBe(false);
  });
});

// The server is the authority for derived cells: a client value is overwritten, not checked,
// and the result is rounded to the target's precision instead of rejecting the row.
describe("embedded-list derived cell recomputation", () => {
  type ListOptions = NonNullable<Parameters<typeof createEmbeddedListField>[1]>;
  type DerivedCase = {
    readonly name: string;
    readonly cells: Parameters<typeof createEmbeddedListField>[0];
    readonly derived?: ListOptions["derived"];
    readonly row: Record<string, number>;
    readonly parsed: Record<string, number>;
  };

  const numberCells = {
    qty: { type: "number", required: true },
    price: { type: "number", required: true },
    amount: { type: "number", required: false },
  } as const;
  const moneyCells = (qtyScale: number) =>
    ({
      qty: { type: "decimal", scale: qtyScale, required: true },
      price: { type: "money", required: true },
      amount: { type: "money", required: false },
    }) as const;
  const product = { amount: { op: "multiply", from: ["qty", "price"] } } as const;

  test.each<DerivedCase>([
    {
      name: "a matching client-sent derived cell parses through unchanged",
      cells: numberCells,
      derived: product,
      row: { qty: 3, price: 10, amount: 30 },
      parsed: { qty: 3, price: 10, amount: 30 },
    },
    {
      name: "a diverging client-sent derived cell is overwritten, not rejected",
      cells: numberCells,
      derived: product,
      row: { qty: 3, price: 10, amount: 99 },
      parsed: { qty: 3, price: 10, amount: 30 },
    },
    {
      name: "a derived cell omitted from the payload is filled in server-side",
      cells: numberCells,
      derived: product,
      row: { qty: 3, price: 10 },
      parsed: { qty: 3, price: 10, amount: 30 },
    },
    {
      name: "a missing source for a multiply-derived cell leaves the cell unset rather than 0",
      cells: { ...numberCells, price: { type: "number", required: false } },
      derived: product,
      row: { qty: 3, amount: 30 },
      parsed: { qty: 3 },
    },
    {
      name: "an embedded-list field without `derived` leaves a client-sent value untouched",
      cells: { qty: numberCells.qty, amount: numberCells.amount },
      row: { qty: 3, amount: 999 },
      parsed: { qty: 3, amount: 999 },
    },
    // 12.34 * 187 = 2307.58 minor units
    {
      name: "a fractional product on a money target is rounded to whole minor units",
      cells: moneyCells(2),
      derived: product,
      row: { qty: 12.34, price: 187 },
      parsed: { qty: 12.34, price: 187, amount: 2308 },
    },
    // 2.5 * -923 = -2307.5: Math.round alone would give -2307
    {
      name: "a negative product exactly on a half-step rounds away from zero, not toward it",
      cells: moneyCells(1),
      derived: product,
      row: { qty: 2.5, price: -923 },
      parsed: { qty: 2.5, price: -923, amount: -2308 },
    },
    // 1.005 * 100 is 100.49999999999999 in float: naive Math.round would give 1.00
    {
      name: "a decimal target rounds correctly through the classic float half-step trap",
      cells: {
        qty: { type: "decimal", scale: 3, required: true },
        price: { type: "number", required: true },
        amount: { type: "decimal", scale: 2, required: false },
      },
      derived: product,
      row: { qty: 1.005, price: 1 },
      parsed: { qty: 1.005, price: 1, amount: 1.01 },
    },
    {
      name: "a number-typed derived cell is left unrounded (unit-agnostic pass-through)",
      cells: numberCells,
      derived: product,
      row: { qty: 1.5, price: 2 },
      parsed: { qty: 1.5, price: 2, amount: 3 },
    },
    {
      name: "a sum of scale-3 sources on a scale-2 decimal target is rounded, not rejected",
      cells: {
        a: { type: "decimal", scale: 3, required: true },
        b: { type: "decimal", scale: 3, required: true },
        c: { type: "decimal", scale: 3, required: true },
        total: { type: "decimal", scale: 2, required: false },
      },
      derived: { total: { op: "sum", from: ["a", "b", "c"] } },
      row: { a: 0.111, b: 0.111, c: 0.111 },
      parsed: { a: 0.111, b: 0.111, c: 0.111, total: 0.33 },
    },
    // 2400.58 - 93 = 2307.58
    {
      name: "a subtract landing on a money target rounds to whole minor units",
      cells: {
        gross: { type: "decimal", scale: 2, required: true },
        refund: { type: "decimal", scale: 2, required: true },
        total: { type: "money", required: false },
      },
      derived: { total: { op: "subtract", from: ["gross", "refund"] } },
      row: { gross: 2400.58, refund: 93 },
      parsed: { gross: 2400.58, refund: 93, total: 2308 },
    },
  ])("$name", ({ cells, derived, row, parsed }) => {
    const schema = buildInsertSchema(entityOf({ lines: lineList(cells, { derived }) }));
    const result = schema.safeParse({ lines: [row] });
    expect(result.success).toBe(true);
    expect(result.data?.["lines"]).toStrictEqual([parsed]);
  });

  test("totalsMatch validates against the rounded derived values, not the raw products", () => {
    const lines = lineList(moneyCells(1), { derived: product, totalsMatch: { amount: "total" } });
    const schema = buildInsertSchema(
      entityOf({ total: createMoneyField({ required: true }), lines }),
    );
    // 2.5 * 923 = 2307.5 rounds to 2308, plus 350: the total is 2658, not the raw 2657.5
    const result = schema.safeParse({
      total: { amount: 2658, currency: "EUR" },
      lines: [
        { qty: 2.5, price: 923 },
        { qty: 3.5, price: 100 },
      ],
    });
    expect(result.success).toBe(true);
  });
});

describe("text minLength", () => {
  const code = (options: { required?: true; writeOnly?: true; sensitive?: true }) =>
    entityOf({ code: createTextField({ minLength: 6, ...options, ...NOT_PII }) });

  test.each([
    ["rejects a value shorter than minLength", code({}), "123", false],
    ["accepts an empty string on an optional field", code({}), "", true],
    ["rejects an empty string on a required field", code({ required: true }), "", false],
  ])("%s", (_name, entity, value, accepted) => {
    expect(buildInsertSchema(entity).safeParse({ code: value }).success).toBe(accepted);
  });

  test("accepts an empty string on a writeOnly update (unchanged)", () => {
    const schema = buildUpdateSchema(code({ writeOnly: true, sensitive: true }));
    expect(schema.safeParse({ code: "" }).success).toBe(true);
    expect(schema.safeParse({ code: "123" }).success).toBe(false);
  });
});

describe("buildInsertSchema caller id", () => {
  const entity = textEntity("entity", ["name"], "Test");
  const id = "5f0c7a4e-8a1b-4c55-9d3e-1a2b3c4d5e6f";

  test("strips an unknown id by default", () => {
    expect(buildInsertSchema(entity).parse({ name: "x", id })).toEqual({ name: "x" });
  });

  test("keeps id only with allowCallerId", () => {
    expect(buildInsertSchema(entity, undefined, [], { allowCallerId: true }).parse({ id })).toEqual(
      { id },
    );
  });
});

describe("reference fields", () => {
  const entity = createEntity({
    name: "entity",
    table: "notes",
    fields: {
      jobId: createReferenceField({ entity: "job", required: true }),
      helperIds: createReferenceField({ entity: "worker", multiple: true }),
    },
  });

  test.each([
    ["insert", buildInsertSchema(entity)],
    ["update", buildUpdateSchema(entity)],
  ])("the %s schema names the referenced entity for handler consumers", (_kind, schema) => {
    expect(handlerFieldReference(schema, "jobId")).toEqual({
      entity: "job",
      by: undefined,
      multiple: false,
    });
    expect(handlerFieldReference(schema, "helperIds")).toEqual({
      entity: "worker",
      by: undefined,
      multiple: true,
    });
  });

  const SITE_ID = "00000000-0000-4000-8000-000000000001";
  const visitEntity = createEntity({
    name: "visit",
    table: "visits",
    fields: {
      contactId: createReferenceField({ entity: "contact" }),
      siteId: createReferenceField({ entity: "site", required: true }),
    },
  });

  test.each([
    ["insert", buildInsertSchema(visitEntity)],
    ["update", buildUpdateSchema(visitEntity)],
  ])("the %s schema reads an empty optional reference as null", (_kind, schema) => {
    expect(schema.parse({ contactId: "", siteId: SITE_ID })).toMatchObject({ contactId: null });
    expect(handlerFieldReference(schema, "contactId")?.entity).toBe("contact");
  });

  test("a required reference still rejects an empty string", () => {
    expect(buildInsertSchema(visitEntity).safeParse({ siteId: "" }).success).toBe(false);
  });

  test("a cross-feature reference keeps its qualified target", () => {
    const schema = buildInsertSchema(
      createEntity({
        name: "thing",
        table: "bookings",
        fields: { accountId: createReferenceField({ entity: "ledger:account" }) },
      }),
    );

    expect(handlerFieldReference(schema, "accountId")?.entity).toBe("ledger:account");
  });
});
