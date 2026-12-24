import { describe, expect, test } from "bun:test";
import type { AppSchema } from "../../ui-types/index.ts";
import { buildAppSchema } from "../build-app-schema.ts";
import { defineFeature } from "../define-feature.ts";
import { projectAppSchemaForRoles } from "../project-app-schema-for-roles.ts";
import { createRegistry } from "../registry.ts";
import { stripDisabledFeaturesFromAppSchema } from "../strip-disabled-features-from-app-schema.ts";
import { stripUnreadableRelatedLists } from "../strip-unreadable-related-lists.ts";
import type { DashboardScreenDefinition as Board } from "../types/screen.ts";
import { featureOf, idsOf } from "./_schema-fixtures.ts";
import {
  listScreen,
  projectionDetail,
  screenOf,
  stubQuery,
  stubWrite,
  textEntity,
} from "./boot-fixtures.ts";

function board(id: string, rest: Partial<Board> = {}): Board {
  return { id, type: "dashboard", panels: [], ...rest };
}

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
  const columns = ["id"];
  const related = (id: "docs" | "notes") =>
    ({ id, title: id, kind: "relatedList", query: `akte:query:unit:${id}`, columns }) as const;
  const metric = (tab: "docs" | "notes") =>
    ({ field: "openCount", label: `m.${tab}`, navigate: { tab } }) as const;
  const feature = defineFeature("akte", (r) => {
    r.entity(textEntity("unit", ["name"]));
    r.queryHandler(stubQuery("unit:detail"));
    r.queryHandler(stubQuery("unit:docs", { access: { roles: ["Admin"] } }));
    r.queryHandler(stubQuery("unit:notes"));
    const main = { id: "main", title: "Main", fields: ["name"] };
    r.screen(
      projectionDetail("unit-detail", "akte:query:unit:detail", [], {
        header: {
          title: "name",
          status: "state",
          statusEdit: { entity: "unit", handler: "akte:write:unit:move" },
        },
        metrics: [metric("docs"), metric("notes")],
        layout: { mode: "tabs", sections: [main, related("docs"), related("notes")] },
      }),
    );
    r.screen(listScreen("unit-list", "unit", ["name"], { expandableRow: related("docs") }));
    const move = "akte:write:unit:move";
    r.writeHandler(stubWrite("unit:move", { access: { roles: ["Admin"] }, data: null }));
    const expandableRow = { ...related("notes"), arrange: { handler: move } };
    const editableRows = {
      ...related("notes"),
      columns: [{ field: "name", edit: { handler: move } }],
    };
    r.screen(listScreen("edit-list", "unit", ["name"], { expandableRow: editableRows }));
    r.screen(
      projectionDetail("edit-detail", "akte:query:unit:detail", [], {
        layout: { sections: [editableRows] },
      }),
    );
    r.screen(listScreen("note-list", "unit", ["name"], { expandableRow }));
    r.screen({
      id: "unit-move",
      type: "actionForm",
      handler: move,
      fields: {},
      layout: { sections: [] },
      undo: { handler: move, payloadField: "id" },
    });
  });
  const registry = createRegistry([feature]);
  const schema = buildAppSchema(registry);
  const queryAccess = (qn: string) => registry.getQueryHandler(qn)?.access;
  const writeAccess = (qn: string) => registry.getWriteHandler(qn)?.access;
  const stripFor = (role: string) =>
    stripUnreadableRelatedLists(schema, [role], queryAccess, writeAccess);
  const screensOf = (app: AppSchema) => featureOf(app, "akte").screens;
  const detailOf = (app: AppSchema) => screenOf(screensOf(app), "unit-detail", "projectionDetail");

  test("a role that cannot run the section query loses the tab, its metric link and the expandable row", () => {
    const before = JSON.stringify(schema);
    const stripped = stripFor("User");

    const detail = detailOf(stripped);
    expect(detail.layout.sections.map((section) => section.id)).toStrictEqual(["main", "notes"]);
    const metricLinks = detail.metrics?.map(({ navigate }) => navigate);
    expect(metricLinks).toStrictEqual([undefined, { tab: "notes" }]);
    expect(screenOf(screensOf(stripped), "unit-list", "entityList").expandableRow).toBeUndefined();
    expect(JSON.stringify(schema)).toBe(before);
  });

  test("a role that cannot run the write keeps the rows but loses arrange and undo", () => {
    const screens = screensOf(stripFor("User"));
    expect(screenOf(screens, "note-list", "entityList").expandableRow).toEqual(related("notes"));
    expect(screenOf(screens, "unit-move", "actionForm").undo).toBeUndefined();
  });

  test("a role that cannot run the status handler keeps the badge without the edit", () => {
    expect(detailOf(stripFor("User")).header).toStrictEqual({ title: "name", status: "state" });
    expect(detailOf(stripFor("Admin")).header?.statusEdit).toBeDefined();
  });

  test("a role that cannot run the write loses the column edit of a related list", () => {
    const plain = [{ field: "name" }];
    const columnsFor = (role: string) => {
      const screens = screensOf(stripFor(role));
      const [section] = screenOf(screens, "edit-detail", "projectionDetail").layout.sections;
      return [
        section?.kind === "relatedList" ? section.columns : undefined,
        screenOf(screens, "edit-list", "entityList").expandableRow?.columns,
      ];
    };
    expect(columnsFor("User")).toEqual([plain, plain]);
    expect(columnsFor("Admin")[0]).toEqual([
      { field: "name", edit: { handler: expect.anything() } },
    ]);
  });

  test("a role that can run every query gets the same schema reference back", () => {
    expect(stripFor("Admin")).toBe(schema);
  });

  test("an unknown query counts as not runnable", () => {
    const unknown = () => undefined;
    const stripped = stripUnreadableRelatedLists(schema, ["Admin"], unknown, writeAccess);
    expect(detailOf(stripped).layout.sections.map((section) => section.id)).toStrictEqual(["main"]);
  });
});
