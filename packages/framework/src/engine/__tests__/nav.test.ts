import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import type { TreeAction } from "@cosmicdrift/kumiko-types/tree-node";
import { defineFeature } from "../define-feature.ts";
import { createRegistry } from "../registry.ts";
import type { FeatureDefinition } from "../types/index.ts";
import { listScreen, textEntity, validateBoot } from "./boot-fixtures.ts";

type Registrar = Parameters<Parameters<typeof defineFeature>[1]>[0];
type NavEntry = Parameters<Registrar["nav"]>[0];

function products(r: Registrar, rest: Parameters<typeof listScreen>[3] = {}) {
  r.entity(textEntity("product", ["name"], "products"));
  r.screen(listScreen("products", "product", ["name"], rest));
}

const navs = (featureName: string, ...entries: NavEntry[]) =>
  defineFeature(featureName, (r) => {
    for (const entry of entries) r.nav(entry);
  });
const shopNavs = (...entries: NavEntry[]) => navs("shop", ...entries);
const productShop = (...entries: NavEntry[]) =>
  defineFeature("shop", (r) => {
    products(r);
    for (const entry of entries) r.nav(entry);
  });

const catalog: NavEntry = { id: "catalog", label: "x" };

describe("r.nav() — registration", () => {
  test("stores a minimal nav entry", () => {
    const feature = shopNavs({ id: "catalog", label: "shop:nav.catalog" });
    expect(feature.navs["catalog"]).toBeDefined();
    expect(feature.navs["catalog"]?.label).toBe("shop:nav.catalog");
  });

  test("stores a nav entry with icon, order, parent, screen, access", () => {
    const rest = {
      icon: "package",
      order: 10,
      parent: "shop:nav:catalog",
      screen: "shop:screen:products",
    } as const;
    const feature = productShop(catalog, {
      id: "products",
      label: "shop:nav.products",
      access: { roles: ["Admin"] },
      ...rest,
    });
    expect(feature.navs["products"]).toMatchObject(rest);
  });

  test("rejects duplicate nav ids within the same feature", () => {
    expect(() => shopNavs(catalog, { id: "catalog", label: "b" })).toThrow(/already registered/);
  });

  test("rejects non-kebab-case nav ids", () => {
    expect(() => shopNavs({ id: "Catalog", label: "x" })).toThrow(/kebab-case/);
  });

  test("accepts kebab-case nav ids", () => {
    expect(() => shopNavs({ id: "main-catalog", label: "x" })).not.toThrow();
  });

  test("@ts-expect-error: icon must be a registered NavIconKey, not any string", () => {
    const feature = defineFeature("shop", (r) => {
      // @ts-expect-error — "seting" is a typo of "settings", not a NavIconKey
      r.nav({ id: "catalog", label: "x", icon: "seting" });
    });
    expect(feature.navs["catalog"]).toBeDefined();
  });
});

describe("r.screen({ nav }) — inline nav sugar", () => {
  test("synthesizes a nav entry from the screen's id", () => {
    const nav = { label: "shop:nav.products", icon: "package", order: 5 } as const;
    const feature = defineFeature("shop", (r) => products(r, { nav }));
    expect(feature.navs["products"]).toMatchObject({
      id: "products",
      screen: "shop:screen:products",
      ...nav,
    });
  });

  test("supports parent like a standalone r.nav()", () => {
    const feature = defineFeature("shop", (r) => {
      r.nav(catalog);
      products(r, { nav: { label: "y", parent: "shop:nav:catalog" } });
    });
    expect(feature.navs["products"]?.parent).toBe("shop:nav:catalog");
  });

  test("passes the same boot-validation as a standalone r.nav()", () => {
    const feature = defineFeature("shop", (r) => products(r, { nav: { label: "y" } }));
    expect(() => validateBoot([feature])).not.toThrow();
  });

  test("screen without nav registers no nav entry", () => {
    expect(productShop().navs["products"]).toBeUndefined();
  });

  test("rejects when a standalone r.nav() already used the screen's id", () => {
    expect(() =>
      defineFeature("shop", (r) => {
        r.nav({ id: "products", label: "standalone" });
        products(r, { nav: { label: "inline" } });
      }),
    ).toThrow(/already registered/);
  });
});

describe("createRegistry — nav indexing", () => {
  test("indexes nav entries by qualified name", () => {
    const registry = createRegistry([shopNavs(catalog)]);
    expect(registry.getAllNavs().size).toBe(1);
    expect(registry.getNav("shop:nav:catalog")).toBeDefined();
  });

  test("returns undefined for unknown qualified nav names", () => {
    expect(createRegistry([]).getNav("ghost:nav:nope")).toBeUndefined();
  });

  test("getNavFeature maps a nav entry back to its owning feature", () => {
    const registry = createRegistry([shopNavs(catalog)]);
    expect(registry.getNavFeature("shop:nav:catalog")).toBe("shop");
    expect(registry.getNavFeature("shop:nav:nope")).toBeUndefined();
  });

  test("same nav id from two features qualifies to different names", () => {
    const registry = createRegistry([
      shopNavs({ id: "home", label: "x" }),
      navs("settings", { id: "home", label: "y" }),
    ]);
    expect(registry.getAllNavs().size).toBe(2);
    expect(registry.getNav("shop:nav:home")).toBeDefined();
    expect(registry.getNav("settings:nav:home")).toBeDefined();
  });

  test("getTopLevelNavs + getNavsByParent partition the tree cleanly", () => {
    const registry = createRegistry([
      shopNavs(
        { id: "root", label: "r" },
        { id: "mid", label: "m", parent: "shop:nav:root" },
        { id: "leaf-a", label: "a", parent: "shop:nav:mid" },
        { id: "leaf-b", label: "b", parent: "shop:nav:mid" },
        { id: "other-root", label: "r2" },
      ),
    ]);
    const childIds = (parent: string) => registry.getNavsByParent(parent).map((n) => n.id);

    // Registration order preserved. Stored ids are qualified, so the caller can feed them
    // straight back into getNavsByParent without a reverse index.
    expect(registry.getTopLevelNavs().map((n) => n.id)).toEqual([
      "shop:nav:root",
      "shop:nav:other-root",
    ]);
    expect(childIds("shop:nav:root")).toEqual(["shop:nav:mid"]);
    expect(childIds("shop:nav:mid")).toEqual(["shop:nav:leaf-a", "shop:nav:leaf-b"]);
    expect(registry.getNavsByParent("ghost:nav:nope")).toHaveLength(0);
  });

  test("getNavsByParent aggregates cross-feature children under a shared parent", () => {
    const registry = createRegistry([
      navs("shell", { id: "main", label: "x" }),
      shopNavs({ id: "catalog", label: "y", parent: "shell:nav:main" }),
      navs("settings", { id: "general", label: "z", parent: "shell:nav:main" }),
    ]);
    const children = registry.getNavsByParent("shell:nav:main");
    expect(children.map((n) => n.id).sort()).toEqual(["settings:nav:general", "shop:nav:catalog"]);
  });

  test("getNav / getAllNavs / getTopLevelNavs return stored navs with qualified id", () => {
    const feature = shopNavs(catalog);
    const registry = createRegistry([feature]);
    // Input-side keeps the short id; only registry-side exposes qualified.
    expect(feature.navs["catalog"]?.id).toBe("catalog");
    expect(registry.getNav("shop:nav:catalog")?.id).toBe("shop:nav:catalog");
    expect(registry.getTopLevelNavs()[0]?.id).toBe("shop:nav:catalog");
  });
});

const shell = navs("shell", { id: "main", label: "x" });
const toProducts = { id: "shop-entry", label: "x", screen: "shop:screen:products" };

describe("validateBoot — nav validation", () => {
  test.each<[string, FeatureDefinition[], RegExp]>([
    [
      "a nav referencing an unknown screen",
      [shopNavs({ ...catalog, screen: "shop:screen:does-not-exist" })],
      /references screen "shop:screen:does-not-exist"/,
    ],
    [
      "a nav referencing an unknown parent",
      [shopNavs({ id: "products", label: "x", parent: "shop:nav:does-not-exist" })],
      /references parent "shop:nav:does-not-exist"/,
    ],
    [
      "a direct parent cycle (a → a)",
      [shopNavs({ id: "self", label: "x", parent: "shop:nav:self" })],
      /parent cycle/,
    ],
    [
      // One feature can't close the cycle: the second r.nav needs the first to exist already.
      "a two-step parent cycle (a → b → a)",
      [
        navs("a", { id: "one", label: "x", parent: "b:nav:two" }),
        navs("b", { id: "two", label: "y", parent: "a:nav:one" }),
      ],
      /parent cycle/,
    ],
  ])("%s fails boot", (_name, features, message) => {
    expect(() => validateBoot(features)).toThrow(message);
  });

  test.each<[string, FeatureDefinition[]]>([
    [
      "valid screen + parent refs",
      [
        productShop(catalog, {
          id: "products",
          label: "y",
          parent: "shop:nav:catalog",
          screen: "shop:screen:products",
        }),
      ],
    ],
    ["a screen registered by another feature", [productShop(), navs("menu", toProducts)]],
    [
      "a parent registered by another feature",
      [shell, shopNavs({ id: "catalog", label: "y", parent: "shell:nav:main" })],
    ],
    [
      "a three-step parent chain without cycle",
      [
        shopNavs(
          { id: "root", label: "r" },
          { id: "mid", label: "m", parent: "shop:nav:root" },
          { id: "leaf", label: "l", parent: "shop:nav:mid" },
        ),
      ],
    ],
  ])("passes boot with %s", (_name, features) => {
    expect(() => validateBoot(features)).not.toThrow();
  });
});

// createAction + actions[] entries carry the same screen-XOR-target
// polymorphism as the node itself — the validator must reject the same
// classes of mistake for actions that it already rejects for nodes.
describe("validateBoot — nav action validation", () => {
  const create = { icon: "plus", label: "New" } as const;
  const target = { featureId: "shop", action: "create" };
  const toScreen = { ...create, screen: "shop:screen:products" };

  test.each<[string, FeatureDefinition, RegExp]>([
    [
      "createAction with neither screen nor target",
      shopNavs({ ...catalog, createAction: create as TreeAction }),
      /createAction.*must set exactly one/,
    ],
    [
      "createAction with both screen and target",
      productShop({ ...catalog, createAction: { ...toScreen, target } as unknown as TreeAction }),
      /createAction.*must set exactly one/,
    ],
    [
      "actions[] entry referencing an unregistered screen",
      shopNavs({
        ...catalog,
        actions: [{ icon: "edit", label: "Edit", screen: "shop:screen:does-not-exist" }],
      }),
      /actions\[0\] references screen "shop:screen:does-not-exist"/,
    ],
  ])("%s fails boot", (_name, feature, message) => {
    expect(() => validateBoot([feature])).toThrow(message);
  });

  test.each<[string, FeatureDefinition]>([
    [
      "a target-only action (regression)",
      shopNavs({ ...catalog, createAction: { ...create, target } }),
    ],
    [
      "a screen-only action to a registered screen",
      productShop({ ...catalog, createAction: toScreen }),
    ],
  ])("createAction with %s passes boot", (_name, feature) => {
    expect(() => validateBoot([feature])).not.toThrow();
  });
});

describe("nav access inversion warning", () => {
  let warnSpy: ReturnType<typeof spyOn<Console, "warn">>;
  beforeEach(() => {
    warnSpy = spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    warnSpy.mockRestore();
  });

  const warnedAbout = (fragment: string): boolean =>
    warnSpy.mock.calls.some(([message]) => String(message).includes(fragment));

  const sectionWithAdminLeaf = (access?: { roles: string[] }) =>
    shopNavs(
      { id: "section", label: "s", ...(access && { access }) },
      { id: "leaf", label: "l", parent: "shop:nav:section", access: { roles: ["Admin"] } },
    );

  test("leaf role-gate disjoint from its parent section's → warns but boot still succeeds", () => {
    const feature = sectionWithAdminLeaf({ roles: ["Manager"] });
    expect(() => validateBoot([feature])).not.toThrow();
    expect(warnedAbout('Nav entry "shop:nav:leaf" requires roles [Admin]')).toBe(true);
    const inversionCall = warnSpy.mock.calls.find(([message]) =>
      String(message).includes("requires roles [Admin]"),
    );
    expect(inversionCall).toHaveLength(1);
  });

  test.each<[string, { roles: string[] } | undefined]>([
    ["leaf role-gate overlapping its parent's", { roles: ["Manager", "Admin"] }],
    ["parent open to everyone (unset access)", undefined],
  ])("%s → no warning", (_name, access) => {
    expect(() => validateBoot([sectionWithAdminLeaf(access)])).not.toThrow();
    expect(warnedAbout("Nav entry")).toBe(false);
  });
});
