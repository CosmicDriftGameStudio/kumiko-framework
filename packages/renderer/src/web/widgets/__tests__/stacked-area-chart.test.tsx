// StackedAreaChart: bands, lines and markers, visible window with ranges and brush, date formats.
import { describe, expect, test } from "bun:test";
import type { ComponentProps } from "react";
import { fireEvent, render, screen, within } from "../../__tests__/test-utils.tsx";
import { StackedAreaChart } from "../charts.tsx";

describe("StackedAreaChart bands, lines and markers", () => {
  const baseProps = {
    windowStartMs: 0,
    windowEndMs: 2000,
    ariaLabel: "Verlauf",
    todayLabel: "Heute",
    formatBucketLabel: String,
  };
  const point = (atMs: number, value: number) => ({ atMs, value });
  const renderStacked = (
    props: Omit<ComponentProps<typeof StackedAreaChart>, keyof typeof baseProps>,
  ) => render(<StackedAreaChart {...baseProps} {...props} />);
  const singleSeries = (...points: ReturnType<typeof point>[]) => [
    { key: "a", label: "A", points },
  ];
  const noData = <span>Keine Daten</span>;

  test("without a data point, renders emptyContent", () => {
    const { container } = renderStacked({ series: singleSeries(), emptyContent: noData });
    screen.getByText("Keine Daten");
    expect(container.querySelector("svg")).toBeNull();
  });

  test("a single bucket renders a dot instead of emptyContent", () => {
    const { container } = renderStacked({
      series: singleSeries(point(1000, 10)),
      emptyContent: noData,
    });
    expect(screen.queryByText("Keine Daten")).toBeNull();
    const circles = container.querySelectorAll("circle");
    expect(circles.length).toBe(1);
    expect(Number(circles[0]?.getAttribute("cy"))).toBeGreaterThan(0);
    expect(container.innerHTML).not.toContain("NaN");
  });

  test("two buckets continue to render areas without points", () => {
    const { container } = renderStacked({ series: singleSeries(point(0, 10), point(2000, 20)) });
    expect(container.querySelectorAll("circle").length).toBe(0);
    expect(container.querySelectorAll('path[fill^="url("]').length).toBe(1);
    expect(container.querySelectorAll('[data-testid="chart-band-edge-a"]').length).toBe(1);
  });

  test("a single bucket with sum 0 renders emptyContent", () => {
    const { container } = renderStacked({
      series: singleSeries(point(1000, 0)),
      emptyContent: noData,
    });
    screen.getByText("Keine Daten");
    expect(container.querySelector("svg")).toBeNull();
  });

  const areaSeries = [
    { key: "debt", label: "Restschuld", points: [point(0, 10), point(2000, 20)] },
  ];

  test("lines draw over the bands, scale the y axis and break at null", () => {
    renderStacked({
      series: areaSeries,
      lines: [
        {
          key: "rent",
          label: "Miete",
          points: [point(0, 40), { atMs: 1000, value: null }, point(2000, 100)],
        },
        {
          key: "rent-min",
          label: "Mindestmiete",
          dashed: true,
          points: [point(0, 30), point(2000, 30)],
        },
      ],
    });
    const rent = screen.getByTestId("chart-line-rent");
    expect(rent.getAttribute("d")?.match(/M /g)).toHaveLength(2);
    expect(rent.getAttribute("stroke-dasharray")).toBeNull();
    expect(screen.getByTestId("chart-line-rent-min").getAttribute("stroke-dasharray")).toBe("6 4");
    screen.getByText("100");
    const legend = screen.getByTestId("chart-legend-line-rent");
    expect(legend.textContent).toBe("Miete");
  });

  test("showLegendTotals=false drops the series sums; colors win over tones", () => {
    renderStacked({
      series: areaSeries,
      tones: { debt: "negative" },
      colors: { debt: "var(--color-debt)" },
      showLegendTotals: false,
    });
    const legend = screen.getByTestId("chart-legend-debt");
    expect(legend.textContent).toBe("Restschuld");
    expect(legend.querySelector("span")?.getAttribute("style")).toContain("var(--color-debt)");
  });

  test("colored markers get a guide line and a colored pin; duplicates keep both pins", () => {
    const extra = { atMs: 1000, label: "Sondertilgung", color: "var(--color-extra)" };
    renderStacked({
      series: areaSeries,
      markers: [extra, extra, { atMs: 1500, label: "Neutral" }],
    });
    expect(screen.getAllByTestId("chart-marker-guide")).toHaveLength(2);
    const pins = screen.getAllByTestId("chart-marker-pin");
    expect(pins).toHaveLength(3);
    expect(pins[0]?.getAttribute("style")).toContain("var(--color-extra)");
    expect(pins[2]?.className).toContain("bg-foreground");
  });
});

const monthAt = (index: number): number => Date.UTC(2026, index, 1);
const monthLabel = (atMs: number): string => new Date(atMs).toISOString().slice(0, 7);

const threeYears = {
  series: [
    {
      key: "a",
      label: "A",
      points: Array.from({ length: 36 }, (_, i) => ({ atMs: monthAt(i), value: 10 + i })),
    },
  ],
  windowStartMs: monthAt(0),
  windowEndMs: monthAt(35),
  todayMs: monthAt(6),
  ariaLabel: "Plan",
  todayLabel: "Today",
  formatBucketLabel: monthLabel,
  testId: "area",
};

const ranges = {
  default: "1y",
  options: [
    { value: "1y", label: "1 year", months: 12 },
    { value: "max", label: "Max" },
  ],
};

const rangeButton = (name: string) =>
  within(screen.getByTestId("area-range")).getByRole("button", { name });
const rangesPressed = () =>
  within(screen.getByTestId("area-range"))
    .getAllByRole("button")
    .map((button) => button.getAttribute("aria-pressed"));

describe("StackedAreaChart window", () => {
  test("without ranges, brush or selection there is no switch and no brush", () => {
    render(<StackedAreaChart {...threeYears} />);
    expect(screen.queryByTestId("area-range")).toBeNull();
    expect(screen.queryByTestId("area-brush")).toBeNull();
    screen.getByText("2026-01");
    screen.getByText("2028-12");
  });

  test("uncontrolled ranges render their own switch that changes the visible window", () => {
    render(<StackedAreaChart {...threeYears} ranges={ranges} />);
    screen.getByText("2026-07");
    screen.getByText("2027-07");
    fireEvent.click(rangeButton("Max"));
    screen.getByText("2026-01");
    screen.getByText("2028-12");
  });

  test("the brush moves the window by keyboard, a range click resets it", () => {
    render(<StackedAreaChart {...threeYears} ranges={ranges} brush />);
    screen.getByTestId("area-brush");
    const handles = screen.getAllByRole("slider").map((h) => h.getAttribute("aria-label"));
    expect(handles).toEqual(["Window start", "Window end"]);
    const startHandle = screen.getByRole("slider", { name: "Window start" });
    expect(startHandle.getAttribute("aria-valuenow")).toBe("6");
    fireEvent.keyDown(startHandle, { key: "ArrowRight" });
    screen.getByText("2026-08");
    expect(rangesPressed()).toEqual(["false", "false"]);
    fireEvent.click(rangeButton("1 year"));
    screen.getByText("2026-07");
    screen.getByText("2027-07");
  });

  test("brush without ranges starts at today and uses the custom handle labels", () => {
    render(<StackedAreaChart {...threeYears} brush brushLabels={{ start: "Von", end: "Bis" }} />);
    screen.getByText("2026-07");
    screen.getByText("2028-12");
    screen.getByRole("slider", { name: "Von" });
    screen.getByRole("slider", { name: "Bis" });
    expect(screen.queryByTestId("area-range")).toBeNull();
  });

  test("a window that does not contain today draws no today line and no label", () => {
    render(<StackedAreaChart {...threeYears} ranges={ranges} brush />);
    screen.getByTestId("chart-today-line");
    screen.getByTestId("chart-today-label");
    const startHandle = screen.getByRole("slider", { name: "Window start" });
    fireEvent.keyDown(startHandle, { key: "ArrowRight" });
    expect(screen.queryByTestId("chart-today-line")).toBeNull();
    expect(screen.queryByTestId("chart-today-label")).toBeNull();
    screen.getByTestId("chart-forecast-region");
  });

  test("a controlled window renders no switch and only reports changes", () => {
    const changes: unknown[] = [];
    render(
      <StackedAreaChart
        {...threeYears}
        ranges={ranges}
        brush
        windowSelection={{ kind: "range", value: "max" }}
        onWindowSelectionChange={(selection) => changes.push(selection)}
      />,
    );
    expect(screen.queryByTestId("area-range")).toBeNull();
    const startHandle = screen.getByRole("slider", { name: "Window start" });
    fireEvent.keyDown(startHandle, { key: "ArrowRight" });
    expect(changes).toEqual([{ kind: "brush", startMs: monthAt(1), endMs: monthAt(35) }]);
  });
});

describe("StackedAreaChart date format, start window, y scale and marker legend", () => {
  const zoned = (atMs: number, format: "day" | "month"): string => {
    const iso = new Date(atMs).toISOString();
    return format === "month" ? `M ${iso.slice(0, 7)}` : `D ${iso.slice(8, 10)}.${iso.slice(5, 7)}`;
  };
  const formatProps = { ...threeYears, formatBucketLabel: zoned, formatMarkerTime: zoned };
  const extra = { color: "var(--c-extra)", legendLabel: "Extra" };
  const markers = [
    { atMs: monthAt(9), label: "Sondertilgung 2026", ...extra },
    { atMs: monthAt(10), label: "Sondertilgung 2027", ...extra },
    { atMs: monthAt(11), label: "Ende", color: "var(--c-end)", legendLabel: "Ende" },
  ];

  test("a window of 18 months or more shows month and year, a shorter one day and month", () => {
    render(<StackedAreaChart {...formatProps} ranges={ranges} />);
    expect(screen.getAllByText("D 01.07")).toHaveLength(2);
    fireEvent.click(rangeButton("Max"));
    screen.getByText("M 2026-01");
    screen.getByText("M 2028-12");
  });

  test("marker times follow the visible window and dateFormat overrides it", () => {
    const { rerender } = render(<StackedAreaChart {...formatProps} markers={markers} />);
    expect(screen.getAllByTestId("chart-marker-item")[0]?.textContent).toContain("M 2026-10");
    rerender(<StackedAreaChart {...formatProps} markers={markers} dateFormat="day" />);
    expect(screen.getAllByTestId("chart-marker-item")[0]?.textContent).toContain("D 01.10");
  });

  test("initialWindow from-today starts at today without an active pill", () => {
    render(<StackedAreaChart {...threeYears} ranges={ranges} initialWindow="from-today" />);
    screen.getByText("2026-07");
    screen.getByText("2028-12");
    expect(rangesPressed()).toEqual(["false", "false"]);
    fireEvent.click(rangeButton("1 year"));
    screen.getByText("2027-07");
  });

  test("the y scale tops out at the finer step: 1.1 million gives 1.2 million", () => {
    const points = [
      { atMs: monthAt(0), value: 1_100_000 },
      { atMs: monthAt(1), value: 900_000 },
    ];
    render(
      <StackedAreaChart
        {...threeYears}
        series={[{ key: "a", label: "A", points }]}
        windowEndMs={monthAt(1)}
        todayMs={undefined}
        showLegendTotals={false}
      />,
    );
    screen.getByText("1200000");
    screen.getByText("600000");
    expect(screen.queryByText("2000000")).toBeNull();
  });

  test("a window with smaller values lowers the y ticks", () => {
    render(<StackedAreaChart {...threeYears} brush />);
    screen.getByText("50");
    screen.getByText("10");
  });

  test("markerLegend legend shows unnumbered pins and legend entries instead of the list", () => {
    render(<StackedAreaChart {...formatProps} markers={markers} markerLegend="legend" />);
    expect(screen.queryAllByTestId("chart-marker-item")).toHaveLength(0);
    const pins = screen.getAllByTestId("chart-marker-pin");
    expect(pins).toHaveLength(3);
    expect(pins[0]?.textContent).toBe("");
    expect(pins[0]?.getAttribute("title")).toBe("Sondertilgung 2026 · M 2026-10");
    expect(screen.getByTestId("chart-legend-marker-Extra-var(--c-extra)").textContent).toBe(
      "Extra",
    );
    screen.getByTestId("chart-legend-marker-Ende-var(--c-end)");
    expect(screen.getAllByTestId(/^chart-legend-marker-/)).toHaveLength(2);
  });
});
