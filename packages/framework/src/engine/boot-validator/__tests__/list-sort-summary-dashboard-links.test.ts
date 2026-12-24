import { describe, expect, test } from "bun:test";
import * as z from "zod";
import { booting, ruleIdsOf, stubQuery } from "../../__tests__/boot-fixtures.ts";
import { customScreen, type Loose, registerQueries, screenFrom } from "./_screen-fixtures.ts";

const query = "shop:query:order:now";
const dashboard = (panel: Loose) =>
  booting("shop", (r) => {
    const schema = z.object({ namedFilter: z.string().optional() });
    r.queryHandler(stubQuery("order:now", { schema }));
    registerQueries(r, "help:blocks");
    r.screen(customScreen("help"));
    r.screen({
      id: "orders",
      type: "projectionList",
      query,
      columns: ["number"],
      namedFilters: [{ id: "open", label: "shop:filter:open" }],
    });
    r.screen(screenFrom({ id: "overview", type: "dashboard", panels: [panel] }));
  });

const stat = { kind: "stat", id: "open", label: "shop:today:open", query, valueField: "total" };
const list = { kind: "list", id: "now", label: "shop:today:now", query, columns: ["number"] };
const group = {
  kind: "stat-group",
  id: "inbox",
  label: "shop:inbox",
  layout: "strip",
  stats: [stat],
};
const label = "shop:today:all";

describe.each<[string, (link: Loose) => () => void]>([
  ["footerLink of a list", (link) => dashboard({ ...list, footerLink: { label, ...link } })],
  ["link of a stat-group", (link) => dashboard({ ...group, link: { label, ...link } })],
])("dashboard %s", (_name, linking) => {
  test("a list screen with its named filter and string params boots", () => {
    const link = { screen: "orders", namedFilter: "open", params: { a: "b" } };
    expect(ruleIdsOf(linking(link))).toEqual([]);
  });

  test.each<[string, string, Loose]>([
    ["an unknown screen", "dashboard/panel-link-target", { screen: "nowhere" }],
    [
      "a namedFilter on a screen that is no list",
      "dashboard/panel-link-target",
      { screen: "help", namedFilter: "open" },
    ],
    [
      "a namedFilter the list does not declare",
      "dashboard/panel-link-target",
      { screen: "orders", namedFilter: "nope" },
    ],
    [
      "a param that is no string",
      "dashboard/stat-navigate-params-invalid",
      { screen: "orders", params: { a: 1 } },
    ],
  ])("%s is %s", (_case, rule, link) => {
    expect(ruleIdsOf(linking(link))).toContain(rule);
  });
});

describe("dashboard stat navigate and text panel", () => {
  const navigate = (target: Loose) => dashboard({ ...stat, navigate: target });
  const params = (value: Loose) => navigate({ screen: "orders", params: value });
  const text = (rest: Loose) => dashboard({ kind: "text", id: "tips", ...rest });

  test.each<[string, () => void]>([
    ["a stat to a custom screen", navigate({ screen: "help" })],
    ["a stat with string params", params({ tab: "failed" })],
    ["a text panel with only a query", text({ query: "shop:query:help:blocks" })],
  ])("accept %s", (_name, boot) => {
    expect(ruleIdsOf(boot)).toEqual([]);
  });

  test.each<[string, string, () => void]>([
    [
      "a namedFilter on a custom screen",
      "dashboard/stat-navigate-custom-with-filter",
      navigate({ screen: "help", namedFilter: "open" }),
    ],
    ["a param that is no string", "dashboard/stat-navigate-params-invalid", params({ tab: 3 })],
    ["a param with an empty key", "dashboard/stat-navigate-params-invalid", params({ "": "x" })],
    [
      "an empty query",
      "dashboard/panel-query-empty",
      text({ query: "", blocks: [{ kind: "heading", text: "x" }] }),
    ],
    ["an unregistered query", "query/not-registered", text({ query: "shop:query:ghost" })],
    ["neither blocks nor query", "dashboard/text-panel-empty", text({ blocks: [] })],
  ])("reject %s: %s", (_name, rule, boot) => {
    expect(ruleIdsOf(boot)).toContain(rule);
  });

  test("the message for an empty text panel names both ways out", () => {
    expect(text({ blocks: [] })).toThrow("has no blocks and no query");
  });
});
