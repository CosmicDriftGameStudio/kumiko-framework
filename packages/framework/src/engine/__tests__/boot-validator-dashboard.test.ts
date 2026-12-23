import { describe, expect, test } from "bun:test";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import * as z from "zod";
import { requiredKeysFromScreen } from "../../i18n/required-surface-keys.ts";
import { validateBoot } from "../boot-validator.ts";
import { defineFeature } from "../define-feature.ts";
import type { FeatureDefinition } from "../types/index.ts";
import type {
  DashboardScreenDefinition,
  DashboardScreenPanel,
  DashboardTextPanel,
  DashboardValueFormat,
} from "../types/screen.ts";
import { stubQuery, stubWrite } from "./boot-fixtures.ts";
import { dashboardFeature, STAT_PANEL } from "./dashboard-feature-fixture.ts";

type Panel = DashboardScreenDefinition["panels"][number];
type Extra = Record<string, unknown>;

const LABEL = "demo:dashboard:panel:latest";
const LATEST = "demo:query:incident:latest";
const GROUP_LABEL = "demo:dashboard:group:net-worth";
const COUNT_GATE = { query: "demo:query:incident:open-count", field: "count", eq: 0 };
const GHOST_GATE = { ...COUNT_GATE, query: "demo:query:ghost" };
const ITEMS_GATE = { query: "catalog:query:items:status", field: "enabled", eq: true } as const;
const CUSTOM_COMPONENT = { react: { __component: "demo-custom" } };

// One cast for all panels, because many cases feed the validator deliberately invalid shapes.
const panelOf = (fields: object): Panel => fields as Panel;

// The raw validator demands translations for the passing cases.
function translate(r: FeatureRegistrar, ...keys: string[]): void {
  r.translations({ keys: Object.fromEntries(keys.map((key) => [key, { de: key, en: key }])) });
}

const list = (extra: Extra = {}) =>
  panelOf({ kind: "list", id: "latest", label: LABEL, query: LATEST, columns: ["name"], ...extra });

const statGroup = (extra: Extra = {}) =>
  panelOf({
    kind: "stat-group",
    id: "net-worth",
    label: GROUP_LABEL,
    stats: [STAT_PANEL],
    ...extra,
  });

const chart = (kind: string, extra: Extra = {}) =>
  panelOf({
    kind: "chart",
    id: "c",
    label: LABEL,
    chart: kind,
    query: LATEST,
    ...extra,
  });

const custom = (extra: Extra = {}) =>
  panelOf({ kind: "custom", id: "custom-panel", component: CUSTOM_COMPONENT, ...extra });

const feedLike = (kind: "feed" | "progress-list", extra: Extra = {}) =>
  panelOf({ kind, id: kind, label: LABEL, query: LATEST, ...extra });

const board = (...panels: Panel[]) => dashboardFeature(panels);

const regionFilter = (extra: Extra = {}) => ({
  id: "region",
  label: "demo:dashboard:filter:region",
  kind: "select" as const,
  ...extra,
});

const EU_OPTION = { value: "eu", label: "demo:dashboard:filter:region" };

const filtered = (extra: Extra = {}) => dashboardFeature([STAT_PANEL], regionFilter(extra));

const boardWith = (screenProps: Parameters<typeof dashboardFeature>[2]) =>
  dashboardFeature([STAT_PANEL], undefined, screenProps);

const csv = (...entries: Extra[]) =>
  boardWith({
    headerActions: entries.map((entry) => ({
      kind: "exportCsv" as const,
      id: "export",
      label: LABEL,
      query: "demo:query:incident:open-count",
      ...entry,
    })),
  });

const nav = (...entries: Extra[]) =>
  boardWith({
    headerNavigation: entries.map((entry) => ({
      kind: "navigate" as const,
      id: "go",
      label: LABEL,
      screen: "overview",
      ...entry,
    })),
  });

const gatedNav = (disabled: typeof COUNT_GATE, screen = "overview") =>
  nav({ screen, disabled, disabledReason: LABEL });

function typedStatusQuery(r: FeatureRegistrar): void {
  const outputSchema = z.object({ enabled: z.boolean() });
  r.queryHandler(stubQuery("items:status", { result: { enabled: true }, outputSchema }));
}

const statusGate = (field: string) => ({
  visibleWhen: { query: "catalog:query:items:status", field, eq: true },
});

const typedNavCatalog = defineFeature("catalog", typedStatusQuery);

function projectionScreen(r: FeatureRegistrar, id: string, query: string, extra: Extra = {}) {
  r.screen({ id, type: "projectionList", query, columns: ["name"], ...extra });
}

type BootCase = [string, FeatureDefinition[]];
type RejectCase = [string, FeatureDefinition[], RegExp];

const bootsCleanly = (_name: string, features: FeatureDefinition[]) => {
  expect(() => validateBoot(features)).not.toThrow();
};
const failsBoot = (_name: string, features: FeatureDefinition[], message: RegExp) => {
  expect(() => validateBoot(features)).toThrow(message);
};

describe("requiredKeysFromScreen", () => {
  type Screen = Omit<DashboardScreenDefinition, "id" | "type">;
  const latestList = list({ columns: [{ field: "name", label: "demo:dashboard:col:name" }] });

  test.each<[string, Screen, string[], string[]]>([
    [
      "panel and column labels",
      { panels: [STAT_PANEL, latestList] },
      [
        "screen:overview.title",
        "demo:dashboard:panel:open-incidents",
        LABEL,
        "demo:dashboard:col:name",
      ],
      [],
    ],
    [
      "headerNavigation label and disabledReason, and row action disabledReason",
      {
        panels: [STAT_PANEL],
        headerNavigation: [
          {
            kind: "navigate",
            id: "go",
            label: "demo:dashboard:nav:go",
            screen: "other",
            disabled: true,
            disabledReason: "demo:dashboard:nav:go-reason",
          },
        ],
        actions: [
          {
            kind: "clientAction",
            id: "copy",
            label: "demo:dashboard:action:copy",
            action: "demo:copy",
            disabled: true,
            disabledReason: { key: "demo:dashboard:action:copy-reason", params: {} },
          },
        ],
      },
      [
        "demo:dashboard:nav:go",
        "demo:dashboard:nav:go-reason",
        "demo:dashboard:action:copy-reason",
      ],
      [],
    ],
    [
      "stat-group child and filter labels, but not custom panel keys",
      {
        filter: regionFilter({ options: [{ value: "eu", label: "demo:dashboard:col:name" }] }),
        panels: [statGroup(), custom()],
      },
      [
        GROUP_LABEL,
        "demo:dashboard:panel:open-incidents",
        "demo:dashboard:filter:region",
        "demo:dashboard:col:name",
      ],
      ["custom-panel"],
    ],
    [
      "a set panel label of a screen panel",
      { panels: [{ kind: "screen", id: "items", screen: "catalog:screen:items", label: LABEL }] },
      [LABEL],
      [],
    ],
    [
      "timeRange, scope and chart keys",
      {
        timeRange: {
          id: "range",
          options: [
            { value: "7d", label: "demo:dashboard:range:7d" },
            { value: "30d", label: "demo:dashboard:range:30d" },
          ],
          default: "7d",
        },
        scope: { badge: "demo:dashboard:scope:badge", notice: "demo:dashboard:scope:notice" },
        panels: [
          chart("stacked-bars", {
            subtitle: "demo:dashboard:chart:subtitle",
            emptyLabel: "demo:dashboard:chart:empty",
            emptyHint: "demo:dashboard:chart:empty-hint",
          }),
        ],
      },
      [
        "demo:dashboard:range:7d",
        "demo:dashboard:range:30d",
        "demo:dashboard:scope:badge",
        "demo:dashboard:scope:notice",
        "demo:dashboard:chart:subtitle",
        "demo:dashboard:chart:empty",
        "demo:dashboard:chart:empty-hint",
      ],
      [],
    ],
    [
      "the stat-group subtitle and range labels",
      {
        panels: [
          statGroup({ subtitle: "demo:dashboard:group:net-worth-sub" }),
          chart("stacked-area", {
            ranges: {
              options: [
                { value: "1y", label: "demo:dashboard:range:1y", months: 12 },
                { value: "max", label: "demo:dashboard:range:max" },
              ],
              default: "1y",
            },
          }),
        ],
      },
      ["demo:dashboard:group:net-worth-sub", "demo:dashboard:range:1y", "demo:dashboard:range:max"],
      [],
    ],
    [
      "text and list entries, but not code",
      {
        panels: [
          {
            kind: "text",
            id: "help",
            label: "demo:help:title",
            blocks: [
              { kind: "heading", text: "demo:help:heading" },
              { kind: "list", items: ["demo:help:item-1", "demo:help:item-2"] },
              { kind: "code", code: "demo:not-a-key" },
            ],
          },
        ],
      },
      ["demo:help:title", "demo:help:heading", "demo:help:item-1", "demo:help:item-2"],
      ["demo:not-a-key"],
    ],
  ])("collects %s", (_name, screen, present, absent) => {
    const keys = [
      ...requiredKeysFromScreen("demo", { id: "overview", type: "dashboard", ...screen }),
    ];
    expect(keys).toEqual(expect.arrayContaining(present));
    expect(keys.filter((key) => absent.includes(key))).toEqual([]);
  });
});

describe("validateBoot — dashboard screens", () => {
  test.each<BootCase>([
    [
      "a valid stat + list panel set",
      [board(STAT_PANEL, list({ columns: [{ field: "name", label: "demo:dashboard:col:name" }] }))],
    ],
    ["span half on a list", [board(list({ span: "half" }))]],
    ["span full on a list", [board(list({ span: "full" }))]],
    ["span two-thirds on a list", [board(list({ span: "two-thirds" }))]],
    ["span half on a stat-group", [board(statGroup({ span: "half" }))]],
    ["span third on a stat-group", [board(statGroup({ span: "third" }))]],
    [
      "a stat-group, feed, progress-list and custom panel",
      [
        dashboardFeature(
          [statGroup(), feedLike("feed"), feedLike("progress-list"), custom()],
          regionFilter({ options: [EU_OPTION] }),
        ),
      ],
    ],
    [
      "a custom panel visibleWhen on a registered query",
      [board(custom({ visibleWhen: COUNT_GATE }))],
    ],
    ["a headerNavigation disabled gate on a registered query", [gatedNav(COUNT_GATE)]],
    ["a CSV header action on a registered query", [csv({})]],
    ["headerActions with distinct ids", [csv({}, { id: "other" })]],
    ["a valid headerNavigation visibleWhen gate", [nav({ visibleWhen: COUNT_GATE })]],
    [
      "a headerNavigation visibleWhen field the query outputs",
      [nav(statusGate("enabled")), typedNavCatalog],
    ],
    ["headerNavigation entries with distinct ids", [nav({}, { id: "other" })]],
  ])("accepts %s", bootsCleanly);

  test.each<RejectCase>([
    ["an empty panels list", [board()], /empty panels list/],
    ["duplicate panel ids", [board(STAT_PANEL, STAT_PANEL)], /duplicate panel id/],
    [
      "span quarter on a list",
      [board(list({ span: "quarter" }))],
      /expected "half", "full", "third" or "two-thirds"/,
    ],
    [
      "span quarter on a stat-group",
      [board(statGroup({ span: "quarter" }))],
      /expected "half", "full", "third" or "two-thirds"/,
    ],
    [
      "an empty valueField",
      [board(panelOf({ ...STAT_PANEL, valueField: "" }))],
      /empty valueField/,
    ],
    ["a list panel without columns", [board(list({ columns: [] }))], /empty columns list/],
    ["a stat-group with empty stats", [board(statGroup({ stats: [] }))], /empty stats list/],
    ["a duplicate id inside a stat-group", [board(STAT_PANEL, statGroup())], /duplicate panel id/],
    [
      "a custom panel visibleWhen on an unregistered query",
      [board(custom({ id: "c", visibleWhen: GHOST_GATE }))],
      /custom-panel|panel "c" visibleWhen/,
    ],
    [
      "a headerNavigation disabled gate on an unregistered query",
      [gatedNav(GHOST_GATE)],
      /headerNavigation "go" disabled/,
    ],
    [
      "a gated headerNavigation to an unknown screen",
      [gatedNav(COUNT_GATE, "ghost-screen")],
      /headerNavigation "go"/,
    ],
    ["duplicate headerActions ids", [csv({}, {})], /headerActions "export" is declared twice/],
    [
      "a headerActions visibleWhen on an unregistered query",
      [csv({ visibleWhen: GHOST_GATE })],
      /headerActions "export" visibleWhen/,
    ],
    [
      "a headerActions disabled gate on an unregistered query",
      [csv({ disabled: GHOST_GATE })],
      /headerActions "export" disabled/,
    ],
    [
      "a CSV action on an unregistered query",
      [csv({ query: "demo:query:ghost" })],
      /headerActions "export"/,
    ],
    [
      "a headerNavigation visibleWhen on an unregistered query",
      [nav({ visibleWhen: GHOST_GATE })],
      /headerNavigation "go" visibleWhen/,
    ],
    [
      "a headerNavigation visibleWhen field the query does not output",
      [nav(statusGate("ghost")), typedNavCatalog],
      /headerNavigation "go" visibleWhen references field "ghost"/,
    ],
    [
      "an incomplete headerNavigation visibleWhen",
      [nav({ visibleWhen: { ...COUNT_GATE, field: "" } })],
      /headerNavigation "go" visibleWhen needs a non-empty query and field/,
    ],
    ["duplicate headerNavigation ids", [nav({}, {})], /headerNavigation "go" is declared twice/],
    [
      "a custom panel without a react/native component",
      [board(custom({ component: {} }))],
      /has no component/,
    ],
    ["a filter with neither options nor optionsQuery", [filtered()], /exactly one of/],
    [
      "a filter with both options and optionsQuery",
      [filtered({ options: [EU_OPTION], optionsQuery: "demo:query:folder:list" })],
      /exactly one of/,
    ],
    ["a filter with empty options", [filtered({ options: [] })], /filter.options is empty/],
    [
      "a filter with an empty optionsQuery",
      [filtered({ optionsQuery: "" })],
      /filter.optionsQuery is empty/,
    ],
  ])("rejects %s", failsBoot);
});

describe("validateBoot — dashboard screen panels", () => {
  const catalog = defineFeature("catalog", (r) => {
    r.queryHandler(stubQuery("items:list"));
    r.queryHandler(stubQuery("items:status", { result: { enabled: true } }));
    projectionScreen(r, "items", "catalog:query:items:list");
    r.screen({ id: "items-overview", type: "dashboard", panels: [STAT_PANEL] });
    translate(
      r,
      "screen:items.title",
      "screen:items-overview.title",
      "demo:dashboard:panel:open-incidents",
    );
  });

  const typedCatalog = defineFeature("catalog", (r) => {
    r.queryHandler(stubQuery("items:list"));
    typedStatusQuery(r);
    projectionScreen(r, "items", "catalog:query:items:list");
    translate(r, "screen:items.title");
  });

  const embed = (extra: Extra = {}) =>
    board(
      STAT_PANEL,
      panelOf({ kind: "screen", id: "items", screen: "catalog:screen:items", ...extra }),
    );

  const sameFeature = defineFeature("demo", (r) => {
    r.queryHandler(stubQuery("items:list"));
    projectionScreen(r, "items", "demo:query:items:list");
    r.screen({
      id: "overview",
      type: "dashboard",
      panels: [{ kind: "screen", id: "items", screen: "items" }],
    });
    translate(r, "screen:items.title", "screen:overview.title");
  });

  function forms(extra: Extra) {
    return defineFeature("forms", (r) => {
      r.writeHandler(stubWrite("restock", { schema: { _type: "stub" } as never }));
      r.screen({
        id: "restock",
        type: "actionForm",
        handler: "forms:write:restock",
        fields: { note: { type: "text" } } as never,
        layout: { sections: [{ fields: ["note"] }] },
        ...extra,
      } as never);
      r.queryHandler(stubQuery("done"));
      projectionScreen(r, "restock-done", "forms:query:done");
      translate(
        r,
        "screen:restock.title",
        "screen:restock-done.title",
        "forms:entity:__action-form__:field:note",
      );
    });
  }
  const formPanel = embed({ id: "restock", screen: "forms:screen:restock" });

  test.each<BootCase>([
    [
      "a cross-feature projectionList target with a registered visibleWhen query",
      [embed({ label: LABEL, visibleWhen: ITEMS_GATE }), catalog],
    ],
    ["a same-feature short id", [sameFeature]],
    [
      "a visibleWhen field present in the declared outputSchema",
      [embed({ label: LABEL, ...statusGate("enabled") }), typedCatalog],
    ],
    [
      "an actionForm target without redirect and with cancelTarget false",
      [formPanel, forms({ cancelTarget: false })],
    ],
  ])("accepts %s", bootsCleanly);

  test.each<RejectCase>([
    [
      "a target that resolves to no registered screen",
      [embed({ screen: "catalog:screen:ghost" }), catalog],
      /screen-panel "items" screen "catalog:screen:ghost" does not resolve/,
    ],
    [
      "a short id that only exists in another feature",
      [embed({ screen: "items" }), catalog],
      /checked "demo:screen:items"/,
    ],
    [
      "embedding a dashboard (no nesting)",
      [embed({ id: "nested", screen: "catalog:screen:items-overview" }), catalog],
      /of type "dashboard", which can't be embedded/,
    ],
    [
      "a visibleWhen query that is not registered",
      [embed({ visibleWhen: { ...ITEMS_GATE, query: "catalog:query:items:ghost" } }), catalog],
      /screen-panel "items" visibleWhen query "catalog:query:items:ghost" is not a registered query-handler/,
    ],
    [
      "a visibleWhen field missing from the declared outputSchema",
      [embed({ label: LABEL, ...statusGate("enable") }), typedCatalog],
      /screen-panel "items" visibleWhen references field "enable" which is not present in query "catalog:query:items:status"'s outputSchema/,
    ],
    [
      "a visibleWhen with an empty field",
      [embed(statusGate("")), catalog],
      /visibleWhen needs a non-empty query and field/,
    ],
    [
      "an actionForm target with a redirect",
      [formPanel, forms({ redirect: "restock-done" })],
      /embeds "forms:screen:restock", which sets redirect\/cancelTarget/,
    ],
    [
      "an actionForm target with a cancelTarget",
      [formPanel, forms({ cancelTarget: "restock-done" })],
      /which sets redirect\/cancelTarget/,
    ],
  ])("rejects %s", failsBoot);
});

describe("validateBoot — dashboard timeRange, scope and new panel fields", () => {
  const TIME_RANGE = {
    id: "range",
    options: [
      { value: "7d", label: "demo:dashboard:range:7d" },
      { value: "30d", label: "demo:dashboard:range:30d" },
    ],
    default: "7d",
  };
  const timeRange = (extra: Extra) => boardWith({ timeRange: { ...TIME_RANGE, ...extra } });
  const iconKey = "no-such-icon" as never;
  const stat = (extra: Extra) => panelOf({ ...STAT_PANEL, ...extra });
  const kpis = (child: Extra, group: Extra = {}) =>
    statGroup({ id: "kpis", label: undefined, stats: [{ ...STAT_PANEL, ...child }], ...group });
  const valueFormat = (format: Extra) => stat({ valueFormat: { kind: "currency", ...format } });
  const recent = (extra: Extra) => list({ id: "recent", columns: ["title"], ...extra });
  const percent = { kind: "percent", currency: "EUR" } as unknown as DashboardValueFormat;

  test.each<BootCase>([
    [
      "a valid timeRange and scope",
      [
        boardWith({
          timeRange: TIME_RANGE,
          scope: { badge: "demo:dashboard:scope:badge", notice: "demo:dashboard:scope:notice" },
        }),
      ],
    ],
    [
      "a label-less stat-group and every chart kind with their query refs",
      [
        board(
          kpis({ id: "a", sparklineField: "points", ignoreScreenFilter: true }),
          chart("timeseries", { id: "chart-timeseries" }),
          chart("stacked-bars", { id: "chart-stacked-bars" }),
          chart("segment-bars", { id: "chart-segment-bars" }),
          chart("stacked-area", { id: "chart-stacked-area" }),
        ),
      ],
    ],
    [
      "valueFormat on stat and chart panels and scrollable on stacked-area",
      [
        board(
          valueFormat({ currency: "EUR", fractionDigits: 0 }),
          chart("stacked-area", {
            valueFormat: { kind: "currency", currency: "EUR" },
            scrollable: true,
          }),
        ),
      ],
    ],
    ["a known iconKey on a stat", [board(stat({ iconKey: "dashboard" }))]],
    ["a known iconKey on a list", [board(recent({ iconKey: "mail" }))]],
    ["a known iconKey on a stat-group", [board(kpis({}, { iconKey: "calendar" }))]],
  ])("accepts %s", bootsCleanly);

  test.each<RejectCase>([
    ["a timeRange without options", [timeRange({ options: [] })], /timeRange\.options is empty/],
    [
      "a timeRange default that is not among the options",
      [timeRange({ default: "90d" })],
      /default "90d" is not among the options/,
    ],
    [
      "duplicate timeRange option values",
      [
        timeRange({
          options: [
            { value: "7d", label: "demo:dashboard:range:7d" },
            { value: "7d", label: "demo:dashboard:range:30d" },
          ],
        }),
      ],
      /duplicate value "7d"/,
    ],
    [
      "a timeRange id that collides with the filter id",
      [
        dashboardFeature([STAT_PANEL], regionFilter({ id: "range", options: [EU_OPTION] }), {
          timeRange: TIME_RANGE,
        }),
      ],
      /collides with the filter id/,
    ],
    ["a lowercase currency", [board(valueFormat({ currency: "eur" }))], /valueFormat/],
    ["a too long currency", [board(valueFormat({ currency: "EURO" }))], /valueFormat/],
    [
      "negative fractionDigits",
      [board(valueFormat({ currency: "EUR", fractionDigits: -1 }))],
      /valueFormat/,
    ],
    [
      "non-integer fractionDigits",
      [board(valueFormat({ currency: "EUR", fractionDigits: 1.5 }))],
      /valueFormat/,
    ],
    [
      "too many fractionDigits",
      [board(valueFormat({ currency: "EUR", fractionDigits: 5 }))],
      /valueFormat/,
    ],
    [
      "a valueFormat whose kind is not currency",
      [board(stat({ valueFormat: percent }))],
      /valueFormat\.kind "percent" must be "currency"/,
    ],
    [
      "an invalid valueFormat on a stat-group child",
      [board(kpis({ valueFormat: { kind: "currency", currency: "€" } }))],
      /valueFormat\.currency/,
    ],
    ["an unknown iconKey on a stat", [board(stat({ iconKey }))], /iconKey "no-such-icon"/],
    [
      "an unknown iconKey on a stat-group child",
      [board(kpis({ iconKey }))],
      /iconKey "no-such-icon"/,
    ],
    [
      "an unknown iconKey on a list",
      [board(recent({ iconKey }))],
      /list "recent" has iconKey "no-such-icon"/,
    ],
    [
      "an unknown iconKey on a stat-group",
      [board(kpis({}, { iconKey }))],
      /stat-group "kpis" has iconKey "no-such-icon"/,
    ],
    [
      "scrollable on timeseries",
      [board(chart("timeseries", { scrollable: true }))],
      /only "stacked-area" supports it/,
    ],
    [
      "scrollable on stacked-bars",
      [board(chart("stacked-bars", { scrollable: true }))],
      /only "stacked-area" supports it/,
    ],
    [
      "scrollable on segment-bars",
      [board(chart("segment-bars", { scrollable: true }))],
      /only "stacked-area" supports it/,
    ],
    [
      "a chart panel with an unregistered query",
      [board(chart("stacked-bars", { id: "ghost", query: "demo:query:incident:ghost" }))],
      /ghost/,
    ],
  ])("rejects %s", failsBoot);
});

describe("validateBoot — dashboard panel gates, stat-group subtitle and stacked-area extras", () => {
  const GATE = { query: "demo:query:portfolio:state", field: "state", eq: "filled" } as const;
  const SUBTITLE = "demo:dashboard:group:net-worth-sub";
  const RANGES = {
    options: [
      { value: "1y", label: "demo:dashboard:range:1y", months: 12 },
      { value: "max", label: "demo:dashboard:range:max" },
    ],
    default: "1y",
  };
  const DAY_RANGES = {
    default: "7d",
    options: [
      { value: "24h", label: "demo:dashboard:range:1y", days: 1 },
      { value: "7d", label: "demo:dashboard:range:max", days: 7 },
      { value: "all", label: "demo:dashboard:range:max" },
    ],
  };

  function gated(...panels: Panel[]) {
    return defineFeature("demo", (r) => {
      r.queryHandler(stubQuery("incident:open-count", { result: { count: 3 } }));
      r.queryHandler(stubQuery("incident:latest", { result: { rows: [] } }));
      const outputSchema = z.object({ state: z.string() });
      r.queryHandler(stubQuery("portfolio:state", { result: { state: "filled" }, outputSchema }));
      r.screen({ id: "overview", type: "dashboard", panels });
      translate(
        r,
        "screen:overview.title",
        "demo:dashboard:panel:open-incidents",
        LABEL,
        GROUP_LABEL,
        SUBTITLE,
        "demo:dashboard:range:1y",
        "demo:dashboard:range:max",
        "demo:dashboard:marker:payoff",
        "demo:dashboard:unit:ms",
      );
    });
  }

  const area = (extra: Extra = {}) => chart("stacked-area", { id: "plan", ...extra });
  const bars = (extra: Extra) => area({ chart: "stacked-bars", ...extra });
  const line = (extra: Extra) => area({ chart: "timeseries", ...extra });
  const gatedGroup = (extra: Extra) => statGroup({ id: "kpis", label: undefined, ...extra });
  const oneOption = (option: Extra) => ({
    ranges: {
      default: "x",
      options: [{ value: "x", label: "demo:dashboard:range:1y", ...option }],
    },
  });
  const yearOption = (months: number) => ({
    ...RANGES,
    options: [{ value: "1y", label: "demo:dashboard:range:1y", months }],
  });

  test.each<BootCase>([
    [
      "visibleWhen on stat, stat-group, feed, progress-list, chart and list panels",
      [
        gated(
          panelOf({ ...STAT_PANEL, visibleWhen: GATE }),
          statGroup({
            subtitle: SUBTITLE,
            visibleWhen: GATE,
            stats: [{ ...STAT_PANEL, id: "child" }],
          }),
          feedLike("feed", { visibleWhen: GATE }),
          feedLike("progress-list", { visibleWhen: GATE }),
          area({ visibleWhen: GATE }),
          list({ id: "list", columns: [{ field: "name", label: LABEL }], visibleWhen: GATE }),
        ),
      ],
    ],
    [
      "markerKinds, legendTotals, ranges and seriesColors on stacked-area",
      [
        gated(
          area({
            seriesColors: { remaining: "var(--color-debt)" },
            markerKinds: { payoff: { tone: "positive" }, extra: { color: "var(--color-extra)" } },
            legendTotals: false,
            ranges: RANGES,
          }),
        ),
      ],
    ],
    ["ranges on stacked-bars", [gated(bars({ ranges: RANGES }))]],
    ["day ranges on timeseries", [gated(line({ ranges: DAY_RANGES }))]],
    ["brush on stacked-area", [gated(area({ brush: true }))]],
    ["unit on timeseries", [gated(line({ unit: "demo:dashboard:unit:ms" }))]],
    ["markerLabels on stacked-area", [gated(area({ markerLabels: true }))]],
    [
      "dateFormat, initialWindow, markerLegend and a marker kind label on stacked-area",
      [
        gated(
          area({
            dateFormat: "day",
            initialWindow: "from-today",
            brush: true,
            markerLegend: "legend",
            markerKinds: { payoff: { tone: "positive", label: "demo:dashboard:marker:payoff" } },
          }),
        ),
      ],
    ],
    [
      "initialWindow from-today with ranges",
      [gated(area({ initialWindow: "from-today", ranges: RANGES }))],
    ],
  ])("accepts %s", bootsCleanly);

  test.each([
    ["markerKinds", { markerKinds: { payoff: { tone: "positive" } } }],
    ["legendTotals", { legendTotals: false }],
    ["brush", { brush: true }],
    ["dateFormat", { dateFormat: "month" }],
    ["initialWindow", { initialWindow: "from-today" }],
    ["markerLegend", { markerLegend: "legend" }],
    ["markerLabels", { markerLabels: true }],
  ])("rejects %s on a chart kind other than stacked-area", (prop, extra) => {
    expect(() => validateBoot([gated(bars(extra))])).toThrow(
      new RegExp(`sets ${prop} on chart "stacked-bars"`),
    );
  });

  test.each<[string, Panel, RegExp]>([
    [
      "a panel gate whose query is not registered",
      panelOf({ ...STAT_PANEL, visibleWhen: { ...GATE, query: "demo:query:portfolio:ghost" } }),
      /panel "open-incidents" visibleWhen query "demo:query:portfolio:ghost" is not a registered query-handler/,
    ],
    [
      "a panel gate field missing from the outputSchema",
      feedLike("feed", { visibleWhen: { ...GATE, field: "status" } }),
      /panel "feed" visibleWhen references field "status" which is not present/,
    ],
    [
      "a panel gate with an empty field",
      gatedGroup({ visibleWhen: { ...GATE, field: "" } }),
      /visibleWhen needs a non-empty query and field/,
    ],
    [
      "visibleWhen on a stat-group child",
      gatedGroup({ stats: [{ ...STAT_PANEL, visibleWhen: GATE }] }),
      /child "open-incidents" sets visibleWhen/,
    ],
    [
      "a stat-group subtitle without label",
      gatedGroup({ subtitle: SUBTITLE }),
      /sets subtitle without label/,
    ],
    [
      "ranges on segment-bars",
      area({ chart: "segment-bars", ranges: RANGES }),
      /sets ranges on chart "segment-bars"/,
    ],
    [
      "empty range options",
      area({ ranges: { ...RANGES, options: [] } }),
      /ranges\.options is empty/,
    ],
    [
      "an unknown range default",
      area({ ranges: { ...RANGES, default: "5y" } }),
      /ranges\.default "5y" is not among the options/,
    ],
    [
      "a duplicate range value",
      area({ ranges: { ...RANGES, options: [RANGES.options[0], RANGES.options[0]] } }),
      /ranges\.options has duplicate value "1y"/,
    ],
    [
      "fractional months",
      area({ ranges: yearOption(1.5) }),
      /option "1y" months "1.5" must be a positive integer/,
    ],
    [
      "zero months",
      area({ ranges: yearOption(0) }),
      /option "1y" months "0" must be a positive integer/,
    ],
    [
      "brush beside ranges on timeseries",
      line({ ranges: DAY_RANGES, brush: true }),
      /sets brush on chart "timeseries"/,
    ],
    [
      "initialWindow beside ranges on timeseries",
      line({ ranges: DAY_RANGES, initialWindow: "from-today" }),
      /sets initialWindow on chart "timeseries"/,
    ],
    [
      "months and days together",
      line(oneOption({ months: 1, days: 1 })),
      /option "x" sets both months and days/,
    ],
    [
      "months on timeseries",
      line(oneOption({ months: 1 })),
      /option "x" sets months on a timeseries chart/,
    ],
    [
      "days on stacked-area",
      area(oneOption({ days: 7 })),
      /option "x" sets days on a stacked-area chart/,
    ],
    [
      "fractional days",
      line(oneOption({ days: 1.5 })),
      /option "x" days "1.5" must be a positive integer/,
    ],
    ["a non-boolean brush", area({ brush: "yes" }), /non-boolean brush/],
    [
      "unit on stacked-bars",
      bars({ unit: "demo:dashboard:unit:ms" }),
      /sets unit on chart "stacked-bars"/,
    ],
    ["a non-boolean markerLabels", area({ markerLabels: "yes" }), /non-boolean markerLabels/],
    [
      "initialWindow from-today without ranges or brush",
      area({ initialWindow: "from-today" }),
      /"from-today" needs ranges or brush/,
    ],
    [
      "an invalid dateFormat",
      area({ dateFormat: "year" }),
      /dateFormat "year" must be one of day, month/,
    ],
    [
      "an invalid initialWindow",
      area({ initialWindow: "today" }),
      /initialWindow "today" must be one of default-range, from-today/,
    ],
    [
      "an invalid markerLegend",
      area({ markerLegend: "table" }),
      /markerLegend "table" must be one of list, legend/,
    ],
    [
      "an empty marker kind label",
      area({ markerKinds: { payoff: { tone: "positive", label: " " } } }),
      /markerKinds\["payoff"\]\.label must be a non-empty i18n key/,
    ],
    [
      "a marker kind without tone and color",
      area({ markerKinds: { payoff: {} } }),
      /markerKinds\["payoff"\] needs a tone or a color/,
    ],
    [
      "an empty seriesColors entry",
      area({ seriesColors: { remaining: " " } }),
      /seriesColors\["remaining"\] must be a non-empty CSS color/,
    ],
  ])("rejects %s", (_name, panel, message) => {
    expect(() => validateBoot([gated(panel)])).toThrow(message);
  });
});

describe("validateBoot — dashboard screen-panel fallback and text panels", () => {
  const fallbackCatalog = defineFeature("catalog", (r) => {
    r.queryHandler(stubQuery("items:list"));
    r.queryHandler(stubQuery("items:status", { result: { enabled: true } }));
    projectionScreen(r, "items", "catalog:query:items:list");
    projectionScreen(r, "items-hint", "catalog:query:items:list");
    r.screen({ id: "items-board", type: "dashboard", panels: [STAT_PANEL] });
    projectionScreen(r, "items-gated", "catalog:query:items:list", { visibleWhen: ITEMS_GATE });
    translate(
      r,
      "screen:items.title",
      "screen:items-hint.title",
      "screen:items-gated.title",
      "screen:items-board.title",
      "demo:dashboard:panel:open-incidents",
    );
  });

  const panelWith = (extra: Partial<DashboardScreenPanel>) =>
    board(STAT_PANEL, {
      kind: "screen",
      id: "items",
      screen: "catalog:screen:items",
      ...extra,
    });
  const gatedFallback = (fallback: string) => panelWith({ visibleWhen: ITEMS_GATE, fallback });

  const TEXT: DashboardTextPanel = {
    kind: "text",
    id: "help",
    label: LABEL,
    blocks: [
      { kind: "heading", text: "demo:dashboard:panel:open-incidents" },
      { kind: "code", code: "curl -H 'x: y' https://example.test" },
    ],
  };

  const gatedText = defineFeature("demo", (r) => {
    r.queryHandler(stubQuery("incident:open-count", { result: { count: 3 } }));
    r.screen({
      id: "overview",
      type: "dashboard",
      panels: [{ ...TEXT, visibleWhen: { ...COUNT_GATE, eq: 3 } }],
    });
    translate(r, "screen:overview.title", LABEL, "demo:dashboard:panel:open-incidents");
  });

  test.each<BootCase>([
    ["a fallback with visibleWhen", [gatedFallback("catalog:screen:items-hint"), fallbackCatalog]],
    ["a text panel with a registered visibleWhen query", [gatedText]],
  ])("accepts %s", bootsCleanly);

  test.each<RejectCase>([
    [
      "a fallback without visibleWhen",
      [panelWith({ fallback: "catalog:screen:items-hint" }), fallbackCatalog],
      /screen-panel "items" declares fallback without visibleWhen/,
    ],
    [
      "a fallback that resolves to no registered screen",
      [gatedFallback("catalog:screen:ghost"), fallbackCatalog],
      /screen-panel "items" fallback "catalog:screen:ghost" does not resolve/,
    ],
    [
      "a fallback with its own visibleWhen",
      [gatedFallback("catalog:screen:items-gated"), fallbackCatalog],
      /fallback "catalog:screen:items-gated" has its own visibleWhen/,
    ],
    [
      "a fallback that cannot be embedded",
      [gatedFallback("catalog:screen:items-board"), fallbackCatalog],
      /embeds "catalog:screen:items-board" of type "dashboard", which can't be embedded/,
    ],
    [
      "a text panel with empty blocks",
      [board(STAT_PANEL, { ...TEXT, blocks: [] })],
      /text-panel "help" has no blocks and no query/,
    ],
    [
      "a list block without items",
      [board(STAT_PANEL, { ...TEXT, blocks: [{ kind: "list", items: [] }] })],
      /list block without items/,
    ],
    [
      "a duplicate panel id between a text and a stat panel",
      [board(STAT_PANEL, { ...TEXT, id: STAT_PANEL.id })],
      /duplicate panel id/,
    ],
  ])("rejects %s", failsBoot);
});
