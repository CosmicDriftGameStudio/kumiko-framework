import { describe, expect, test } from "bun:test";
import { defineFeature } from "../../define-feature.ts";
import { createTextField } from "../../factories.ts";
import type {
  EmbeddedSubFieldDef,
  EntityFieldDefinition,
  FieldDefinition,
  FieldStateConditions,
} from "../../types/fields.ts";
import { validateFieldConditions } from "../field-conditions.ts";
import { validateBoot } from "../index.ts";

type Fields = Record<string, EntityFieldDefinition>;
type Embedded = Extract<FieldDefinition, { type: "embedded" }>;

function text(extra: FieldStateConditions & { required?: boolean }): EntityFieldDefinition {
  return createTextField({ personal: false, reason: "test_fixture", ...extra });
}

const thing = (fields: Fields) =>
  defineFeature("t", (r) => {
    r.entity({ name: "thing", fields });
  });
const validate = (fields: Fields) => validateFieldConditions(thing(fields));

const embedded = (
  schema: Embedded["schema"],
  rest: Partial<Embedded> = {},
): EntityFieldDefinition => ({ type: "embedded", multiple: true, schema, ...rest });
const rows = (schema: Embedded["schema"], rest: Partial<Embedded> = {}): Fields => ({
  rows: embedded(schema, rest),
});

const status: EntityFieldDefinition = { type: "select", options: ["a", "b"] };
const flag: EntityFieldDefinition = { type: "boolean" };
const result = { type: "select", options: ["ok", "bad"] } as const;

describe("top-level visibleWhen / requiredWhen", () => {
  test("accepts a valid condition", () => {
    expect(() =>
      validate({ status, note: text({ requiredWhen: { field: "status", eq: "a" } }) }),
    ).not.toThrow();
  });

  test("validateBoot runs the condition check", () => {
    const feature = thing({ note: text({ visibleWhen: { field: "nope", eq: "a" } }) });
    expect(() => validateBoot([feature])).toThrow(/not a field of the entity/);
  });

  test.each<[string, Fields, RegExp]>([
    [
      "an unknown condition field",
      { note: text({ visibleWhen: { field: "nope", eq: "a" } }) },
      /not a field of the entity/,
    ],
    [
      "a condition on its own field",
      { note: text({ requiredWhen: { field: "note", eq: "a" } }) },
      /own field/,
    ],
    [
      "a condition field of an unsupported type",
      { when: { type: "timestamp" }, note: text({ visibleWhen: { field: "when", eq: "a" } }) },
      /plain scalar/,
    ],
    [
      "select comparison values that are not options",
      { status, note: text({ visibleWhen: { field: "status", in: ["a", "z"] } }) },
      /"z" which is not an option/,
    ],
    [
      "required: true with requiredWhen",
      { status, note: text({ required: true, requiredWhen: { field: "status", eq: "a" } }) },
      /required: true together with requiredWhen/,
    ],
    [
      "required: true with visibleWhen",
      { status, note: text({ required: true, visibleWhen: { field: "status", eq: "a" } }) },
      /required: true together with visibleWhen/,
    ],
  ])("rejects %s", (_case, fields, error) => {
    expect(() => validate(fields)).toThrow(error);
  });
});

describe("embedded sub-field conditions", () => {
  test("accepts sibling conditions", () => {
    const fields = rows({
      result,
      note: { type: "text", requiredWhen: { field: "result", eq: "bad" } },
    });
    expect(() => validate(fields)).not.toThrow();
  });

  test.each<[string, Embedded["schema"], RegExp]>([
    [
      "a non-sibling field",
      { note: { type: "text", visibleWhen: { field: "x", eq: 1 } } },
      /not a sub-field of the same row/,
    ],
    [
      "the sub-field itself",
      { note: { type: "text", visibleWhen: { field: "note", eq: 1 } } },
      /own sub-field/,
    ],
    [
      "a non-scalar sibling",
      {
        photos: { type: "images" },
        note: { type: "text", visibleWhen: { field: "photos", eq: 1 } },
      },
      /cannot be compared/,
    ],
    [
      "a bad option value",
      { result, note: { type: "text", visibleWhen: { field: "result", eq: "zzz" } } },
      /"zzz" which is not an option/,
    ],
    [
      "required: true with a condition",
      { a: flag, note: { type: "text", required: true, requiredWhen: { field: "a", eq: true } } },
      /required: true together with requiredWhen/,
    ],
  ])("rejects %s", (_case, schema, error) => {
    expect(() => validate(rows(schema))).toThrow(error);
  });
});

describe("embedded derived cells", () => {
  test("numeric op accepts numeric target and sources", () => {
    const fields = rows(
      { qty: { type: "number" }, price: { type: "number" }, total: { type: "number" } },
      { derived: { total: { op: "multiply", from: ["qty", "price"] } } },
    );
    expect(() => validate(fields)).not.toThrow();
  });

  test.each<[string, "number" | "text", "number" | "text", RegExp]>([
    ["target", "number", "text", /target must be a number, decimal or money/],
    ["source", "text", "number", /not a number, decimal or money/],
  ])("numeric op rejects a text %s", (_case, qty, total, error) => {
    const fields = rows(
      { qty: { type: qty }, total: { type: total } },
      { derived: { total: { op: "sum", from: ["qty"] } } },
    );
    expect(() => validate(fields)).toThrow(error);
  });

  const rangeSchema = {
    measured: { type: "number" },
    min: { type: "number" },
    max: { type: "number" },
    kind: { type: "select", options: ["check", "measurement"] },
    result: { type: "select", options: ["ok", "not_ok"] },
  } as const;
  const sources = ["measured", "min", "max"];
  const inRange = {
    op: "inRange",
    from: sources,
    inside: "ok",
    outside: "not_ok",
  } as const;

  test("inRange accepts a valid declaration", () => {
    const fields = rows(rangeSchema, {
      derived: { result: { ...inRange, when: { field: "kind", eq: "measurement" } } },
    });
    expect(() => validate(fields)).not.toThrow();
  });

  test.each<[string, string[], string, string, RegExp]>([
    ["a wrong source count", ["measured", "min"], "not_ok", "result", /exactly three sources/],
    ["a missing option", sources, "other", "result", /target must be a select/],
    ["a number target", sources, "not_ok", "min", /target must be a select/],
  ])("inRange rejects %s", (_case, from, outside, target, error) => {
    const fields = rows(rangeSchema, {
      derived: { [target]: { op: "inRange", from, inside: "ok", outside } },
    });
    expect(() => validate(fields)).toThrow(error);
  });

  test("when must read a stored sibling scalar, not a derived cell", () => {
    const fields = rows(rangeSchema, {
      derived: { result: { ...inRange, when: { field: "result", eq: "ok" } } },
    });
    expect(() => validate(fields)).toThrow(/own sub-field|derived cell/);
  });
});

describe("embedded file sub-fields", () => {
  test("accepts images and files", () => {
    const fields = rows({
      photos: {
        type: "images",
        maxCount: 3,
        maxSize: "5mb",
        accept: ["jpg"],
        capture: "environment",
      },
      docs: { type: "files" },
    });
    expect(() => validate(fields)).not.toThrow();
  });

  test.each<[string, Extract<EmbeddedSubFieldDef, { type: "images" | "files" }>, RegExp]>([
    ["searchable", { type: "images", searchable: true }, /cannot be searchable/],
    ["maxCount 0", { type: "images", maxCount: 0 }, /maxCount/],
    ["a fractional maxCount", { type: "images", maxCount: 1.5 }, /maxCount/],
    ["a bad maxSize", { type: "files", maxSize: "lots" }, /maxSize/],
    ["an empty accept entry", { type: "files", accept: [""] }, /accept/],
  ])("rejects %s", (_case, photos, error) => {
    expect(() => validate(rows({ photos }))).toThrow(error);
  });

  test("rejects use in derived or totals", () => {
    const fields = rows(
      { photos: { type: "images" }, total: { type: "number" } },
      { totals: ["photos"] },
    );
    expect(() => validate(fields)).toThrow(/file sub-field "photos"/);
  });
});

describe("select sub-field optionTones", () => {
  test("accepts keys that are options", () => {
    const fields = rows({ result: { type: "select", options: ["ok"], optionTones: { ok: "ok" } } });
    expect(() => validate(fields)).not.toThrow();
  });

  test("rejects keys that are not options", () => {
    const fields = rows({
      result: { type: "select", options: ["ok"], optionTones: { bad: "bad" } },
    });
    expect(() => validate(fields)).toThrow(/optionTones\["bad"\]/);
  });
});

describe("all conditions", () => {
  test("accepts all over known fields, nested", () => {
    const note = text({
      visibleWhen: {
        all: [
          { field: "status", eq: "a" },
          {
            all: [
              { field: "flag", eq: true },
              { field: "status", ne: "b" },
            ],
          },
        ],
      },
    });
    expect(() => validate({ status, flag, note })).not.toThrow();
  });

  const statusIsA = { field: "status", eq: "a" } as const;
  const flagSet = { field: "flag", eq: true } as const;

  test.each<[string, FieldStateConditions, RegExp]>([
    [
      "an unknown field inside all",
      { visibleWhen: { all: [statusIsA, { field: "nope", eq: 1 }] } },
      /not a field of the entity/,
    ],
    [
      "a bad select option inside all",
      { requiredWhen: { all: [flagSet, { field: "status", eq: "zzz" }] } },
      /not an option/,
    ],
    ["all with a single entry", { visibleWhen: { all: [statusIsA] } }, /at least two/],
    [
      "a nested all with a single entry",
      { visibleWhen: { all: [flagSet, { all: [statusIsA] }] } },
      /at least two/,
    ],
  ])("rejects %s", (_case, conditions, error) => {
    expect(() => validate({ status, flag, note: text(conditions) })).toThrow(error);
  });
});
