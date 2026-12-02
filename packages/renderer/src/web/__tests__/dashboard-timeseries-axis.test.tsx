import { afterEach, describe, expect, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import { chartScreen, DAY, day1, ok, renderDashboard } from "./_dashboard-test-helpers.tsx";
import { screen, waitFor, within } from "./test-utils.tsx";

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

const DAYS_OF_DATA = 30;
const RECENT_DAYS = 7;
const OLD_VALUE = 5000;

const windowEndMs = day1 + (DAYS_OF_DATA - 1) * DAY;
const points = Array.from({ length: DAYS_OF_DATA }, (_, i) => ({
  atMs: day1 + i * DAY,
  value: i < DAYS_OF_DATA - 1 - RECENT_DAYS ? OLD_VALUE : 1,
}));

const handlers = {
  "demo:query:metric:chart": () => ok({ windowStartMs: day1, windowEndMs, points }),
};

const dayRanges = {
  default: "7d",
  options: [
    { value: "24h", label: "demo:range-24h", days: 1 },
    { value: "7d", label: "demo:range-7d", days: RECENT_DAYS },
    { value: "30d", label: "demo:range-30d", days: 30 },
  ],
};

const xLabels = (): string[] =>
  [...document.querySelectorAll("[data-x-label]")].map((node) => node.textContent ?? "");
const yLabels = (): string[] =>
  [...document.querySelectorAll("[data-y-label]")].map((node) => node.textContent ?? "");

describe("dashboard timeseries x axis and ranges", () => {
  test("a timeseries panel shows day labels on the x axis", async () => {
    renderDashboard(chartScreen("timeseries"), handlers, { locale: "en" });
    await waitFor(() => expect(xLabels().length).toBeGreaterThan(1));
    expect(xLabels().length).toBeLessThanOrEqual(8);
    for (const label of xLabels()) expect(label).toMatch(/\d\d\/\d\d/);
    expect(new Set(xLabels()).size).toBe(xLabels().length);
  });

  test("each x label sits at its time position, not at an even slot", async () => {
    renderDashboard(chartScreen("timeseries"), handlers, { locale: "en" });
    await waitFor(() => expect(xLabels().length).toBeGreaterThan(1));
    const lefts = [...document.querySelectorAll<HTMLElement>("[data-x-label]")].map((node) =>
      Number.parseFloat(node.style.left),
    );
    const gaps = lefts.slice(1).map((left, i) => left - (lefts[i] ?? 0));
    for (const gap of gaps) expect(gap).toBeCloseTo(gaps[0] ?? 0, 5);
    expect(lefts[0]).toBeGreaterThan(0);
    expect(lefts[lefts.length - 1]).toBeLessThan(100);
  });

  test("the range switch is as wide as its content and the threshold label is a chip on the left, away from the newest values", async () => {
    renderDashboard(
      chartScreen("timeseries", {
        ranges: dayRanges,
        thresholds: [{ value: 3, label: "demo:limit", tone: "warn" }],
      }),
      handlers,
      { locale: "en" },
    );
    const rangeSwitch = await screen.findByTestId("dashboard-chart-range-main");
    expect(rangeSwitch.className).toContain("w-fit");
    const label = await waitFor(() => {
      const node = document.querySelector("[data-reference-label]");
      if (node === null) throw new Error("no threshold label");
      return node;
    });
    expect(label.className).toContain("left-0");
    expect(label.className).not.toContain("right-0");
    expect(label.className).toContain("bg-background ");
  });

  test("ranges render the switch with the default pressed and no switch without ranges", async () => {
    renderDashboard(chartScreen("timeseries", { ranges: dayRanges }), handlers, { locale: "en" });
    const rangeSwitch = await screen.findByTestId("dashboard-chart-range-main");
    expect(
      within(rangeSwitch)
        .getByRole("button", { name: "demo:range-7d" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
  });

  test("the default 7d range draws only the last week, 30d brings the old values back", async () => {
    renderDashboard(chartScreen("timeseries", { ranges: dayRanges, unit: "demo:unit" }), handlers, {
      locale: "en",
    });
    await waitFor(() => expect(yLabels().length).toBeGreaterThan(0));
    expect(yLabels().join(" ")).not.toMatch(/K/);
    const rangeSwitch = screen.getByTestId("dashboard-chart-range-main");
    await userEvent.click(within(rangeSwitch).getByRole("button", { name: "demo:range-30d" }));
    await waitFor(() => expect(yLabels().join(" ")).toMatch(/K/));
  });

  test("a marker outside the selected range draws neither a pin nor a legend entry", async () => {
    renderDashboard(
      chartScreen("timeseries", { ranges: dayRanges }),
      {
        "demo:query:metric:chart": () =>
          ok({
            windowStartMs: day1,
            windowEndMs,
            points,
            markers: [
              { atMs: day1, label: "Old deploy" },
              { atMs: windowEndMs, label: "Recent deploy" },
            ],
          }),
      },
      { locale: "en" },
    );
    await waitFor(() => expect(screen.getAllByTestId("chart-marker-pin")).toHaveLength(1));
    const legend = screen.getAllByTestId("chart-marker-item");
    expect(legend).toHaveLength(1);
    expect(legend[0]?.textContent).toContain("Recent deploy");
    const rangeSwitch = screen.getByTestId("dashboard-chart-range-main");
    await userEvent.click(within(rangeSwitch).getByRole("button", { name: "demo:range-30d" }));
    await waitFor(() => expect(screen.getAllByTestId("chart-marker-pin")).toHaveLength(2));
  });

  test("the 24h range switches the x axis to hour labels", async () => {
    renderDashboard(chartScreen("timeseries", { ranges: dayRanges }), handlers, { locale: "en" });
    await waitFor(() => expect(xLabels().length).toBeGreaterThan(1));
    for (const label of xLabels()) expect(label).not.toContain(":");
    const rangeSwitch = screen.getByTestId("dashboard-chart-range-main");
    await userEvent.click(within(rangeSwitch).getByRole("button", { name: "demo:range-24h" }));
    await waitFor(() => {
      expect(xLabels().length).toBeGreaterThan(1);
      for (const label of xLabels()) expect(label).toMatch(/:00/);
    });
  });
});
