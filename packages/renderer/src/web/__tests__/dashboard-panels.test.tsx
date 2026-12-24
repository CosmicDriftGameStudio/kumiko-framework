// What every panel shares: loading, empty and error state, spans, gates, filter, range and scope.
import { describe, expect, spyOn, test } from "bun:test";
import type { DashboardScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import {
  button,
  chart,
  type DashboardSetup,
  day1,
  day3,
  dayPoints,
  failsOnce,
  feed,
  findPanel,
  list,
  never,
  noPanel,
  type PanelOf,
  pressed,
  progressList,
  resetBrowserAfterEach,
  showDashboard,
  stat,
  statGroup,
} from "./_dashboard-stage.tsx";
import { type Answer, act, click, mountScreen, screen, waitFor, within } from "./test-utils.tsx";

resetBrowserAfterEach();

const filter = {
  id: "region",
  label: "demo:filter-region",
  kind: "select" as const,
  options: [
    { value: "eu", label: "demo:region-eu" },
    { value: "us", label: "demo:region-us" },
  ],
};
const testId = (part: string) => screen.queryByTestId(`dashboard-board-${part}`);

describe("states", () => {
  const twoPanels = [feed("broken"), feed("healthy")];
  const brokenThenRecovered = () => ({
    broken: failsOnce({ rows: [{ primary: "Recovered" }] }),
    healthy: { rows: [{ primary: "Still here" }] },
  });

  test("without a registered body a placeholder shows", () => {
    mountScreen({ id: "board", type: "dashboard", panels: twoPanels });
    screen.getByTestId("kumiko-screen-dashboard-placeholder");
  });

  test("loading: the header stays visible and a skeleton renders", () => {
    showDashboard(twoPanels, { broken: never, healthy: never });
    screen.getByText("demo:broken");
    expect(screen.getAllByLabelText("Loading…").length).toBeGreaterThan(0);
  });

  test("the skeleton of segment-bars is horizontal rows, not vertical bars", () => {
    showDashboard(chart("segment-bars"), { main: never });
    expect(screen.getByLabelText("Loading…").className).toContain("flex-col");
  });

  test("empty: custom label and hint, default label otherwise", async () => {
    const custom = { emptyLabel: "demo:jobs-empty", emptyHint: "demo:jobs-empty-hint" };
    const empty = { rows: [], nextCursor: null };
    const panels = [list("jobs", ["name"], custom), progressList("goals")];
    showDashboard(panels, { jobs: empty, goals: empty });
    await screen.findByText("demo:jobs-empty");
    screen.getByText("demo:jobs-empty-hint");
    screen.getByText("No entries.");
  });

  test("error: message, retry refetches, a failing panel leaves its sibling alone", async () => {
    const { asked } = showDashboard(twoPanels, brokenThenRecovered());
    await screen.findByText("demo:broken could not be loaded");
    screen.getByText("The other panels are not affected.");
    screen.getByText("Still here");

    const before = asked("broken").length;
    await click(button("Try again"));
    await screen.findByText("Recovered");
    expect(asked("broken").length).toBeGreaterThan(before);
    expect(screen.queryByText("The other panels are not affected.")).toBeNull();
  });

  test("a retry that loads a panel moves the date stamp to the server day", async () => {
    const clock = spyOn(Date, "now");
    clock.mockReturnValue(Date.UTC(2026, 0, 1, 8, 0, 0));
    try {
      showDashboard(twoPanels, brokenThenRecovered());
      await screen.findByText("demo:broken could not be loaded");
      const stampAtRender = testId("updated-at")?.textContent;

      clock.mockReturnValue(Date.UTC(2026, 0, 2, 14, 30, 0));
      await click(button("Try again"));
      await screen.findByText("Recovered");
      await waitFor(() => expect(testId("updated-at")?.textContent).not.toBe(stampAtRender));
    } finally {
      clock.mockRestore();
    }
  });

  test.each<[PanelOf<"list">["span"], string]>([
    [undefined, "lg:col-span-12"],
    ["full", "lg:col-span-12"],
    ["half", "lg:col-span-6"],
    ["third", "lg:col-span-4"],
    ["two-thirds", "lg:col-span-8"],
  ])("span %p puts the panel in a %s cell", async (span, cell) => {
    showDashboard(list("jobs", ["name"], span && { span }));
    expect((await findPanel("jobs")).parentElement?.className).toContain(cell);
  });
});

describe("head of the board", () => {
  const uptime = stat("uptime");
  const answers = { uptime: { value: "99,98 %" } };
  const show = (board: Partial<DashboardScreenDefinition> = {}, setup: DashboardSetup = {}) =>
    showDashboard(uptime, answers, { board, ...setup });

  test("shows no description, the 'as of' stamp unless showUpdatedAt is false", async () => {
    const first = show();
    await screen.findByText("99,98 %");
    screen.getByTestId("dashboard-board");
    expect(testId("description")).toBeNull();
    expect(testId("updated-at")).not.toBeNull();
    first.unmount();

    show({ showUpdatedAt: false });
    await screen.findByText("99,98 %");
    expect(testId("updated-at")).toBeNull();
  });

  test("a plain description is for agents, an i18n key renders translated", async () => {
    const prose = "Live health signals across every monitored service.";
    const plain = show({ description: prose });
    await screen.findByText("99,98 %");
    expect(testId("description")).toBeNull();
    expect(screen.queryByText(prose)).toBeNull();
    plain.unmount();

    const text = "Refreshes every 60 seconds.";
    const translate = (key: string) => (key === "demo:explainer" ? text : key);
    show({ description: "demo:explainer" }, { translate });
    expect(testId("description")?.textContent).toBe(text);
  });
});

describe("filter, timeRange and scope", () => {
  const timeRange = {
    id: "range",
    options: [
      { value: "7d", label: "demo:range-7d" },
      { value: "30d", label: "demo:range-30d" },
    ],
    default: "7d",
  };
  const kpis = [
    stat("scoped"),
    stat("global", { ignoreScreenFilter: true, params: { source: "system" } }),
  ];
  const echo =
    (name: string): Answer =>
    ({ range }) => ({ value: `${name}-${range}` });
  const answers = { scoped: echo("scoped"), global: echo("global") };
  const board = {
    scope: { badge: "demo:scope-badge", notice: "demo:scope-notice" },
    filter,
    timeRange,
  };
  const group = () => screen.getByTestId("dashboard-time-range-range");
  const option = (name: string) => within(group()).getByText(`demo:range-${name}`);

  test("range and filter reach a panel; ignoreScreenFilter drops only the filter", async () => {
    const { asked } = showDashboard(kpis, answers, { board, at: "?region=eu" });
    await screen.findByText("scoped-7d");
    await screen.findByText("global-7d");
    const timeZone = expect.any(String);
    expect(asked("scoped")[0]).toEqual({ region: "eu", range: "7d", timeZone });
    expect(asked("global")[0]).toEqual({ range: "7d", timeZone, source: "system" });
  });

  test("a filter without range is the whole payload", async () => {
    const setup = { board: { filter }, at: "?region=eu" };
    const { asked } = showDashboard(stat("kpi"), { kpi: { value: "92.753 €" } }, setup);
    await screen.findByText("92.753 €");
    expect(asked("kpi")[0]).toEqual({ region: "eu" });
  });

  test("a filter change refetches stat and feed with the new payload", async () => {
    const kpi: Answer = ({ region }) => ({ value: region === "us" ? "38.120 $" : "92.753 €" });
    const dates: Answer = ({ region }) => ({ rows: [{ primary: `event-${region ?? "all"}` }] });
    showDashboard([stat("kpi"), feed("dates")], { kpi, dates }, { board: { filter } });
    await screen.findByText("92.753 €");
    await screen.findByText("event-all");
    await click(screen.getByTestId("combobox-dashboard-filter-region"));
    await click(await screen.findByText("demo:region-us"));
    await screen.findByText("38.120 $");
    await screen.findByText("event-us");
  });

  test("switching the range updates the URL and re-queries with the new value", async () => {
    showDashboard(kpis, answers, { board });
    await screen.findByText("scoped-7d");
    expect(group().getAttribute("role")).toBe("group");
    expect(pressed(option("7d"))).toBe("true");

    await click(option("30d"));
    await screen.findByText("scoped-30d");
    await screen.findByText("global-30d");
    expect(window.location.search).toContain("range=30d");
    expect(pressed(option("30d"))).toBe("true");
  });

  test("an unknown range in the URL falls back to the default", async () => {
    showDashboard(kpis, answers, { board, at: "?range=bogus" });
    await screen.findByText("scoped-7d");
  });

  test("scope badge, notice and the 'as of' stamp render in the header", async () => {
    showDashboard(kpis, answers, { board });
    await screen.findByText("scoped-7d");
    expect(testId("scope")?.textContent).toContain("demo:scope-badge");
    expect(testId("scope-notice")?.textContent).toContain("demo:scope-notice");
    expect(testId("updated-at")?.textContent).toMatch(/^[A-Za-z]+day, /);
  });

  test.each([
    ["in the shell", { shell: true }, true],
    ["without a shell", {}, false],
    ["on a phone", { shell: true, width: 390 }, false],
  ])("placement header %s puts the switch into the page header: %p", async (_, setup, inHeader) => {
    const placed = { timeRange: { ...timeRange, placement: "header" as const } };
    showDashboard(kpis, answers, { board: placed, ...setup });
    await screen.findByText("scoped-7d");
    expect(group().closest("header") !== null).toBe(inHeader);
  });
});

describe("visibleWhen", () => {
  const visibleWhen = { query: "demo:query:gate", field: "state", eq: "filled" } as const;
  const gated = [
    stat("total", { visibleWhen }),
    stat("global", { ignoreScreenFilter: true, visibleWhen }),
    statGroup("kpis", [stat("child", { ignoreScreenFilter: true })], { visibleWhen }),
    feed("events", { visibleWhen }),
    progressList("progress", { visibleWhen }),
  ];
  const showGated = (gate: Answer, setup?: DashboardSetup) =>
    showDashboard(
      [stat("always"), ...gated],
      {
        gate,
        always: { value: "always-value" },
        total: { value: "total-value" },
        global: { value: "global-value" },
        child: { value: "child-value" },
        events: { rows: [{ primary: "event-row" }] },
        progress: { rows: [{ label: "progress-row", value: "1", fraction: 0.5 }] },
      },
      { board: { filter }, ...setup },
    );

  test("unmet: hides the panels, never queries them, asks once per payload", async () => {
    const { asked } = showGated({ state: "empty" }, { at: "?region=eu" });
    await screen.findByText("always-value");
    await waitFor(() => expect(asked("gate").length).toBeGreaterThan(1));
    expect(gated.filter(({ id }) => !noPanel(id))).toEqual([]);
    expect(["total", "global", "child", "events"].flatMap(asked)).toStrictEqual([]);
    const payloads = new Set(asked("gate").map((payload) => JSON.stringify(payload)));
    expect([...payloads].sort()).toEqual(['{"region":"eu"}', "{}"]);
  });

  test("met: every gated panel renders", async () => {
    showGated({ state: "filled" }, { at: "?region=eu" });
    for (const id of ["total-value", "global-value", "child-value", "event-row", "progress-row"]) {
      await screen.findByText(id);
    }
  });

  test("failed: the panel's cell shows the error, a retry reveals the panel", async () => {
    showGated(failsOnce({ state: "filled" }));
    const cell = await findPanel("events");
    await within(cell).findByRole("alert");
    expect(screen.queryByText("event-row")).toBeNull();
    await click(within(cell).getByRole("button"));
    await screen.findByText("event-row");
  });

  test("a filter change that adds a gate query keeps the chart's range selection", async () => {
    const ranges = {
      default: "2d",
      options: [
        { value: "2d", label: "2 days", days: 2 },
        { value: "max", label: "Max" },
      ],
    };
    const series = [{ key: "rent", label: "Rent", points: dayPoints([1, 2, 3]) }];
    const { asked } = showDashboard(
      [chart("stacked-area", { ranges }), ...gated],
      {
        main: { windowStartMs: day1, windowEndMs: day3, series },
        gate: { state: "filled" },
        total: { value: "total-value" },
      },
      { board: { filter } },
    );
    await screen.findByTestId("dashboard-chart-main");
    await click(button("Max"));
    await waitFor(() => expect(pressed(button("Max"))).toBe("true"));
    act(() => {
      window.history.pushState(null, "", "/board?region=eu");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await waitFor(() => expect(asked("gate")).toContainEqual({ region: "eu" }));
    await screen.findByText("total-value");
    expect(pressed(button("Max"))).toBe("true");
  });
});
