// Charts except the stacked area: smooth path, status bars, time series, diverging, numeric.
import { beforeEach, describe, expect, test } from "bun:test";
import type { ComponentProps } from "react";
import {
  fireEvent,
  render,
  restoreViewportWidthAfterEach,
  screen,
  setViewportWidth,
} from "../../__tests__/test-utils.tsx";
import { niceTicks, roundAxisTicks } from "../chart-scale.ts";
import { StatusBarChart, smoothPath, TimeseriesChart } from "../charts.tsx";
import { DivergingBarChart } from "../diverging-bar-chart.tsx";
import { HistogramChart, NumericLineChart, SignedBarChart } from "../numeric-charts.tsx";
import { stubsRestoredAfterEach } from "./_widget-stage.tsx";

describe("smoothPath", () => {
  test("empty → empty path, one point → Move + Line to itself", () => {
    expect(smoothPath([])).toBe("");
    expect(smoothPath([{ x: 1, y: 2 }])).toBe("M 1.0 2.0 L 1.0 2.0");
  });

  test("smooths via quadratic midpoints and ends at the last point", () => {
    const d = smoothPath([
      { x: 0, y: 0 },
      { x: 10, y: 20 },
      { x: 20, y: 0 },
    ]);
    expect(d.startsWith("M 0.0 0.0")).toBe(true);
    expect(d).toContain("Q 10.0 20.0, 15.0 10.0");
    expect(d.endsWith("L 20.0 0.0")).toBe(true);
  });
});

describe("StatusBarChart", () => {
  test("renders one bar per entry with an aria-label", () => {
    const { container } = render(
      <StatusBarChart
        ariaLabel="Uptime 90 Tage"
        entries={[
          { key: "d1", level: 1, tone: "ok" },
          { key: "d2", level: 0.5, tone: "bad" },
        ]}
        startLabel="90 Tage"
        endLabel="heute"
      />,
    );
    screen.getByRole("img", { name: "Uptime 90 Tage" });
    // 2 Entries × (Gradient-Bar + Tick) + 1 Last-Highlight-Stripe = 5 rects
    expect(container.querySelectorAll("rect").length).toBe(5);
    screen.getByText("heute");
  });

  test("dense: fixed-size flat bars without tick/gradient, aria-label + tooltips remain", () => {
    const { container } = render(
      <StatusBarChart
        dense
        ariaLabel="Zahlungsmonate"
        entries={[
          { key: "m1", level: 1, tone: "ok", label: "Januar: bezahlt" },
          { key: "m2", level: 0.5, tone: "bad", label: "Februar: offen" },
        ]}
      />,
    );
    const svg = container.querySelector("svg");
    screen.getByRole("img", { name: "Zahlungsmonate" });
    expect(svg?.getAttribute("class")).not.toContain("w-full");
    expect(svg?.getAttribute("width")).not.toBeNull();
    expect(container.querySelectorAll("linearGradient").length).toBe(0);
    // 1 bar (non-last entry) + 1 bar + 1 last-highlight stripe (no tick) = 3 rects
    expect(container.querySelectorAll("rect").length).toBe(3);
    expect(container.querySelectorAll("title").length).toBe(2); // one tooltip per entry
  });

  test("dense: level 0 remains a visible bar with a tooltip", () => {
    const { container } = render(
      <StatusBarChart
        dense
        highlightLast={false}
        ariaLabel="Zahlungsmonate"
        entries={[{ key: "m1", level: 0, tone: "bad", label: "Februar: offen" }]}
      />,
    );
    const rect = container.querySelector("rect");
    expect(Number(rect?.getAttribute("height"))).toBeGreaterThan(0);
    expect(rect?.querySelector("title")?.textContent).toBe("Februar: offen");
  });

  test("dense: empty entries do not reserve 36px of height", () => {
    const { container } = render(<StatusBarChart dense ariaLabel="Leer" entries={[]} />);
    const placeholder = container.querySelector("div[aria-hidden]");
    expect(placeholder?.className).toBe("h-3");
  });
});

type TimeseriesProps = ComponentProps<typeof TimeseriesChart>;

const responseTimes = [
  { atMs: 0, value: 120 },
  { atMs: 1000, value: 560 },
  { atMs: 2000, value: 300 },
];

const renderSeries = (props: Partial<TimeseriesProps> = {}) =>
  render(
    <TimeseriesChart
      points={responseTimes}
      windowStartMs={0}
      windowEndMs={2000}
      ariaLabel="Antwortzeit"
      {...props}
    />,
  ).container;

describe("TimeseriesChart single measurement", () => {
  const dotAt = (atMs: number) =>
    Number(
      renderSeries({ points: [{ atMs, value: 42 }] })
        .querySelector('[data-testid="timeseries-single-point"]')
        ?.getAttribute("cx"),
    );

  test("the dot stands at its time and stays inside the chart at both edges", () => {
    expect(dotAt(500)).toBe(75);
    expect(dotAt(0)).toBeGreaterThan(0);
    expect(dotAt(2000)).toBeLessThan(300);
    expect(dotAt(2000)).toBeGreaterThan(290);
  });
});

describe("TimeseriesChart axes and height", () => {
  const textsOf = (container: HTMLElement, selector: string) =>
    [...container.querySelectorAll(selector)].map((node) => node.textContent);

  test("yAxis ticks renders that many gridlines plus rounded labels", () => {
    const container = renderSeries({ yAxis: { ticks: 4, format: (v) => `${v} ms` } });
    expect(container.querySelectorAll("[data-grid-line]").length).toBe(4);
    expect(textsOf(container, "[data-y-label]")).toEqual(["0 ms", "200 ms", "400 ms", "600 ms"]);
  });

  test("fractional y ticks carry no float noise in their labels", () => {
    const points = [
      { atMs: 0, value: 0.3 },
      { atMs: 2000, value: 1 },
    ];
    const container = renderSeries({ points, yAxis: { ticks: 6 } });
    expect(textsOf(container, "[data-y-label]")).toEqual(["0", "0.2", "0.4", "0.6", "0.8", "1"]);
  });

  test("yMax is the top tick and the ticks are evenly spaced up to it", () => {
    const container = renderSeries({ yMax: 7, yAxis: { ticks: 3 } });
    expect(textsOf(container, "[data-y-label]")).toEqual(["0", "3.5", "7"]);
  });

  test("xAxis renders n date labels across the window", () => {
    const container = renderSeries({ xAxis: { ticks: 5, format: (ms) => `t${ms}` } });
    expect(textsOf(container, "[data-x-label]")).toEqual(["t0", "t500", "t1000", "t1500", "t2000"]);
  });

  test("yAxis unit renders once above the ticks, which carry no unit", () => {
    const container = renderSeries({ testId: "rt", yAxis: { ticks: 4, unit: "ms" } });
    expect(container.querySelectorAll("[data-y-unit]").length).toBe(1);
    expect(screen.getByTestId("rt-y-unit").textContent).toBe("ms");
    expect(textsOf(container, "[data-y-label]")).toEqual(["0", "200", "400", "600"]);
  });

  test("no unit element without yAxis.unit", () => {
    const container = renderSeries({ yAxis: { ticks: 3 } });
    expect(container.querySelectorAll("[data-y-unit]").length).toBe(0);
  });

  test("height prop replaces the default h-16 class", () => {
    const svg = renderSeries({ height: 120 }).querySelector("svg");
    expect(svg?.getAttribute("style")).toContain("height: 120px");
    expect(svg?.getAttribute("class")).not.toContain("h-16");
  });

  test("default rendering has no gridlines, labels or inline height", () => {
    const container = renderSeries();
    expect(container.querySelectorAll("[data-grid-line]").length).toBe(0);
    expect(container.querySelectorAll("[data-y-label]").length).toBe(0);
    const svg = container.querySelector("svg");
    expect(svg?.getAttribute("class")).toContain("h-16");
    expect(svg?.getAttribute("style")).toBeNull();
  });

  describe("responsive height", () => {
    restoreViewportWidthAfterEach();
    test.each([
      ["narrow below the 768px breakpoint", 500, "110px"],
      ["wide at the 768px breakpoint", 768, "200px"],
    ])("%s", (_case, viewportWidth, expected) => {
      setViewportWidth(viewportWidth);
      const container = renderSeries({ height: { narrow: 110, wide: 200 } });
      const style = container.querySelector("svg")?.getAttribute("style");
      expect(style).toContain(`height: ${expected}`);
    });
  });
});

describe("TimeseriesChart data and reference lines", () => {
  const singlePoint = [{ atMs: 1000, value: 42 }];
  const noMeasurements = <span>Noch keine Messdaten</span>;

  test("a single data point renders a dot instead of emptyContent", () => {
    const container = renderSeries({
      points: singlePoint,
      referenceLines: [{ value: 100, label: "p95" }],
      emptyContent: noMeasurements,
    });
    expect(screen.queryByText("Noch keine Messdaten")).toBeNull();
    const circles = container.querySelectorAll("circle");
    expect(circles.length).toBe(1);
    expect(circles[0]?.getAttribute("cx")).toBe("150");
    const cy = Number(circles[0]?.getAttribute("cy"));
    expect(Number.isFinite(cy)).toBe(true);
    expect(cy).toBeGreaterThan(0);
    expect(cy).toBeLessThan(64);
    expect(container.innerHTML).not.toContain("NaN");
    expect(container.querySelectorAll("[data-reference-line]").length).toBe(1);
  });

  test("a single value without a reference line is not at the edge", () => {
    const container = renderSeries({ points: singlePoint });
    const cy = Number(container.querySelector("circle")?.getAttribute("cy"));
    expect(cy).toBeGreaterThan(10);
    expect(cy).toBeLessThan(54);
  });

  test("without a data value, renders emptyContent instead of the chart", () => {
    const container = renderSeries({
      points: [{ atMs: 1000, value: null }],
      emptyContent: noMeasurements,
    });
    screen.getByText("Noch keine Messdaten");
    expect(container.querySelector("svg")).toBeNull();
  });

  test("renders line + area + axis labels", () => {
    const container = renderSeries({
      points: [
        { atMs: 0, value: 100 },
        { atMs: 1000, value: 200 },
        { atMs: 2000, value: null },
      ],
      axisLabels: { start: "vor 24h", end: "jetzt" },
    });
    screen.getByRole("img", { name: "Antwortzeit" });
    expect(container.querySelectorAll("path").length).toBe(2);
    screen.getByText("jetzt");
  });

  const flatSeries = (max: number) => [
    { atMs: 0, value: max / 2 },
    { atMs: 1000, value: max },
  ];
  const renderFlat = (max: number, props: Partial<TimeseriesProps> = {}) =>
    renderSeries({ points: flatSeries(max), windowEndMs: 1000, ...props });

  test("reference line lies on the data series y scale", () => {
    const container = renderFlat(200, { referenceLines: [{ value: 100, label: "p95" }] });
    const line = container.querySelector("line[data-reference-line]");
    expect(line?.getAttribute("y1")).toBe("32");
    expect(line?.getAttribute("y2")).toBe("32");
  });

  test("reference line above the data maximum extends the scale", () => {
    const container = renderFlat(100, { referenceLines: [{ value: 200, label: "SLO" }] });
    expect(container.querySelector("line[data-reference-line]")?.getAttribute("y1")).toBe("0");
    expect(container.querySelector("path[fill='none']")?.getAttribute("d")).toContain(
      "L 300.0 32.0",
    );
  });

  test("a reference line at yMax sits on the top edge despite headroom", () => {
    const container = renderFlat(40, {
      ariaLabel: "Auslastung",
      referenceLines: [{ value: 100, label: "limit" }],
      yHeadroom: 0.15,
      yMax: 100,
    });
    expect(container.querySelector("line[data-reference-line]")?.getAttribute("y1")).toBe("0");
  });

  test("aria-describedby points to desc with the line labels", () => {
    const container = renderFlat(200, {
      referenceLines: [
        { value: 100, label: "p95: 100 ms" },
        { value: 150, label: "SLO" },
      ],
    });
    const describedBy = screen
      .getByRole("img", { name: "Antwortzeit" })
      .getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();
    expect(container.querySelector(`desc[id="${describedBy}"]`)?.textContent).toBe(
      "p95: 100 ms, SLO",
    );
  });

  test("invalid reference values are not rendered", () => {
    const container = renderFlat(200, {
      referenceLines: [
        { value: Number.NaN, label: "a" },
        { value: Number.POSITIVE_INFINITY, label: "b" },
        { value: -5, label: "c" },
      ],
    });
    expect(container.querySelector("line")).toBeNull();
    expect(container.querySelector("desc")).toBeNull();
  });

  test("without reference lines, the markup remains unchanged", () => {
    const plain = renderFlat(200);
    const empty = renderFlat(200, { referenceLines: [] });
    const withoutGeneratedIds = (html: string) => html.replace(/_r_\w+_/g, "_id_");
    expect(withoutGeneratedIds(empty.innerHTML)).toBe(withoutGeneratedIds(plain.innerHTML));
    expect(plain.querySelector("desc")).toBeNull();
    expect(plain.querySelector("[aria-describedby]")).toBeNull();
    expect(plain.querySelector(".relative")).toBeNull();
  });
});

describe("DivergingBarChart", () => {
  test("sorts rows by absolute value, marks the sign and formats values", () => {
    render(
      <DivergingBarChart
        ariaLabel="Drivers"
        testId="drivers"
        formatValue={(value) => `${value > 0 ? "+" : ""}${value} pt`}
        rows={[
          { key: "rent", label: "Rent", value: 0.2 },
          { key: "vacancy", label: "Vacancy", value: -0.8 },
          { key: "price", label: "Price", value: 0.5 },
        ]}
      />,
    );
    const rows = screen.getAllByTestId("diverging-bar-row");
    expect(rows.map((row) => row.getAttribute("data-key"))).toEqual(["vacancy", "price", "rent"]);
    expect(rows.map((row) => row.getAttribute("data-sign"))).toEqual([
      "negative",
      "positive",
      "positive",
    ]);
    expect(rows[0]?.textContent).toContain("-0.8 pt");
    expect(rows[1]?.textContent).toContain("+0.5 pt");
    screen.getByRole("img", { name: "Drivers" });
  });
});

describe("niceTicks", () => {
  test.each([
    [1, 30, [0, 5, 10, 15, 20, 25, 30]],
    [2026, 2055, [2025, 2030, 2035, 2040, 2045, 2050, 2055]],
  ])("8 ticks over %d..%d step by five", (min, max, expected) => {
    expect(niceTicks(min, max, 8)).toEqual(expected);
  });
});

describe("roundAxisTicks", () => {
  test.each([
    [1, true, [0, 1]],
    [3, true, [0, 1, 2, 3]],
    [12, true, [0, 3, 6, 9, 12]],
    [1_100_000, true, [0, 300_000, 600_000, 900_000, 1_200_000]],
    [480_000, true, [0, 100_000, 200_000, 300_000, 400_000, 500_000]],
    [0.7, false, [0, 0.2, 0.4, 0.6, 0.8]],
    [0, true, [0, 1]],
  ])("max %d", (max, wholeNumbers, expected) => {
    expect(roundAxisTicks(max, wholeNumbers)).toEqual(expected);
  });
});

describe("NumericLineChart", () => {
  const stubProperty = stubsRestoredAfterEach();
  beforeEach(() => {
    stubProperty(HTMLElement.prototype, "getBoundingClientRect", {
      value: () => new DOMRect(0, 0, 200, 100),
    });
  });

  const points = (...values: readonly number[]) => values.map((y, index) => ({ x: index * 10, y }));

  function renderChart(): void {
    render(
      <NumericLineChart
        ariaLabel="Wealth"
        testId="wealth"
        series={[
          { key: "property", label: "Property", points: points(100, 150, 300) },
          { key: "etf", label: "ETF", dashed: true, points: points(100, 130, 200) },
        ]}
        xAxis={{ ticks: 5, format: (x) => `${x} y` }}
        yAxis={{ ticks: 4 }}
        referenceLines={[{ axis: "x", value: 10, label: "Sale", dashed: true }]}
        renderTooltip={(x) => <span>{`Year ${x}`}</span>}
      />,
    );
  }

  test("draws one path per series, formatted x ticks and the reference line with its label", () => {
    renderChart();
    screen.getByTestId("numeric-line-property");
    screen.getByTestId("numeric-line-etf");
    screen.getByText("0 y");
    screen.getByText("20 y");
    screen.getByTestId("numeric-reference-x");
    screen.getByText("Sale");
  });

  test.each([
    ["short labels all fit", (year: number) => `Y${year - 2025}`, []],
    ["years keep every second up to the last", (year: number) => String(year), [2030, 2040, 2050]],
    ["long labels keep every third", (year: number) => `in ${year} AD`, [2030, 2035, 2045, 2050]],
  ])("narrow containers: %s, wide ones show all", (_, format, expectedHidden) => {
    render(
      <NumericLineChart
        ariaLabel="Years"
        series={[
          {
            key: "a",
            label: "A",
            points: [
              { x: 2026, y: 1 },
              { x: 2055, y: 2 },
            ],
          },
        ]}
        xAxis={{ ticks: 8, format }}
        yAxis={{ ticks: 3 }}
      />,
    );
    const hiddenWhenNarrow = [2030, 2035, 2040, 2045, 2050, 2055].filter((year) =>
      screen.getByText(format(year)).classList.contains("hidden"),
    );
    expect(hiddenWhenNarrow).toEqual(expectedHidden);
  });

  test("a pointer move shows the tooltip for the nearest x and leaving hides it", () => {
    renderChart();
    expect(screen.queryByTestId("numeric-tooltip")).toBeNull();
    const plot = screen.getByTestId("numeric-line-property").closest("div");
    if (plot === null) throw new Error("plot area not found");
    // 170 of 200px is x = 17 on the 0..20 domain, nearest data x is 20
    fireEvent.pointerMove(plot, { pointerType: "mouse", clientX: 170 });
    expect(screen.getByTestId("numeric-tooltip").textContent).toBe("Year 20");
    fireEvent.pointerMove(plot, { pointerType: "mouse", clientX: 90 });
    expect(screen.getByTestId("numeric-tooltip").textContent).toBe("Year 10");
    fireEvent.pointerLeave(plot, { pointerType: "mouse" });
    expect(screen.queryByTestId("numeric-tooltip")).toBeNull();
  });

  test("a tap opens the tooltip and it survives the pointerleave a finger lift sends", () => {
    renderChart();
    const plot = screen.getByTestId("numeric-line-property").closest("div");
    if (plot === null) throw new Error("plot area not found");
    const touch = { pointerType: "touch", clientX: 90, clientY: 50 };
    fireEvent.pointerDown(plot, touch);
    fireEvent.pointerUp(plot, touch);
    fireEvent.pointerLeave(plot, touch);
    expect(screen.getByTestId("numeric-tooltip").textContent).toBe("Year 10");
  });
});

describe("SignedBarChart", () => {
  const signedBars = (props: Partial<ComponentProps<typeof SignedBarChart>>) => (
    <SignedBarChart
      ariaLabel="Cashflow"
      buckets={[]}
      series={[
        { key: "loss", label: "Subsidy" },
        { key: "gain", label: "Surplus" },
      ]}
      xAxis={{ format: (x) => `Year ${x}` }}
      yAxis={{ ticks: 5 }}
      {...props}
    />
  );

  test("stacks negative values below and positive above the always drawn zero line", () => {
    const buckets = [{ x: 1, values: { loss: -200, gain: 300 } }];
    render(signedBars({ buckets, formatValue: (value) => `${value} EUR` }));
    expect(screen.getByTestId("signed-bar-loss").getAttribute("data-sign")).toBe("negative");
    expect(screen.getByTestId("signed-bar-gain").getAttribute("data-sign")).toBe("positive");
    screen.getByTestId("signed-bar-zero-line");
    screen.getByText("Year 1");
  });

  const threeBuckets = [2026, 2027, 2028].map((x) => ({
    x,
    values: { loss: x === 2027 ? 0 : -x, gain: 100 },
  }));
  function plotArea(): HTMLElement {
    const plot = screen.getByRole("img", { name: "Cashflow" }).parentElement;
    if (plot === null) throw new Error("plot area not found");
    plot.getBoundingClientRect = () => new DOMRect(0, 0, 300, 100);
    return plot;
  }

  test("hovering a slot lists its non-zero series and shades the slot, without a title", () => {
    render(signedBars({ buckets: threeBuckets, formatValue: (value) => `${value} EUR` }));
    const plot = plotArea();
    fireEvent.pointerMove(plot, { pointerType: "mouse", clientX: 150 });
    expect(screen.getByRole("tooltip").textContent).toBe("Year 2027Surplus100 EUR");
    expect(screen.getByTestId("signed-bar-hover-slot").getAttribute("x")).toBe("100");
    fireEvent.pointerMove(plot, { pointerType: "mouse", clientX: 10 });
    expect(screen.getByRole("tooltip").textContent).toBe("Year 2026Subsidy-2026 EURSurplus100 EUR");
    expect(screen.getAllByTestId("signed-bar-gain")[0]?.querySelector("title")).toBeNull();
    fireEvent.pointerLeave(plot, { pointerType: "mouse" });
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  test("a tap opens the tooltip, a swipe does not", () => {
    render(signedBars({ buckets: threeBuckets }));
    const plot = plotArea();
    const touch = (clientY: number) => ({ pointerType: "touch", clientX: 150, clientY });
    fireEvent.pointerDown(plot, touch(50));
    fireEvent.pointerUp(plot, touch(90));
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.pointerDown(plot, touch(50));
    fireEvent.pointerUp(plot, touch(50));
    fireEvent.pointerLeave(plot, touch(50));
    screen.getByRole("tooltip");
  });

  test("a reference line runs through the middle of its bar, one without a bucket is not drawn", () => {
    render(
      signedBars({
        buckets: threeBuckets,
        referenceLines: [
          { value: 2027, label: "Sale 2027" },
          { value: 2040, label: "Later" },
        ],
      }),
    );
    expect(screen.getByTestId("signed-bar-reference-line").getAttribute("x1")).toBe("150");
    expect(Number.parseFloat(screen.getByText("Sale 2027").style.left)).toBe(50);
    expect(screen.queryByText("Later")).toBeNull();
  });

  test("the label of a line on the last bar opens to the left, inside the plot", () => {
    render(
      signedBars({ buckets: threeBuckets, referenceLines: [{ value: 2028, label: "Sale 2028" }] }),
    );
    const { left, right } = screen.getByText("Sale 2028").style;
    expect(left).toBe("");
    expect(Number.parseFloat(right)).toBeCloseTo(100 / 6, 1);
  });

  test.each([
    ["Year 2026", 100 / 6],
    ["Year 2027", 50],
    ["Year 2028", 500 / 6],
  ])("the label %s is centered under its bar", (label, barCenterPercent) => {
    const buckets = [2026, 2027, 2028].map((x) => ({ x, values: { gain: 100 } }));
    render(signedBars({ buckets, series: [{ key: "gain", label: "Surplus" }] }));
    const tick = screen.getByText(label);
    expect(Number.parseFloat(tick.style.left)).toBeCloseTo(barCenterPercent, 6);
    expect(tick.classList.contains("-translate-x-1/2")).toBe(true);
  });

  test("y labels stay on one line in a label column sized by its widest label", () => {
    render(
      signedBars({
        buckets: [{ x: 2026, values: { loss: -4000, gain: 6000 } }],
        yAxis: { ticks: 5, format: (value) => `${value.toFixed(2)} EUR` },
      }),
    );
    const label = screen.getByText("-5000.00 EUR");
    const labelRow = label.parentElement;
    const labelColumn = labelRow?.parentElement;

    expect(label.classList.contains("whitespace-nowrap")).toBe(true);
    // In flow, not absolute: only in-flow content can size the auto grid column.
    expect(labelRow?.classList.contains("absolute")).toBe(false);
    expect(labelColumn?.classList.contains("w-12")).toBe(false);
    expect(labelColumn?.parentElement?.classList.contains("grid-cols-[auto_minmax(0,1fr)]")).toBe(
      true,
    );
  });
});

describe("HistogramChart", () => {
  const binsFrom = (start: number, width: number) =>
    [10, 40, 20].map((count, index) => {
      const binStart = start + index * width;
      return { id: `bin-${index}`, start: binStart, end: binStart + width, count };
    });
  const euro = (value: number) => `${value} EUR`;

  const renderWithEuroTicks = (bins: ReturnType<typeof binsFrom>) =>
    render(
      <HistogramChart
        ariaLabel="Net result"
        bins={bins}
        xAxis={{ ticks: 4, format: euro }}
        yAxis={{ ticks: 3 }}
      />,
    );

  test("draws a bar per bin, the breakeven line with its label and y tick labels", () => {
    render(
      <HistogramChart
        ariaLabel="Net result"
        bins={binsFrom(-100, 100)}
        xAxis={{ ticks: 4 }}
        yAxis={{ ticks: 3, format: (value) => `${value} runs` }}
        referenceLines={[{ value: 0, label: "Breakeven" }]}
      />,
    );
    expect(screen.getAllByTestId("histogram-bin")).toHaveLength(3);
    screen.getByTestId("histogram-reference-line");
    screen.getByText("Breakeven");
    screen.getByText("0 runs");
    screen.getByText("40 runs");
  });

  test.each([
    [0, "-100 EUR"],
    [1, "0 EUR"],
    [2, "100 EUR"],
  ])("the left edge of bar %i sits at the tick label %s", (index, label) => {
    renderWithEuroTicks(binsFrom(-100, 100));
    const chart = screen.getByRole("img", { name: "Net result" });
    const viewBoxWidth = Number(chart.getAttribute("viewBox")?.split(" ")[2]);
    const bars = screen.getAllByTestId("histogram-bin");
    expect(bars).toHaveLength(3);
    const barLeftPercent = (Number(bars[index]?.getAttribute("x")) / viewBoxWidth) * 100;
    const labelLeftPercent = Number.parseFloat(screen.getByText(label).style.left);
    expect(labelLeftPercent).toBeCloseTo(barLeftPercent, 6);
  });

  test("anchors the first tick to start and the last to end, inside the plot area", () => {
    renderWithEuroTicks(binsFrom(-100, 100));
    const firstTick = screen.getByText("-100 EUR");
    const middleTick = screen.getByText("0 EUR");
    const lastTick = screen.getByText("200 EUR");

    expect(firstTick.classList.contains("translate-x-0")).toBe(true);
    expect(middleTick.classList.contains("-translate-x-1/2")).toBe(true);
    expect(lastTick.classList.contains("-translate-x-full")).toBe(true);
  });

  test("centers outer tick labels that do not sit on the plot edge", () => {
    renderWithEuroTicks(binsFrom(-60, 60));
    const firstTick = screen.getByText("0 EUR");
    const lastTick = screen.getByText("100 EUR");

    expect(Number.parseFloat(firstTick.style.left)).toBeGreaterThan(0);
    expect(Number.parseFloat(lastTick.style.left)).toBeLessThan(100);
    expect(firstTick.classList.contains("-translate-x-1/2")).toBe(true);
    expect(lastTick.classList.contains("-translate-x-1/2")).toBe(true);
  });
});
