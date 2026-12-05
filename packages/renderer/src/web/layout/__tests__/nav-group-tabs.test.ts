import { describe, expect, test } from "bun:test";
import { reparentAppSchemaNavs } from "../../../app/filter-app-schema-navs.ts";
import type { AppSchema, FeatureSchema } from "../../../index.ts";
import { navGroupTabs } from "../nav-group-tabs.tsx";

const feature = {
  featureName: "docs",
  entities: {},
  screens: [
    { id: "main", type: "entityList", entity: "x", columns: [] },
    { id: "second", type: "entityList", entity: "x", columns: [] },
    { id: "third", type: "entityList", entity: "x", columns: [] },
    { id: "alone", type: "entityList", entity: "x", columns: [] },
  ],
  navs: [
    { id: "main", label: "Main", screen: "docs:screen:main", order: 1 },
    { id: "second", label: "Second", screen: "docs:screen:second", order: 20 },
    { id: "third", label: "Third", screen: "docs:screen:third", order: 10 },
    { id: "alone", label: "Alone", screen: "docs:screen:alone", order: 30 },
  ],
} satisfies FeatureSchema;

const merged: AppSchema = reparentAppSchemaNavs(
  { features: [feature] },
  new Map([
    ["docs:nav:second", { mergeInto: "docs:nav:main" }],
    ["docs:nav:third", { mergeInto: "docs:nav:main" }],
  ]),
);

describe("navGroupTabs", () => {
  test("lists the target first, then the merged screens by order, from any screen of the group", () => {
    const expected = [
      { screenId: "main", label: "Main" },
      { screenId: "third", label: "Third" },
      { screenId: "second", label: "Second" },
    ];
    expect(navGroupTabs(merged, "main")).toEqual(expected);
    expect(navGroupTabs(merged, "second")).toEqual(expected);
  });

  test("a screen outside any merged group has no tab bar", () => {
    expect(navGroupTabs(merged, "alone")).toBeUndefined();
  });

  test("the menu keeps one row for the group", () => {
    expect(merged.features[0]?.navs?.map((nav) => nav.id)).toEqual(["main", "alone"]);
  });
});
