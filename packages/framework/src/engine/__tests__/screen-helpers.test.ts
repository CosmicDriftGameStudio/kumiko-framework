import { describe, expect, test } from "bun:test";
import { entityHasSearchableField, hasSearchableTextField } from "../entity-list-searchability.ts";
import {
  createDecimalField,
  createMoneyField,
  createNumberField,
  createReferenceField,
} from "../factories.ts";
import { getAllowedFilterOps, isFieldFilterable } from "../screen-filter-ops.ts";
import { evalFieldCondition, resolveNavParentScreen } from "../screen-helpers.ts";
import type { FieldCondition, ScreenDefinition } from "../types/screen.ts";
import { looseEntity } from "./_schema-fixtures.ts";
import { listScreen, projectionDetail, projectionList } from "./boot-fixtures.ts";
import { plaintextLongText, plaintextText } from "./plaintext-fields.ts";

describe("evalFieldCondition()", () => {
  const status = (rest: object) => ({ field: "status", ...rest }) as FieldCondition;
  const iban = (rest: object) => ({ field: "iban", ...rest }) as FieldCondition;
  const active = { status: "active" };
  const archived = { status: "archived" };
  const approvable: FieldCondition = {
    all: [
      { field: "stage", in: ["won", "partial"] },
      { field: "approval", eq: "pending" },
    ],
  };
  const nested: FieldCondition = {
    all: [
      { field: "a", eq: 1 },
      {
        all: [
          { field: "b", ne: 2 },
          { field: "c", notIn: [3] },
        ],
      },
    ],
  };

  test.each<[FieldCondition, Record<string, unknown>, boolean]>([
    [true, {}, true],
    [false, {}, false],
    [status({ eq: "active" }), active, true],
    [status({ eq: "active" }), archived, false],
    [status({ ne: "archived" }), active, true],
    [status({ ne: "archived" }), archived, false],
    [status({ in: ["draft", "active"] }), active, true],
    [status({ in: ["draft", "active"] }), archived, false],
    [status({ notIn: ["draft", "archived"] }), active, true],
    [status({ notIn: ["draft", "archived"] }), { status: "draft" }, false],
    [status({ in: [] }), active, false],
    [status({ in: [] }), {}, false],
    [status({ notIn: [] }), active, true],
    [status({ notIn: [] }), {}, true],
    // A missing field counts as null.
    [status({ in: ["active"] }), {}, false],
    [status({ notIn: ["active"] }), {}, true],
    [iban({ notIn: [null, ""] }), {}, false],
    [iban({ ne: null }), {}, false],
    [iban({ eq: null }), {}, true],
    [iban({ notIn: [null, ""] }), { iban: "DE00" }, true],
    [approvable, { stage: "won", approval: "pending" }, true],
    [approvable, { stage: "partial", approval: "pending" }, true],
    [approvable, { stage: "lost", approval: "pending" }, false],
    [approvable, { stage: "won", approval: "done" }, false],
    [nested, { a: 1, b: 0, c: 0 }, true],
    [nested, { a: 1, b: 2, c: 0 }, false],
    [nested, { a: 1, b: 0, c: 3 }, false],
  ])("%j on %j is %p", (condition, values, expected) => {
    expect(evalFieldCondition(condition, values)).toBe(expected);
  });
});

describe("resolveNavParentScreen()", () => {
  const custom = (id: string, listScreenId?: string): ScreenDefinition => ({
    id,
    type: "custom",
    renderer: { react: "stub" },
    listScreenId,
  });
  const list = listScreen("widget-list", "widget", ["name"], { createScreen: "widget-wizard" });
  const openItem = projectionList("item-list", "demo:query:item:list", ["name"], {
    rowActions: [
      { kind: "navigate", id: "open", label: "Open", screen: "other:screen:item-detail" },
    ],
  });
  const record = projectionDetail("lead-detail", "demo:query:lead:get", ["name"], {
    actions: [{ kind: "drawer", id: "set-status", label: "Status", screen: "lead-set-status" }],
  });

  test.each<[string, ScreenDefinition, ScreenDefinition, ScreenDefinition | undefined]>([
    ["the createScreen of a list", list, custom("widget-wizard"), list],
    ["a screen no list names", list, custom("other"), undefined],
    ["a qualified rowAction target", openItem, custom("item-detail"), openItem],
    ["a drawer form of a record screen", record, custom("lead-set-status"), record],
    [
      "a screen with a qualified listScreenId",
      list,
      custom("item-detail", "other:screen:widget-list"),
      list,
    ],
  ])("%s", (_case, candidate, screen, parent) => {
    expect(resolveNavParentScreen([candidate, screen], screen, ({ id }) => id)).toBe(parent);
    expect(resolveNavParentScreen([candidate, screen], candidate, ({ id }) => id)).toBeUndefined();
  });
});

test.each([
  ["plain text", { title: plaintextText, body: plaintextLongText }, false, false],
  ["a searchable long text", { body: { ...plaintextLongText, searchable: true } }, true, true],
  [
    "a searchable reference",
    {
      title: plaintextText,
      owner: {
        ...createReferenceField({ entity: "owner", personal: false, reason: "test_fixture" }),
        searchable: true,
      },
    },
    false,
    true,
  ],
])("an entity with %s: searchable text %p, searchable list %p", (_case, fields, text, list) => {
  const entity = looseEntity("note", fields);
  expect(hasSearchableTextField(entity)).toBe(text);
  expect(entityHasSearchableField(entity)).toBe(list);
});

test.each([
  ["decimal", createDecimalField({ precision: 10, scale: 2, filterable: true })],
  ["number", createNumberField({ filterable: true })],
  ["money", createMoneyField({ filterable: true })],
])("a filterable %s field allows every comparison", (_type, field) => {
  expect(isFieldFilterable(field)).toBe(true);
  expect([...getAllowedFilterOps(field)].sort()).toEqual([
    "eq",
    "gt",
    "gte",
    "in",
    "lt",
    "lte",
    "ne",
  ]);
});
