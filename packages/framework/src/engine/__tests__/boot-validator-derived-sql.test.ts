import { describe, expect, test } from "bun:test";
import type { DerivedFieldDef, EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import { validateSqlDerivedFields } from "../boot-validator/derived-sql-fields.ts";
import { defineFeature } from "../define-feature.ts";
import {
  createBigIntField,
  createDateField,
  createDerivedField,
  createEntity,
  createMoneyField,
  createNumberField,
  createTextField,
} from "../factories.ts";
import { booting, listScreen } from "./boot-fixtures.ts";
import { plaintextText } from "./plaintext-fields.ts";

type RelatedSql = Extract<Extract<DerivedFieldDef, { sql: unknown }>["sql"], { kind: "related" }>;
type ValueType = "number" | "text" | "date" | "money";

const childFields = {
  unitId: { type: "reference", entity: "unit" },
  status: plaintextText,
  title: plaintextText,
  amount: createMoneyField(),
  secret: createTextField({ personal: false, reason: "test_fixture", encrypted: true }),
  startsOn: createDateField(),
  endsOn: createDateField(),
  rank: createNumberField(),
  counter: createBigIntField(),
  assigneeId: { type: "reference", entity: "unit", labelField: "name" },
  plainRef: { type: "reference", entity: "unit" },
} as const;

/** Validates an entity `unit` with one derived field `n` next to its related entity `child`. */
const deriving =
  (n: DerivedFieldDef, indexes: EntityDefinition["indexes"] = [], sortable?: true) =>
  () => {
    const fields = { name: plaintextText, nickname: plaintextText, floor: createNumberField() };
    const derivedFields = { n: sortable ? { ...n, sortable } : n };
    const feature = defineFeature("demo", (r) => {
      r.entity(createEntity({ name: "unit", table: "units", fields, derivedFields }));
      r.entity(createEntity({ name: "child", table: "children", fields: childFields, indexes }));
    });
    validateSqlDerivedFields([feature]);
  };

const related = (sql: Partial<Omit<RelatedSql, "kind">> = {}, valueType: ValueType = "number") =>
  createDerivedField({
    valueType,
    sql: {
      kind: "related",
      entity: "child",
      on: { field: "unitId" },
      measure: { kind: "count" },
      ...sql,
    },
  });
const first = (field: string, valueType: ValueType, label?: true) =>
  related(
    {
      measure: { kind: "first", field, orderBy: "rank", direction: "asc", ...(label && { label }) },
    },
    valueType,
  );
const distinct = (field: string) => related({ measure: { kind: "countDistinct", field } });
const coalesce = (fields: string[], valueType: ValueType = "text") =>
  createDerivedField({ valueType, sql: { kind: "coalesce", fields } });

describe("validateSqlDerivedFields", () => {
  test.each<[string, () => void]>([
    // A count needs no join index while it is not sortable.
    ["count of related rows", deriving(related())],
    ["first text value", deriving(first("status", "text"))],
    ["first money value", deriving(first("amount", "money"))],
    ["label of a reference with labelField", deriving(first("assigneeId", "text", true))],
    ["entity deriving from itself", deriving(related({ entity: "unit", on: { field: "floor" } }))],
    ["sortable coalesce", deriving(coalesce(["nickname", "name"]), [], true)],
  ])("accepts a %s", (_name, validate) => {
    expect(validate).not.toThrow();
  });

  test.each<[RegExp, DerivedFieldDef]>([
    [/derived field "n".*related entity "ghost" is not registered/, related({ entity: "ghost" })],
    [/on\.field "nope" is not a field/, related({ on: { field: "nope" } })],
    [/on\.outer "nope" is not a field/, related({ on: { field: "unitId", outer: "nope" } })],
    [
      /activeOn field "rank" must be a date field/,
      related({ where: [{ activeOn: { from: "rank", to: "endsOn" } }] }),
    ],
    [/measure field "amount".*money/, distinct("amount")],
    // A number valueType would round a bigInt above 2^53.
    [/measure field "counter" has type "bigInt"/, distinct("counter")],
    [/"secret" is encrypted or secret/, first("secret", "text")],
    [/valueType must be "money", got "number"/, first("amount", "number")],
    [/valueType must be "text", got "money"/, first("title", "money")],
    [/valueType must be "date"/, first("startsOn", "text")],
    [/valueType must be "number", got "money"/, related({}, "money")],
    [/valueType must be "number"/, related({}, "text")],
    [/label: true needs a reference field, not money/, first("amount", "money", true)],
    [/label: true needs a reference field with a labelField/, first("plainRef", "text", true)],
    [/label: true needs a reference field/, first("status", "text", true)],
    [/coalesce field "nope" is not a field/, coalesce(["name", "nope"])],
    [/same type/, coalesce(["name", "floor"])],
    [/valueType must be "text", got "money"/, coalesce(["name"], "money")],
    [/valueType must be "text"/, coalesce(["name", "nickname"], "number")],
  ])("%p: rejects %j", (message, derived) => {
    expect(deriving(derived)).toThrow(message);
  });

  test("money and sortable need SQL, not a JS derive", () => {
    const money = createDerivedField({ valueType: "money", derive: () => 1 });
    const text = createDerivedField({ valueType: "text", derive: () => "x" });
    expect(deriving(money)).toThrow(/needs a sql derived field/);
    expect(deriving(text, [], true)).toThrow(/sortable needs a sql derived field/);
  });

  test("a sortable count needs an index that starts with the join column", () => {
    const missing = /sortable needs an index on the related table's "unitId"/;
    expect(deriving(related(), [], true)).toThrow(missing);
    expect(deriving(related(), [{ columns: ["status"] }], true)).toThrow(missing);
    expect(deriving(related(), [{ columns: ["unitId", "status"] }], true)).not.toThrow();
    expect(deriving(related(), [{ columns: ["tenantId", "unitId"] }], true)).not.toThrow();
  });
});

test("an entityList may sort by a sortable SQL derived field, not by a JS derived one", () => {
  const sortingBy = (field: string) =>
    booting("demo", (r) => {
      r.entity(
        createEntity({
          name: "item",
          fields: { name: plaintextText, nickname: plaintextText },
          derivedFields: {
            shown: createDerivedField({
              valueType: "text",
              sortable: true,
              sql: { kind: "coalesce", fields: ["nickname", "name"] },
            }),
            plain: createDerivedField({ valueType: "text", derive: () => "x" }),
          },
        }),
      );
      const defaultSort = { field, dir: "asc" } as const;
      r.screen(listScreen("item-list", "item", ["name", "shown", "plain"], { defaultSort }));
    });
  expect(sortingBy("shown")).not.toThrow();
  expect(sortingBy("plain")).toThrow(/defaultSort/);
});
