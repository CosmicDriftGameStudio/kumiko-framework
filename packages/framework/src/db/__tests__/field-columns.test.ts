import { describe, expect, test } from "bun:test";
import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import {
  createBigIntField,
  createBooleanField,
  createDateField,
  createDecimalField,
  createEmbeddedField,
  createEntity,
  createImageField,
  createLocatedTimestampField,
  createMoneyField,
  createMultiSelectField,
  createNumberField,
  createSelectField,
  createTimestampField,
  createTzField,
} from "../../engine/index.ts";
import { buildInsertSchema, fieldToZod } from "../../engine/schema-builder.ts";
import type { ReferenceFieldDef } from "../../engine/types/index.ts";
import { deriveEntityTableMeta } from "../entity-table-meta.ts";
import { coerceRow } from "../query.ts";
import { renderTableDdl } from "../render-ddl.ts";
import { buildEntityTable } from "../table-builder.ts";
import { extractTableInfo } from "../table-info.ts";
import { requireEntityTableMeta } from "../table-introspection.ts";
import { plainText, requiredText } from "./unit-stage.ts";

type Fields = EntityDefinition["fields"];
type Field = Fields[string];

function columnsOf(fields: Fields) {
  const table = buildEntityTable(createEntity({ name: "widget", fields }));
  return requireEntityTableMeta(table, "test").columns;
}

function reference(args: Omit<ReferenceFieldDef, "type">): ReferenceFieldDef {
  return { type: "reference", ...args };
}

describe("required becomes NOT NULL", () => {
  const roles = ["admin", "user"] as const;
  const note = { note: { type: "text" } } as const;
  const requiredDecides = { must: true, may: false };
  const alwaysNotNull = { must: true, may: true };

  test.each<[string, Field, Field, Record<string, boolean>]>([
    ["text", requiredText, plainText, requiredDecides],
    [
      "select",
      createSelectField({ options: roles, required: true }),
      createSelectField({ options: roles }),
      requiredDecides,
    ],
    ["number", createNumberField({ required: true }), createNumberField(), requiredDecides],
    ["bigInt", createBigIntField({ required: true }), createBigIntField(), requiredDecides],
    [
      "single reference",
      reference({ entity: "user", required: true }),
      reference({ entity: "user" }),
      requiredDecides,
    ],
    ["date", createDateField({ required: true }), createDateField(), requiredDecides],
    [
      "timestamp",
      createTimestampField({ required: true }),
      createTimestampField(),
      requiredDecides,
    ],
    ["tz", createTzField({ required: true }), createTzField(), requiredDecides],
    ["single image", createImageField({ required: true }), createImageField(), requiredDecides],
    [
      "locatedTimestamp, both columns",
      createLocatedTimestampField({ required: true }),
      createLocatedTimestampField(),
      { must_utc: true, must_tz: true, may_utc: false, may_tz: false },
    ],
    [
      "money, the currency always",
      createMoneyField({ required: true }),
      createMoneyField(),
      { must: true, must_currency: true, may: false, may_currency: true },
    ],
    // These have a default (false, [] or {}), so the column is never null.
    [
      "boolean, always",
      createBooleanField({ required: true }),
      createBooleanField(),
      alwaysNotNull,
    ],
    [
      "multiSelect, always",
      createMultiSelectField({ options: roles, required: true }),
      createMultiSelectField({ options: roles }),
      alwaysNotNull,
    ],
    [
      "multiSelect, even with required: false",
      createMultiSelectField({ options: roles, required: true }),
      createMultiSelectField({ options: roles, required: false }),
      alwaysNotNull,
    ],
    [
      "embedded, even with required: false",
      createEmbeddedField(note),
      createEmbeddedField(note, { required: false }),
      alwaysNotNull,
    ],
    [
      "multiple reference, even with required: false",
      reference({ entity: "tag", multiple: true }),
      reference({ entity: "tag", multiple: true, required: false }),
      alwaysNotNull,
    ],
  ])("%s", (_name, must, may, expected) => {
    const own = columnsOf({ must, may }).filter(({ name }) => /^(must|may)/.test(name));
    expect(Object.fromEntries(own.map(({ name, notNull }) => [name, notNull]))).toEqual(expected);
  });
});

// Definitions can arrive untyped (JSON, plugins); a plain index access would resolve the
// Object.prototype keys to a function.
describe("an unknown field type is rejected", () => {
  test.each(["bogus", "constructor", "toString", "hasOwnProperty", "__proto__"])("%s", (type) => {
    const entity = { name: "probe", fields: { probe: { type } } } as unknown as EntityDefinition;
    expect(() => buildEntityTable(entity)).toThrow(`[Kumiko] unhandled field type: ${type}`);
  });
});

describe("bigInt field", () => {
  test("the factory defaults to optional and keeps its options", () => {
    const options = { required: true, sortable: true, filterable: true, default: 42 };
    expect(createBigIntField()).toMatchObject({ type: "bigInt", required: false });
    expect(createBigIntField(options)).toMatchObject(options);
  });

  test("is a bigint column, a number field a double precision one", () => {
    const columns = columnsOf({ small: createNumberField(), big: createBigIntField() });
    expect(columns.find(({ name }) => name === "small")?.pgType).toBe("double precision");
    expect(columns.find(({ name }) => name === "big")?.pgType).toBe("bigint");
  });

  const insertSchema = (field: Field) =>
    buildInsertSchema(createEntity({ name: "entity", fields: { count: field } }));
  const required = insertSchema(createBigIntField({ required: true }));

  test.each([2 ** 31, 2 ** 50])("accepts %d, beyond 32 bits", (count) => {
    expect(required.parse({ count })).toEqual({ count });
  });

  test.each([
    ["a fraction, which would be truncated silently", 1.5],
    ["a number too large to be exact", Number.MAX_SAFE_INTEGER + 2],
  ])("rejects %s", (_name, count) => {
    expect(() => required.parse({ count })).toThrow();
  });

  test("the default fills a missing value", () => {
    expect(insertSchema(createBigIntField({ default: 100 })).parse({})).toEqual({ count: 100 });
  });
});

describe("decimal field", () => {
  const entity = createEntity({
    name: "decimalProbe",
    table: "read_decimal_probe",
    fields: {
      sum: createDecimalField({ precision: 14, scale: 2, required: true }),
      interest: createDecimalField({ precision: 6, scale: 4, required: true }),
      rate: createDecimalField({ precision: 12, scale: 2 }),
      big: createDecimalField({ precision: 20, scale: 0 }),
    },
  });

  test("the factory takes precision and scale and defaults to optional", () => {
    const field = createDecimalField({ precision: 8, scale: 3 });
    expect(field).toMatchObject({ type: "decimal", precision: 8, scale: 3, required: false });
  });

  test("maps to numeric(precision, scale), required to NOT NULL", () => {
    expect(deriveEntityTableMeta(entity).columns).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "sum", pgType: "numeric(14,2)", notNull: true }),
        expect.objectContaining({ name: "interest", pgType: "numeric(6,4)", notNull: true }),
        expect.objectContaining({ name: "rate", pgType: "numeric(12,2)", notNull: false }),
      ]),
    );
  });

  test("renders the numeric type into the DDL", () => {
    const ddl = renderTableDdl(deriveEntityTableMeta(entity)).join("\n");
    expect(ddl).toContain('"interest" numeric(6,4) NOT NULL');
    expect(ddl).toContain('"rate" numeric(12,2)');
  });

  // Postgres sends numeric as a string, which would silently break arithmetic.
  test.each<[string, string, unknown, number | null]>([
    ["a string becomes a number", "sum", "1000.50", 1000.5],
    ["trailing zeros vanish", "interest", "2.5000", 2.5],
    ["an optional field too", "rate", "5.83", 5.83],
    ["null stays", "rate", null, null],
    ["a number stays", "interest", 2.5, 2.5],
    // Same limit as bigInt: keep precision - scale at 15 or less to stay exact.
    ["more than 2^53 loses precision", "big", "9007199254740993", 2 ** 53],
  ])("read: %s", (_name, field, raw, read) => {
    const info = extractTableInfo(buildEntityTable(entity));
    expect(coerceRow({ [field]: raw }, info)[field]).toBe(read);
  });

  const schema = fieldToZod(createDecimalField({ precision: 6, scale: 2 }), []);

  test.each([5.83, 2.5, 1000.5, -42.99, 0, 9999.99])("write: accepts %d", (value) => {
    expect(schema.safeParse(value).success).toBe(true);
  });

  test.each([
    ["more decimal places than the scale", 1.234],
    ["more than precision - scale integer digits", 10000],
    ["the same below zero", -10000],
  ])("write: rejects %s", (_name, value) => {
    expect(schema.safeParse(value).success).toBe(false);
  });
});
