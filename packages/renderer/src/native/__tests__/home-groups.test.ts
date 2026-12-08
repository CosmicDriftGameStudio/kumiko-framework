import { describe, expect, test } from "bun:test";
import type { DashboardScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { FeatureSchema } from "../../app/feature-schema.ts";
import type { NavNode } from "../../headless/index.ts";
import { homeDashboardOf, sidebarGroupsOf, startEntryOf } from "../home-groups.ts";

const dashboard: DashboardScreenDefinition = { id: "overview", type: "dashboard", panels: [] };

function featureWith(homeScreen: "overview" | "tickets"): FeatureSchema {
  return {
    featureName: "ops",
    entities: {},
    screens: [
      dashboard,
      { id: "tickets", type: "projectionList", query: "ops:query:tickets", columns: ["title"] },
    ],
    navs: [
      { id: "tickets", label: "Tickets", screen: "tickets", order: 1 },
      { id: "start", label: "Start", screen: homeScreen, home: true, order: 2 },
    ],
  };
}

function node(id: string, screen: string, home = false): NavNode {
  return {
    qualifiedName: `ops:nav:${id}`,
    label: id,
    screen: `ops:screen:${screen}`,
    order: 0,
    children: [],
    ...(home && { home }),
  };
}

const nodes = [node("tickets", "tickets"), node("start", "overview", true)];
const nodesToList = [node("tickets", "tickets"), node("start", "tickets", true)];

describe("homeDashboardOf", () => {
  test("picks the flagged entry when its screen is a dashboard", () => {
    const home = homeDashboardOf(nodes, { features: [featureWith("overview")] }, (l) => l);
    expect(home?.entry.qualifiedName).toBe("ops:nav:start");
    expect(home?.screen.id).toBe("overview");
  });

  test("a flagged list keeps the menu as start page", () => {
    expect(
      homeDashboardOf(nodesToList, { features: [featureWith("tickets")] }, (l) => l),
    ).toBeUndefined();
  });

  test("an entry the user cannot see (not in the nodes) is skipped", () => {
    expect(
      homeDashboardOf(
        [node("tickets", "tickets")],
        { features: [featureWith("overview")] },
        (l) => l,
      ),
    ).toBeUndefined();
  });
});

describe("sidebarGroupsOf", () => {
  const home = homeDashboardOf(nodes, { features: [featureWith("overview")] }, (l) => l);

  test("the home entry leads the first loose group, whatever its place in the menu", () => {
    const groups = sidebarGroupsOf(nodes, (l) => l, "", home);
    expect(groups.map((g) => g.entries.map((e) => e.label))).toEqual([["start", "tickets"]]);
    expect(startEntryOf(nodes, (l) => l, home)?.label).toBe("start");
  });

  test("without a home dashboard the first menu entry starts", () => {
    expect(startEntryOf(nodes, (l) => l, undefined)?.label).toBe("tickets");
    expect(startEntryOf([], (l) => l, undefined)).toBeUndefined();
  });

  test("the search filters the home entry like any other", () => {
    const groups = sidebarGroupsOf(nodes, (l) => l, "tick", home);
    expect(groups.map((g) => g.entries.map((e) => e.label))).toEqual([["tickets"]]);
  });
});
