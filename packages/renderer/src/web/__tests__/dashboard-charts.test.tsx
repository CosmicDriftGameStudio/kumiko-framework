import { describe, expect, test } from "bun:test";
import {
  chart,
  DAY,
  type DashboardSetup,
  day1,
  day2,
  day3,
  dayPoints,
  never,
  type PanelOf,
  pressed,
  resetBrowserAfterEach,
  showDashboard,
  windowEndMs,
} from "./_dashboard-stage.tsx";
import { type Answer, click, fireEvent, screen, waitFor, within } from "./test-utils.tsx";

resetBrowserAfterEach();

type ChartPanel = PanelOf<"chart">;

async function showChart(
  kind: ChartPanel["chart"],
  data: Answer,
  extra?: Partial<ChartPanel>,
  setup?: DashboardSetup,
) {
  showDashboard(chart(kind, extra), { main: data }, setup);
  return screen.findByTestId("dashboard-chart-main");
}

const series = (key: string, label: string, values: readonly number[]) => ({
  key,
  label,
  points: dayPoints(values),
});
const barData = (...bars: ReturnType<typeof series>[]) => ({
  windowStartMs: day1,
  windowEndMs,
  series: bars,
});
const lineData = (values: readonly number[], extra: object = {}) => ({
  windowStartMs: day1,
  windowEndMs: day3,
  points: dayPoints(values),
  ...extra,
});
const upTo = (count: number) => Array.from({ length: count }, (_, i) => i + 1);

const legend = (key: string) => screen.getByTestId(`chart-legend-${key}`);
const segments = (key: string) => screen.getAllByTestId(`chart-bar-segment-${key}`);
const all = (testId: string) => screen.queryAllByTestId(testId);
const textsOf = (elements: Iterable<Element>) => [...elements].map((e) => e.textContent ?? "");
const xLabels = () => textsOf(document.querySelectorAll("[data-x-label]"));
const yLabels = () => textsOf(document.querySelectorAll("[data-y-label]"));
const rangeSwitch = () => screen.getByTestId("dashboard-chart-range-main");
const rangeButton = (name: string) => within(rangeSwitch()).getByRole("button", { name });

const eur = { kind: "currency", currency: "EUR" } as const;
const german = { locale: "de-DE" };

describe("stacked-bars", () => {
  test("bar per bucket, 'Today' on the last bucket, legend with totals", async () => {
    const data = barData(series("ok", "Delivered", [3, 4, 5]), series("fail", "Failed", [1, 0, 2]));
    await showChart("stacked-bars", data, { subtitle: "demo:chart-subtitle" });
    screen.getByText("Today");
    screen.getByText("demo:chart-subtitle");
    within(legend("ok")).getByText("12");
    within(legend("fail")).getByText("3");
    expect(segments("ok")).toHaveLength(3);
    // zero-value segments draw nothing
    expect(segments("fail")).toHaveLength(2);
  });

  test("points without series render as one plain bar series", async () => {
    await showChart("stacked-bars", {
      windowStartMs: day1,
      windowEndMs,
      points: dayPoints([2, 6]),
      series: [],
    });
    within(legend("value")).getByText("8");
  });

  const delivered = barData(series("ok", "Delivered", [3, 4, 5]));

  test.each<[string, Partial<ChartPanel>, string[], string[]]>([
    ["no option", {}, ["0", "Delivered", "12"], []],
    ["hideYAxis", { hideYAxis: true }, ["Delivered"], ["0", "3", "4", "5"]],
    ["barValueLabels", { barValueLabels: true, hideYAxis: true }, ["3", "4", "5"], ["0"]],
    ["hideLegend", { hideLegend: true }, ["Today"], ["Delivered", "12"]],
    ["lastBucketLabel date", { lastBucketLabel: "date" }, ["Delivered"], ["Today"]],
  ])("texts with %s", async (_name, options, shown, hidden) => {
    await showChart("stacked-bars", delivered, options);
    for (const label of shown) screen.getByText(label);
    for (const label of hidden) expect(screen.queryByText(label)).toBeNull();
    expect(all("chart-legend-ok")).toHaveLength(hidden.includes("Delivered") ? 0 : 1);
  });

  test("highlightLast dims every bar but the last, never a value label", async () => {
    await showChart("stacked-bars", delivered, {
      highlightLast: true,
      barValueLabels: true,
      hideYAxis: true,
    });
    expect(segments("ok").map((bar) => bar.style.opacity)).toEqual(["0.4", "0.4", ""]);
    for (const total of ["3", "4", "5"]) {
      expect(screen.getByText(total).closest("[style*='opacity']")).toBeNull();
    }
  });

  const thirtyDays = {
    ...barData(series("ok", "Delivered", upTo(30))),
    windowEndMs: day1 + 30 * DAY,
  };
  const labelOfBucket = (bar: Element) =>
    bar.parentElement?.parentElement?.parentElement?.lastElementChild?.textContent;

  test.each([
    [true, (labels: number) => labels === 30],
    [false, (labels: number) => labels < 30],
  ])("labelEveryBucket %p labels all buckets or only some", async (labelEveryBucket, fits) => {
    await showChart("stacked-bars", thirtyDays, { labelEveryBucket });
    expect(fits(segments("ok").filter((bar) => labelOfBucket(bar) !== "").length)).toBe(true);
  });

  test("a range option keeps the last N days, one without days shows all", async () => {
    const ranges = {
      default: "3d",
      options: [
        { value: "3d", label: "3 days", days: 3 },
        { value: "all", label: "All" },
      ],
    };
    const data = { ...barData(series("a", "A", upTo(10))), windowEndMs: day1 + 9 * DAY };
    await showChart("stacked-bars", data, { ranges });
    expect(segments("a")).toHaveLength(3);
    await click(rangeButton("All"));
    await waitFor(() => expect(segments("a")).toHaveLength(10));
  });

  test("legend totals and y ticks use the currency; fractionDigits trims", async () => {
    const data = barData(series("ok", "Income", [50000, 50000, 0]));
    const main = await showChart("stacked-bars", data, {
      valueFormat: { ...eur, fractionDigits: 0 },
    });
    within(legend("ok")).getByText("€1,000");
    expect(main.textContent).toContain("€500");
  });

  test("the y axis is compact currency while legend totals stay exact", async () => {
    const data = barData(series("ok", "Income", [150000000, 0, 0]));
    await showChart("stacked-bars", data, { valueFormat: eur }, german);
    screen.getByText(/^2\sMio\.\s€$/);
    within(legend("ok")).getByText(/^1\.500\.000,00\s€$/);
  });

  test("barValueLabels are compact and without the currency symbol", async () => {
    await showChart("stacked-bars", barData(series("ok", "Revenue", [3_000_000, 4_550_000])), {
      barValueLabels: true,
      valueFormat: { kind: "currency", currency: "BRL" },
    });
    screen.getByText("30K");
    screen.getByText("45.5K");
  });

  test("whole counts up to 1 label the axis 0 and 1 only; yAxisLabel captions it", async () => {
    const main = await showChart("stacked-bars", lineData([0, 1, 1]), { yAxisLabel: "Sign-ups" });
    screen.getByText("Sign-ups");
    expect(main.textContent).not.toMatch(/0[.,]5/);
  });
});

describe("segment-bars", () => {
  const row = (key: string, label: string, ...values: [string, string, number][]) => ({
    key,
    label,
    value: values.reduce((sum, [, , value]) => sum + value, 0),
    segments: values.map(([segment, name, value]) => ({ key: segment, label: name, value })),
  });
  const chartRow = (key: string) => screen.findByTestId(`chart-row-${key}`);

  test("one stacked bar per row, row total and legend totals", async () => {
    const mail = row("mail", "E-Mail", ["sent", "Sent", 7], ["bounced", "Bounced", 3]);
    await showChart("segment-bars", { rows: [mail, row("sms", "SMS", ["sent", "Sent", 4])] });
    within(await chartRow("mail")).getByText("10");
    within(await chartRow("sms")).getByText("4");
    within(legend("sent")).getByText("11");
    within(legend("bounced")).getByText("3");
    expect((await chartRow("mail")).getAttribute("data-layout")).toBe("stacked");
  });

  test("layout rows: the rows share a label column of up to 40 percent; hideLegend", async () => {
    const rows = [row("a", "Stainless steel", ["x", "X", 5])];
    await showChart("segment-bars", { rows }, { layout: "rows", hideLegend: true });
    const label = screen.getByText("Stainless steel");
    expect(label.closest("ul")?.className).toContain("fit-content(40%)");
    expect(label.className).not.toContain("font-medium");
    expect(label.className).toContain("truncate");
    const steel = await chartRow("a");
    expect(steel.className).toContain("grid-cols-subgrid");
    expect(steel.getAttribute("data-layout")).toBe("rows");
    expect(all("chart-legend-x")).toHaveLength(0);
  });

  test.each<[string, Partial<ChartPanel>, number]>([
    ["singleTone colors every segment alike", { singleTone: "negative", layout: "rows" }, 1],
    ["without it each segment has its own color", {}, 2],
  ])("%s", async (_name, options, colorCount) => {
    const rows = [row("a", "A", ["iron", "Iron", 5]), row("b", "B", ["copper", "Copper", 3])];
    const main = await showChart("segment-bars", { rows }, options);
    const bars = main.querySelectorAll<HTMLElement>("[data-testid^=chart-row-] [title]");
    const colors = new Set([...bars].map((bar) => bar.style.backgroundColor));
    expect(bars).toHaveLength(2);
    expect(colors).not.toContain("");
    expect(colors.size).toBe(colorCount);
  });

  test("the loading skeleton is horizontal rows, not vertical bars", () => {
    showDashboard(chart("segment-bars"), { main: never });
    expect(screen.getByLabelText("Loading…").className).toContain("flex-col");
  });
});

describe("timeseries", () => {
  test("markers render pins and the numbered list", async () => {
    const markers = [{ atMs: day2, label: "Deploy" }];
    await showChart("timeseries", lineData([1, 3, 2], { markers }));
    expect(screen.getByTestId("chart-marker-item").textContent).toContain("Deploy");
    expect(all("chart-marker-pin")).toHaveLength(1);
  });

  test("lines: one per entry, the legend value follows its label after a comma", async () => {
    const lines = [
      { ...series("visits", "Visits", upTo(10)), legendValue: "412 yesterday" },
      series("orders", "Orders", upTo(10)),
    ];
    await showChart("timeseries", { windowStartMs: day1, windowEndMs: day1 + 9 * DAY, lines });
    expect(document.querySelectorAll('path[stroke-linejoin="round"]')).toHaveLength(2);
    expect(legend("visits").textContent).toBe("Visits, 412 yesterday");
    expect(legend("orders").textContent).toBe("Orders");
  });

  test("the y axis uses compact currency", async () => {
    const data = lineData([100000000, 150000000, 120000000]);
    const main = await showChart("timeseries", data, { valueFormat: eur }, german);
    expect(main.textContent).toMatch(/Mio\./);
    expect(main.textContent).not.toContain("1.500.000,00");
  });

  test("the unit is shown once on the y axis without a valueFormat", async () => {
    const texts = { "demo:unit-ms": "ms" };
    await showChart("timeseries", lineData([120, 560, 300]), { unit: "demo:unit-ms" }, { texts });
    expect(textsOf(all("dashboard-chart-main-y-unit"))).toEqual(["ms"]);
    expect(yLabels()).toHaveLength(3);
    for (const label of yLabels()) expect(label).not.toContain("ms");
  });

  test.each<[string, Partial<ChartPanel>, number[], string[]]>([
    ["a bare sparkline draws none", {}, [0, 1, 1], []],
    ["whole numbers for count data", { plotHeight: 64 }, [0, 1, 1], ["0", "1"]],
    ["five in a tall plot", { plotHeight: 150 }, [0, 40, 80], ["0", "20", "40", "60", "80"]],
  ])("y ticks: %s", async (_name, options, values, ticks) => {
    await showChart("timeseries", lineData(values), options);
    expect(yLabels()).toEqual(ticks);
  });

  test("plotHeight replaces the sparkline height, yAxisLabel captions the axis", async () => {
    const options = { plotHeight: 150, yAxisLabel: "Sign-ups" };
    const main = await showChart("timeseries", lineData([1, 3, 2]), options);
    const svg = main.querySelector("svg[viewBox]");
    expect(svg?.getAttribute("style")).toContain("height: 150px");
    expect(svg?.getAttribute("class")).not.toContain("h-16");
    screen.getByText("Sign-ups");
  });

  describe("x axis and ranges", () => {
    const LAST_DAY = day1 + 29 * DAY;
    // The last week holds small values, everything before it 5000.
    const month = {
      windowStartMs: day1,
      windowEndMs: LAST_DAY,
      points: dayPoints(upTo(30).map((day) => (day < 23 ? 5000 : 1))),
    };
    const ranges = {
      default: "7d",
      options: [
        { value: "24h", label: "demo:range-24h", days: 1 },
        { value: "7d", label: "demo:range-7d", days: 7 },
        { value: "30d", label: "demo:range-30d", days: 30 },
      ],
    };

    test("day labels, each at its time position and not at an even slot", async () => {
      await showChart("timeseries", month);
      expect(xLabels().length).toBeGreaterThan(1);
      expect(xLabels().length).toBeLessThanOrEqual(8);
      for (const label of xLabels()) expect(label).toMatch(/\d\d\/\d\d/);
      expect(new Set(xLabels()).size).toBe(xLabels().length);

      const labels = document.querySelectorAll<HTMLElement>("[data-x-label]");
      const lefts = [...labels].map((label) => Number.parseFloat(label.style.left));
      const gaps = lefts.slice(1).map((left, i) => left - (lefts[i] ?? 0));
      for (const gap of gaps) expect(gap).toBeCloseTo(gaps[0] ?? 0, 5);
      expect(lefts[0]).toBeGreaterThan(0);
      expect(lefts.at(-1)).toBeLessThan(100);
    });

    test("the switch is as wide as its content, the threshold label a chip on the left", async () => {
      const thresholds = [{ value: 3, label: "demo:limit", tone: "warn" as const }];
      await showChart("timeseries", month, { ranges, thresholds });
      expect(rangeSwitch().className).toContain("w-fit");
      const label = document.querySelector("[data-reference-label]");
      expect(label?.className).toContain("left-0");
      expect(label?.className).not.toContain("right-0");
      expect(label?.className).toContain("bg-background ");
    });

    test("the default range draws only the last week, 30d brings the old values back", async () => {
      await showChart("timeseries", month, { ranges, unit: "demo:unit" });
      expect(pressed(rangeButton("demo:range-7d"))).toBe("true");
      expect(yLabels().length).toBeGreaterThan(0);
      expect(yLabels().join(" ")).not.toMatch(/K/);
      await click(rangeButton("demo:range-30d"));
      await waitFor(() => expect(yLabels().join(" ")).toMatch(/K/));
    });

    test("a marker outside the range draws neither a pin nor a legend entry", async () => {
      const markers = [
        { atMs: day1, label: "Old deploy" },
        { atMs: LAST_DAY, label: "Recent deploy" },
      ];
      await showChart("timeseries", { ...month, markers }, { ranges });
      expect(all("chart-marker-pin")).toHaveLength(1);
      expect(textsOf(all("chart-marker-item"))).toEqual([expect.stringContaining("Recent deploy")]);
      await click(rangeButton("demo:range-30d"));
      await waitFor(() => expect(all("chart-marker-pin")).toHaveLength(2));
    });

    test("the 24h range switches the x axis to hour labels", async () => {
      await showChart("timeseries", month, { ranges });
      expect(xLabels().length).toBeGreaterThan(1);
      for (const label of xLabels()) expect(label).not.toContain(":");
      await click(rangeButton("demo:range-24h"));
      await waitFor(() => expect(xLabels()[0]).toMatch(/:00/));
      expect(xLabels().length).toBeGreaterThan(1);
      for (const label of xLabels()) expect(label).toMatch(/:00/);
    });
  });
});

describe("stacked-area", () => {
  const events = [
    { atMs: day3, label: "Second event" },
    { atMs: day2, label: "First event" },
  ];
  const area = {
    windowStartMs: day1,
    windowEndMs: day3,
    series: [series("a", "Plan", [1, 2, 3]), series("b", "Extra", [1, 1, 1])],
    markers: events,
  };

  test("todayMs: forecast, today line, markers numbered by time", async () => {
    await showChart("stacked-area", { ...area, todayMs: day2 });
    screen.getByTestId("chart-forecast-region");
    screen.getByTestId("chart-today-line");
    within(screen.getByTestId("chart-today-label")).getByText("Today");
    expect(textsOf(all("chart-marker-item"))).toEqual([
      expect.stringMatching(/^1.*First event/),
      expect.stringMatching(/^2/),
    ]);
    expect(all("chart-marker-pin")).toHaveLength(2);
  });

  test("without todayMs, scrollable and markerLabels none of their parts is drawn", async () => {
    await showChart("stacked-area", area);
    const optional = ["forecast-region", "today-line", "scroll-container", "marker-label"];
    for (const part of optional) expect(all(`chart-${part}`)).toHaveLength(0);
  });

  test("markerLabels writes the labels into the chart", async () => {
    await showChart("stacked-area", area, { markerLabels: true });
    expect(textsOf(all("chart-marker-label"))).toEqual(["First event", "Second event"]);
  });

  test("the subtitle sits in its own element at the right end of the header", async () => {
    await showChart("stacked-area", area, { subtitle: "demo:chart-subtitle" });
    const subtitle = screen.getByText("demo:chart-subtitle");
    const heading = screen.getByRole("heading", { name: "demo:main" });
    expect(subtitle.getAttribute("data-slot")).toBe("panel-subtitle");
    expect(subtitle.parentElement?.className).toContain("ml-auto");
    expect(subtitle.closest("header")?.contains(heading)).toBe(true);
  });

  describe("with many buckets", () => {
    const manyBuckets = {
      windowStartMs: day1,
      windowEndMs: day1 + 29 * DAY,
      series: [series("a", "Plan", upTo(30))],
      todayMs: day1 + 10 * DAY,
    };

    test("scrollable scrolls wider than 100%", async () => {
      await showChart("stacked-area", manyBuckets, { scrollable: true });
      screen.getByTestId("chart-scroll-container");
      const content = screen.getByTestId("chart-scroll-content");
      expect(content.style.minWidth).toBe("100%");
      expect(Number.parseInt(content.style.width, 10)).toBeGreaterThan(300);
      screen.getByTestId("chart-today-line");
    });

    test("without scrollable nothing scrolls", async () => {
      await showChart("stacked-area", manyBuckets);
      expect(all("chart-scroll-container")).toHaveLength(0);
    });
  });

  describe("money", () => {
    const years = [2026, 2027, 2028].map((year) => Date.UTC(year, 0, 1));
    const remaining = (...values: number[]) => ({
      windowStartMs: years[0],
      windowEndMs: years[2],
      series: [
        {
          key: "remaining",
          label: "Remaining",
          points: years.map((atMs, i) => ({ atMs, value: values[i] })),
        },
      ],
    });
    const options = { valueFormat: eur, legendTotals: false };

    test("the y axis shows compact currency, not the full amount", async () => {
      const data = remaining(150_000_000, 100_000_000, 50_000_000);
      await showChart("stacked-area", data, options, german);
      const tick = screen.getByText(/^1,5\sMio\.\s€$/);
      screen.getByText(/^750\.000\s€$/);
      screen.getByText(/^0\s€$/);
      expect(tick.parentElement?.textContent).not.toContain("1.500.000,00");
    });

    test("the tooltip rounds sub-million amounts to whole compact euros", async () => {
      const flat = 29_898_990;
      await showChart("stacked-area", remaining(flat, flat, flat), options, german);
      const overlay = screen.getByTestId("chart-tooltip-overlay");
      overlay.getBoundingClientRect = () => new DOMRect(0, 0, 400, 100);
      fireEvent.pointerMove(overlay, { pointerType: "mouse", clientX: 200 });
      within(screen.getByTestId("chart-tooltip")).getByText(/^299\.000\s€$/);
    });
  });

  describe("lines, marker kinds and ranges over three years", () => {
    const LAST_MONTH = 36;
    const monthAt = (index: number) => Date.UTC(2026, index, 1);
    const monthly = (value: (index: number) => number) =>
      [0, ...upTo(LAST_MONTH)].map((i) => ({ atMs: monthAt(i), value: value(i) }));
    const plan = {
      windowStartMs: monthAt(0),
      windowEndMs: monthAt(LAST_MONTH),
      todayMs: monthAt(0),
      series: [
        { key: "remaining", label: "demo:remaining", points: monthly((i) => 1000 - i * 10) },
      ],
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
    const inOneYear = { ...plan, todayMs: monthAt(12) };
    const ranges = {
      options: [
        { value: "1y", label: "demo:range-1y", months: 12 },
        { value: "max", label: "demo:range-max" },
      ],
      default: "1y",
    };
    const lineSteps = () =>
      screen.getByTestId("chart-line-rent").getAttribute("d")?.match(/L /g)?.length;

    test("lines and marker kinds have translated labels and configured colors", async () => {
      await showChart("stacked-area", plan, {
        seriesColors: { remaining: "var(--color-debt)", rent: "var(--color-rent)" },
        markerKinds: { extra: { color: "var(--color-extra)" }, payoff: { tone: "positive" } },
        legendTotals: false,
      });
      const line = screen.getByTestId("chart-line-rent");
      expect(line.getAttribute("stroke")).toBe("var(--color-rent)");
      const dashed = screen.getByTestId("chart-line-rent-min");
      expect(dashed.getAttribute("stroke-dasharray")).toBe("6 4");
      expect(legend("line-rent").textContent).toBe("demo:rent");
      expect(legend("remaining").textContent).toBe("demo:remaining");
      expect(all("chart-marker-guide").map((guide) => guide.getAttribute("stroke"))).toEqual([
        "var(--color-extra)",
        "var(--color-status-ok)",
      ]);
      expect(all("chart-marker-pin")).toHaveLength(3);
    });

    test("the range switch windows bands, lines and markers; max shows everything", async () => {
      const main = await showChart("stacked-area", plan, { ranges });
      expect(rangeSwitch().closest("header")).not.toBeNull();
      expect(pressed(rangeButton("demo:range-max"))).toBe("false");
      expect(all("chart-marker-pin")).toHaveLength(2);
      expect(lineSteps()).toBe(12);
      // Twelve months label the axis with day and month only.
      expect(main.textContent).not.toContain("2027");
      await click(rangeButton("demo:range-max"));
      await waitFor(() => expect(all("chart-marker-pin")).toHaveLength(3));
      expect(lineSteps()).toBe(LAST_MONTH);
    });

    test("dateFormat month adds the year to the axis labels", async () => {
      const main = await showChart("stacked-area", plan, { ranges, dateFormat: "month" });
      expect(main.textContent).toContain("2027");
    });

    test("ranges.default is the active pill", async () => {
      await showChart("stacked-area", plan, { ranges: { ...ranges, default: "max" } });
      expect(pressed(rangeButton("demo:range-max"))).toBe("true");
      expect(pressed(rangeButton("demo:range-1y"))).toBe("false");
    });

    test("brush scrubs the window by keyboard and deselects the header switch", async () => {
      const main = await showChart("stacked-area", plan, { brush: true, ranges });
      screen.getByTestId("dashboard-chart-main-brush");
      expect(rangeSwitch().closest("header")).not.toBeNull();
      expect(main.contains(rangeSwitch())).toBe(false);
      const oneYear = rangeButton("demo:range-1y");
      expect(pressed(oneYear)).toBe("true");
      fireEvent.keyDown(screen.getAllByRole("slider")[0] as HTMLElement, { key: "ArrowRight" });
      await waitFor(() => expect(pressed(oneYear)).toBe("false"));
      await click(oneYear);
      await waitFor(() => expect(pressed(oneYear)).toBe("true"));
    });

    test("brush alone starts at today and renders no range switch", async () => {
      await showChart("stacked-area", inOneYear, { brush: true });
      screen.getByTestId("dashboard-chart-main-brush");
      expect(all("dashboard-chart-range-main")).toHaveLength(0);
      expect(screen.getAllByRole("slider")[0]?.getAttribute("aria-valuenow")).toBe("12");
    });

    test("initialWindow from-today overrides the default range until a click", async () => {
      await showChart("stacked-area", inOneYear, { ranges, initialWindow: "from-today" });
      const buttons = within(rangeSwitch()).getAllByRole("button");
      expect(buttons.map(pressed)).toEqual(["false", "false"]);
      expect(lineSteps()).toBe(LAST_MONTH - 12);
      await click(rangeButton("demo:range-1y"));
      await waitFor(() => expect(lineSteps()).toBe(12));
    });

    test("markerLegend legend lists marker kinds, not the numbered list", async () => {
      await showChart("stacked-area", plan, {
        markerLegend: "legend",
        markerKinds: {
          extra: { color: "var(--color-extra)", label: "demo:kind-extra" },
          payoff: { tone: "positive", label: "demo:kind-payoff" },
        },
      });
      expect(all("chart-marker-item")).toHaveLength(0);
      const kinds = ["demo:kind-extra", "demo:kind-payoff", "Unknown kind"];
      expect(textsOf(screen.getAllByTestId(/^chart-legend-marker-/))).toEqual(kinds);
      expect(all("chart-marker-pin")[0]?.getAttribute("title")).toContain("Extra · ");
    });
  });
});

test.each<[ChartPanel["chart"], object]>([
  ["stacked-area", { series: [series("a", "Plan", [1, 2, 3])] }],
  ["timeseries", { points: dayPoints([1, 3, 2]) }],
])("%s marker labels are translated", async (kind, data) => {
  const label = { i18nKey: "demo.deploy", i18nParams: { env: "prod" } };
  const window = { windowStartMs: day1, windowEndMs: day3, markers: [{ atMs: day2, label }] };
  const texts = { "demo.deploy": "Deploy {env}" };
  await showChart(kind, { ...window, ...data }, {}, { texts });
  expect(screen.getByTestId("chart-marker-item").textContent).toContain("Deploy prod");
});
