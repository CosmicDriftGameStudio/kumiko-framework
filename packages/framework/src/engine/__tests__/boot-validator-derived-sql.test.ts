import { describe, expect, test } from "bun:test";
import { withBootValidatorFixture } from "@cosmicdrift/kumiko-testing/helpers";
import type { DerivedFieldDef, EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import { validateSqlDerivedFields } from "../boot-validator/derived-sql-fields.ts";
import { validateBoot as validateBootRaw } from "../boot-validator.ts";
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
import { listScreen } from "./boot-fixtures.ts";

const text = () => createTextField({ personal: false, reason: "test_fixture" });

const childFields = {
  unitId: { type: "reference", entity: "unit" },
  status: text(),
  title: text(),
  amount: createMoneyField(),
  secret: createTextField({ personal: false, reason: "test_fixture", encrypted: true }),
  startsOn: createDateField(),
  endsOn: createDateField(),
  rank: createNumberField(),
  counter: createBigIntField(),
  assigneeId: { type: "reference", entity: "unit", labelField: "name" },
  plainRef: { type: "reference", entity: "unit" },
} as const;

function validateWith(
  derivedFields: Record<string, DerivedFieldDef>,
  childIndexes: EntityDefinition["indexes"] = [],
): void {
  const unit: EntityDefinition = createEntity({
    name: "unit",
    table: "units",
    fields: { name: text(), nickname: text(), floor: createNumberField() },
    derivedFields,
  });
  const child: EntityDefinition = createEntity({
    name: "child",
    table: "children",
    fields: childFields,
    indexes: childIndexes,
  });
  const feature = defineFeature("demo", (r) => {
    r.entity(unit);
    r.entity(child);
  });
  validateSqlDerivedFields([feature]);
}

type RelatedSql = Extract<Extract<DerivedFieldDef, { sql: unknown }>["sql"], { kind: "related" }>;

const related = (
  overrides: Partial<Omit<RelatedSql, "kind">> = {},
  valueType: "number" | "text" | "date" | "money" = "number",
): DerivedFieldDef =>
  createDerivedField({
    valueType,
    sql: {
      kind: "related",
      entity: "child",
      on: { field: "unitId" },
      measure: { kind: "count" },
      ...overrides,
    },
  });

const first = (field: string, label?: true) =>
  ({
    kind: "first",
    field,
    orderBy: "rank",
    direction: "asc",
    ...(label && { label }),
  }) as const;
const firstAmount = { ...first("amount"), direction: "desc" } as const;

const coalesce = (fields: string[], valueType: "text" | "number" | "money" = "text") =>
  createDerivedField({ valueType, sql: { kind: "coalesce", fields } });

describe("validateSqlDerivedFields", () => {
  test("accepts well-formed related and coalesce definitions", () => {
    expect(() =>
      validateWith({
        children: related(),
        latestStatus: related({ measure: { ...first("status"), direction: "desc" } }, "text"),
        assignee: related({ measure: first("assigneeId", true) }, "text"),
        shown: createDerivedField({
          valueType: "text",
          sortable: true,
          sql: { kind: "coalesce", fields: ["nickname", "name"] },
        }),
      }),
    ).not.toThrow();
  });

  test.each<[string, DerivedFieldDef]>([
    [
      "related first on a money field with valueType money",
      related({ measure: firstAmount }, "money"),
    ],
    ["an entity deriving from itself", related({ entity: "unit", on: { field: "floor" } })],
    // No join index needed: the column is not sortable.
    ["a non-sortable count without an index", related()],
  ])("accepts %s", (_name, derived) => {
    expect(() => validateWith({ n: derived })).not.toThrow();
  });

  const jsWithSortable = {
    ...createDerivedField({ valueType: "text", derive: () => "x" }),
    sortable: true,
  };

  test.each<[string, DerivedFieldDef, RegExp]>([
    [
      "an unregistered related entity",
      related({ entity: "ghost" }),
      /derived field "n".*related entity "ghost" is not registered/,
    ],
    ["an unknown on.field", related({ on: { field: "nope" } }), /on\.field "nope" is not a field/],
    [
      "an unknown on.outer",
      related({ on: { field: "unitId", outer: "nope" } }),
      /on\.outer "nope" is not a field/,
    ],
    [
      "a money field anywhere in the definition",
      related({ measure: { kind: "countDistinct", field: "amount" } }),
      /measure field "amount".*money/,
    ],
    // A number valueType would round a bigInt above 2^53.
    [
      "a bigInt field",
      related({ measure: { kind: "countDistinct", field: "counter" } }),
      /measure field "counter" has type "bigInt"/,
    ],
    [
      "a money field with another valueType",
      related({ measure: firstAmount }, "number"),
      /valueType must be "money", got "number"/,
    ],
    [
      "valueType money on a text measure",
      related({ measure: first("title") }, "money"),
      /valueType must be "text", got "money"/,
    ],
    ["valueType money on a count", related({}, "money"), /valueType must be "number", got "money"/],
    [
      "label on a money field",
      related({ measure: { ...firstAmount, label: true } }, "money"),
      /label: true needs a reference field, not money/,
    ],
    [
      "money valueType in coalesce",
      coalesce(["name"], "money"),
      /valueType must be "text", got "money"/,
    ],
    [
      "valueType money on a JS derive",
      createDerivedField({ valueType: "money", derive: () => 1 }),
      /needs a sql derived field/,
    ],
    [
      "an encrypted field",
      related({ measure: first("secret") }, "text"),
      /"secret" is encrypted or secret/,
    ],
    [
      "label on a reference without labelField",
      related({ measure: first("plainRef", true) }, "text"),
      /label: true needs a reference field with a labelField/,
    ],
    [
      "label on a plain field",
      related({ measure: first("status", true) }, "text"),
      /label: true needs a reference field/,
    ],
    ["a text valueType on a count", related({}, "text"), /valueType must be "number"/],
    [
      "a text valueType on a date measure",
      related({ measure: first("startsOn") }, "text"),
      /valueType must be "date"/,
    ],
    [
      "activeOn on non-date fields",
      related({ where: [{ activeOn: { from: "rank", to: "endsOn" } }] }),
      /activeOn field "rank" must be a date field/,
    ],
    [
      "coalesce over an unknown field",
      coalesce(["name", "nope"]),
      /coalesce field "nope" is not a field/,
    ],
    ["coalesce over mixed types", coalesce(["name", "floor"]), /same type/],
    [
      "coalesce with a wrong valueType",
      coalesce(["name", "nickname"], "number"),
      /valueType must be "text"/,
    ],
    ["sortable on a JS derive", jsWithSortable, /sortable needs a sql derived field/],
  ])("rejects %s", (_name, derived, error) => {
    expect(() => validateWith({ n: derived })).toThrow(error);
  });

  describe("sortable join index", () => {
    const sortableCount = (): Record<string, DerivedFieldDef> => ({
      n: createDerivedField({
        valueType: "number",
        sortable: true,
        sql: {
          kind: "related",
          entity: "child",
          on: { field: "unitId" },
          measure: { kind: "count" },
        },
      }),
    });

    test("rejects sortable without an index on the join column", () => {
      expect(() => validateWith(sortableCount())).toThrow(
        /sortable needs an index on the related table's "unitId"/,
      );
      expect(() => validateWith(sortableCount(), [{ columns: ["status"] }])).toThrow(
        /needs an index/,
      );
    });

    test.each<[string, [string, ...string[]]]>([
      ["the join column", ["unitId", "status"]],
      ["tenantId then the join column", ["tenantId", "unitId"]],
    ])("accepts an index that starts with %s", (_name, columns) => {
      expect(() => validateWith(sortableCount(), [{ columns }])).not.toThrow();
    });
  });
});

describe("entityList defaultSort over derived fields", () => {
  const bootSortingBy = (field: string) => () => {
    const feature = defineFeature("demo", (r) => {
      r.entity(
        createEntity({
          name: "item",
          table: "Items",
          fields: { name: text(), nickname: text() },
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
      r.screen(
        listScreen("item-list", "item", ["name", "shown", "plain"], {
          defaultSort: { field, dir: "asc" },
        }),
      );
      r.translations({
        keys: {
          "screen:item-list.title": { de: "Liste", en: "List" },
          "demo:entity:item:field:name": { de: "Name", en: "Name" },
          "demo:entity:item:field:shown": { de: "Anzeige", en: "Shown" },
          "demo:entity:item:field:plain": { de: "Plain", en: "Plain" },
        },
      });
    });
    validateBootRaw(withBootValidatorFixture([feature]));
  };

  test("a sortable SQL derived field is accepted as defaultSort", () => {
    expect(bootSortingBy("shown")).not.toThrow();
  });

  test("a JS derived field is rejected as defaultSort", () => {
    expect(bootSortingBy("plain")).toThrow(/defaultSort/);
  });
});
