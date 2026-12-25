import { describe, expect, test } from "bun:test";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import * as z from "zod";
import { requiredKeysFromScreen } from "../../i18n/required-surface-keys.ts";
import { validateBoot } from "../boot-validator.ts";
import { defineFeature } from "../define-feature.ts";
import type { FeatureDefinition } from "../types/index.ts";
import type { DashboardScreenDefinition, DashboardTextPanel } from "../types/screen.ts";
import {
  projectionDetail,
  projectionList,
  stubQuery,
  stubWrite,
  translate,
} from "./boot-fixtures.ts";
import {
  chart,
  dashboardFeature,
  type Extra,
  LATEST,
  list,
  type Panel,
  panelOf,
  STAT_PANEL,
  statGroup,
  text,
} from "./dashboard-feature-fixture.ts";

const LABEL = LATEST.label;
const COUNT_GATE = { query: "demo:query:incident:open-count", field: "count", eq: 0 };
const GHOST_GATE = { ...COUNT_GATE, query: "demo:query:ghost" };
const ITEMS_GATE = { query: "catalog:query:items:status", field: "enabled", eq: true } as const;
const EU_OPTION = { value: "eu", label: text("filter:region") };
const TIME_RANGE = {
  id: "range",
  options: [
    { value: "7d", label: text("range:7d") },
    { value: "30d", label: text("range:30d") },
  ],
  default: "7d",
};
const SCOPE = { badge: text("scope:badge"), notice: text("scope:notice") };
const SEND = {
  kind: "writeHandler",
  id: "send",
  label: text("action:send"),
  handler: "demo:write:recheck",
} as const;

const custom = (extra: Extra = {}) =>
  panelOf({
    kind: "custom",
    id: "custom-panel",
    component: { react: { __component: "x" } },
    ...extra,
  });
const board = (...panels: Panel[]) => dashboardFeature(panels);
// One cast for all screens, because many cases feed the validator deliberately invalid shapes.
const boardWith = (screen: object) =>
  dashboardFeature([STAT_PANEL], screen as Partial<DashboardScreenDefinition>);
const regionFilter = (extra: Extra = {}) => ({
  id: "region",
  label: text("filter:region"),
  kind: "select" as const,
  ...extra,
});
const filtered = (extra: Extra = {}) => boardWith({ filter: regionFilter(extra) });
const csv = (...entries: Extra[]) =>
  boardWith({
    headerActions: entries.map((entry) => ({
      kind: "exportCsv",
      id: "export",
      label: LABEL,
      query: COUNT_GATE.query,
      ...entry,
    })),
  });
const nav = (...entries: Extra[]) =>
  boardWith({
    headerNavigation: entries.map((entry) => ({
      kind: "navigate",
      id: "go",
      label: LABEL,
      screen: "overview",
      ...entry,
    })),
  });
const gatedNav = (disabled: object, screen = "overview") =>
  nav({ screen, disabled, disabledReason: LABEL });
const timeRange = (extra: Extra) => boardWith({ timeRange: { ...TIME_RANGE, ...extra } });
const recorded = (record: Extra, extra: Extra = {}) =>
  boardWith({ record: { param: "id", ...record }, ...extra });
const acting = (action: Extra) => recorded({}, { actions: [{ ...SEND, ...action }] });
const subtitled = (query: string, field: string) =>
  boardWith({ headerSubtitle: { query: `demo:query:incident:${query}`, field } });

type Features = FeatureDefinition | FeatureDefinition[];

const boots = (_name: string, features: Features) => {
  expect(() => validateBoot([features].flat())).not.toThrow();
};
const fails = (message: RegExp, features: Features) => {
  expect(() => validateBoot([features].flat())).toThrow(message);
};

describe("requiredKeysFromScreen", () => {
  const range = (value: string) => ({ value, label: text(`range:${value}`) });
  const go = {
    kind: "navigate",
    id: "go",
    label: text("nav:go"),
    screen: "other",
    disabled: true,
  } as const;
  const copy = { ...SEND, label: text("copy"), confirm: text("confirm"), disabled: true } as const;
  const copyReason = { key: text("copy-reason"), params: {} };
  const panels = [STAT_PANEL];
  const blocks = [
    { kind: "heading", text: text("heading") },
    { kind: "list", items: [text("item-1"), text("item-2")] },
    { kind: "code", code: text("not-a-key") },
  ] as const;

  test.each<[string, Omit<DashboardScreenDefinition, "id" | "type">, string, string?]>([
    [
      "panel and column labels",
      { panels: [STAT_PANEL, list({ columns: [{ field: "name", label: text("col:name") }] })] },
      "panel:open-incidents panel:latest col:name",
    ],
    [
      "headerNavigation label and disabledReason",
      { panels, headerNavigation: [{ ...go, disabledReason: text("go-reason") }] },
      "nav:go go-reason",
    ],
    [
      "action label, confirm and disabledReason",
      { panels, record: { param: "id" }, actions: [{ ...copy, disabledReason: copyReason }] },
      "copy confirm copy-reason",
    ],
    [
      "stat-group child and filter labels, but not custom panel keys",
      {
        filter: regionFilter({ options: [{ value: "eu", label: text("col:name") }] }),
        panels: [statGroup({ label: text("group:net-worth") }), custom({ id: text("custom") })],
      },
      "group:net-worth panel:open-incidents filter:region col:name",
      "custom",
    ],
    [
      "a set panel label of a screen panel",
      { panels: [{ kind: "screen", id: "items", screen: "catalog:screen:items", label: LABEL }] },
      "panel:latest",
    ],
    [
      "timeRange, scope and chart keys",
      {
        timeRange: TIME_RANGE,
        scope: SCOPE,
        panels: [
          chart("stacked-bars", {
            subtitle: text("subtitle"),
            emptyLabel: text("empty"),
            emptyHint: text("empty-hint"),
          }),
        ],
      },
      "range:7d range:30d scope:badge scope:notice subtitle empty empty-hint",
    ],
    [
      "the stat-group subtitle and range labels",
      {
        panels: [
          statGroup({ label: LABEL, subtitle: text("group:sub") }),
          chart("stacked-area", {
            ranges: { options: [range("1y"), range("max")], default: "1y" },
          }),
        ],
      },
      "group:sub range:1y range:max",
    ],
    [
      "text and list entries, but not code",
      { panels: [{ kind: "text", id: "help", label: text("help"), blocks }] },
      "help heading item-1 item-2",
      "not-a-key",
    ],
  ])("collects %s", (_name, screen, present, absent = "none") => {
    const keys = [
      ...requiredKeysFromScreen("demo", { id: "overview", type: "dashboard", ...screen }),
    ];
    const expected = ["screen:overview.title", ...present.split(" ").map(text)];
    expect(keys).toEqual(expect.arrayContaining(expected));
    expect(keys).not.toContain(text(absent));
  });
});

describe("validateBoot — dashboard screens", () => {
  const namedColumn = { field: "name", label: text("col:name") };
  const feedLike = (kind: string) => panelOf({ kind, ...LATEST, id: kind });
  const everyKind = [
    statGroup({ label: LABEL }),
    feedLike("feed"),
    feedLike("progress-list"),
    custom(),
  ];
  const options = [EU_OPTION];

  test.each<[string, Features]>([
    ["a valid stat + list panel set", board(STAT_PANEL, list({ columns: [namedColumn] }))],
    ["span half on a list", board(list({ span: "half" }))],
    ["span full on a list", board(list({ span: "full" }))],
    ["span two-thirds on a list", board(list({ span: "two-thirds" }))],
    ["span half on a stat-group", board(statGroup({ span: "half" }))],
    ["span third on a stat-group", board(statGroup({ span: "third" }))],
    [
      "a stat-group, feed, progress-list and custom panel",
      dashboardFeature(everyKind, { filter: regionFilter({ options }) }),
    ],
    ["a custom panel gate on a registered query", board(custom({ visibleWhen: COUNT_GATE }))],
    ["a headerNavigation disabled gate on a registered query", gatedNav(COUNT_GATE)],
    ["a CSV header action on a registered query", csv({})],
    ["headerActions with distinct ids", csv({}, { id: "other" })],
    ["a valid headerNavigation visibleWhen gate", nav({ visibleWhen: COUNT_GATE })],
    ["headerNavigation entries with distinct ids", nav({}, { id: "other" })],
    ["a valid timeRange and scope", boardWith({ timeRange: TIME_RANGE, scope: SCOPE })],
    ["a headerSubtitle on a registered query", subtitled("open-count", "count")],
    ["sideWidth wide in layout main-side", boardWith({ layout: "main-side", sideWidth: "wide" })],
    [
      "a record binding with query, title, actions and refresh",
      recorded(
        { param: "monitorId", payloadKey: "id", query: LATEST.query, titleField: "name" },
        {
          actions: [
            SEND,
            {
              kind: "clientAction",
              id: "mail",
              label: "x",
              action: "demo:send-mail",
              icon: "send",
            },
          ],
          refresh: { field: "intervalSeconds" },
        },
      ),
    ],
    ["a plain refresh interval at the minimum", boardWith({ refresh: { seconds: 5 } })],
  ])("accepts %s", boots);

  test.each<[RegExp, Features]>([
    [/empty panels list/, board()],
    [/duplicate panel id/, board(STAT_PANEL, STAT_PANEL)],
    [/duplicate panel id/, board(STAT_PANEL, statGroup())],
    [/expected "half", "full", "third" or "two-thirds"/, board(list({ span: "quarter" }))],
    [/expected "half", "full", "third" or "two-thirds"/, board(statGroup({ span: "quarter" }))],
    [/empty valueField/, board(panelOf({ ...STAT_PANEL, valueField: "" }))],
    [/empty columns list/, board(list({ columns: [] }))],
    [/empty stats list/, board(statGroup({ stats: [] }))],
    [/panel "c" visibleWhen/, board(custom({ id: "c", visibleWhen: GHOST_GATE }))],
    [/has no component/, board(custom({ component: {} }))],

    [/headerNavigation "go" disabled/, gatedNav(GHOST_GATE)],
    [/headerNavigation "go"/, gatedNav(COUNT_GATE, "ghost-screen")],
    [/headerNavigation "go" visibleWhen/, nav({ visibleWhen: GHOST_GATE })],
    [
      /headerNavigation "go" visibleWhen needs a non-empty query and field/,
      nav({ visibleWhen: { ...COUNT_GATE, field: "" } }),
    ],
    [/headerNavigation "go" is declared twice/, nav({}, {})],
    [/headerActions "export" is declared twice/, csv({}, {})],
    [/headerActions "export" visibleWhen/, csv({ visibleWhen: GHOST_GATE })],
    [/headerActions "export" disabled/, csv({ disabled: GHOST_GATE })],
    [/headerActions "export"/, csv({ query: GHOST_GATE.query })],

    [/exactly one of/, filtered()],
    [/exactly one of/, filtered({ options, optionsQuery: "demo:query:folder:list" })],
    [/filter.options is empty/, filtered({ options: [] })],
    [/filter.optionsQuery is empty/, filtered({ optionsQuery: "" })],
    [/timeRange\.options is empty/, timeRange({ options: [] })],
    [/default "90d" is not among the options/, timeRange({ default: "90d" })],
    [
      /duplicate value "7d"/,
      timeRange({ options: [TIME_RANGE.options[0], { ...TIME_RANGE.options[1], value: "7d" }] }),
    ],
    [
      /collides with the filter id/,
      boardWith({ filter: regionFilter({ id: "range", options }), timeRange: TIME_RANGE }),
    ],
    [/headerSubtitle/, subtitled("open-count", "")],
    [/headerSubtitle/, subtitled("nope", "count")],
    [/sideWidth/, boardWith({ sideWidth: "wide" })],
    [/sideWidth/, boardWith({ layout: "main-side", sideWidth: "huge" })],
  ])("rejects %p", fails);
});

describe("validateBoot — dashboard record binding, actions and refresh", () => {
  const REFRESH_BY_FIELD = { refresh: { field: "intervalSeconds" } };
  const overview = { id: "send", label: "x", screen: "overview" };

  test.each<[RegExp, Features]>([
    [
      /Screen "overview" \(dashboard\) record query "demo:query:monitor:ghost" is not a registered query-handler/,
      recorded({ query: "demo:query:monitor:ghost" }),
    ],
    [/record\.param is empty/, recorded({ param: "" })],
    [/record\.payloadKey is empty/, recorded({ payloadKey: "" })],
    [/record\.query is empty/, recorded({ query: "" })],
    [/record\.titleField needs record\.query/, recorded({ titleField: "name" })],
    [/declares actions without a record/, boardWith({ actions: [SEND] })],
    [/refresh\.field "intervalSeconds" needs record\.query/, boardWith(REFRESH_BY_FIELD)],
    [/refresh\.field "intervalSeconds" needs record\.query/, recorded({}, REFRESH_BY_FIELD)],
    [/refresh\.seconds "4" must be a number of at least 5/, boardWith({ refresh: { seconds: 4 } })],
    [/refresh\.seconds "NaN"/, boardWith({ refresh: { seconds: Number.NaN } })],
    [
      /collides with the filter or timeRange id/,
      recorded({ param: "region" }, { filter: regionFilter({ options: [EU_OPTION] }) }),
    ],
    [
      /action "send" handler "demo:write:missing" is not a registered write-handler/,
      acting({ handler: "demo:write:missing" }),
    ],
    [
      /is a drawer action — a dashboard has no drawer host/,
      recorded({}, { actions: [{ kind: "drawer", ...overview }] }),
    ],
    [
      /sets rowClick: true/,
      recorded({}, { actions: [{ kind: "navigate", ...overview, rowClick: true }] }),
    ],
    [/sets redirect — a dashboard action stays on the dashboard/, acting({ redirect: "overview" })],
    [
      /is not a client action name/,
      recorded(
        {},
        { actions: [{ kind: "clientAction", id: "send", label: "x", action: "NotValid" }] },
      ),
    ],
    [/has no resolvable icon/, acting({ id: "zzz-unknown" })],
  ])("rejects %p", fails);
});

describe("validateBoot — dashboard screen panels", () => {
  const typedStatus = { outputSchema: z.object({ enabled: z.boolean() }) };
  const catalogWith = (status: Parameters<typeof stubQuery>[1]) =>
    defineFeature("catalog", (r) => {
      r.queryHandler(stubQuery("items:list"));
      r.queryHandler(stubQuery("items:status", status));
      const items = (id: string, extra = {}) =>
        r.screen(projectionList(id, "catalog:query:items:list", ["name"], extra));
      items("items");
      items("items-hint");
      items("items-gated", { visibleWhen: ITEMS_GATE });
      r.screen({ id: "items-board", type: "dashboard", panels: [STAT_PANEL] });
      const ids = ["items", "items-hint", "items-gated", "items-board"];
      translate(r, STAT_PANEL.label, ...ids.map((id) => `screen:${id}.title`));
    });
  const catalog = catalogWith({});
  const typedCatalog = catalogWith(typedStatus);
  const statusGate = (field: string) => ({ visibleWhen: { ...ITEMS_GATE, field } });

  const embed = (screen: string, extra: Extra = {}) =>
    board(STAT_PANEL, panelOf({ kind: "screen", id: "items", screen, ...extra }));
  const items = (extra: Extra = {}) => embed("catalog:screen:items", extra);
  const fallbackTo = (id: string) =>
    items({ visibleWhen: ITEMS_GATE, fallback: `catalog:screen:${id}` });

  const sameFeature = defineFeature("demo", (r) => {
    r.queryHandler(stubQuery("items:list"));
    r.screen(projectionList("items", "demo:query:items:list", ["name"]));
    const panel = { kind: "screen", id: "items", screen: "items" } as const;
    r.screen({ id: "overview", type: "dashboard", panels: [panel] });
    translate(r, "screen:items.title", "screen:overview.title");
  });

  const formEmbed = (extra: Extra) => [
    embed("forms:screen:restock"),
    defineFeature("forms", (r: FeatureRegistrar) => {
      r.writeHandler(stubWrite("restock", { schema: { _type: "stub" } as never }));
      r.screen({
        id: "restock",
        type: "actionForm",
        handler: "forms:write:restock",
        fields: { note: { type: "text" } },
        layout: { sections: [{ fields: ["note"] }] },
        ...extra,
      } as never);
      r.queryHandler(stubQuery("done"));
      r.screen(projectionList("restock-done", "forms:query:done", ["name"]));
      r.screen(projectionDetail("restock-detail", "forms:query:done", ["name"]));
      translate(
        r,
        "screen:restock.title",
        "screen:restock-done.title",
        "screen:restock-detail.title",
      );
      translate(r, "forms:entity:__projection-detail__:field:name");
      translate(r, "forms:entity:__action-form__:field:note");
    }),
  ];

  const detailEmbed = (dashboard: Extra, extra: Extra = {}) =>
    defineFeature("demo", (r) => {
      const schema = z.object({ id: z.string() });
      r.queryHandler(stubQuery("site:detail", { schema }));
      r.queryHandler(stubQuery("site:status"));
      r.screen(projectionDetail("site-detail", "demo:query:site:detail", ["name"]));
      r.screen(projectionDetail("site-hint", "demo:query:site:detail", ["name"]));
      const panel = panelOf({ kind: "screen", id: "site", screen: "site-detail", ...extra });
      r.screen({ id: "overview", type: "dashboard", panels: [panel], ...dashboard });
      translate(r, "screen:site-detail.title", "screen:site-hint.title", "screen:overview.title");
      translate(r, "Main", "demo:entity:__projection-detail__:field:name");
    });
  const siteFallback = {
    visibleWhen: { ...ITEMS_GATE, query: "demo:query:site:status" },
    fallback: "site-hint",
  };

  const HELP: DashboardTextPanel = {
    kind: "text",
    id: "help",
    label: LABEL,
    blocks: [
      { kind: "heading", text: text("panel:open-incidents") },
      { kind: "code", code: "curl -H 'x: y' https://example.test" },
    ],
  };

  test.each<[string, Features]>([
    ["a gated cross-feature target", [items({ label: LABEL, visibleWhen: ITEMS_GATE }), catalog]],
    ["a same-feature short id", sameFeature],
    ["a visibleWhen field in the outputSchema", [items(statusGate("enabled")), typedCatalog]],
    ["a headerNavigation gate field in it", [nav(statusGate("enabled")), typedCatalog]],
    [
      "an actionForm without redirect and with cancelTarget false",
      formEmbed({ cancelTarget: false }),
    ],
    [
      "an actionForm that redirects to the record it created",
      formEmbed({ redirect: { screen: "restock-detail", idFrom: "id" } }),
    ],
    ["a projectionDetail on a record-bound dashboard", detailEmbed({ record: { param: "id" } })],
    [
      "a projectionDetail as fallback there",
      detailEmbed({ record: { param: "id" } }, siteFallback),
    ],
    ["a fallback with visibleWhen", [fallbackTo("items-hint"), catalog]],
    [
      "a text panel with a registered visibleWhen query",
      board({ ...HELP, visibleWhen: COUNT_GATE }),
    ],
  ])("accepts %s", boots);

  test.each<[RegExp, Features]>([
    [
      /screen-panel "items" screen "catalog:screen:ghost" does not resolve/,
      [embed("catalog:screen:ghost"), catalog],
    ],
    // The short id "items" only exists in the other feature.
    [/checked "demo:screen:items"/, [embed("items"), catalog]],
    [
      /of type "dashboard", which can't be embedded/,
      [embed("catalog:screen:items-board"), catalog],
    ],
    [
      /screen-panel "items" visibleWhen query "catalog:query:items:ghost" is not a registered query-handler/,
      [items({ visibleWhen: { ...ITEMS_GATE, query: "catalog:query:items:ghost" } }), catalog],
    ],
    [
      /screen-panel "items" visibleWhen references field "enable" which is not present in query "catalog:query:items:status"'s outputSchema/,
      [items(statusGate("enable")), typedCatalog],
    ],
    [
      /headerNavigation "go" visibleWhen references field "ghost"/,
      [nav(statusGate("ghost")), typedCatalog],
    ],
    [/visibleWhen needs a non-empty query and field/, [items(statusGate("")), catalog]],
    [
      /embeds "forms:screen:restock", which sets redirect\/cancelTarget/,
      formEmbed({ redirect: "restock-done" }),
    ],
    [/which sets redirect\/cancelTarget/, formEmbed({ cancelTarget: "restock-done" })],
    [
      /embeds "demo:screen:site-detail", a projectionDetail, but the host dashboard has no record binding/,
      detailEmbed({}),
    ],
    [
      /screen-panel "items" declares fallback without visibleWhen/,
      [items({ fallback: "catalog:screen:items-hint" }), catalog],
    ],
    [
      /screen-panel "items" fallback "catalog:screen:ghost" does not resolve/,
      [fallbackTo("ghost"), catalog],
    ],
    [
      /fallback "catalog:screen:items-gated" has its own visibleWhen/,
      [fallbackTo("items-gated"), catalog],
    ],
    [
      /embeds "catalog:screen:items-board" of type "dashboard", which can't be embedded/,
      [fallbackTo("items-board"), catalog],
    ],
    [/text-panel "help" has no blocks and no query/, board({ ...HELP, blocks: [] })],
    [/list block without items/, board({ ...HELP, blocks: [{ kind: "list", items: [] }] })],
    [/duplicate panel id/, board(STAT_PANEL, { ...HELP, id: STAT_PANEL.id })],
  ])("rejects %p", fails);
});

describe("list row actions, header drawers and the empty start", () => {
  const drawer = (screen: string) => ({ kind: "drawer", id: "call", label: LABEL, screen });
  const emptyStart = (query: string) => ({
    query,
    title: LABEL,
    actions: [{ kind: "navigate", id: "first", label: LABEL, screen: "overview" }],
  });

  test.each<[RegExp, Features]>([
    [/ghost/, nav(drawer("ghost"))],
    [/ghost/, board(list({ rowActions: [drawer("ghost")] }))],
    [/ghost/, boardWith({ emptyStart: emptyStart("demo:query:ghost") })],
  ])("rejects %p", fails);

  test.each<[string, Features]>([
    ["an empty start on a known query", boardWith({ emptyStart: emptyStart(COUNT_GATE.query) })],
  ])("boots %s", boots);
});
