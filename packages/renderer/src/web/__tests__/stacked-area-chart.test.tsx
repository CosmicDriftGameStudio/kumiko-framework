import { describe, expect, test } from "bun:test";
import { assignPinRows, StackedAreaChart } from "../widgets/charts.tsx";
import { fireEvent, render, screen, within } from "./test-utils.tsx";

type ChartProps = Parameters<typeof StackedAreaChart>[0];

const jan = (year: number): number => Date.UTC(year, 0, 1);
const pointsFrom = (firstYear: number, values: readonly number[]) =>
  values.map((value, index) => ({ atMs: jan(firstYear + index), value }));

/** One band "Plan" with a point each January of five years. */
const chart = (extra: Partial<ChartProps> = {}, firstYear = 2026) => (
  <StackedAreaChart
    series={[
      { key: "a", label: "Plan", points: pointsFrom(firstYear, [1000, 2000, 3000, 4000, 5000]) },
    ]}
    windowStartMs={jan(firstYear)}
    windowEndMs={jan(firstYear + 4)}
    ariaLabel="Plan chart"
    todayLabel="Today"
    formatBucketLabel={(atMs) => `d${new Date(atMs).getUTCFullYear()}`}
    formatValue={(value) => `full:${value}`}
    testId="chart"
    {...extra}
  />
);

const texts = (testId: string) =>
  screen.queryAllByTestId(testId).map((element) => element.textContent);

describe("StackedAreaChart axes, bands and lines", () => {
  test("y ticks use formatAxisValue with a grid line each, legend totals keep formatValue", () => {
    render(chart({ formatAxisValue: (value) => `axis:${value}` }));
    expect(screen.getAllByText(/^axis:/)).toHaveLength(6);
    expect(screen.getAllByTestId("chart-grid-line")).toHaveLength(6);
    expect(screen.queryByText("full:0")).toBeNull();
    expect(screen.getByTestId("chart-legend-a").textContent).toContain("full:15000");
  });

  test("y ticks fall back to formatValue", () => {
    render(chart());
    expect(screen.getAllByText("full:0")).toHaveLength(1);
  });

  test("the x axis carries formatted inner ticks plus both edge labels", () => {
    render(chart({ dateFormat: "month" }));
    const ticks = texts("chart-axis-tick");
    expect(ticks.length).toBeGreaterThan(0);
    expect(ticks.filter((label) => !/^d20\d\d$/.test(label ?? ""))).toEqual([]);
    expect(screen.getAllByText("d2026").length).toBeGreaterThan(0);
    expect(screen.getAllByText("d2030").length).toBeGreaterThan(0);
  });

  test("bands fill with a vertical gradient and carry a top edge line", () => {
    const series = ["a", "b"].map((key) => ({
      key,
      label: key,
      points: pointsFrom(2026, [1, 2, 3, 4, 5]),
    }));
    render(chart({ series }));
    expect(document.querySelectorAll("linearGradient")).toHaveLength(2);
    const [edge] = screen.getAllByTestId("chart-band-edge-a");
    expect(edge?.getAttribute("stroke-width")).toBe("1.5");
    expect(edge?.getAttribute("vector-effect")).toBe("non-scaling-stroke");
    expect(edge?.getAttribute("d")).toMatch(/^M [^Z]*$/);
  });

  test("a single bucket draws the dot, not a gradient band", () => {
    render(chart({ series: [{ key: "a", label: "A", points: pointsFrom(2028, [5]) }] }));
    expect(screen.getAllByTestId("stacked-area-single-point").length).toBeGreaterThan(0);
    expect(screen.queryByTestId("chart-band-edge-a")).toBeNull();
  });

  test("a line sharing its key with a band gets its own legend entry", () => {
    const line = { key: "a", label: "Plan line", points: pointsFrom(2026, [900, 800, 700]) };
    render(chart({ lines: [line] }));
    expect(screen.getByTestId("chart-legend-a").textContent).toContain("Plan");
    expect(texts("chart-legend-line-a")).toEqual(["Plan line"]);
  });
});

describe("StackedAreaChart markers", () => {
  const paid = (loan: string, year: number) => ({
    atMs: jan(year),
    label: `Loan ${loan} paid`,
    color: "red",
    legendLabel: "Payoff",
  });

  test("markerLabels joins the markers of one date into one label", () => {
    const markers = [
      { atMs: jan(2028), label: "A", color: "red" },
      { atMs: jan(2028), label: "B" },
      { atMs: jan(2029), label: "C" },
    ];
    render(chart({ markerLabels: true, markers }));
    expect(texts("chart-marker-label")).toEqual(["A, B", "C"]);
    expect(screen.getAllByTestId("chart-marker-label")[0]?.style.color).toBe("red");
  });

  test("without markerLabels only the pins are drawn", () => {
    render(chart({ markers: [paid("A", 2028)] }));
    expect(texts("chart-marker-label")).toEqual([]);
    expect(texts("chart-marker-pin")).toHaveLength(1);
  });

  // The labels in the plot replace the numbered list once there is room for them.
  test.each([
    ["with labels and a legend it hides on wide charts", { markerLegend: "legend" as const }, true],
    ["with labels and the default list as well", {}, true],
    ["without labels it stays", { markerLabels: false }, false],
  ])("the numbered marker list: %s", (_name, extra, hidden) => {
    render(chart({ markerLabels: true, markers: [paid("A", 2028), paid("B", 2029)], ...extra }));
    expect(texts("chart-marker-item")).toEqual([
      expect.stringContaining("Loan A paid"),
      expect.stringContaining("Loan B paid"),
    ]);
    const list = screen.getAllByTestId("chart-marker-item")[0]?.parentElement;
    expect(list?.className.includes("@2xl:hidden")).toBe(hidden);
  });

  test("markerLegend legend numbers the pins and names each kind once", () => {
    const markers = [paid("A", 2028), paid("B", 2029)];
    render(chart({ markerLabels: true, markerLegend: "legend", markers }));
    expect(texts("chart-marker-pin")).toEqual(["1", "2"]);
    expect(texts("chart-legend-marker-Payoff-red")).toEqual(["Payoff"]);
  });

  test("assignPinRows moves pins closer than the minimum gap to further rows", () => {
    expect(assignPinRows([0.5, 0.52, 0.9])).toEqual([0, 1, 0]);
    // The limit: a fourth close pin shares the last row and overlaps there.
    expect(assignPinRows([0.5, 0.51, 0.52, 0.53])).toEqual([0, 1, 2, 2]);
  });

  test("close pins stagger into rows, a distant one is back in the first", () => {
    const span = jan(2030) - jan(2026);
    const markers = [0.5, 0.52, 0.9].map((share) => ({
      atMs: jan(2026) + span * share,
      label: `at ${share}`,
    }));
    render(chart({ markerLabels: true, markerLegend: "legend", markers }));
    const pins = screen.getAllByTestId("chart-marker-pin");
    expect(pins.map((pin) => pin.style.top)).toEqual(["0px", "18px", "0px"]);
    expect(pins[0]?.parentElement?.style.height).toBe("36px");
  });
});

describe("StackedAreaChart solid marker and narrow legend", () => {
  const markers = [
    { atMs: jan(2028), label: "Binding ends", color: "red", solid: true },
    { atMs: jan(2029), label: "Extra", color: "blue" },
  ];

  test("a solid marker draws a heavier unbroken guide and a solid legend swatch", () => {
    render(chart({ markers, markerLegend: "legend" }));
    const [solid, dashed] = screen.getAllByTestId("chart-marker-guide");
    expect(solid?.getAttribute("stroke-dasharray")).toBeNull();
    expect(solid?.getAttribute("stroke-width")).toBe("1.5");
    expect(dashed?.getAttribute("stroke-dasharray")).toBe("2 3");
    const swatchStyle = (testId: string) =>
      screen.getByTestId(testId).querySelector("span")?.getAttribute("style");
    expect(swatchStyle("chart-legend-marker-Binding ends-red")).not.toContain("gradient");
    expect(swatchStyle("chart-legend-marker-Extra-blue")).toContain("repeating-linear-gradient");
  });

  test.each([
    [true, true],
    [false, false],
  ])("markerLabels %s: marker legend entries hide on narrow charts: %s", (markerLabels, hidden) => {
    const grouped = [
      { atMs: jan(2030), label: "Savings", color: "green", legendLabel: "Savings" },
      { atMs: jan(2030), label: "Fund", color: "green", legendLabel: "Savings" },
    ];
    render(chart({ markers: [...markers, ...grouped], markerLegend: "legend", markerLabels }));
    const entry = screen.getByTestId("chart-legend-marker-Extra-blue");
    expect(entry.classList.contains("hidden")).toBe(hidden);
    expect(entry.classList.contains("@2xl:flex")).toBe(hidden);
    const named = screen.getByTestId("chart-legend-marker-Savings-green");
    expect(named.classList.contains("hidden")).toBe(false);
  });
});

describe("StackedAreaChart tooltip", () => {
  const plotWidth = 400;

  /** Renders the chart with a measured plot: 100 px per year. */
  function mountPlot(extra?: Partial<ChartProps>) {
    const view = render(chart(extra));
    const plot = screen.getByTestId("chart-tooltip-overlay");
    plot.getBoundingClientRect = () => new DOMRect(0, 0, plotWidth, 100);
    const hover = (clientX: number) =>
      fireEvent.pointerMove(plot, { pointerType: "mouse", clientX });
    const down = (clientX: number) =>
      fireEvent.pointerDown(plot, { pointerType: "touch", clientX, clientY: 50 });
    const up = (clientX: number) =>
      fireEvent.pointerUp(plot, { pointerType: "touch", clientX, clientY: 50 });
    const tap = (clientX: number) => {
      down(clientX);
      up(clientX);
    };
    return { ...view, plot, hover, down, up, tap };
  }

  const card = () => screen.queryByTestId("chart-tooltip");
  const cardText = () => card()?.textContent ?? "";

  test("hovering shows the nearest bucket with full values and lines, leaving hides it", () => {
    const debt = {
      key: "l",
      label: "Debt",
      dashed: true,
      points: pointsFrom(2026, [900, 800, 700]),
    };
    const { plot, hover } = mountPlot({
      lines: [debt],
      formatAxisValue: (value) => `axis:${value}`,
    });
    expect(card()).toBeNull();

    hover(200);
    const tooltip = within(screen.getByTestId("chart-tooltip"));
    expect(cardText()).toContain("d2028");
    expect(["full:3000", "Debt", "full:700"].filter((text) => !tooltip.queryByText(text))).toEqual(
      [],
    );

    fireEvent.pointerLeave(plot, { pointerType: "mouse" });
    expect(card()).toBeNull();
  });

  test("the card stands right of the hover line, past the middle left of it", () => {
    const { hover } = mountPlot();
    hover(100);
    expect(card()?.dataset["side"]).toBe("right");
    hover(380);
    expect(card()?.dataset["side"]).toBe("left");
  });

  test("a tap opens the card, a second one on the same bucket closes it, on another moves it", () => {
    const { tap } = mountPlot();
    tap(200);
    expect(cardText()).toContain("d2028");
    tap(205);
    expect(card()).toBeNull();
    tap(0);
    tap(plotWidth);
    expect(cardText()).toContain("d2030");
  });

  test("a shifted window keeps the card on its date and closes it once the date is gone", () => {
    const { tap, rerender } = mountPlot();
    tap(200);
    rerender(chart({}, 2027));
    expect(cardText()).toContain("d2028");
    rerender(chart({}, 2029));
    expect(card()).toBeNull();
  });

  test("a swipe or a cancelled touch does not open the card", () => {
    const { plot, down, up } = mountPlot();
    down(200);
    up(230);
    expect(card()).toBeNull();
    down(200);
    fireEvent.pointerCancel(plot, { pointerType: "touch" });
    up(200);
    expect(card()).toBeNull();
  });

  test.each([
    ["a touch outside the plot", () => fireEvent.pointerDown(document.body)],
    ["Escape", () => fireEvent.keyDown(document, { key: "Escape" })],
  ])("%s closes the card", (_name, close) => {
    const { tap } = mountPlot();
    tap(200);
    expect(cardText()).toContain("d2028");
    close();
    expect(card()).toBeNull();
  });
});
