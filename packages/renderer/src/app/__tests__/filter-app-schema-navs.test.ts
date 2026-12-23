import { describe, expect, test } from "bun:test";
import type { AppSchema, FeatureSchema } from "../../index.ts";
import {
  filterAppSchemaNavsByAllowlist,
  type NavReparentOverride,
  reparentAppSchemaNavs,
} from "../filter-app-schema-navs.ts";
import { buildNavRegistrySliceForApp } from "../nav-registry-slice.ts";

function feature(overrides: Partial<FeatureSchema> & { featureName: string }): FeatureSchema {
  return {
    entities: {},
    screens: [],
    ...overrides,
  } as FeatureSchema;
}

function oneFeature(featureName: string, navs?: FeatureSchema["navs"]): AppSchema {
  return { features: [feature({ featureName, ...(navs && { navs }) })] };
}

describe("filterAppSchemaNavsByAllowlist", () => {
  test("keeps only navs whose qualified QN is in the allowlist", () => {
    const navs = [{ id: "vehicle-list", label: "x", screen: "vehicles:screen:vehicle-list" }];
    const schema: AppSchema = {
      features: [
        feature({ featureName: "vehicles", navs }),
        feature({ featureName: "app-shell", navs }),
      ],
    };

    const filtered = filterAppSchemaNavsByAllowlist(
      schema,
      new Set(["app-shell:nav:vehicle-list"]),
    );

    expect(filtered.features.find((f) => f.featureName === "vehicles")?.navs).toEqual([]);
    expect(filtered.features.find((f) => f.featureName === "app-shell")?.navs).toHaveLength(1);
  });

  test("passes through an already-qualified id unchanged when allowed", () => {
    const schema = oneFeature("config", [{ id: "config:nav:audience-tenant", label: "x" }]);
    const allowed = new Set(["config:nav:audience-tenant"]);

    expect(filterAppSchemaNavsByAllowlist(schema, allowed).features[0]?.navs).toHaveLength(1);
  });

  test("a feature without navs passes through unchanged", () => {
    const filtered = filterAppSchemaNavsByAllowlist(oneFeature("no-nav-feature"), new Set());

    expect(filtered.features[0]?.navs).toBeUndefined();
  });

  test("an empty allowlist yields empty navs arrays, not a broken schema", () => {
    const schema = oneFeature("vehicles", [{ id: "vehicle-list", label: "x" }]);

    const filtered = filterAppSchemaNavsByAllowlist(schema, new Set());

    expect(filtered.features[0]?.navs).toEqual([]);
    expect(filtered.features).toHaveLength(1);
  });

  test("an allowed child of a parent that is not allowlisted surfaces at the top level", () => {
    const schema = oneFeature("shell", [
      { id: "group", label: "x" },
      { id: "child", label: "x", parent: "group" },
      { id: "grandchild", label: "x", parent: "child" },
    ]);

    const filtered = filterAppSchemaNavsByAllowlist(
      schema,
      new Set(["shell:nav:child", "shell:nav:grandchild"]),
    );

    const navs = filtered.features[0]?.navs ?? [];
    expect(navs.find((nav) => nav.id === "child")?.parent).toBeUndefined();
    expect(navs.find((nav) => nav.id === "grandchild")?.parent).toBe("child");
    const slice = buildNavRegistrySliceForApp(filtered);
    expect(slice.topLevel.map((nav) => nav.id)).toEqual(["shell:nav:child"]);
    expect(slice.byParent("shell:nav:child").map((nav) => nav.id)).toEqual([
      "shell:nav:grandchild",
    ]);
  });

  test("a parent that is allowlisted keeps its children, and an override wins over the lift", () => {
    const schema = oneFeature("shell", [
      { id: "group", label: "x" },
      { id: "child", label: "x", parent: "group" },
      { id: "moved", label: "x", parent: "group" },
      { id: "target", label: "x" },
    ]);

    const filtered = filterAppSchemaNavsByAllowlist(
      schema,
      new Set(["shell:nav:group", "shell:nav:child", "shell:nav:moved", "shell:nav:target"]),
      new Map([["shell:nav:moved", { parent: "shell:nav:target", order: 1 }]]),
    );

    const navs = filtered.features[0]?.navs ?? [];
    expect(navs.find((nav) => nav.id === "child")?.parent).toBe("group");
    expect(navs.find((nav) => nav.id === "moved")?.parent).toBe("shell:nav:target");
  });

  test("reparents an adopted foreign nav onto the given section, leaving other fields intact", () => {
    const dealers: NonNullable<FeatureSchema["navs"]>[number] = {
      id: "dealers-tenant",
      label: "dealers.settings",
      icon: "building",
      parent: "audience-tenant",
      screen: "config:screen:dealers-tenant",
      order: 1,
    };
    const schema = oneFeature("config", [
      { id: "audience-tenant", label: "config.settings.tenant", order: 0 },
      dealers,
    ]);

    const filtered = filterAppSchemaNavsByAllowlist(
      schema,
      new Set(["config:nav:dealers-tenant"]),
      new Map([["config:nav:dealers-tenant", { parent: "app-shell:nav:tenant", order: 10 }]]),
    );

    expect(filtered.features[0]?.navs).toEqual([
      { ...dealers, parent: "app-shell:nav:tenant", order: 10 },
    ]);
  });
});

describe("reparentAppSchemaNavs", () => {
  const docsList = { id: "docs-list", label: "Docs", screen: "docs:screen:list", order: 3 };
  const other = { id: "other", label: "Other", screen: "docs:screen:other" };
  const schema: AppSchema = {
    features: [
      feature({ featureName: "docs", navs: [docsList, other] }),
      feature({ featureName: "app-shell", navs: [{ id: "group", label: "Group" }] }),
    ],
  };

  test("moves only the named navs and keeps all of them (no filtering)", () => {
    const override = { parent: "app-shell:nav:group", order: 7 };

    const result = reparentAppSchemaNavs(schema, new Map([["docs:nav:docs-list", override]]));

    expect(result.features[0]?.navs).toEqual([{ ...docsList, ...override }, other]);
    expect(result.features[1]).toEqual(schema.features[1]);
  });

  test("without overrides the schema is returned as is", () => {
    expect(reparentAppSchemaNavs(schema, new Map())).toBe(schema);
  });
});

describe("reparentAppSchemaNavs label, hidden and mergeInto", () => {
  const schema = oneFeature("docs", [
    { id: "main", label: "Main", screen: "docs:screen:main", order: 1 },
    { id: "extra", label: "Extra", screen: "docs:screen:extra", order: 5 },
    { id: "secret", label: "Secret", screen: "docs:screen:secret" },
  ]);
  type Overrides = Parameters<typeof reparentAppSchemaNavs>[1];
  const navsAfter = (overrides: Overrides) =>
    reparentAppSchemaNavs(schema, overrides).features[0]?.navs;

  test("label overrides the nav label", () => {
    const navs = navsAfter(new Map([["docs:nav:main", { label: "docs.nav.renamed" }]]));
    expect(navs?.[0]?.label).toBe("docs.nav.renamed");
  });

  test("hidden removes the nav from the menu", () => {
    const navs = navsAfter(new Map([["docs:nav:secret", { hidden: true }]]));
    expect(navs?.map((nav) => nav.id)).toEqual(["main", "extra"]);
  });

  test("mergeInto drops the row and hands its screen to the target as a merged screen", () => {
    const override = { mergeInto: "docs:nav:main", label: "docs.nav.extra-tab" };
    const navs = navsAfter(new Map([["docs:nav:extra", override]])) ?? [];

    expect(navs.map((nav) => nav.id)).toEqual(["main", "secret"]);
    expect(navs[0]?.mergedScreens).toEqual([
      { screen: "docs:screen:extra", label: "docs.nav.extra-tab", order: 5 },
    ]);
  });

  const intoMain = ["docs:nav:extra", { mergeInto: "docs:nav:main" }] as const;

  test.each<[string, Overrides, string[]]>([
    [
      "a hidden target",
      new Map<string, NavReparentOverride>([intoMain, ["docs:nav:main", { hidden: true }]]),
      ["extra", "secret"],
    ],
    [
      "an itself merged target",
      new Map<string, NavReparentOverride>([
        intoMain,
        ["docs:nav:main", { mergeInto: "docs:nav:secret" }],
      ]),
      ["extra", "secret"],
    ],
    [
      "a missing target",
      new Map([["docs:nav:extra", { mergeInto: "docs:nav:nowhere" }]]),
      ["main", "extra", "secret"],
    ],
  ])("mergeInto into %s keeps the row", (_name, overrides, ids) => {
    expect(navsAfter(overrides)?.map((nav) => nav.id)).toEqual(ids);
  });
});
