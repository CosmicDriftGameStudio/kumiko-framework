import { afterEach, describe, expect, test } from "bun:test";
import type { DashboardChartSpec } from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactElement } from "react";
import { cleanup, fireEvent, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { NativeChart } = await import("../chart.tsx");
const { SystemControlsContext } = await import("../system-controls.ts");

afterEach(cleanup);

const DAY_MS = 86_400_000;
const START_MS = Date.UTC(2026, 0, 1);

function point(day: number, value: number | null): { atMs: number; value: number | null } {
  return { atMs: START_MS + day * DAY_MS, value };
}

type SegmentedProps = {
  readonly values: readonly string[];
  readonly selectedIndex: number;
  readonly onChange: (index: number) => void;
};

function StubSegments({ values, selectedIndex, onChange }: SegmentedProps): ReactElement {
  return (
    <div data-testid="system-segments" data-selected={selectedIndex}>
      {values.map((value, index) => (
        <button key={value} type="button" onClick={() => onChange(index)}>
          {value}
        </button>
      ))}
    </div>
  );
}

function renderChart(spec: DashboardChartSpec, data: unknown): void {
  render(<NativeChart spec={spec} data={data} label="Revenue" testId="chart" />);
}

function summary(): string {
  return screen.getByTestId("chart-plot").getAttribute("aria-label") ?? "";
}

describe("Chart native", () => {
  test("a line chart announces the values of its points", () => {
    renderChart({ chart: "timeseries" }, { points: [point(0, 10), point(1, 30), point(2, 20)] });
    const text = summary();
    expect(text).toContain("Revenue");
    expect(text).toContain("10");
    expect(text).toContain("30");
    expect(text).toContain("20");
  });

  test("a line chart with a single value shows the empty text instead of a plot", () => {
    renderChart({ chart: "timeseries" }, { points: [point(0, 10)] });
    expect(screen.queryByTestId("chart-plot")).toBeNull();
  });

  test.each([{ days: 7 }, { months: 3 }])(
    "a preselected range %o without points shows the empty text and keeps the switch",
    (window) => {
      renderChart(
        {
          chart: "timeseries",
          ranges: {
            default: "short",
            options: [
              { value: "short", label: "Short", ...window },
              { value: "all", label: "All" },
            ],
          },
        },
        { points: [] },
      );
      expect(screen.queryByTestId("chart-plot")).toBeNull();
      screen.getByText("No entries.");
      screen.getByTestId("chart-range-all");
    },
  );

  test("series of a stacked chart are named in the legend and the summary", () => {
    renderChart(
      { chart: "stacked-bars" },
      {
        series: [
          { key: "ok", label: "Succeeded", points: [point(0, 5), point(1, 7)] },
          { key: "bad", label: "Failed", points: [point(0, 1), point(1, 2)] },
        ],
      },
    );
    expect(screen.getByText("Succeeded").textContent).toBe("Succeeded");
    expect(screen.getByText("Failed").textContent).toBe("Failed");
    expect(summary()).toContain("Failed: ");
    expect(summary()).toContain("Succeeded: ");
  });

  test("a plain bar chart takes `points` as a single series named after the panel", () => {
    renderChart({ chart: "stacked-bars" }, { points: [point(0, 4), point(1, 9)] });
    expect(summary()).toContain("Revenue: ");
    expect(summary()).toContain("9");
  });

  test("segment bars list every row with its value", () => {
    renderChart(
      { chart: "segment-bars" },
      {
        rows: [
          { key: "a", label: "Team A", value: 12, segments: [{ key: "x", label: "X", value: 12 }] },
          { key: "b", label: "Team B", value: 3, segments: [{ key: "x", label: "X", value: 3 }] },
        ],
      },
    );
    expect(screen.getByText("Team A").nextSibling?.textContent).toBe("12");
    expect(summary()).toContain("Team B 3");
  });

  test("currency values are formatted from minor units", () => {
    renderChart(
      { chart: "segment-bars", valueFormat: { kind: "currency", currency: "EUR" } },
      { rows: [{ key: "a", label: "Rent", value: 125000, segments: [] }] },
    );
    expect(summary()).toContain("1,250.00");
  });

  test("a range option limits the chart to the last days", () => {
    renderChart(
      {
        chart: "stacked-bars",
        ranges: {
          default: "all",
          options: [
            { value: "all", label: "All" },
            { value: "week", label: "7 days", days: 7 },
          ],
        },
      },
      { points: [point(0, 111), point(10, 222), point(12, 333)] },
    );
    expect(summary()).toContain("111");
    fireEvent.click(screen.getByTestId("chart-range-week"));
    expect(summary()).not.toContain("111");
    expect(summary()).toContain("333");
  });

  test("a months range cuts the window like the web chart: months ahead of today, and the axis follows", () => {
    const monthlyPoints = Array.from({ length: 61 }, (_, month) => ({
      atMs: Date.UTC(2026 + Math.floor(month / 12), month % 12, 1),
      value: 100 + month,
    }));
    renderChart(
      {
        chart: "stacked-area",
        ranges: {
          default: "all",
          options: [
            { value: "all", label: "All" },
            { value: "three", label: "3 years", months: 36 },
          ],
        },
      },
      { points: monthlyPoints, todayMs: Date.UTC(2027, 0, 1) },
    );
    const fullAxis = screen.getByTestId("chart-plot").textContent ?? "";
    fireEvent.click(screen.getByTestId("chart-range-three"));
    expect(summary()).toContain("137");
    expect(summary()).not.toContain("160");
    expect(summary()).not.toContain("111");
    const cutAxis = screen.getByTestId("chart-plot").textContent ?? "";
    expect(cutAxis).not.toBe(fullAxis);
    expect(cutAxis).toContain("2030");
    expect(cutAxis).not.toContain("2031");
  });

  test("malformed data renders the empty text instead of throwing", () => {
    renderChart({ chart: "stacked-bars" }, "nope");
    expect(screen.queryByTestId("chart-plot")).toBeNull();
  });

  test("a one-day line chart labels its axis by time of day, not by 1970 dates", () => {
    const halfHourMs = 30 * 60 * 1000;
    const points = Array.from({ length: 48 }, (_, i) => ({ atMs: i * halfHourMs, value: 100 + i }));
    renderChart({ chart: "timeseries" }, { points });
    const plot = screen.getByTestId("chart-plot");
    expect(plot.textContent).not.toContain("1970");
    expect(plot.textContent).toMatch(/\d{1,2}:\d{2}.*\d{1,2}:\d{2}/);
  });

  test("a line chart within a year labels its axis with short dates, without the year", () => {
    renderChart({ chart: "timeseries" }, { points: [point(0, 1), point(40, 2)] });
    const axis = screen.getByTestId("chart-plot").textContent ?? "";
    expect(axis).toContain("Jan");
    expect(axis).not.toContain("2026");
  });

  test("a line chart spanning more than a year keeps the year in its date labels", () => {
    renderChart({ chart: "timeseries" }, { points: [point(0, 1), point(500, 2)] });
    expect(screen.getByTestId("chart-plot").textContent).toContain("2026");
  });

  test("a line chart ending today names the end of the axis today", () => {
    renderChart(
      { chart: "timeseries" },
      { points: [point(0, 1), point(40, 2)], todayMs: START_MS + 40 * DAY_MS + 3_600_000 },
    );
    expect(screen.getAllByText("Today")).toHaveLength(1);
  });

  test("the scale rounds up to a round top value with a middle and a zero, each with the unit", () => {
    renderChart(
      { chart: "timeseries", unit: "ms" },
      { points: [point(0, 120), point(1, 171), point(2, 90)] },
    );
    expect(screen.getAllByText("200 ms")).toHaveLength(1);
    expect(screen.getAllByText("100 ms")).toHaveLength(1);
    expect(screen.getAllByText("0 ms")).toHaveLength(1);
    expect(screen.getAllByTestId("chart-gridline")).toHaveLength(3);
  });

  test("yMax from the spec wins over the rounded scale", () => {
    renderChart({ chart: "timeseries", yMax: 400 }, { points: [point(0, 120), point(1, 171)] });
    expect(screen.getAllByText("400")).toHaveLength(1);
    expect(screen.getAllByText("200")).toHaveLength(1);
  });

  test("a single series gets an area under its line", () => {
    renderChart({ chart: "timeseries" }, { points: [point(0, 10), point(1, 30), point(2, 20)] });
    expect(screen.getAllByTestId("chart-area").length).toBeGreaterThan(50);
  });

  test("several series get no area", () => {
    renderChart(
      { chart: "timeseries" },
      {
        lines: [
          { key: "a", label: "A", points: [point(0, 10), point(1, 30)] },
          { key: "b", label: "B", points: [point(0, 5), point(1, 8)] },
        ],
      },
    );
    expect(screen.queryAllByTestId("chart-area")).toHaveLength(0);
    expect(screen.getAllByTestId("chart-segment")).toHaveLength(2);
  });

  test("a gap in the line leaves the area under it empty", () => {
    renderChart(
      { chart: "timeseries" },
      { points: [point(0, 10), point(1, 20), point(2, null), point(3, 30), point(4, 40)] },
    );
    const columns = screen.getAllByTestId("chart-area");
    // Unmeasured width 300 spans 4 days: the gap covers x 75 to 225.
    const centers = columns.map(
      (column) =>
        Number.parseFloat(getComputedStyle(column).left) +
        Number.parseFloat(getComputedStyle(column).width) / 2,
    );
    expect(centers.length).toBeGreaterThan(0);
    expect(centers.every((center) => center <= 75 || center >= 225)).toBe(true);
  });

  test("a reference line is drawn dashed with its caption and lifts the scale", () => {
    renderChart(
      { chart: "timeseries", unit: "ms" },
      {
        points: [point(0, 120), point(1, 90)],
      },
    );
    expect(screen.queryByTestId("chart-reference")).toBeNull();
    cleanup();
    render(
      <NativeChart
        spec={{ chart: "timeseries", unit: "ms" }}
        data={{ points: [point(0, 120), point(1, 90)] }}
        label="Revenue"
        referenceLine={{ value: 400, label: "p95 · 400 ms" }}
        testId="chart"
      />,
    );
    expect(screen.getByTestId("chart-reference").children.length).toBeGreaterThan(5);
    expect(screen.getAllByText("p95 · 400 ms")).toHaveLength(1);
    expect(screen.getAllByText("400 ms")).toHaveLength(1);
    expect(summary()).not.toContain("p95");
  });

  test("a missing value leaves a gap in the line instead of dropping to zero", () => {
    renderChart(
      { chart: "timeseries" },
      { points: [point(0, 10), point(1, 20), point(2, null), point(3, 30), point(4, 40)] },
    );
    expect(screen.getAllByTestId("chart-dot")).toHaveLength(4);
    expect(screen.getAllByTestId("chart-segment")).toHaveLength(2);
  });

  test("a stacked area with hundreds of buckets still draws columns with height", () => {
    const months = 241;
    const series = [
      { key: "remaining", label: "Remaining", points: [] as { atMs: number; value: number }[] },
      { key: "interest", label: "Interest", points: [] as { atMs: number; value: number }[] },
    ];
    for (let i = 0; i < months; i++) {
      const atMs = Date.UTC(2020, i, 1);
      series[0]?.points.push({ atMs, value: 25_000_000 - i * 100_000 });
      series[1]?.points.push({ atMs, value: i * 33_000 });
    }
    renderChart({ chart: "stacked-area" }, { series });
    const columns = screen.getAllByTestId("chart-column");
    expect(columns).toHaveLength(months);
    const plot = columns[0]?.parentElement;
    expect(plot).toBeTruthy();
    // A gap wider than the column share of ~300px would leave every column zero wide.
    const gap = Number.parseFloat(plot?.style.gap ?? "");
    expect(gap * (months - 1)).toBeLessThan(300);
    const firstHeight = Number.parseFloat(columns[0]?.style.height ?? "0");
    expect(firstHeight).toBeGreaterThan(0);
    const grows = Array.from(columns[0]?.children ?? []).map((part) =>
      Number.parseFloat((part as HTMLElement).style.flexGrow),
    );
    expect(grows.every((g) => g >= 0) && grows.some((g) => g > 0)).toBe(true);
  });

  test("a long line is drawn without dots", () => {
    const points = Array.from({ length: 50 }, (_, i) => point(i, 10 + i));
    renderChart({ chart: "timeseries" }, { points });
    expect(screen.queryAllByTestId("chart-dot")).toHaveLength(0);
    expect(screen.getAllByTestId("chart-segment")).toHaveLength(49);
  });

  test("a short line keeps a dot on every value", () => {
    const points = Array.from({ length: 5 }, (_, i) => point(i, 10 + i));
    renderChart({ chart: "timeseries" }, { points });
    expect(screen.getAllByTestId("chart-dot")).toHaveLength(5);
  });

  test("a line chart draws a hairline guide at the top axis value", () => {
    renderChart({ chart: "timeseries" }, { points: [point(0, 10), point(1, 30)] });
    const guide = screen.getAllByTestId("chart-gridline").at(-1);
    if (guide === undefined) throw new Error("no gridline");
    const guideStyle = getComputedStyle(guide);
    expect(guideStyle.position).toBe("absolute");
    expect(guideStyle.top).toBe("0px");
    expect(Number.parseFloat(guideStyle.height)).toBeLessThanOrEqual(1);
  });

  test("the system segmented control replaces the range pills", () => {
    render(
      <SystemControlsContext.Provider value={{ SegmentedControl: StubSegments }}>
        <NativeChart
          spec={{
            chart: "stacked-bars",
            ranges: {
              default: "all",
              options: [
                { value: "all", label: "All" },
                { value: "week", label: "7 days", days: 7 },
              ],
            },
          }}
          data={{ points: [point(0, 111), point(10, 222), point(12, 333)] }}
          label="Revenue"
          testId="chart"
        />
      </SystemControlsContext.Provider>,
    );
    expect(screen.queryByTestId("chart-range-week")).toBeNull();
    expect(screen.getByTestId("system-segments").getAttribute("data-selected")).toBe("0");
    fireEvent.click(screen.getByText("7 days"));
    expect(summary()).not.toContain("111");
    expect(screen.getByTestId("system-segments").getAttribute("data-selected")).toBe("1");
  });

  test("without a system control the chosen range is a tonal outlined chip, not a primary fill", () => {
    renderChart(
      {
        chart: "stacked-bars",
        ranges: {
          default: "all",
          options: [
            { value: "all", label: "All" },
            { value: "week", label: "7 days", days: 7 },
          ],
        },
      },
      { points: [point(0, 1), point(1, 2)] },
    );
    const chosen = screen.getByTestId("chart-range-all");
    const other = screen.getByTestId("chart-range-week");
    expect(chosen.getAttribute("aria-checked")).toBe("true");
    expect(getComputedStyle(other).borderWidth).toBe("1px");
    expect(getComputedStyle(chosen).backgroundColor).not.toBe(
      getComputedStyle(other).backgroundColor,
    );
    expect(chosen.querySelector("[aria-hidden='true']")).not.toBeNull();
    expect(other.querySelector("[aria-hidden='true']")).toBeNull();
  });
});
