import { describe, expect, test } from "bun:test";
import { withBootValidatorFixture } from "@cosmicdrift/kumiko-testing/helpers";
import { rowMetaFieldNames } from "../../../db/table-builder.ts";
import { LIST_ROW_META_COLUMNS } from "../../../ui-types/list-row-meta.ts";
import { booting, validateBoot } from "../../__tests__/boot-fixtures.ts";
import { validateBoot as validateBootRaw } from "../../boot-validator.ts";
import { createTenantConfig } from "../../config-helpers.ts";
import { defineFeature } from "../../define-feature.ts";
import { createEntity, createTextField } from "../../factories.ts";
import type { EntityDefinition } from "../../types/fields.ts";
import { validateEntityListScreens } from "../entity-list-screens.ts";
import { type Loose, registerQueries, screenFrom } from "./_screen-fixtures.ts";

const notPersonal = { personal: false, reason: "test_fixture" } as const;
const product = (softDelete = false) =>
  createEntity({
    name: "product",
    fields: {
      name: createTextField({ ...notPersonal, sortable: true }),
      description: createTextField(notPersonal),
    },
    softDelete,
  });
const shopList = (rest: Loose, entity: EntityDefinition = product()) =>
  defineFeature("shop", (r) => {
    r.entity(entity);
    const list = { id: "product-list", type: "entityList", entity: "product", columns: ["name"] };
    r.screen(screenFrom({ ...list, ...rest }));
  });
const list = (rest: Loose) => () => validateBoot([shopList(rest)]);
const rendering = (renderer: unknown) => list({ columns: [{ field: "name", renderer }] });
const component = (name: unknown) => ({ react: { __component: name } });
const asFunction = (value: unknown) => String(value);
// A column on no entity field is presentational (e.g. tag chips): the renderer draws it, the
// label names it. Without both it is a typo.
const tags = (rest: Loose) => list({ columns: ["name", { field: "tags", ...rest }] });
const defaultSort = (field: string) => list({ defaultSort: { field, dir: "asc" } });

describe("entityList columns, page size and sort", () => {
  // The validator checks only the string-keyed component form; other objects stay opaque.
  test.each<[string, () => void]>([
    ["a renderer naming a component", rendering(component("ColorSwatch"))],
    ["an undefined renderer", rendering(undefined)],
    ["a null renderer", rendering(null)],
    ["a native-only renderer", rendering({ native: { __component: "X" } })],
    ["a react branch without __component", rendering({ react: {} })],
    [
      "a labeled component column on no field",
      tags({ label: "Tags", renderer: component("Tags") }),
    ],
    ["a positive pageSize", list({ pageSize: 100 })],
    ["defaultSort on a sortable field", defaultSort("name")],
  ])("accepts %s", (_name, boot) => {
    expect(boot).not.toThrow();
  });

  test.each<[RegExp, () => void]>([
    // JSON.stringify drops functions, a silent no-op in the client.
    [/column "name" renderer is a function/, rendering(asFunction)],
    [/non-object `react` branch/, rendering({ react: 42 })],
    [/expected a non-empty string/, rendering(component(""))],
    [/expected a non-empty string/, rendering(component(42))],
    [/"tags"/, tags({ renderer: component("Tags") })],
    [/"tags"/, tags({ label: "Tags" })],
    [/pageSize=0 — must be a positive integer/, list({ pageSize: 0 })],
    [/pageSize=-10 — must be a positive integer/, list({ pageSize: -10 })],
    [/defaultSort references unknown field "ghost"/, defaultSort("ghost")],
    [/defaultSort\.field "description" is not sortable/, defaultSort("description")],
  ])("rejects %p", (message, boot) => {
    expect(boot).toThrow(message);
  });
});

describe("a function as renderer on the other screens", () => {
  const boot = (screen: Loose) =>
    booting("shop", (r) => {
      r.config({ keys: { "site-name": createTenantConfig("text", { default: "" }) } });
      registerQueries(r, "orders");
      r.screen(screenFrom({ id: "shown", ...screen }));
    });
  const layout = (field: string) => ({
    layout: { sections: [{ fields: [{ field, renderer: asFunction }] }] },
  });

  test.each<[RegExp, Loose]>([
    [
      /\(actionForm\) field "qty" renderer is a function/,
      {
        type: "actionForm",
        handler: "shop:write:restock",
        fields: { qty: { type: "number" } },
        ...layout("qty"),
      },
    ],
    [
      /\(configEdit\) field "siteName" renderer is a function/,
      {
        type: "configEdit",
        scope: "tenant",
        configKeys: { siteName: "shop:config:site-name" },
        fields: { siteName: { type: "text" } },
        ...layout("siteName"),
      },
    ],
    [
      /\(projectionDetail\) field "total" renderer is a function/,
      { type: "projectionDetail", query: "shop:query:orders", ...layout("total") },
    ],
    [
      /\(dashboard-list\) column "total" renderer is a function/,
      {
        type: "dashboard",
        panels: [
          {
            kind: "list",
            id: "recent-orders",
            label: "Recent Orders",
            query: "shop:query:orders",
            columns: [{ field: "total", renderer: asFunction }],
          },
        ],
      },
    ],
  ])("rejects %p", (message, screen) => {
    expect(boot(screen)).toThrow(message);
  });
});

// Two boot validators check the columns of an entityList. They must accept the same set: a column
// that passes boot but not computeListViewModel throws at render time only. validateScreens
// throws first at boot, so the second one is called directly. list-row-meta-drift.test.ts guards
// the key set of LIST_ROW_META_COLUMNS, list.test.ts that the headless renderer draws it.
describe("row-meta columns in both column validators", () => {
  const checksOf = (column: string, softDelete: boolean) => {
    const feature = shopList({ columns: ["name", column] }, product(softDelete));
    return {
      atBoot: () => validateBoot([feature]),
      direct: () => validateEntityListScreens(withBootValidatorFixture([feature])),
    };
  };
  const renderable = Object.keys(LIST_ROW_META_COLUMNS);
  // Real base-table columns, but computeListViewModel cannot render them.
  const softDeleteOnly = [...rowMetaFieldNames(true)].filter((name) => !renderable.includes(name));

  test.each(renderable)("%s is accepted with and without softDelete", (column) => {
    for (const softDelete of [false, true]) {
      const { atBoot, direct } = checksOf(column, softDelete);
      expect(atBoot).not.toThrow();
      expect(direct).not.toThrow();
    }
  });

  test("the softDelete-only columns are exactly isDeleted, deletedAt and deletedById", () => {
    expect(softDeleteOnly.sort()).toEqual(["deletedAt", "deletedById", "isDeleted"]);
  });

  test.each([
    ...softDeleteOnly.map((column) => [column, true] as const),
    ...["tenantID", "tenatId", "totallyMadeUp"].map((typo) => [typo, false] as const),
  ])("%s is rejected (softDelete: %p)", (column, softDelete) => {
    const { atBoot, direct } = checksOf(column, softDelete);
    expect(atBoot).toThrow(`references field "${column}" which does not exist`);
    expect(direct).toThrow(`unknown column field "${column}"`);
  });
});

describe("entityList defaultSort: every sortable field type", () => {
  const sortedBy = (field: Loose) => {
    const entity = { name: "product", fields: { shown: field } } as unknown as EntityDefinition;
    return shopList({ columns: ["shown"], defaultSort: { field: "shown", dir: "asc" } }, entity);
  };

  test.each<Loose>([
    { type: "number" },
    { type: "money" },
    { type: "date" },
    { type: "timestamp" },
    { type: "boolean" },
    { type: "select", options: ["a", "b"] },
    { type: "locatedTimestamp" },
  ])("accepts %p with sortable: true", (field) => {
    expect(() => validateBoot([sortedBy({ ...field, sortable: true })])).not.toThrow();
  });

  test("rejects a number field without sortable", () => {
    expect(() => validateBootRaw([sortedBy({ type: "number" })])).toThrow(/is not sortable/);
  });
});
