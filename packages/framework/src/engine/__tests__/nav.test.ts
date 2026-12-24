import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import type { TreeAction } from "@cosmicdrift/kumiko-types/tree-node";
import { defineFeature } from "../define-feature.ts";
import { createRegistry } from "../registry.ts";
import type { FeatureDefinition } from "../types/index.ts";
import { idsOf } from "./_schema-fixtures.ts";
import { listScreen, textEntity, validateBoot } from "./boot-fixtures.ts";

type NavEntry = Parameters<FeatureRegistrar["nav"]>[0];
type ScreenRest = Parameters<typeof listScreen>[3];

const navs = (featureName: string, ...entries: NavEntry[]) =>
  defineFeature(featureName, (r) => {
    for (const entry of entries) r.nav(entry);
  });
const shopNavs = (...entries: NavEntry[]) => navs("shop", ...entries);
const productShop = (rest: ScreenRest, ...entries: NavEntry[]) =>
  defineFeature("shop", (r) => {
    for (const entry of entries) r.nav(entry);
    r.entity(textEntity("product", ["name"], "products"));
    r.screen(listScreen("products", "product", ["name"], rest));
  });

const nav = (id: string, rest: Partial<NavEntry> = {}): NavEntry => ({ id, label: "x", ...rest });
const catalog = nav("catalog");
const productsNav = nav("products", {
  icon: "package",
  order: 10,
  parent: "shop:nav:catalog",
  screen: "shop:screen:products",
  access: { roles: ["Admin"] },
});

describe("r.nav() and r.screen({ nav })", () => {
  test("a nav entry is stored as given under its id", () => {
    expect(productShop({}, catalog, productsNav).navs).toEqual({ catalog, products: productsNav });
  });

  test("an inline nav gets the id and the qualified name of its screen", () => {
    const { id, screen, access: _notInherited, ...inline } = productsNav;
    const feature = productShop({ nav: inline }, catalog);
    expect(feature.navs).toEqual({ catalog, products: { id, screen, ...inline } });
    expect(() => validateBoot([feature])).not.toThrow();
  });

  test.each<[string, () => FeatureDefinition, RegExp]>([
    ["a duplicate id", () => shopNavs(catalog, nav("catalog")), /already registered/],
    [
      "an inline nav next to a standalone one of the same id",
      () => productShop({ nav: { label: "inline" } }, nav("products")),
      /already registered/,
    ],
    ["an id that is not kebab-case", () => shopNavs(nav("Catalog")), /kebab-case/],
  ])("rejects %s", (_case, define, message) => {
    expect(define).toThrow(message);
  });

  test("kebab-case ids pass, an icon that is no NavIconKey does not typecheck", () => {
    // @ts-expect-error — "seting" is a typo of "settings", not a NavIconKey
    expect(shopNavs({ id: "main-catalog", label: "x", icon: "seting" }).navs).toHaveProperty(
      "main-catalog",
    );
  });
});

describe("registry", () => {
  const shop = shopNavs(
    nav("root"),
    nav("mid", { parent: "shop:nav:root" }),
    nav("leaf-a", { parent: "shop:nav:mid" }),
    nav("leaf-b", { parent: "shop:nav:mid" }),
    nav("other-root"),
  );
  const registry = createRegistry([
    shop,
    navs("settings", nav("root"), nav("general", { parent: "shop:nav:root" })),
  ]);

  // Stored ids are qualified, so the caller can feed them straight back into getNavsByParent.
  test("navs are indexed by qualified name, equal short ids stay apart", () => {
    expect([...registry.getAllNavs().keys()]).toEqual([
      "shop:nav:root",
      "shop:nav:mid",
      "shop:nav:leaf-a",
      "shop:nav:leaf-b",
      "shop:nav:other-root",
      "settings:nav:root",
      "settings:nav:general",
    ]);
    expect(shop.navs["root"]?.id).toBe("root");
    expect(registry.getNav("shop:nav:root")?.id).toBe("shop:nav:root");
    expect(registry.getNav("ghost:nav:nope")).toBeUndefined();
  });

  test("getNavFeature names the owner", () => {
    expect(registry.getNavFeature("shop:nav:root")).toBe("shop");
    expect(registry.getNavFeature("settings:nav:root")).toBe("settings");
    expect(registry.getNavFeature("shop:nav:nope")).toBeUndefined();
  });

  test("getTopLevelNavs and getNavsByParent partition the tree of all features", () => {
    const childIds = (parent: string) => idsOf(registry.getNavsByParent(parent));
    expect(idsOf(registry.getTopLevelNavs())).toEqual([
      "shop:nav:root",
      "shop:nav:other-root",
      "settings:nav:root",
    ]);
    expect(childIds("shop:nav:root")).toEqual(["shop:nav:mid", "settings:nav:general"]);
    expect(childIds("shop:nav:mid")).toEqual(["shop:nav:leaf-a", "shop:nav:leaf-b"]);
    expect(childIds("ghost:nav:nope")).toEqual([]);
  });
});

describe("boot validation", () => {
  const ghostScreen = "shop:screen:does-not-exist";
  const create = { icon: "plus", label: "New" } as const;
  const target = { featureId: "shop", action: "create" };
  const toScreen = { ...create, screen: "shop:screen:products" };

  test.each<[string, FeatureDefinition[], RegExp]>([
    [
      "an unknown screen",
      [shopNavs(nav("catalog", { screen: ghostScreen }))],
      /references screen "shop:screen:does-not-exist"/,
    ],
    [
      "an unknown parent",
      [shopNavs(nav("products", { parent: "shop:nav:does-not-exist" }))],
      /references parent "shop:nav:does-not-exist"/,
    ],
    [
      "a nav that is its own parent",
      [shopNavs(nav("self", { parent: "shop:nav:self" }))],
      /parent cycle/,
    ],
    [
      "a two-step parent cycle",
      [
        navs("a", nav("one", { parent: "b:nav:two" })),
        navs("b", nav("two", { parent: "a:nav:one" })),
      ],
      /parent cycle/,
    ],
    // Actions carry the same screen-XOR-target choice as the node itself.
    [
      "a createAction with neither screen nor target",
      [shopNavs(nav("catalog", { createAction: create as TreeAction }))],
      /createAction.*must set exactly one/,
    ],
    [
      "a createAction with both screen and target",
      [
        productShop(
          {},
          nav("catalog", { createAction: { ...toScreen, target } as unknown as TreeAction }),
        ),
      ],
      /createAction.*must set exactly one/,
    ],
    [
      "an action to an unknown screen",
      [shopNavs(nav("catalog", { actions: [{ ...create, screen: ghostScreen }] }))],
      /actions\[0\] references screen "shop:screen:does-not-exist"/,
    ],
  ])("fails with %s", (_case, features, message) => {
    expect(() => validateBoot(features)).toThrow(message);
  });

  test.each<[string, FeatureDefinition[]]>([
    ["own screen and parent", [productShop({}, catalog, productsNav)]],
    [
      "a screen of another feature",
      [productShop({}), navs("menu", nav("shop-entry", { screen: "shop:screen:products" }))],
    ],
    [
      "a parent of another feature",
      [navs("shell", nav("main")), shopNavs(nav("catalog", { parent: "shell:nav:main" }))],
    ],
    [
      "a three-step parent chain",
      [
        shopNavs(
          nav("root"),
          nav("mid", { parent: "shop:nav:root" }),
          nav("leaf", { parent: "shop:nav:mid" }),
        ),
      ],
    ],
    [
      "a createAction with only a target",
      [shopNavs(nav("catalog", { createAction: { ...create, target } }))],
    ],
    [
      "a createAction with only a registered screen",
      [productShop({}, nav("catalog", { createAction: toScreen }))],
    ],
  ])("passes with %s", (_case, features) => {
    expect(() => validateBoot(features)).not.toThrow();
  });
});

describe("a child nav whose roles never see its parent", () => {
  let warnSpy: ReturnType<typeof spyOn<Console, "warn">>;
  beforeEach(() => {
    warnSpy = spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    warnSpy.mockRestore();
  });

  // Boots, so a warning never blocks an app.
  const navWarnings = (sectionRest: Partial<NavEntry>) => {
    const leaf = nav("leaf", { parent: "shop:nav:section", access: { roles: ["Admin"] } });
    validateBoot([shopNavs(nav("section", sectionRest), leaf)]);
    return warnSpy.mock.calls.filter(([message]) => String(message).includes("Nav entry"));
  };

  test("disjoint roles warn", () => {
    expect(navWarnings({ access: { roles: ["Manager"] } })).toEqual([
      [expect.stringContaining('Nav entry "shop:nav:leaf" requires roles [Admin]')],
    ]);
  });

  test.each<[string, Partial<NavEntry>]>([
    ["overlapping roles", { access: { roles: ["Manager", "Admin"] } }],
    ["an open parent", {}],
  ])("%s do not warn", (_case, sectionRest) => {
    expect(navWarnings(sectionRest)).toEqual([]);
  });
});
