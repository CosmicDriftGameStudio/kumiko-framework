import { describe, expect, test } from "bun:test";
import { validateBoot } from "../boot-validator.ts";
import {
  chart,
  dashboardFeature,
  type Extra,
  LATEST,
  list,
  type Panel,
  panelOf,
  STAT_PANEL,
  stat,
  statGroup,
  text,
} from "./dashboard-feature-fixture.ts";

const GATE = { query: "demo:query:portfolio:state", field: "state", eq: "filled" } as const;
const SUBTITLE = text("group:net-worth-sub");
const YEAR = { value: "1y", label: text("range:1y"), months: 12 };
const RANGES = { options: [YEAR, { value: "max", label: text("range:max") }], default: "1y" };
const DAY_RANGES = {
  default: "7d",
  options: [
    { value: "24h", label: text("range:1y"), days: 1 },
    { value: "7d", label: text("range:max"), days: 7 },
    { value: "all", label: text("range:max") },
  ],
};
const ICON = { iconKey: "no-such-icon" };

const area = (extra: Extra = {}) => chart("stacked-area", extra);
const bars = (extra: Extra = {}) => chart("stacked-bars", extra);
const line = (extra: Extra = {}) => chart("timeseries", extra);
const segments = (extra: Extra = {}) => chart("segment-bars", extra);
const feedLike = (kind: string, extra: Extra) => panelOf({ kind, ...LATEST, id: kind, ...extra });
const kpis = (child: Extra) => statGroup({ stats: [{ ...STAT_PANEL, ...child }] });
const euro = (format: Extra = {}) => ({
  valueFormat: { kind: "currency", currency: "EUR", ...format },
});
const relativeTime = { valueFormat: { kind: "relativeTime" } };
const ranges = (extra: Extra) => ({ ranges: { ...RANGES, ...extra } });
const option = (extra: Extra) => {
  const only = { value: "x", label: text("range:1y"), ...extra };
  return { ranges: { default: "x", options: [only] } };
};
const cards = (extra: Extra = {}) => statGroup({ framed: false, layout: "cards", ...extra });

test.each<[string, Panel[]]>([
  [
    "a label-less stat-group and every chart kind with their query refs",
    [
      kpis({ id: "a", sparklineField: "points", ignoreScreenFilter: true }),
      ...[line, bars, segments, area].map((build, index) => build({ id: `chart-${index}` })),
    ],
  ],
  ["valueFormat on a stat", [stat(euro({ fractionDigits: 0 }))]],
  ["valueFormat and scrollable on stacked-area", [area({ ...euro(), scrollable: true })]],
  [
    "relativeTime on a stat and a stat-group child",
    [stat(relativeTime), kpis({ ...relativeTime, id: "a" })],
  ],
  ["a known iconKey on a stat", [stat({ iconKey: "dashboard" })]],
  ["a known iconKey on a list", [list({ iconKey: "mail" })]],
  ["a known iconKey on a stat-group", [statGroup({ iconKey: "calendar" })]],
  [
    "visibleWhen on stat, stat-group, feed, progress-list, chart and list panels",
    [
      stat({ visibleWhen: GATE }),
      statGroup({
        label: text("group:net-worth"),
        subtitle: SUBTITLE,
        visibleWhen: GATE,
        stats: [{ ...STAT_PANEL, id: "child" }],
      }),
      feedLike("feed", { visibleWhen: GATE }),
      feedLike("progress-list", { visibleWhen: GATE }),
      area({ visibleWhen: GATE }),
      list({ id: "list", visibleWhen: GATE }),
    ],
  ],
  [
    "markerKinds, legendTotals, ranges and seriesColors on stacked-area",
    [
      area({
        seriesColors: { remaining: "var(--color-debt)" },
        markerKinds: { payoff: { tone: "positive" }, extra: { color: "var(--color-extra)" } },
        legendTotals: false,
        ranges: RANGES,
      }),
    ],
  ],
  ["ranges on stacked-bars", [bars({ ranges: RANGES })]],
  ["day ranges on timeseries", [line({ ranges: DAY_RANGES })]],
  ["brush on stacked-area", [area({ brush: true })]],
  ["unit on timeseries", [line({ unit: text("unit:ms") })]],
  ["markerLabels on stacked-area", [area({ markerLabels: true })]],
  [
    "dateFormat, initialWindow, markerLegend and a marker kind label on stacked-area",
    [
      area({
        dateFormat: "day",
        initialWindow: "from-today",
        brush: true,
        markerLegend: "legend",
        markerKinds: { payoff: { tone: "positive", label: text("marker:payoff") } },
      }),
    ],
  ],
  ["initialWindow with ranges", [area({ initialWindow: "from-today", ranges: RANGES })]],
  [
    "the bar options on stacked-bars",
    [
      bars({
        barValueLabels: true,
        highlightLast: true,
        hideYAxis: true,
        hideLegend: true,
        labelEveryBucket: true,
        lastBucketLabel: "date",
      }),
    ],
  ],
  ["rows and hideLegend on segment-bars", [segments({ layout: "rows", hideLegend: true })]],
  ["singleTone alone on segment-bars", [segments({ singleTone: "active" })]],
  ["framed: false on label-less cards", [cards()]],
])("a dashboard accepts %s", (_name, panels) => {
  expect(() => validateBoot([dashboardFeature(panels)])).not.toThrow();
});

describe("a dashboard rejects", () => {
  test.each([
    ["markerKinds", { payoff: { tone: "positive" } }],
    ["legendTotals", false],
    ["brush", true],
    ["dateFormat", "month"],
    ["initialWindow", "from-today"],
    ["markerLegend", "legend"],
    ["markerLabels", true],
  ])("%s on a chart kind other than stacked-area", (prop, value) => {
    expect(() => validateBoot([dashboardFeature([bars({ [prop]: value })])])).toThrow(
      new RegExp(`sets ${prop} on chart "stacked-bars"`),
    );
  });

  test.each<[RegExp, Panel]>([
    [/valueFormat/, stat(euro({ currency: "eur" }))],
    [/valueFormat/, stat(euro({ currency: "EURO" }))],
    [/valueFormat/, stat(euro({ fractionDigits: -1 }))],
    [/valueFormat/, stat(euro({ fractionDigits: 1.5 }))],
    [/valueFormat/, stat(euro({ fractionDigits: 5 }))],
    [/valueFormat\.kind "percent" must be "currency"/, stat(euro({ kind: "percent" }))],
    [/valueFormat\.kind "relativeTime" must be "currency"/, area(relativeTime)],
    [/valueFormat\.currency/, kpis(euro({ currency: "€" }))],
    [/iconKey "no-such-icon"/, stat(ICON)],
    [/iconKey "no-such-icon"/, kpis(ICON)],
    [/list "latest" has iconKey "no-such-icon"/, list(ICON)],
    [/stat-group "kpis" has iconKey "no-such-icon"/, statGroup(ICON)],
    [/only "stacked-area" supports it/, line({ scrollable: true })],
    [/only "stacked-area" supports it/, bars({ scrollable: true })],
    [/only "stacked-area" supports it/, segments({ scrollable: true })],
    [/ghost/, bars({ query: "demo:query:incident:ghost" })],

    [
      /panel "open-incidents" visibleWhen query "demo:query:portfolio:ghost" is not a registered query-handler/,
      stat({ visibleWhen: { ...GATE, query: "demo:query:portfolio:ghost" } }),
    ],
    [
      /panel "feed" visibleWhen references field "status" which is not present/,
      feedLike("feed", { visibleWhen: { ...GATE, field: "status" } }),
    ],
    [
      /visibleWhen needs a non-empty query and field/,
      statGroup({ visibleWhen: { ...GATE, field: "" } }),
    ],
    [/child "open-incidents" sets visibleWhen/, kpis({ visibleWhen: GATE })],
    [/sets subtitle without label/, statGroup({ subtitle: SUBTITLE })],
    [/framed: false/, cards({ layout: undefined })],
    [/framed: false/, cards({ label: text("panel:latest") })],

    [/sets ranges on chart "segment-bars"/, segments({ ranges: RANGES })],
    [/ranges\.options is empty/, area(ranges({ options: [] }))],
    [/ranges\.default "5y" is not among the options/, area(ranges({ default: "5y" }))],
    [/ranges\.options has duplicate value "1y"/, area(ranges({ options: [YEAR, YEAR] }))],
    [/option "x" months "1.5" must be a positive integer/, area(option({ months: 1.5 }))],
    [/option "x" months "0" must be a positive integer/, area(option({ months: 0 }))],
    [/option "x" days "1.5" must be a positive integer/, line(option({ days: 1.5 }))],
    [/option "x" sets both months and days/, line(option({ months: 1, days: 1 }))],
    [/option "x" sets months on a timeseries chart/, line(option({ months: 1 }))],
    [/option "x" sets days on a stacked-area chart/, area(option({ days: 7 }))],
    [/sets brush on chart "timeseries"/, line({ ranges: DAY_RANGES, brush: true })],
    [
      /sets initialWindow on chart "timeseries"/,
      line({ ranges: DAY_RANGES, initialWindow: "from-today" }),
    ],
    [/"from-today" needs ranges or brush/, area({ initialWindow: "from-today" })],

    [/non-boolean brush/, area({ brush: "yes" })],
    [/non-boolean markerLabels/, area({ markerLabels: "yes" })],
    [/sets unit on chart "stacked-bars"/, bars({ unit: text("unit:ms") })],
    [/dateFormat "year" must be one of day, month/, area({ dateFormat: "year" })],
    [
      /initialWindow "today" must be one of default-range, from-today/,
      area({ initialWindow: "today" }),
    ],
    [/markerLegend "table" must be one of list, legend/, area({ markerLegend: "table" })],
    [
      /markerKinds\["payoff"\]\.label must be a non-empty i18n key/,
      area({ markerKinds: { payoff: { tone: "positive", label: " " } } }),
    ],
    [/markerKinds\["payoff"\] needs a tone or a color/, area({ markerKinds: { payoff: {} } })],
    [
      /seriesColors\["remaining"\] must be a non-empty CSS color/,
      area({ seriesColors: { remaining: " " } }),
    ],

    [/barValueLabels/, line({ barValueLabels: true })],
    [/layout/, bars({ layout: "rows" })],
    [/lastBucketLabel/, bars({ lastBucketLabel: "yesterday" })],
    [/hideYAxis/, bars({ hideYAxis: "yes" })],
    [/singleTone/, segments({ singleTone: "active", seriesTones: { a: "negative" } })],
    [/singleTone/, segments({ singleTone: "active", seriesColors: { a: "red" } })],
    [/singleTone/, bars({ singleTone: "active" })],
    [/singleTone/, segments({ singleTone: "purple" })],
  ])("%p", (message, panel) => {
    expect(() => validateBoot([dashboardFeature([panel])])).toThrow(message);
  });
});
