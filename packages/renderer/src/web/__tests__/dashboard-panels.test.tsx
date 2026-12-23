import { afterEach, describe, expect, spyOn, test } from "bun:test";
import type { DashboardScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { EMPTY_VALUE_PLACEHOLDER } from "../../headless/index.ts";
import type { FeatureSchema, TranslationsByLocale } from "../../index.ts";
import { LINK_BUTTON_CLASS } from "../primitives/data-table-cell.tsx";
import {
  chartScreen,
  DAY,
  day1,
  day2,
  day3,
  dayPoints,
  FEATURE,
  failure,
  type Handler,
  ok,
  renderDashboard,
  windowEndMs,
} from "./_dashboard-test-helpers.tsx";
import { act, fireEvent, screen, waitFor, within } from "./test-utils.tsx";

type Panel = DashboardScreenDefinition["panels"][number];
type PanelOf<K extends Panel["kind"]> = Extract<Panel, { kind: K }>;

const dashboard = (id: string, ...panels: Panel[]): DashboardScreenDefinition => ({
  id,
  type: "dashboard",
  panels,
});
const stat = (id: string, extra: Partial<PanelOf<"stat">> = {}) => ({
  kind: "stat" as const,
  id,
  label: `demo:${id}`,
  query: `demo:query:kpi:${id}`,
  valueField: "value",
  ...extra,
});
const statGroup = (
  id: string,
  stats: PanelOf<"stat-group">["stats"],
  extra: Partial<PanelOf<"stat-group">> = {},
) => ({ kind: "stat-group" as const, id, stats, ...extra });
const list = (
  id: string,
  columns: PanelOf<"list">["columns"],
  extra: Partial<PanelOf<"list">> = {},
) => ({
  kind: "list" as const,
  id,
  label: `demo:${id}`,
  query: `demo:query:${id}:list`,
  columns,
  ...extra,
});
const feed = (id: string, extra: Partial<PanelOf<"feed">> = {}) => ({
  kind: "feed" as const,
  id,
  label: `demo:${id}`,
  query: `demo:query:feed:${id}`,
  ...extra,
});
const progressList = (
  id: string,
  query: string,
  extra: Partial<PanelOf<"progress-list">> = {},
) => ({ kind: "progress-list" as const, id, label: `demo:${id}`, query, ...extra });
const column = (field: string, extra: Record<string, unknown> = {}) => ({
  field,
  label: `demo:col-${field}`,
  ...extra,
});

const answer =
  (data: unknown): Handler =>
  () =>
    ok(data);
const rowsPage = (...rows: readonly Record<string, unknown>[]) =>
  answer({ rows, nextCursor: null });
const never: Handler = () => new Promise<never>(() => {});
function failsOnce(data: unknown): Handler {
  let calls = 0;
  return () => {
    calls += 1;
    return calls === 1 ? failure : ok(data);
  };
}
const chartData = (data: unknown) => ({ "demo:query:metric:chart": answer(data) });
const series = (key: string, label: string, values: readonly number[]) => ({
  key,
  label,
  points: dayPoints(values),
});

const panelCell = (id: string) =>
  screen.getByTestId(`dashboard-panel-${id}`).parentElement?.className ?? "";
const chartText = () => screen.getByTestId("dashboard-chart-main").textContent;
const pressed = (element: HTMLElement) => element.getAttribute("aria-pressed");

/** A feature whose only screen needs a role the test user does not have. */
const secretFeature: FeatureSchema = {
  featureName: FEATURE,
  entities: {},
  screens: [
    {
      id: "demo:screen:secret",
      type: "custom",
      renderer: { react: "Secret" },
      access: { roles: ["Admin"] },
    },
  ],
};

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

describe("dashboard chart kinds", () => {
  test("stacked-bars: bar per bucket, 'Today' on the last bucket, legend with totals", async () => {
    renderDashboard(
      chartScreen("stacked-bars", { subtitle: "demo:chart-subtitle" }),
      chartData({
        windowStartMs: day1,
        windowEndMs,
        series: [series("ok", "Delivered", [3, 4, 5]), series("fail", "Failed", [1, 0, 2])],
      }),
    );
    await waitFor(() => screen.getByTestId("dashboard-chart-main"));
    screen.getByText("Today");
    screen.getByText("demo:chart-subtitle");
    within(screen.getByTestId("chart-legend-ok")).getByText("12");
    within(screen.getByTestId("chart-legend-fail")).getByText("3");
    expect(screen.getAllByTestId("chart-bar-segment-ok")).toHaveLength(3);
    // zero-value segments draw nothing
    expect(screen.getAllByTestId("chart-bar-segment-fail")).toHaveLength(2);
  });

  test("stacked-bars: points without series render as one plain bar series", async () => {
    renderDashboard(
      chartScreen("stacked-bars"),
      chartData({ windowStartMs: day1, windowEndMs, points: dayPoints([2, 6]), series: [] }),
    );
    await waitFor(() => screen.getByTestId("chart-legend-value"));
    within(screen.getByTestId("chart-legend-value")).getByText("8");
  });

  test("segment-bars: one stacked bar per row, row total and legend totals", async () => {
    const sent = (value: number) => ({ key: "sent", label: "Sent", value });
    const bounced = { key: "bounced", label: "Bounced", value: 3 };
    renderDashboard(
      chartScreen("segment-bars"),
      chartData({
        rows: [
          { key: "mail", label: "E-Mail", value: 10, segments: [sent(7), bounced] },
          { key: "sms", label: "SMS", value: 4, segments: [sent(4)] },
        ],
      }),
    );
    await waitFor(() => screen.getByTestId("chart-row-mail"));
    within(screen.getByTestId("chart-row-mail")).getByText("10");
    within(screen.getByTestId("chart-row-sms")).getByText("4");
    within(screen.getByTestId("chart-legend-sent")).getByText("11");
    within(screen.getByTestId("chart-legend-bounced")).getByText("3");
  });

  const areaPayload = {
    windowStartMs: day1,
    windowEndMs: day3,
    series: [series("a", "Plan", [1, 2, 3]), series("b", "Extra", [1, 1, 1])],
    markers: [
      { atMs: day3, label: "Second event" },
      { atMs: day2, label: "First event" },
    ],
  };

  test("stacked-area with todayMs: forecast, today line, markers numbered by time", async () => {
    renderDashboard(chartScreen("stacked-area"), chartData({ ...areaPayload, todayMs: day2 }));
    await waitFor(() => screen.getByTestId("chart-forecast-region"));
    screen.getByTestId("chart-today-line");
    within(screen.getByTestId("chart-today-label")).getByText("Today");
    const items = screen.getAllByTestId("chart-marker-item");
    expect(items.map((li) => li.textContent?.slice(0, 1))).toEqual(["1", "2"]);
    expect(items[0]?.textContent).toContain("First event");
    expect(screen.getAllByTestId("chart-marker-pin")).toHaveLength(2);
  });

  test("stacked-area without todayMs draws no forecast region or today line", async () => {
    renderDashboard(chartScreen("stacked-area"), chartData(areaPayload));
    await waitFor(() => screen.getByTestId("dashboard-chart-main"));
    expect(screen.queryByTestId("chart-forecast-region")).toBeNull();
    expect(screen.queryByTestId("chart-today-line")).toBeNull();
  });

  test("timeseries markers render pins and the numbered list", async () => {
    renderDashboard(
      chartScreen("timeseries"),
      chartData({
        windowStartMs: day1,
        windowEndMs: day3,
        points: dayPoints([1, 3, 2]),
        markers: [{ atMs: day2, label: "Deploy" }],
      }),
    );
    await waitFor(() => screen.getByTestId("chart-marker-item"));
    expect(screen.getByTestId("chart-marker-item").textContent).toContain("Deploy");
    expect(screen.getAllByTestId("chart-marker-pin")).toHaveLength(1);
  });
});

describe("dashboard panel states", () => {
  const twoPanels = dashboard("states", feed("broken"), feed("healthy"));
  const brokenThenRecovered = () => ({
    "demo:query:feed:broken": failsOnce({ rows: [{ primary: "Recovered" }] }),
    "demo:query:feed:healthy": answer({ rows: [{ primary: "Still here" }] }),
  });
  const retry = () => userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));

  test("loading: header stays visible and a skeleton renders", async () => {
    renderDashboard(twoPanels, {
      "demo:query:feed:broken": never,
      "demo:query:feed:healthy": never,
    });
    screen.getByText("demo:broken");
    expect(screen.getAllByLabelText("Loading…").length).toBeGreaterThan(0);
  });

  test("segment-bars loading skeleton is horizontal rows, not vertical bars", async () => {
    renderDashboard(chartScreen("segment-bars"), { "demo:query:chart": never });
    const skeleton = screen.getByLabelText("Loading…");
    expect(skeleton.className).toContain("flex-col");
  });

  test("span half puts a panel in a half-width cell, default stays full width", async () => {
    renderDashboard(
      dashboard(
        "spans",
        feed("left", { span: "full" }),
        list("right", ["name"], { span: "half" }),
        list("plain", ["name"]),
        list("third", ["name"], { span: "third" }),
        list("twothirds", ["name"], { span: "two-thirds" }),
      ),
      {},
    );
    await waitFor(() => expect(panelCell("right")).toContain("lg:col-span-6"));
    expect(panelCell("left")).toContain("lg:col-span-12");
    expect(panelCell("plain")).toContain("lg:col-span-12");
    expect(panelCell("third")).toContain("lg:col-span-4");
    expect(panelCell("twothirds")).toContain("lg:col-span-8");
  });

  test("a raw description is not rendered", async () => {
    renderDashboard({ ...twoPanels, description: "Agent prose in English" }, {});
    expect(screen.queryByText("Agent prose in English")).toBeNull();
  });

  test("empty: custom label and hint, default label otherwise", async () => {
    const custom = { emptyLabel: "demo:jobs-empty", emptyHint: "demo:jobs-empty-hint" };
    renderDashboard(
      dashboard("empty", list("jobs", ["name"], custom), progressList("goals", "demo:query:goals")),
      { "demo:query:jobs:list": rowsPage(), "demo:query:goals": answer({ rows: [] }) },
    );
    await waitFor(() => screen.getByText("demo:jobs-empty"));
    screen.getByText("demo:jobs-empty-hint");
    screen.getByText("No entries.");
  });

  test("error: message, retry refetches, a failing panel leaves its sibling alone", async () => {
    const { calls } = renderDashboard(twoPanels, brokenThenRecovered());
    await waitFor(() => screen.getByText("demo:broken could not be loaded"));
    screen.getByText("The other panels are not affected.");
    screen.getByText("Still here");

    const brokenCalls = () => calls.filter((c) => c.type === "demo:query:feed:broken").length;
    const before = brokenCalls();
    await retry();
    await waitFor(() => screen.getByText("Recovered"));
    expect(brokenCalls()).toBeGreaterThan(before);
    expect(screen.queryByText("The other panels are not affected.")).toBeNull();
  });

  test("a retry that loads a panel moves the date stamp to the server day", async () => {
    const clock = spyOn(Date, "now");
    clock.mockReturnValue(Date.UTC(2026, 0, 1, 8, 0, 0));
    try {
      renderDashboard(twoPanels, brokenThenRecovered());
      await waitFor(() => screen.getByText("demo:broken could not be loaded"));
      const stamp = () => screen.getByTestId(`dashboard-${twoPanels.id}-updated-at`).textContent;
      const stampAtRender = stamp();

      clock.mockReturnValue(Date.UTC(2026, 0, 2, 14, 30, 0));
      await retry();
      await waitFor(() => screen.getByText("Recovered"));
      await waitFor(() => expect(stamp()).not.toBe(stampAtRender));
    } finally {
      clock.mockRestore();
    }
  });
});

const regionFilter = {
  id: "region",
  label: "demo:filter-region",
  kind: "select" as const,
  options: [{ value: "eu", label: "demo:region-eu" }],
};

describe("dashboard timeRange, filter and scope", () => {
  const rangeScreen: DashboardScreenDefinition = {
    ...dashboard(
      "ranged",
      stat("scoped"),
      stat("global", { ignoreScreenFilter: true, params: { source: "system" } }),
    ),
    scope: { badge: "demo:scope-badge", notice: "demo:scope-notice" },
    filter: regionFilter,
    timeRange: {
      id: "range",
      options: [
        { value: "7d", label: "demo:range-7d" },
        { value: "30d", label: "demo:range-30d" },
      ],
      default: "7d",
    },
  };
  const echoRange =
    (prefix: string): Handler =>
    (payload) =>
      ok({ value: `${prefix}-${String(payload["range"])}` });
  const kpiHandlers = {
    "demo:query:kpi:scoped": echoRange("scoped"),
    "demo:query:kpi:global": echoRange("global"),
  };

  test("default range reaches every panel; ignoreScreenFilter drops only the filter", async () => {
    window.history.replaceState(null, "", "/ranged?region=eu");
    const { calls } = renderDashboard(rangeScreen, kpiHandlers);
    await waitFor(() => screen.getByText("scoped-7d"));
    await waitFor(() => screen.getByText("global-7d"));
    const payloadOf = (type: string) => calls.find((c) => c.type === type)?.payload;
    const timeZone = expect.any(String);
    expect(payloadOf("demo:query:kpi:scoped")).toEqual({ region: "eu", range: "7d", timeZone });
    expect(payloadOf("demo:query:kpi:global")).toEqual({
      range: "7d",
      timeZone,
      source: "system",
    });
  });

  test("switching the range updates the URL param and re-queries with the new value", async () => {
    window.history.replaceState(null, "", "/ranged");
    renderDashboard(rangeScreen, kpiHandlers);
    await waitFor(() => screen.getByText("scoped-7d"));
    const group = screen.getByTestId("dashboard-time-range-range");
    expect(group.getAttribute("role")).toBe("group");
    expect(pressed(within(group).getByText("demo:range-7d"))).toBe("true");

    await userEvent.setup().click(within(group).getByText("demo:range-30d"));
    await waitFor(() => screen.getByText("scoped-30d"));
    await waitFor(() => screen.getByText("global-30d"));
    expect(window.location.search).toContain("range=30d");
    expect(pressed(within(group).getByText("demo:range-30d"))).toBe("true");
  });

  test("an unknown range in the URL falls back to the default", async () => {
    window.history.replaceState(null, "", "/ranged?range=bogus");
    renderDashboard(rangeScreen, kpiHandlers);
    await waitFor(() => screen.getByText("scoped-7d"));
  });

  test("scope badge, notice and the 'as of' stamp render in the header", async () => {
    renderDashboard(rangeScreen, kpiHandlers);
    await waitFor(() => screen.getByTestId("dashboard-ranged-scope"));
    const textOf = (testId: string) => screen.getByTestId(testId).textContent;
    expect(textOf("dashboard-ranged-scope")).toContain("demo:scope-badge");
    expect(textOf("dashboard-ranged-scope-notice")).toContain("demo:scope-notice");
    expect(textOf("dashboard-ranged-updated-at")).toMatch(/^[A-Za-z]+day, /);
  });
});

describe("dashboard stat panels", () => {
  const volume = stat("volume", { toneField: "tone", sparklineField: "points" });
  const statScreen = dashboard("stats", volume);
  const volumeAnswer = (value: unknown, tone: string, points: readonly number[]) => ({
    "demo:query:kpi:volume": answer({ value, tone, points: dayPoints(points) }),
  });

  test("numbers are formatted in the user locale (de: 3.140), sparkline renders", async () => {
    renderDashboard(statScreen, volumeAnswer(3140, "negative", [1, 4, 2, 5]), { locale: "de" });
    await waitFor(() => screen.getByText("3.140"));
    const card = screen.getByTestId("dashboard-panel-volume");
    expect(card.querySelector("svg path")).not.toBeNull();
    expect(card.querySelector(".text-status-bad")).not.toBeNull();
  });

  test('toneField "ok" colors the value status green', async () => {
    renderDashboard(statScreen, volumeAnswer("1.200", "ok", [1, 2]));
    await waitFor(() => screen.getByText("1.200"));
    const card = screen.getByTestId("dashboard-panel-volume");
    expect(card.querySelector(".text-status-ok")).not.toBeNull();
    expect(card.querySelector(".text-primary")).toBeNull();
  });

  test("non-integers get at most one fraction digit; strings stay untouched", async () => {
    renderDashboard(dashboard("fmt", stat("ratio"), stat("text")), {
      "demo:query:kpi:ratio": answer({ value: 2.54159 }),
      "demo:query:kpi:text": answer({ value: "99,98 %" }),
    });
    await waitFor(() => screen.getByText("2.5"));
    screen.getByText("99,98 %");
  });

  test("stat-group without label renders a flat KPI strip with sparkline, no title", async () => {
    const stats = [stat("sent", { sparklineField: "points" }), stat("failed")];
    renderDashboard(dashboard("strip", statGroup("kpis", stats)), {
      "demo:query:kpi:sent": answer({ value: 1200, points: dayPoints([1, 2, 3]) }),
      "demo:query:kpi:failed": answer({ value: 7 }),
    });
    await waitFor(() => screen.getByText("1,200"));
    const strip = screen.getByTestId("dashboard-panel-kpis");
    within(strip).getByText("demo:sent");
    within(strip).getByText("7");
    expect(strip.querySelector("svg path")).not.toBeNull();
    expect(screen.queryByRole("heading")).toBeNull();
  });
});

describe("dashboard list columns", () => {
  const listDashboard = (panel: Panel) => dashboard("lists", panel);

  test("bar columns render bar + percent, badge columns a toned pill", async () => {
    const columns = [
      column("name"),
      column("share", { display: "bar" }),
      column("state", { display: "badge", badgeToneField: "stateTone" }),
    ];
    const row = { id: "j1", name: "Nightly", share: 0.5, state: "Failed", stateTone: "negative" };
    renderDashboard(listDashboard(list("jobs", columns)), {
      "demo:query:jobs:list": rowsPage(row),
    });
    await waitFor(() => screen.getByText("Nightly"));
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("50");
    screen.getByText("50%");
    const badge = screen.getByText("Failed");
    expect(badge.className).toContain("bg-status-bad-surface");
  });

  test("emptyPlaceholder false leaves an empty cell blank, the default draws one", async () => {
    const columns = [column("name"), column("note", { emptyPlaceholder: false }), column("other")];
    renderDashboard(listDashboard(list("notes", columns)), {
      "demo:query:notes:list": rowsPage({ id: "n1", name: "Nightly", note: "", other: "" }),
    });
    await waitFor(() => screen.getByText("Nightly"));
    const placeholders = screen.getAllByText(EMPTY_VALUE_PLACEHOLDER);
    expect(placeholders).toHaveLength(1);
  });

  test("button columns draw the cell link as a button; showHeader false, no header", async () => {
    const action = column("action", {
      display: "button",
      linkScreenField: "actionScreen",
      linkParamsField: "actionParams",
    });
    const panel = list("todo", [column("name"), action], { showHeader: false });
    renderDashboard(listDashboard(panel), {
      "demo:query:todo:list": rowsPage({
        id: "t1",
        name: "Invoice 1",
        action: "Remind",
        actionScreen: "invoice-detail",
        actionParams: { entityId: "t1" },
      }),
    });
    await waitFor(() => screen.getByText("Invoice 1"));
    const link = screen.getByRole("link", { name: "Remind" });
    for (const token of LINK_BUTTON_CLASS.split(" ")) expect(link.className).toContain(token);
    expect(screen.queryByRole("columnheader")).toBeNull();
  });

  test.each([
    { showHeader: false, stacks: true },
    { showHeader: undefined, stacks: false },
  ])("showHeader $showHeader: stacking below sm is $stacks", async ({ showHeader, stacks }) => {
    const panel = list("todo", [column("name")], {
      ...(showHeader !== undefined && { showHeader }),
    });
    renderDashboard(listDashboard(panel), {
      "demo:query:todo:list": rowsPage({ id: "t1", name: "Invoice 1" }),
    });
    const cell = await screen.findByText("Invoice 1");
    const row = cell.closest("tr");
    expect(row?.className.includes("max-sm:grid")).toBe(stacks);
    expect(cell.closest("td")?.className.includes("max-sm:block")).toBe(stacks);
    expect(row?.closest("table")?.querySelector("thead")?.className ?? "").not.toContain(
      "max-sm:hidden",
    );
  });

  test("datetime columns format ISO strings via the locale, not raw", async () => {
    const columns = [column("name"), column("at", { display: "datetime" })];
    renderDashboard(listDashboard(list("when", columns)), {
      "demo:query:when:list": rowsPage(
        { id: "w1", name: "Nightly", at: "2026-10-01T12:34:56.789Z" },
        { id: "w2", name: "Weekly", at: "not-a-date" },
      ),
    });
    await waitFor(() => screen.getByText("Nightly"));
    expect(screen.queryByText("2026-10-01T12:34:56.789Z")).toBeNull();
    screen.getByText(/Oct 1, 2026/);
    expect(screen.queryByText("not-a-date")).toBeNull();
  });

  const deadlines = list("deadlines", [
    column("title"),
    column("plantId", { refEntity: "plant", refLabelField: "name" }),
  ]);
  const deadlineHandlers = {
    "demo:query:deadlines:list": rowsPage({ id: "d1", title: "Inspection", plantId: "p-123" }),
    "demo:query:plant:list": rowsPage({ id: "p-123", name: "Boiler house" }),
  };

  test("reference columns show the target's label instead of the stored id", async () => {
    renderDashboard(listDashboard(deadlines), deadlineHandlers);
    await waitFor(() => screen.getByText("Boiler house"));
    expect(screen.queryByText("p-123")).toBeNull();
  });

  test("a reference column links the label to the target's detail screen", async () => {
    const plantDetail = {
      featureName: FEATURE,
      entities: {},
      screens: [{ id: "plant-detail", type: "projectionDetail", detailFor: "plant" }],
    } as unknown as FeatureSchema;
    renderDashboard(listDashboard(deadlines), deadlineHandlers, { appFeatures: [plantDetail] });
    const link = await screen.findByRole("link", { name: "Boiler house" });
    expect(link.getAttribute("href")).toBe("/plant-detail/p-123");
  });

  test("text cells translate i18n keys and leave other strings untouched", async () => {
    renderDashboard(
      listDashboard(list("keys", [column("name")])),
      {
        "demo:query:keys:list": rowsPage(
          { id: "a", name: "kumiko.actions.create" },
          { id: "b", name: "sessions:job:cleanup" },
          { id: "c", name: "plain text" },
        ),
      },
      { locale: "en" },
    );
    await waitFor(() => screen.getByText("plain text"));
    expect(screen.queryByText("kumiko.actions.create")).toBeNull();
    screen.getByText("sessions:job:cleanup");
  });
});

const I18N_TRANSLATIONS: TranslationsByLocale = {
  en: {
    "demo.deploy": "Deploy {env}",
    "demo.price": "Price {amount} since {since}",
    "demo.years": { one: "{count} year", other: "{count} years" },
    "demo.months": { one: "{count} month", other: "{count} months" },
    "demo.duration": "{years} {months}",
    "demo.stat": "{count} open",
    "demo.row": "Task {name}",
    "demo.quota": "Quota {month}",
  },
};

const duration = {
  i18nKey: "demo.duration",
  i18nParams: {
    years: { i18nKey: "demo.years", i18nParams: { count: 1 } },
    months: { i18nKey: "demo.months", i18nParams: { count: 3 } },
  },
};

describe("dashboard translatable panel texts", () => {
  const i18nOptions = { locale: "en", translations: I18N_TRANSLATIONS } as const;
  const renderText = (panel: Panel, handlers: Readonly<Record<string, Handler>>) =>
    renderDashboard(dashboard("texts", panel), handlers, i18nOptions);
  const feedRows = feed("feed", { query: "demo:query:feed:rows" });

  test("a plain string stays unchanged, an i18n object is translated with params", async () => {
    const sub = { i18nKey: "demo.stat", i18nParams: { count: 4 } };
    renderText(stat("plain", { subField: "sub" }), {
      "demo:query:kpi:plain": answer({ value: "99 %", sub }),
    });
    await waitFor(() => screen.getByText("99 %"));
    screen.getByText("4 open");
  });

  test("a stat value can be an i18n object", async () => {
    renderText(stat("dur"), { "demo:query:kpi:dur": answer({ value: duration }) });
    await waitFor(() => screen.getByText("1 year 3 months"));
  });

  test("nested plural params and money/date params resolve before translation", async () => {
    const price = {
      i18nKey: "demo.price",
      i18nParams: {
        amount: { kind: "money", amountMinor: 123456, currency: "EUR" },
        since: { kind: "date", atMs: Date.UTC(2026, 0, 15, 12) },
      },
    };
    const rows = [{ primary: price, trailing: duration }, { primary: "Plain row" }];
    renderText(feedRows, { "demo:query:feed:rows": answer({ rows }) });
    await waitFor(() => screen.getByText("Price €1,234.56 since Jan 15, 2026"));
    screen.getByText("1 year 3 months");
    screen.getByText("Plain row");
  });

  test("progress-list label and value are translated", async () => {
    const label = { i18nKey: "demo.row", i18nParams: { name: "A" } };
    renderText(progressList("prog", "demo:query:prog:rows"), {
      "demo:query:prog:rows": answer({ rows: [{ label, value: duration, fraction: 0.5 }] }),
    });
    await waitFor(() => screen.getByText("Task A"));
    screen.getByText("1 year 3 months");
  });

  test("progress-list title takes its labelParams from fields of the query answer", async () => {
    const quota = progressList("quota", "demo:query:quota:rows", {
      label: "demo.quota",
      labelParams: { month: "monthName" },
    });
    renderText(quota, {
      "demo:query:quota:rows": answer({
        monthName: "November",
        rows: [{ label: "Offers", value: "3", fraction: 0.3 }],
      }),
    });
    await waitFor(() => screen.getByText("Quota November"));
  });

  test("an unknown object falls back to a placeholder instead of crashing", async () => {
    renderText(feedRows, {
      "demo:query:feed:rows": answer({ rows: [{ primary: { nonsense: true } }] }),
    });
    await waitFor(() => screen.getByText("—"));
  });

  const deploy = (env: string) => ({
    atMs: day2,
    label: { i18nKey: "demo.deploy", i18nParams: { env } },
  });

  test.each([
    [
      "stacked-area" as const,
      { series: [series("a", "Plan", [1, 2, 3])], markers: [deploy("prod")] },
      "Deploy prod",
    ],
    [
      "timeseries" as const,
      { points: dayPoints([1, 3, 2]), markers: [deploy("stage")] },
      "Deploy stage",
    ],
  ])("%s marker labels are translated", async (chart, data, expected) => {
    renderDashboard(
      chartScreen(chart),
      chartData({ windowStartMs: day1, windowEndMs: day3, ...data }),
      i18nOptions,
    );
    await waitFor(() => screen.getByTestId("chart-marker-item"));
    expect(screen.getByTestId("chart-marker-item").textContent).toContain(expected);
  });
});

describe("dashboard currency valueFormat and scrollable charts", () => {
  const eur = { kind: "currency", currency: "EUR" } as const;

  test("stat values from minor units render as currency", async () => {
    renderDashboard(
      dashboard("money", stat("revenue", { valueFormat: eur })),
      { "demo:query:kpi:revenue": answer({ value: 123456 }) },
      { locale: "en" },
    );
    await waitFor(() => screen.getByText("€1,234.56"));
  });

  test("chart legend totals and y ticks use the currency; fractionDigits trims", async () => {
    renderDashboard(
      chartScreen("stacked-bars", { valueFormat: { ...eur, fractionDigits: 0 } }),
      chartData({
        windowStartMs: day1,
        windowEndMs,
        series: [series("ok", "Income", [50000, 50000, 0])],
      }),
      { locale: "en" },
    );
    await waitFor(() => screen.getByTestId("chart-legend-ok"));
    within(screen.getByTestId("chart-legend-ok")).getByText("€1,000");
    expect(chartText()).toContain("€500");
  });

  const manyBuckets = Array.from({ length: 30 }, (_, i) => ({
    atMs: day1 + i * DAY,
    value: i + 1,
  }));
  const wideArea = {
    windowStartMs: day1,
    windowEndMs: day1 + 29 * DAY,
    series: [{ key: "a", label: "Plan", points: manyBuckets }],
    todayMs: day1 + 10 * DAY,
  };

  test("scrollable stacked-area scrolls wider than 100% for many buckets", async () => {
    renderDashboard(chartScreen("stacked-area", { scrollable: true }), chartData(wideArea));
    await waitFor(() => screen.getByTestId("chart-scroll-container"));
    const content = screen.getByTestId("chart-scroll-content");
    expect(content.style.minWidth).toBe("100%");
    expect(Number.parseInt(content.style.width, 10)).toBeGreaterThan(300);
    screen.getByTestId("chart-today-line");
  });

  test("a stacked-area chart without scrollable has no scroll container", async () => {
    renderDashboard(chartScreen("stacked-area"), chartData(wideArea));
    await waitFor(() => screen.getByTestId("dashboard-chart-main"));
    expect(screen.queryByTestId("chart-scroll-container")).toBeNull();
  });
});

describe("dashboard panel gates (visibleWhen)", () => {
  const GATE = { query: "demo:query:portfolio:state", field: "state", eq: "filled" } as const;
  const gated = { visibleWhen: GATE };
  const gatedScreen: DashboardScreenDefinition = {
    ...dashboard(
      "gated",
      stat("always"),
      stat("total", gated),
      stat("global", { ignoreScreenFilter: true, ...gated }),
      statGroup("kpis", [stat("child", { ignoreScreenFilter: true })], gated),
      feed("events", gated),
      progressList("progress", "demo:query:prog:rows", gated),
    ),
    filter: regionFilter,
  };
  const panelHandlers = {
    "demo:query:kpi:always": answer({ value: "always-value" }),
    "demo:query:kpi:total": answer({ value: "total-value" }),
    "demo:query:kpi:global": answer({ value: "global-value" }),
    "demo:query:kpi:child": answer({ value: "child-value" }),
    "demo:query:feed:events": answer({ rows: [{ primary: "event-row" }] }),
    "demo:query:prog:rows": answer({
      rows: [{ label: "progress-row", value: "1", fraction: 0.5 }],
    }),
  };
  const renderGated = (gate: Handler) =>
    renderDashboard(gatedScreen, { ...panelHandlers, [GATE.query]: gate });
  const GATED_IDS = ["total", "global", "kpis", "events", "progress"] as const;

  test("unmet gate hides panels, their queries never run; one gate query per payload", async () => {
    window.history.replaceState(null, "", "/gated?region=eu");
    const { calls } = renderGated(answer({ state: "empty" }));
    await waitFor(() => screen.getByText("always-value"));
    const gateCalls = () => calls.filter((c) => c.type === GATE.query);
    await waitFor(() => expect(gateCalls().length).toBeGreaterThan(1));
    for (const id of GATED_IDS) expect(screen.queryByTestId(`dashboard-panel-${id}`)).toBeNull();
    const panelQueries = ["total", "global", "child"].map((id) => `demo:query:kpi:${id}`);
    expect(calls.some((c) => panelQueries.includes(c.type))).toBe(false);
    expect(calls.some((c) => c.type === "demo:query:feed:events")).toBe(false);
    const gatePayloads = new Set(gateCalls().map((c) => JSON.stringify(c.payload)));
    expect([...gatePayloads].sort()).toEqual(
      [JSON.stringify({}), JSON.stringify({ region: "eu" })].sort(),
    );
  });

  test("a met gate renders every gated panel", async () => {
    window.history.replaceState(null, "", "/gated?region=eu");
    renderGated(answer({ state: "filled" }));
    const values = ["total-value", "global-value", "child-value", "event-row", "progress-row"];
    for (const text of values) await waitFor(() => screen.getByText(text));
  });

  test("retrying a failed gate query reveals the gated panel", async () => {
    renderGated(failsOnce({ state: "filled" }));
    const cell = await waitFor(() => screen.getByTestId("dashboard-panel-events"));
    await userEvent.click(within(cell).getByRole("button"));
    await waitFor(() => screen.getByText("event-row"));
  });

  test("a failing gate query shows the error in the panel's cell, not dropping it", async () => {
    renderGated(() => failure);
    await waitFor(() => within(screen.getByTestId("dashboard-panel-events")).getByRole("alert"));
    expect(screen.queryByText("event-row")).toBeNull();
  });
});

function KpiIcon(): ReactNode {
  return <svg data-testid="kpi-icon" aria-hidden="true" />;
}

describe("dashboard stat-group subtitle, strip icons and progress sub line", () => {
  test("a labeled stat-group shows its subtitle under the title", async () => {
    const group = statGroup("net-worth", [stat("assets")], {
      label: "demo:net-worth",
      subtitle: "demo:net-worth-sub",
    });
    renderDashboard(dashboard("group", group), {
      "demo:query:kpi:assets": answer({ value: "120.000 €" }),
    });
    await waitFor(() => screen.getByText("120.000 €"));
    within(screen.getByTestId("dashboard-panel-net-worth")).getByText("demo:net-worth-sub");
  });

  const labeledGroup = (id: string, valueCount: number, span?: "half" | "full") => {
    const stats = Array.from({ length: valueCount }, (_, index) =>
      stat(`${id}-${index}`, { query: "demo:query:kpi:any" }),
    );
    return statGroup(id, stats, { label: `demo:${id}`, ...(span !== undefined && { span }) });
  };
  const anyKpi = { "demo:query:kpi:any": answer({ value: "1" }) };

  test("a stat-group takes span half, default stays the full row", async () => {
    const panels = [labeledGroup("narrow", 2, "half"), labeledGroup("wide", 2)];
    renderDashboard(dashboard("group-span", ...panels), anyKpi);
    await waitFor(() => expect(panelCell("narrow")).toContain("lg:col-span-6"));
    expect(panelCell("wide")).toContain("lg:col-span-12");
  });

  test("a labeled stat-group wraps its tiles by available width", async () => {
    const panels = [labeledGroup("one", 1), labeledGroup("three", 3)];
    renderDashboard(dashboard("group-cols", ...panels), anyKpi);
    const grid = (id: string) =>
      screen.getByTestId(`dashboard-panel-${id}`).querySelector("section.grid")?.className ?? "";
    await waitFor(() => expect(grid("three")).toContain("auto-fit"));
    expect(grid("one")).toContain("auto-fit");
  });

  test("an unlabeled stat-group keeps each child's icon and accent color", async () => {
    const debt = stat("debt", {
      icon: { react: { __component: "kpi-icon" } },
      accentColor: "#123456",
    });
    renderDashboard(
      dashboard("strip", statGroup("kpis", [debt])),
      { "demo:query:kpi:debt": answer({ value: "90.000 €" }) },
      { extensionSections: { "kpi-icon": KpiIcon } },
    );
    await waitFor(() => screen.getByTestId("kpi-icon"));
    const chip = screen.getByTestId("kpi-icon").parentElement;
    expect(chip?.getAttribute("style") ?? "").toContain("#123456");
    within(screen.getByTestId("dashboard-panel-debt")).getByText("demo:debt");
  });

  const progScreen = dashboard("prog", progressList("prog", "demo:query:prog:rows"));

  test("a progress row sub line is translated", async () => {
    const sub = { i18nKey: "demo.paid", i18nParams: { pct: 40 } };
    const row = { label: "Baudarlehen", value: "42.000 €", fraction: 0.4, sub };
    renderDashboard(
      progScreen,
      { "demo:query:prog:rows": answer({ rows: [row] }) },
      { locale: "en", translations: { en: { "demo.paid": "{pct} % paid off" } } },
    );
    await waitFor(() => screen.getByText("40 % paid off"));
  });

  describe("progress-list used/limit rows", () => {
    const renderProgressRows = (...rows: readonly Record<string, unknown>[]) =>
      renderDashboard(progScreen, { "demo:query:prog:rows": answer({ rows }) }, { locale: "en" });
    const barFill = () => screen.getByRole("progressbar").firstElementChild;

    test("shows used / limit with locale number format and fills used / limit", async () => {
      renderProgressRows({ label: "Users", used: 1234, limit: 5000 });
      const value = await screen.findByText("1,234 / 5,000");
      expect(value.className).not.toContain("text-status-critical");
      const fill = barFill();
      expect(fill?.getAttribute("style")).toContain("width: 24.68%");
      expect(fill?.className).not.toContain("bg-status-critical");
    });

    test("limit null shows unlimited and renders no bar", async () => {
      renderProgressRows({ label: "Users", used: 12, limit: null });
      await screen.findByText("12 / unlimited");
      expect(screen.queryByRole("progressbar")).toBeNull();
    });

    test("used >= limit turns bar and value danger", async () => {
      renderProgressRows({ label: "Users", used: 5, limit: 5 });
      const value = await screen.findByText("5 / 5");
      expect(value.className).toContain("text-status-critical");
      const fill = barFill();
      expect(fill?.className).toContain("bg-status-critical");
      expect(fill?.getAttribute("style")).toContain("width: 100%");
    });

    test("limit 0 fills the bar completely", async () => {
      renderProgressRows({ label: "Users", used: 0, limit: 0 });
      await screen.findByText("0 / 0");
      expect(barFill()?.getAttribute("style")).toContain("width: 100%");
    });

    test("an explicit tone wins over the automatic one", async () => {
      renderProgressRows(
        { label: "A", used: 9, limit: 5, tone: "default" },
        { label: "B", used: 1, limit: 5, tone: "danger" },
      );
      const exhausted = await screen.findByText("9 / 5");
      expect(exhausted.className).not.toContain("text-status-critical");
      expect(screen.getByText("1 / 5").className).toContain("text-status-critical");
    });

    test("fraction rows keep value and fraction and never get an automatic tone", async () => {
      renderProgressRows({ label: "Loan", value: "42.000 €", fraction: 1 });
      const value = await screen.findByText("42.000 €");
      expect(value.className).not.toContain("text-status-critical");
      const fill = barFill();
      expect(fill?.getAttribute("style")).toContain("width: 100%");
      expect(fill?.className).not.toContain("bg-status-critical");
    });

    test("a half-filled used/limit pair falls back to fraction mode", async () => {
      renderProgressRows({ label: "Loan", value: "x", fraction: 0.5, used: 3 });
      await screen.findByText("x");
    });
  });
});

const rangeButton = (name: string) =>
  within(screen.getByTestId("dashboard-chart-range-main")).getByRole("button", { name });

describe("dashboard stacked-area lines, marker kinds and ranges", () => {
  const MONTH_COUNT = 37;
  const jan2026 = Date.UTC(2026, 0, 1);
  const monthAt = (index: number) => Date.UTC(2026, index, 1);
  const monthly = (value: (index: number) => number) =>
    Array.from({ length: MONTH_COUNT }, (_, i) => ({ atMs: monthAt(i), value: value(i) }));
  const planPayload = {
    windowStartMs: jan2026,
    windowEndMs: monthAt(MONTH_COUNT - 1),
    todayMs: jan2026,
    series: [{ key: "remaining", label: "demo:remaining", points: monthly((i) => 1000 - i * 10) }],
    lines: [
      { key: "rent", label: "demo:rent", points: monthly(() => 400) },
      { key: "rent-min", label: "demo:rent-min", dashed: true, points: monthly(() => 300) },
    ],
    markers: [
      { atMs: monthAt(6), label: "Extra", kind: "extra" },
      { atMs: monthAt(30), label: "Payoff", kind: "payoff" },
      { atMs: monthAt(8), label: "Unknown kind", kind: "nope" },
    ],
  };
  const yearRanges = {
    options: [
      { value: "1y", label: "demo:range-1y", months: 12 },
      { value: "max", label: "demo:range-max" },
    ],
    default: "1y",
  };
  const renderPlan = (extra: Record<string, unknown>, todayMs: number = jan2026) =>
    renderDashboard(chartScreen("stacked-area", extra), chartData({ ...planPayload, todayMs }));
  const lineSegments = () => screen.getByTestId("chart-line-rent").getAttribute("d")?.match(/L /g);

  test("lines and marker kinds render with translated labels and configured colors", async () => {
    renderPlan({
      seriesColors: { remaining: "var(--color-debt)", rent: "var(--color-rent)" },
      markerKinds: { extra: { color: "var(--color-extra)" }, payoff: { tone: "positive" } },
      legendTotals: false,
    });
    await waitFor(() => screen.getByTestId("chart-line-rent"));
    expect(screen.getByTestId("chart-line-rent").getAttribute("stroke")).toBe("var(--color-rent)");
    expect(screen.getByTestId("chart-line-rent-min").getAttribute("stroke-dasharray")).toBe("6 4");
    expect(screen.getByTestId("chart-legend-line-rent").textContent).toBe("demo:rent");
    expect(screen.getByTestId("chart-legend-remaining").textContent).toBe("demo:remaining");
    const guides = screen.getAllByTestId("chart-marker-guide");
    expect(guides.map((g) => g.getAttribute("stroke"))).toEqual([
      "var(--color-extra)",
      "var(--color-status-ok)",
    ]);
    expect(screen.getAllByTestId("chart-marker-pin")).toHaveLength(3);
  });

  test("the range switch windows bands, lines and markers; max shows everything", async () => {
    renderPlan({ ranges: yearRanges });
    await waitFor(() => screen.getByTestId("chart-line-rent"));
    const rangeSwitch = screen.getByTestId("dashboard-chart-range-main");
    expect(rangeSwitch.closest("header")).not.toBeNull();
    expect(screen.getAllByTestId("chart-marker-pin")).toHaveLength(2);
    expect(lineSegments()).toHaveLength(12);
    await userEvent.click(rangeButton("demo:range-max"));
    await waitFor(() => expect(screen.getAllByTestId("chart-marker-pin")).toHaveLength(3));
    expect(lineSegments()).toHaveLength(MONTH_COUNT - 1);
  });

  test("a filter change that adds a gate query keeps the chart's range selection", async () => {
    window.history.replaceState(null, "", "/charts");
    const gate = { query: "demo:query:portfolio:state", field: "state", eq: "filled" } as const;
    const base = chartScreen("stacked-area", { ranges: yearRanges });
    const screenWithGates: DashboardScreenDefinition = {
      ...base,
      filter: regionFilter,
      panels: [
        ...base.panels,
        stat("scoped", { visibleWhen: gate }),
        stat("global", { ignoreScreenFilter: true, visibleWhen: gate }),
      ],
    };
    const { calls } = renderDashboard(screenWithGates, {
      ...chartData(planPayload),
      [gate.query]: answer({ state: "filled" }),
      "demo:query:kpi:scoped": answer({ value: "scoped-value" }),
      "demo:query:kpi:global": answer({ value: "global-value" }),
    });
    await waitFor(() => screen.getByTestId("chart-line-rent"));
    const max = rangeButton("demo:range-max");
    await userEvent.click(max);
    await waitFor(() => expect(pressed(max)).toBe("true"));

    act(() => {
      window.history.pushState(null, "", "/charts?region=eu");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await waitFor(() =>
      expect(calls.some((c) => c.type === gate.query && c.payload["region"] === "eu")).toBe(true),
    );
    await waitFor(() => screen.getByText("scoped-value"));
    expect(pressed(rangeButton("demo:range-max"))).toBe("true");
  });

  test("brush scrubs the window by keyboard and deselects the header range switch", async () => {
    renderPlan({ brush: true, ranges: yearRanges });
    await waitFor(() => screen.getByTestId("dashboard-chart-main-brush"));
    const rangeSwitch = screen.getByTestId("dashboard-chart-range-main");
    expect(rangeSwitch.closest("header")).not.toBeNull();
    expect(screen.getByTestId("dashboard-chart-main").contains(rangeSwitch)).toBe(false);
    const oneYear = rangeButton("demo:range-1y");
    expect(pressed(oneYear)).toBe("true");
    const [startHandle] = screen.getAllByRole("slider");
    if (startHandle === undefined) throw new Error("start handle missing");
    fireEvent.keyDown(startHandle, { key: "ArrowRight" });
    await waitFor(() => expect(pressed(oneYear)).toBe("false"));
    await userEvent.click(oneYear);
    await waitFor(() => expect(pressed(oneYear)).toBe("true"));
  });

  test("brush alone starts at today and renders no range switch", async () => {
    renderPlan({ brush: true }, monthAt(12));
    await waitFor(() => screen.getByTestId("dashboard-chart-main-brush"));
    expect(screen.queryByTestId("dashboard-chart-range-main")).toBeNull();
    expect(screen.getAllByRole("slider")[0]?.getAttribute("aria-valuenow")).toBe("12");
  });

  test("initialWindow from-today overrides the default range; a range click switches", async () => {
    renderPlan({ ranges: yearRanges, initialWindow: "from-today" }, monthAt(12));
    await waitFor(() => screen.getByTestId("chart-line-rent"));
    const rangeSwitch = screen.getByTestId("dashboard-chart-range-main");
    for (const button of within(rangeSwitch).getAllByRole("button")) {
      expect(pressed(button)).toBe("false");
    }
    expect(lineSegments()).toHaveLength(MONTH_COUNT - 1 - 12);
    await userEvent.click(rangeButton("demo:range-1y"));
    await waitFor(() => expect(lineSegments()).toHaveLength(12));
  });

  test("markerLegend legend lists translated marker kinds, not the numbered list", async () => {
    renderPlan({
      markerLegend: "legend",
      markerKinds: {
        extra: { color: "var(--color-extra)", label: "demo:kind-extra" },
        payoff: { tone: "positive", label: "demo:kind-payoff" },
      },
    });
    await waitFor(() => screen.getByTestId("chart-line-rent"));
    expect(screen.queryAllByTestId("chart-marker-item")).toHaveLength(0);
    const entries = screen.getAllByTestId(/^chart-legend-marker-/);
    expect(entries.map((entry) => entry.textContent)).toEqual([
      "demo:kind-extra",
      "demo:kind-payoff",
      "Unknown kind",
    ]);
    expect(screen.getAllByTestId("chart-marker-pin")[0]?.getAttribute("title")).toContain(
      "Extra · ",
    );
  });

  test("a 12 month window labels the axis with day and month only", async () => {
    renderPlan({ ranges: yearRanges });
    await waitFor(() => screen.getByTestId("chart-line-rent"));
    expect(chartText()).not.toContain("2027");
  });

  test("dateFormat month adds the year to the axis labels", async () => {
    renderPlan({ ranges: yearRanges, dateFormat: "month" });
    await waitFor(() => screen.getByTestId("chart-line-rent"));
    expect(chartText()).toContain("2027");
  });
});

describe("dashboard stacked-area panel header and axes", () => {
  const years = [2026, 2027, 2028].map((year) => Date.UTC(year, 0, 1));
  const remaining = (value: (index: number) => number) => ({
    windowStartMs: years[0],
    windowEndMs: years[2],
    series: [
      {
        key: "remaining",
        label: "Remaining",
        points: years.map((atMs, i) => ({ atMs, value: value(i) })),
      },
    ],
  });
  const handlers = chartData({
    ...remaining((i) => 150_000_000 - i * 50_000_000),
    markers: [
      { atMs: years[1], label: "Payoff one" },
      { atMs: years[2], label: "Payoff two" },
    ],
  });
  const eur = { kind: "currency", currency: "EUR" } as const;
  const de = { locale: "de-DE" };
  const moneyArea = chartScreen("stacked-area", { valueFormat: eur, legendTotals: false });

  test("the y axis shows compact currency, not the full amount", async () => {
    renderDashboard(moneyArea, handlers, de);
    const tick = await screen.findByText(/^1,5\sMio\.\s€$/);
    screen.getByText(/^750\.000\s€$/);
    screen.getByText(/^0\s€$/);
    expect(tick.parentElement?.textContent).not.toContain("1.500.000,00");
  });

  test("the tooltip rounds sub-million amounts to whole compact euros", async () => {
    renderDashboard(moneyArea, chartData(remaining(() => 29_898_990)), de);
    const overlay = await screen.findByTestId("chart-tooltip-overlay");
    overlay.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 400, height: 100, right: 400, bottom: 100 }) as DOMRect;
    fireEvent.pointerMove(overlay, { pointerType: "mouse", clientX: 200 });
    const card = screen.getByTestId("chart-tooltip");
    within(card).getByText(/^299\.000\s€$/);
  });

  test("stacked-bars y axis is compact currency while legend totals stay exact", async () => {
    renderDashboard(
      chartScreen("stacked-bars", { valueFormat: eur }),
      chartData({
        windowStartMs: day1,
        windowEndMs,
        series: [series("ok", "Income", [150000000, 0, 0])],
      }),
      de,
    );
    await waitFor(() => screen.getByTestId("chart-legend-ok"));
    await screen.findByText(/^2\sMio\.\s€$/);
    within(screen.getByTestId("chart-legend-ok")).getByText(/^1\.500\.000,00\s€$/);
  });

  test("timeseries y axis uses compact currency", async () => {
    const points = dayPoints([100000000, 150000000, 120000000]);
    renderDashboard(
      chartScreen("timeseries", { valueFormat: eur }),
      chartData({ windowStartMs: day1, windowEndMs: day3, points }),
      de,
    );
    await waitFor(() => screen.getByTestId("dashboard-chart-main"));
    expect(chartText()).toMatch(/Mio\./);
    expect(chartText()).not.toContain("1.500.000,00");
  });

  test("timeseries unit is shown once on the y axis without a valueFormat", async () => {
    renderDashboard(
      chartScreen("timeseries", { unit: "demo:unit-ms" }),
      chartData({ windowStartMs: day1, windowEndMs: day3, points: dayPoints([120, 560, 300]) }),
      { locale: "en", translations: { en: { "demo:unit-ms": "ms" } } },
    );
    const unit = await screen.findByTestId("dashboard-chart-main-y-unit");
    expect(unit.textContent).toBe("ms");
    expect(screen.getAllByTestId("dashboard-chart-main-y-unit")).toHaveLength(1);
    const tickLabels = [...document.querySelectorAll("[data-y-label]")].map((n) => n.textContent);
    expect(tickLabels.length).toBe(3);
    for (const label of tickLabels) expect(label).not.toContain("ms");
  });

  test("the subtitle sits in its own element at the right end of the header", async () => {
    renderDashboard(chartScreen("stacked-area", { subtitle: "demo:chart-subtitle" }), handlers);
    const subtitle = await screen.findByText("demo:chart-subtitle");
    const header = subtitle.closest("header");
    expect(header).not.toBeNull();
    expect(subtitle.getAttribute("data-slot")).toBe("panel-subtitle");
    expect(subtitle.parentElement?.className).toContain("ml-auto");
    expect(header?.contains(screen.getByRole("heading", { name: "demo:chart" }))).toBe(true);
  });

  test("markerLabels is passed through to the chart", async () => {
    renderDashboard(chartScreen("stacked-area", { markerLabels: true }), handlers);
    const labels = await screen.findAllByTestId("chart-marker-label");
    expect(labels.map((label) => label.textContent)).toEqual(["Payoff one", "Payoff two"]);
  });

  test("marker labels are absent without markerLabels", async () => {
    renderDashboard(chartScreen("stacked-area"), handlers);
    await screen.findByTestId("dashboard-chart-main");
    expect(screen.queryByTestId("chart-marker-label")).toBeNull();
  });

  test("the pill of ranges.default is active", async () => {
    const ranges = {
      options: [
        { value: "y1", label: "1 Y", months: 12 },
        { value: "max", label: "Max" },
      ],
      default: "max",
    };
    renderDashboard(chartScreen("stacked-area", { ranges }), handlers);
    await screen.findByTestId("dashboard-chart-range-main");
    expect(pressed(rangeButton("Max"))).toBe("true");
    expect(pressed(rangeButton("1 Y"))).toBe("false");
  });
});

describe("dashboard text panel", () => {
  const textPanel = (
    id: string,
    blocks: readonly unknown[],
    extra: Record<string, unknown> = {},
  ): DashboardScreenDefinition =>
    ({
      id: "help",
      type: "dashboard",
      panels: [{ kind: "text", id, blocks, ...extra }],
    }) as DashboardScreenDefinition;

  const title = { label: "demo.help.title" };
  const introBlocks = [
    { kind: "heading", text: "demo.help.heading" },
    { kind: "paragraph", text: "demo.help.body" },
    { kind: "paragraph", text: "demo.help.strong", emphasis: "strong" },
    { kind: "list", items: ["demo.help.item-1", "demo.help.item-2"] },
    { kind: "code", code: "curl -H 'x-demo: demo.help.heading' <url>" },
    { kind: "hint", text: "demo.help.hint" },
  ];
  const textOptions = {
    locale: "en",
    translations: {
      en: {
        "demo.help.title": "Getting started",
        "demo.help.heading": "Step one",
        "demo.help.body": "Create a key.",
        "demo.help.strong": "Keep it secret.",
        "demo.help.item-1": "First item",
        "demo.help.item-2": "Second item",
        "demo.help.hint": "Takes a minute.",
      },
    },
  };

  test("a lead paragraph renders larger than the muted default", async () => {
    const lead = { kind: "paragraph", text: "demo.help.body", emphasis: "lead" };
    renderDashboard(textPanel("intro", [lead], title), {}, textOptions);
    const paragraph = await screen.findByText("Create a key.");
    expect(paragraph.className).toContain("text-[17px]");
  });

  test("identical blocks and list entries render once each, no duplicate keys", async () => {
    const consoleError = spyOn(console, "error").mockImplementation(() => {});
    try {
      const hint = { kind: "hint", text: "demo.help.hint" };
      const items = ["demo.help.item-1", "demo.help.item-1"];
      const blocks = [hint, { ...hint }, { kind: "list", items }];
      renderDashboard(textPanel("dup", blocks), {}, textOptions);
      const panel = await screen.findByTestId("dashboard-panel-dup");
      expect(panel.querySelectorAll("[data-block=hint]")).toHaveLength(2);
      expect(within(panel).getAllByRole("listitem")).toHaveLength(2);
      const keyWarnings = consoleError.mock.calls.filter((call) =>
        String(call[0]).includes("same key"),
      );
      expect(keyWarnings).toHaveLength(0);
    } finally {
      consoleError.mockRestore();
    }
  });

  test("renders every block kind with translated text and the code verbatim", async () => {
    renderDashboard(textPanel("intro", introBlocks, title), {}, textOptions);
    const panel = await screen.findByTestId("dashboard-panel-intro");
    within(panel).getByText("Getting started");
    within(panel).getByRole("heading", { name: "Step one" });
    const paragraphs = [...panel.querySelectorAll("[data-block=paragraph]")];
    expect(paragraphs.map((p) => p.textContent)).toEqual(["Create a key.", "Keep it secret."]);
    expect(paragraphs[0]?.className).toContain("text-muted-foreground");
    expect(paragraphs[1]?.className).toContain("font-medium");
    const items = within(panel).getAllByRole("listitem");
    expect(items.map((li) => li.textContent)).toEqual(["First item", "Second item"]);
    const code = panel.querySelector("pre > code");
    expect(code?.textContent).toBe("curl -H 'x-demo: demo.help.heading' <url>");
    expect(panel.querySelector("pre")?.className).toContain("overflow-x-auto");
    expect(panel.querySelector("[data-block=hint]")?.textContent).toBe("Takes a minute.");
  });

  test("renders without a label as a plain card", async () => {
    renderDashboard(textPanel("intro", introBlocks, { label: undefined }), {}, textOptions);
    const panel = await screen.findByTestId("dashboard-panel-intro");
    expect(panel.querySelector("h2")).toBeNull();
    within(panel).getByText("Create a key.");
  });

  test.each([
    [false, false],
    [true, true],
  ])("visibleWhen gate result %p makes the panel visible: %p", async (gateValue, visible) => {
    const visibleWhen = { query: "demo:query:gate", field: "ok", eq: true };
    const { calls } = renderDashboard(
      textPanel("intro", introBlocks, { ...title, visibleWhen }),
      { "demo:query:gate": answer({ ok: gateValue }) },
      textOptions,
    );
    await waitFor(() => expect(calls.some((c) => c.type === "demo:query:gate")).toBe(true));
    if (visible) {
      await screen.findByTestId("dashboard-panel-intro");
    } else {
      await act(async () => {
        await Promise.resolve();
      });
      expect(screen.queryByTestId("dashboard-panel-intro")).toBeNull();
    }
  });
});

describe("dashboard feed showTotal", () => {
  const rows = { rows: [{ primary: "A" }, { primary: "B" }] };
  const renderFeed = (data: unknown) =>
    renderDashboard(
      dashboard("board", feed("dates", { showTotal: { text: "demo:count" } })),
      { "demo:query:feed:dates": answer(data) },
      { locale: "en", translations: { en: { "demo:count": "{total}" } } },
    );

  test("a custom text shows the rows count in the panel head", async () => {
    renderFeed(rows);
    const head = await screen.findByText("2");
    expect(head.getAttribute("data-slot")).toBe("panel-subtitle");
  });

  test("the query's total wins over the rows returned", async () => {
    renderFeed({ ...rows, total: 7 });
    await screen.findByText("7");
  });
});

describe("dashboard list showTotal, footer link and stat-group link", () => {
  const nowList = list("now", ["name"], {
    query: "demo:query:jobs:list",
    showTotal: true,
    footerLink: { label: "demo:all-jobs", screen: "jobs" },
  });
  const counts = statGroup("counts", [stat("late")], {
    label: "demo:counts",
    layout: "strip",
    link: { label: "demo:open-jobs", screen: "jobs" },
  });
  const listScreen = dashboard("board", nowList, counts);
  const late = { "demo:query:kpi:late": answer({ value: "3" }) };
  const twoOfFive = answer({ rows: [{ name: "A" }, { name: "B" }], total: 5 });

  test("shows 'n of m', the remaining count and both links", async () => {
    renderDashboard(listScreen, { "demo:query:jobs:list": twoOfFive, ...late });
    await waitFor(() => screen.getByTestId("dashboard-list-more"));
    expect(screen.getByTestId("dashboard-list-more").textContent).toContain("3");
    expect(screen.getByTestId("dashboard-list-footer-link").textContent).toBe("demo:all-jobs");
    expect(screen.getByTestId("dashboard-stat-group-link").textContent).toContain("demo:open-jobs");
  });

  test("without a total no remaining count is shown", async () => {
    renderDashboard(listScreen, {
      "demo:query:jobs:list": answer({ rows: [{ name: "A" }] }),
      ...late,
    });
    await waitFor(() => screen.getByTestId("dashboard-list-footer-link"));
    expect(screen.queryByTestId("dashboard-list-more")).toBeNull();
  });

  test("a footerLink without label shows only the remaining count, no link", async () => {
    renderDashboard(
      { ...listScreen, panels: [{ ...nowList, footerLink: { screen: "jobs" } }] },
      { "demo:query:jobs:list": twoOfFive },
    );
    await waitFor(() => screen.getByTestId("dashboard-list-more"));
    expect(screen.getByTestId("dashboard-list-more").textContent).toContain("3");
    expect(screen.queryByTestId("dashboard-list-footer-link")).toBeNull();
  });
});

const kpiA = (id: string, extra: Partial<PanelOf<"stat">> = {}) =>
  stat(id, { query: "demo:query:kpi:a", valueField: "v", ...extra });
const sevenFromKpiA = { "demo:query:kpi:a": answer({ v: "7" }) };

describe("dashboard board gaps: cards layout, subtitle fallback, gated tiles", () => {
  test("a stat-group with layout cards and no label renders cards without a heading", async () => {
    const group = statGroup("plain", [kpiA("a")], { layout: "cards" });
    renderDashboard(dashboard("cards", group), sevenFromKpiA);
    await waitFor(() => screen.getByText("7"));
    const panel = screen.getByTestId("dashboard-panel-plain");
    expect(panel.querySelector("h2")).toBeNull();
    expect(panel.querySelector("section.grid")?.className).toContain("auto-fit");
  });

  test("a list panel shows its static subtitle while loading, and no footer link", async () => {
    const panel = list("now", ["name"], {
      subtitle: "demo:now-sub",
      query: "demo:query:jobs:list",
      footerLink: { label: "demo:all-jobs", screen: "jobs" },
    });
    renderDashboard(dashboard("loading", panel), { "demo:query:jobs:list": never });
    await waitFor(() => screen.getByText("demo:now-sub"));
    expect(screen.queryByTestId("dashboard-list-footer-link")).toBeNull();
  });

  test("a stat tile whose navigate target the user may not open is hidden", async () => {
    const locked = kpiA("locked", { navigate: { screen: "secret" } });
    renderDashboard(dashboard("gate", locked, kpiA("open")), sevenFromKpiA, {
      appFeatures: [secretFeature],
    });
    await waitFor(() => screen.getByTestId("dashboard-panel-open"));
    expect(screen.queryByTestId("dashboard-panel-locked")).toBeNull();
  });
});

describe("dashboard titled stat strip with a gated tile", () => {
  test("a tile the user may not open leaves no empty cell in the strip", async () => {
    const stats = [kpiA("locked", { navigate: { screen: "secret" } }), kpiA("open")];
    const counts = statGroup("counts", stats, { label: "demo:counts", layout: "strip" });
    renderDashboard(dashboard("gated-strip", counts), sevenFromKpiA, {
      appFeatures: [secretFeature],
    });
    const group = await screen.findByTestId("dashboard-panel-counts");
    await waitFor(() => within(group).getByText("demo:open"));
    expect(within(group).queryByText("demo:locked")).toBeNull();
    const cells = group.querySelectorAll(".items-stretch > div");
    expect(cells).toHaveLength(1);
    expect(group.style.getPropertyValue("--stat-count")).toBe("1");
  });
});

describe("dashboard stat-group strip with a group link and a navigating tile", () => {
  test("the tile with its own navigate sits above the group link's overlay", async () => {
    const query = { query: "demo:query:kpi:late", valueField: "v" };
    const stats = [stat("late", { ...query, navigate: { screen: "jobs" } }), stat("open", query)];
    const counts = statGroup("counts", stats, {
      label: "demo:counts",
      layout: "strip",
      link: { label: "demo:open-jobs", screen: "jobs" },
    });
    renderDashboard(dashboard("strip-link", counts), {
      "demo:query:kpi:late": answer({ v: "3" }),
    });
    const link = await screen.findByTestId("dashboard-stat-group-link");
    expect(link.className).toContain("max-sm:after:absolute");
    const group = screen.getByTestId("dashboard-panel-counts");
    const raised = group.querySelectorAll(".max-sm\\:z-10");
    expect(raised).toHaveLength(1);
    within(raised[0] as HTMLElement).getByText("demo:late");
    expect(within(raised[0] as HTMLElement).queryByText("demo:open")).toBeNull();
  });
});

describe("dashboard resultField", () => {
  const OVERVIEW_QUERY = "demo:query:overview:today";
  const statFrom = (field: string) =>
    stat(field, { query: OVERVIEW_QUERY, resultField: "stats", valueField: field });
  const recent = list("recent", ["title"], { query: OVERVIEW_QUERY, resultField: "recent" });
  const overviewScreen = dashboard("overview", statFrom("open"), statFrom("closed"), recent);

  test("panels on one query share one request and each reads its own field", async () => {
    const { calls } = renderDashboard(overviewScreen, {
      [OVERVIEW_QUERY]: answer({
        stats: { open: 3, closed: 8 },
        recent: { rows: [{ title: "Printer broken" }], nextCursor: null, total: 1 },
      }),
    });
    await waitFor(() => screen.getByText("Printer broken"));
    expect(screen.getByTestId("dashboard-panel-open").textContent).toContain("3");
    expect(screen.getByTestId("dashboard-panel-closed").textContent).toContain("8");
    expect(calls.filter((call) => call.type === OVERVIEW_QUERY)).toHaveLength(1);
  });
});
