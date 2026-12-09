import { afterEach, describe, expect, test } from "bun:test";
import type { DashboardChartSpec } from "@cosmicdrift/kumiko-framework/ui-types";
import { cleanup, fireEvent, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { NativeChart } = await import("../chart.tsx");

afterEach(cleanup);

const DAY_MS = 86_400_000;
const START_MS = Date.UTC(2026, 0, 1);

function point(day: number, value: number | null): { atMs: number; value: number | null } {
  return { atMs: START_MS + day * DAY_MS, value };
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

  test("malformed data renders the empty text instead of throwing", () => {
    renderChart({ chart: "stacked-bars" }, "nope");
    expect(screen.queryByTestId("chart-plot")).toBeNull();
  });
});
