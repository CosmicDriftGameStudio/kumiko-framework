import { describe, expect, test } from "bun:test";
import { defineFeature } from "../define-feature.ts";
import { createDerivedField, createEntity } from "../factories.ts";
import { createRegistry } from "../registry.ts";
import type { ScreenDefinition } from "../types/screen.ts";
import {
  editScreen,
  listScreen,
  projectionDetail,
  projectionList,
  textEntity,
  validateBoot,
} from "./boot-fixtures.ts";

const product = createEntity({
  ...textEntity("product", ["name", "sku"], "products"),
  derivedFields: {
    summary: createDerivedField({ valueType: "text", derive: (row) => String(row["name"]) }),
  },
});
const productList = listScreen("product-list", "product", ["name"]);
const productEdit = editScreen("product-edit", "product", ["name"]);
const custom = (id: string, rest: Partial<ScreenDefinition> = {}): ScreenDefinition =>
  ({ id, type: "custom", renderer: { react: { __component: id } }, ...rest }) as ScreenDefinition;

function shop(...screens: ScreenDefinition[]) {
  return defineFeature("shop", (r) => {
    r.entity(product);
    for (const screen of screens) r.screen(screen);
  });
}
const listing = (feature: string, ...screens: ScreenDefinition[]) =>
  defineFeature(feature, (r) => {
    for (const screen of screens) r.screen(screen);
  });

const conditionalEdit = editScreen("product-edit", "product", [], {
  layout: {
    sections: [
      {
        title: "shop:section.basics",
        columns: 2,
        fields: ["name", { field: "sku", readOnly: { field: "sku", ne: null } }],
      },
    ],
  },
});

describe("r.screen() registration", () => {
  test.each<[string, ScreenDefinition]>([
    ["entityList", listScreen("product-list", "product", ["name", "sku"])],
    [
      "projectionList bound to another feature's query",
      projectionList("rent-list", "ledger:query:schedule:list", [
        { field: "description", label: "app:col.desc" },
        {
          field: "amount",
          label: "app:col.amount",
          renderer: { react: { __component: "EuroCell" } },
        },
      ]),
    ],
    [
      "projectionDetail bound to another feature's query",
      projectionDetail("rent-detail", "ledger:query:schedule:detail", ["description"]),
    ],
    ["entityEdit with conditional fields", conditionalEdit],
    [
      "custom with routes",
      custom("overview", {
        routes: [{ path: "/revenue", component: { react: { __component: "revenue" } } }],
      }),
    ],
  ])("stores a screen: %s", (_case, screen) => {
    expect(shop(screen).screens).toEqual({ [screen.id]: screen });
  });

  test.each<[string, ScreenDefinition[], RegExp]>([
    [
      "a duplicate id in one feature",
      [productList, { ...productEdit, id: "product-list" }],
      /already registered/,
    ],
    ["an id that is not kebab-case", [{ ...productList, id: "productList" }], /kebab-case/],
  ])("rejects %s", (_case, screens, message) => {
    expect(() => shop(...screens)).toThrow(message);
  });
});

describe("registry", () => {
  const registry = createRegistry([
    // Custom screens have no entity, so they are missing in the entity index.
    shop(productList, productEdit, custom("list")),
    listing("reporting", listScreen("list", "product", ["name"])),
  ]);

  test("screens are indexed by qualified name, equal short ids stay apart", () => {
    expect([...registry.getAllScreens().keys()]).toEqual([
      "shop:screen:product-list",
      "shop:screen:product-edit",
      "shop:screen:list",
      "reporting:screen:list",
    ]);
    expect(registry.getScreen("shop:screen:list")?.type).toBe("custom");
    expect(registry.getScreen("reporting:screen:list")?.type).toBe("entityList");
    expect(registry.getScreen("ghost:screen:nope")).toBeUndefined();
  });

  test("the registry exposes qualified ids, the FeatureDefinition keeps short ones", () => {
    expect(shop(productList).screens["product-list"]?.id).toBe("product-list");
    expect(registry.getScreen("shop:screen:product-list")?.id).toBe("shop:screen:product-list");
  });

  test("getScreenFeature names the owner", () => {
    expect(registry.getScreenFeature("shop:screen:product-list")).toBe("shop");
    expect(registry.getScreenFeature("reporting:screen:list")).toBe("reporting");
    expect(registry.getScreenFeature("shop:screen:does-not-exist")).toBeUndefined();
  });

  test("getScreensByEntity collects the entity's screens of all features", () => {
    expect(registry.getScreensByEntity("product").map((screen) => screen.id)).toEqual([
      "shop:screen:product-list",
      "shop:screen:product-edit",
      "reporting:screen:list",
    ]);
    expect(registry.getScreensByEntity("ghost")).toHaveLength(0);
  });
});

describe("boot of entity and custom screens", () => {
  const sorted = (field: string) =>
    listScreen("list", "product", ["name", "summary", "insertedAt"], {
      defaultSort: { field, dir: "desc" },
    });
  const edit = (...fields: Parameters<typeof editScreen>[2] | [{ field: string }]) =>
    editScreen("edit", "product", [], { layout: { sections: [{ title: "s", fields }] } });

  test.each<[string, ScreenDefinition, RegExp]>([
    [
      "list of an unknown entity",
      listScreen("list", "ghost", ["name"]),
      /references entity "ghost"/,
    ],
    ["list column (string)", listScreen("list", "product", ["name", "mistake"]), /field "mistake"/],
    [
      "list column (object)",
      listScreen("list", "product", [{ field: "nonexistent" }]),
      /field "nonexistent"/,
    ],
    ["edit field (string)", edit("name", "oops"), /field "oops"/],
    ["edit field (object)", edit({ field: "ghost" }), /field "ghost"/],
    // A blank columns list renders as a blank table, almost always an oversight.
    ["list without columns", listScreen("list", "product", []), /empty columns list/],
    [
      "edit without sections",
      editScreen("edit", "product", [], { layout: { sections: [] } }),
      /empty sections list/,
    ],
    ["edit with an empty section", edit(), /zero fields/],
    [
      "defaultSort on a derived field, which the server cannot sort",
      sorted("summary"),
      /defaultSort references unknown field "summary"/,
    ],
    [
      "defaultSort on neither field nor base column",
      sorted("createdAt"),
      /defaultSort references unknown field "createdAt"/,
    ],
    [
      "custom without a component",
      custom("empty", { renderer: {} }),
      /neither a react nor a native component/,
    ],
  ])("fails: %s", (_case, screen, message) => {
    expect(() => validateBoot([shop(screen)])).toThrow(message);
  });

  test("an unknown entity owned by another feature is named with its owner", () => {
    const ui = listing("ui", listScreen("list", "product", ["name"]));
    expect(() => validateBoot([shop(), ui])).toThrow(/owned by feature "shop"/);
  });

  test.each<[string, ScreenDefinition]>([
    ["a derived field as column", listScreen("list", "product", ["name", "summary"])],
    ["defaultSort on the insertedAt base column", sorted("insertedAt")],
    ["a react component", custom("react-only")],
    [
      "a native component (mobile-only feature)",
      custom("native-only", { renderer: { native: { __component: true } } }),
    ],
    [
      "entityEdit with conditions, slots and access",
      editScreen("edit", "product", [], {
        layout: {
          sections: [
            {
              title: "shop:section.basics",
              columns: 2,
              fields: ["name", { field: "sku", visible: true, required: true }],
            },
          ],
        },
        slots: { header: { react: { __component: "h" } } },
        access: { roles: ["Admin"] },
      }),
    ],
    [
      "a wizard with slots.footer",
      editScreen("edit-wizard", "product", [], {
        layout: {
          mode: "wizard",
          sections: [
            { title: "shop:section.basics", fields: ["name"] },
            { title: "shop:section.details", fields: ["sku"] },
          ],
        },
        slots: { footer: { react: { __component: "f" } } },
      }),
    ],
  ])("passes: %s", (_case, screen) => {
    expect(() => validateBoot([shop(screen)])).not.toThrow();
  });
});
