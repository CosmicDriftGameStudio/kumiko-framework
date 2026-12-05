// Dashboard layout options: range switch placement, timeseries plot height, list ellipsis and footnote.

import { afterEach, describe, expect, test } from "bun:test";
import type { DashboardScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import {
  chartScreen,
  day1,
  day3,
  dayPoints,
  ok,
  renderDashboard,
} from "./_dashboard-test-helpers.tsx";
import { screen, setViewportWidth, waitFor } from "./test-utils.tsx";

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

describe("dashboard timeRange placement header", () => {
  const headerRangeScreen: DashboardScreenDefinition = {
    id: "ranged",
    type: "dashboard",
    timeRange: {
      id: "range",
      options: [
        { value: "7d", label: "demo:range-7d" },
        { value: "30d", label: "demo:range-30d" },
      ],
      default: "7d",
      placement: "header",
    },
    panels: [
      {
        kind: "stat",
        id: "scoped",
        label: "demo:scoped",
        query: "demo:query:kpi:scoped",
        valueField: "value",
      },
    ],
  };
  const kpiHandlers = {
    "demo:query:kpi:scoped": (payload: Readonly<Record<string, unknown>>) =>
      ok({ value: `scoped-${String(payload["range"])}` }),
  };

  function rangeGroupHeader(): Element | null {
    return screen.getByTestId("dashboard-time-range-range").closest("header");
  }

  test("moves the range switch into the shell page header", async () => {
    window.history.replaceState(null, "", "/ranged");
    renderDashboard(headerRangeScreen, kpiHandlers, { shell: true });
    await waitFor(() => screen.getByText("scoped-7d"));
    expect(rangeGroupHeader()).not.toBeNull();
  });

  test("without a shell page header keeps the range switch above the panels", async () => {
    window.history.replaceState(null, "", "/ranged");
    renderDashboard(headerRangeScreen, kpiHandlers);
    await waitFor(() => screen.getByText("scoped-7d"));
    expect(rangeGroupHeader()).toBeNull();
  });

  test("below sm keeps the range switch out of the compact page header", async () => {
    window.history.replaceState(null, "", "/ranged");
    const originalWidth = window.innerWidth;
    setViewportWidth(390);
    try {
      renderDashboard(headerRangeScreen, kpiHandlers, { shell: true });
      await waitFor(() => screen.getByText("scoped-7d"));
      expect(rangeGroupHeader()).toBeNull();
    } finally {
      setViewportWidth(originalWidth);
    }
  });
});

describe("dashboard chart and list options", () => {
  test("timeseries plotHeight replaces the sparkline height", async () => {
    renderDashboard(chartScreen("timeseries", { plotHeight: 150 }), {
      "demo:query:metric:chart": () =>
        ok({ windowStartMs: day1, windowEndMs: day3, points: dayPoints([1, 3, 2]) }),
    });
    await waitFor(() => screen.getByTestId("dashboard-chart-main"));
    const svg = screen.getByTestId("dashboard-chart-main").querySelector("svg[viewBox]");
    expect(svg?.getAttribute("style")).toContain("height: 150px");
    expect(svg?.getAttribute("class")).not.toContain("h-16");
  });

  const yLabels = (): string[] =>
    Array.from(screen.getByTestId("dashboard-chart-main").querySelectorAll("[data-y-label]")).map(
      (el) => el.textContent ?? "",
    );

  test("a bare timeseries sparkline keeps drawing no y axis", async () => {
    renderDashboard(chartScreen("timeseries"), {
      "demo:query:metric:chart": () =>
        ok({ windowStartMs: day1, windowEndMs: day3, points: dayPoints([0, 1, 1]) }),
    });
    await waitFor(() => screen.getByTestId("dashboard-chart-main"));
    expect(yLabels()).toEqual([]);
  });

  test("a timeseries chart draws a y axis with whole-number ticks for count data", async () => {
    renderDashboard(chartScreen("timeseries", { plotHeight: 64 }), {
      "demo:query:metric:chart": () =>
        ok({ windowStartMs: day1, windowEndMs: day3, points: dayPoints([0, 1, 1]) }),
    });
    await waitFor(() => screen.getByTestId("dashboard-chart-main"));
    expect(yLabels()).toEqual(["0", "1"]);
  });

  test("a tall timeseries plot draws five round ticks", async () => {
    renderDashboard(chartScreen("timeseries", { plotHeight: 150 }), {
      "demo:query:metric:chart": () =>
        ok({ windowStartMs: day1, windowEndMs: day3, points: dayPoints([0, 40, 80]) }),
    });
    await waitFor(() => screen.getByTestId("dashboard-chart-main"));
    expect(yLabels()).toEqual(["0", "20", "40", "60", "80"]);
  });

  test("yAxisLabel captions the y axis of timeseries and stacked-bars", async () => {
    const handler = {
      "demo:query:metric:chart": () =>
        ok({ windowStartMs: day1, windowEndMs: day3, points: dayPoints([0, 1, 1]) }),
    };
    renderDashboard(chartScreen("timeseries", { yAxisLabel: "Sign-ups" }), handler);
    await waitFor(() => screen.getByTestId("dashboard-chart-main-y-label"));
    expect(screen.getByTestId("dashboard-chart-main-y-label").textContent).toBe("Sign-ups");
  });

  test("stacked-bars with whole counts up to 1 labels the axis 0 and 1 only", async () => {
    renderDashboard(chartScreen("stacked-bars", { yAxisLabel: "Sign-ups" }), {
      "demo:query:metric:chart": () =>
        ok({ windowStartMs: day1, windowEndMs: day3, points: dayPoints([0, 1, 1]) }),
    });
    await waitFor(() => screen.getByTestId("dashboard-chart-main-y-label"));
    const chart = screen.getByTestId("dashboard-chart-main");
    expect(chart.textContent).not.toContain("0.5");
    expect(chart.textContent).not.toContain("0,5");
  });

  test("an ellipsis column stays on one line, free text keeps wrapping", async () => {
    renderDashboard(
      {
        id: "lists",
        type: "dashboard",
        panels: [
          {
            kind: "list",
            id: "upcoming",
            label: "demo:upcoming",
            query: "demo:query:upcoming:list",
            columns: [
              { field: "text", label: "demo:col-what" },
              { field: "atText", label: "demo:col-when", ellipsis: true },
            ],
          },
        ],
      },
      {
        "demo:query:upcoming:list": () =>
          ok({
            rows: [{ id: "u1", text: "Episode 5 on YouTube", atText: "Sun 06.12." }],
            nextCursor: null,
          }),
      },
    );
    await waitFor(() => screen.getByText("Episode 5 on YouTube"));
    expect(screen.getByText("Sun 06.12.").closest("td")?.className).toContain("whitespace-nowrap");
    expect(screen.getByText("Episode 5 on YouTube").closest("td")?.className).not.toContain(
      "whitespace-nowrap",
    );
  });

  test("a footnote is drawn below the table as a note", async () => {
    renderDashboard(
      {
        id: "board",
        type: "dashboard",
        panels: [
          {
            kind: "list",
            id: "now",
            label: "demo:now",
            query: "demo:query:jobs:list",
            columns: ["name"],
            footnote: "demo:source-note",
          },
        ],
      },
      { "demo:query:jobs:list": () => ok({ rows: [{ name: "A" }] }) },
    );
    await waitFor(() => screen.getByRole("note"));
    expect(screen.getByRole("note").textContent).toBe("demo:source-note");
  });
});
