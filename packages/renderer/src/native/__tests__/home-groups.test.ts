import { describe, expect, test } from "bun:test";
import type { FeatureSchema } from "../../app/feature-schema.ts";
import type { NavNode } from "../../headless/index.ts";
import { homeDashboardOf, sidebarGroupsOf, startEntryOf } from "../home-groups.ts";

const same = (label: string) => label;
const node = (id: string, screen: string): NavNode => ({
  qualifiedName: `ops:nav:${id}`,
  label: id,
  screen: `ops:screen:${screen}`,
  order: 0,
  children: [],
});
const tickets = node("tickets", "tickets");

/** A menu of tickets and a flagged start entry that opens `homeScreen`. */
function menuWithHome(homeScreen: "overview" | "tickets") {
  const feature: FeatureSchema = {
    featureName: "ops",
    entities: {},
    screens: [
      { id: "overview", type: "dashboard", panels: [] },
      { id: "tickets", type: "projectionList", query: "ops:query:tickets", columns: ["title"] },
    ],
    navs: [
      { id: "tickets", label: "Tickets", screen: "tickets", order: 1 },
      { id: "start", label: "Start", screen: homeScreen, home: true, order: 2 },
    ],
  };
  const nodes = [tickets, { ...node("start", homeScreen), home: true }];
  return { nodes, app: { features: [feature] } };
}

describe("homeDashboardOf", () => {
  test("picks the flagged entry when its screen is a dashboard", () => {
    const { nodes, app } = menuWithHome("overview");
    const home = homeDashboardOf(nodes, app, same);
    expect(home?.entry.qualifiedName).toBe("ops:nav:start");
    expect(home?.screen.id).toBe("overview");
  });

  test("a flagged list and an entry the user cannot see keep the menu as start page", () => {
    const list = menuWithHome("tickets");
    expect(homeDashboardOf(list.nodes, list.app, same)).toBeUndefined();
    expect(homeDashboardOf([tickets], menuWithHome("overview").app, same)).toBeUndefined();
  });
});

describe("sidebarGroupsOf", () => {
  const { nodes, app } = menuWithHome("overview");
  const home = homeDashboardOf(nodes, app, same);

  test.each([
    ["the home entry leads the first loose group", "", ["start", "tickets"]],
    ["the search filters the home entry like any other", "tick", ["tickets"]],
  ])("%s", (_name, search, labels) => {
    const groups = sidebarGroupsOf(nodes, same, search, home);
    expect(groups.map((group) => group.entries.map((entry) => entry.label))).toEqual([labels]);
  });

  test("the start entry is the home entry, without one the first of the menu", () => {
    expect(startEntryOf(nodes, same, home)?.label).toBe("start");
    expect(startEntryOf(nodes, same, undefined)?.label).toBe("tickets");
    expect(startEntryOf([], same, undefined)).toBeUndefined();
  });
});
