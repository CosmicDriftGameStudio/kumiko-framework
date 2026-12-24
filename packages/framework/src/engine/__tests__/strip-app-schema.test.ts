import { describe, expect, test } from "bun:test";
import type { AppSchema } from "../../ui-types/index.ts";
import { buildAppSchema } from "../build-app-schema.ts";
import { defineFeature } from "../define-feature.ts";
import { projectAppSchemaForRoles } from "../project-app-schema-for-roles.ts";
import { createRegistry } from "../registry.ts";
import { stripDisabledFeaturesFromAppSchema } from "../strip-disabled-features-from-app-schema.ts";
import { stripUnreadableRelatedLists } from "../strip-unreadable-related-lists.ts";
import type { DashboardScreenDefinition } from "../types/screen.ts";
import { featureOf, idsOf } from "./_schema-fixtures.ts";
import { listScreen, screenOf, stubQuery, textEntity } from "./boot-fixtures.ts";

const board = (
  id: string,
  rest: Partial<DashboardScreenDefinition> = {},
): DashboardScreenDefinition => ({ id, type: "dashboard", panels: [], ...rest });

const lockedBoard = (feature: string, fallback: string) =>
  board("locked", {
    visibleWhen: { query: `${feature}:query:availability`, field: "enabled", eq: true },
    fallback,
  });

describe("stripDisabledFeaturesFromAppSchema", () => {
  const registry = createRegistry([
    defineFeature("gated", (r) => {
      r.toggleable({ default: false });
      r.screen(lockedBoard("gated", "upgrade"));
      r.screen(board("upgrade", { fallback: "upgrade-detail" }));
      r.screen(board("upgrade-detail"));
      r.screen(board("internal"));
      r.nav({ id: "locked", label: "Locked", screen: "locked" });
      r.workspace({ id: "main", label: "Disabled main", nav: ["gated:nav:locked"] });
      r.workspace({ id: "extra", label: "Disabled extra", nav: ["gated:nav:locked"] });
    }),
    defineFeature("cross-gated", (r) => {
      r.toggleable({ default: false });
      r.screen(lockedBoard("cross-gated", "host:screen:upgrade"));
    }),
    defineFeature("host", (r) => {
      r.screen(board("upgrade"));
      r.nav({ id: "to-locked", label: "Locked", screen: "gated:screen:locked" });
      r.nav({ id: "to-internal", label: "Internal", screen: "gated:screen:internal" });
    }),
    defineFeature("addon", (r) => {
      r.toggleable({ default: false });
      r.screen(board("tool"));
      r.nav({ id: "tool", label: "Tool", screen: "tool", parent: "core:nav:addons" });
    }),
    defineFeature("core", (r) => {
      r.nav({ id: "addons", label: "Add-ons" });
      r.nav({ id: "home", label: "Home" });
      r.workspace({ id: "main", label: "Active main", nav: ["core:nav:home"] });
    }),
  ]);
  const schema = buildAppSchema(registry);
  const without = (feature: string) =>
    stripDisabledFeaturesFromAppSchema(schema, registry, [feature]);

  test("keeps only screens with a fallback and what the fallbacks chain to, no navs", () => {
    const gated = featureOf(without("gated"), "gated");
    expect(idsOf(gated.screens)?.sort()).toEqual(["locked", "upgrade", "upgrade-detail"]);
    expect(gated.navs).toBeUndefined();
  });

  test("a nav of another feature on a kept screen survives the role projection", () => {
    const projected = projectAppSchemaForRoles(without("gated"), ["User"]);
    expect(idsOf(featureOf(projected, "host").navs)).toEqual(["to-locked"]);
  });

  test("a cross-feature fallback keeps the locked screen and leaves the target feature untouched", () => {
    const stripped = without("cross-gated");
    expect(idsOf(featureOf(stripped, "cross-gated").screens)).toEqual(["locked"]);
    expect(featureOf(stripped, "host")).toEqual(featureOf(schema, "host"));
  });

  test("a grouping nav whose only children belong to the disabled feature is removed", () => {
    expect(idsOf(featureOf(without("addon"), "core").navs)).toEqual(["home"]);
  });

  test("a disabled feature's workspaces go, an active one with the same short id stays", () => {
    const labels = without("gated").workspaces?.map((workspace) => workspace.definition.label);
    expect(labels).toEqual(["Active main"]);
  });
});

describe("stripUnreadableRelatedLists", () => {
  const related = (name: "docs" | "notes") =>
    ({ kind: "relatedList", query: `akte:query:unit:${name}`, columns: ["id"] }) as const;
  const feature = defineFeature("akte", (r) => {
    r.entity(textEntity("unit", ["name"]));
    r.queryHandler(stubQuery("unit:detail"));
    r.queryHandler(stubQuery("unit:docs", { access: { roles: ["Admin"] } }));
    r.queryHandler(stubQuery("unit:notes"));
    r.screen({
      id: "unit-detail",
      type: "projectionDetail",
      query: "akte:query:unit:detail",
      metrics: [
        { field: "openCount", label: "m.docs", navigate: { tab: "docs" } },
        { field: "openCount", label: "m.notes", navigate: { tab: "notes" } },
      ],
      layout: {
        mode: "tabs",
        sections: [
          { id: "main", title: "Main", fields: ["name"] },
          { id: "docs", title: "Docs", ...related("docs") },
          { id: "notes", title: "Notes", ...related("notes") },
        ],
      },
    });
    const expandableRow = { title: "Docs", ...related("docs") };
    r.screen(listScreen("unit-list", "unit", ["name"], { expandableRow }));
  });
  const registry = createRegistry([feature]);
  const schema = buildAppSchema(registry);
  const queryAccess = (qn: string) => registry.getQueryHandler(qn)?.access;
  const screensOf = (app: AppSchema) => featureOf(app, "akte").screens;
  const detailOf = (app: AppSchema) => screenOf(screensOf(app), "unit-detail", "projectionDetail");

  test("a role that cannot run the section query loses the tab, its metric link and the expandable row", () => {
    const before = JSON.stringify(schema);
    const stripped = stripUnreadableRelatedLists(schema, ["User"], queryAccess);

    const detail = detailOf(stripped);
    expect(detail.layout.sections.map((section) => section.id)).toStrictEqual(["main", "notes"]);
    expect(detail.metrics?.map((metric) => metric.navigate)).toStrictEqual([
      undefined,
      { tab: "notes" },
    ]);
    expect(screenOf(screensOf(stripped), "unit-list", "entityList").expandableRow).toBeUndefined();
    expect(JSON.stringify(schema)).toBe(before);
  });

  test("a role that can run every query gets the same schema reference back", () => {
    expect(stripUnreadableRelatedLists(schema, ["Admin"], queryAccess)).toBe(schema);
  });

  test("an unknown query counts as not runnable", () => {
    const stripped = stripUnreadableRelatedLists(schema, ["Admin"], () => undefined);
    expect(detailOf(stripped).layout.sections.map((section) => section.id)).toStrictEqual(["main"]);
  });
});
