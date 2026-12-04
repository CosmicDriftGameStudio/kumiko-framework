import { afterEach, describe, expect, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import { TextFileSaverProvider } from "../../app/text-file-saver-context.tsx";
import { DispatcherProvider } from "../../index.ts";
import { DashboardHeaderCsvActions } from "../app/dashboard-header-csv.tsx";
import {
  chartScreen,
  DAY,
  day1,
  FEATURE,
  ok,
  renderDashboard,
} from "./_dashboard-test-helpers.tsx";
import { createMockDispatcher, render, screen, waitFor } from "./test-utils.tsx";

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

const dailyPoints = (count: number) =>
  Array.from({ length: count }, (_, i) => ({ atMs: day1 + i * DAY, value: i + 1 }));

describe("timeseries lines", () => {
  const windowEndMs = day1 + 9 * DAY;
  const handlers = {
    "demo:query:metric:chart": () =>
      ok({
        windowStartMs: day1,
        windowEndMs,
        lines: [
          { key: "visits", label: "Visits", points: dailyPoints(10), legendValue: "412 yesterday" },
          { key: "orders", label: "Orders", points: dailyPoints(10) },
        ],
      }),
  };

  test("draws one line per entry and a legend with label and legend value", async () => {
    renderDashboard(chartScreen("timeseries"), handlers, { locale: "en" });
    await screen.findByTestId("chart-legend-visits");
    expect(document.querySelectorAll('path[stroke-linejoin="round"]')).toHaveLength(2);
    const visits = screen.getByTestId("chart-legend-visits");
    expect(visits.textContent).toContain("Visits");
    expect(visits.textContent).toContain("412 yesterday");
    expect(screen.getByTestId("chart-legend-orders").textContent).toBe("Orders");
  });
});

describe("timeseries legend value", () => {
  test("a legend value follows its label after a comma", async () => {
    renderDashboard(
      chartScreen("timeseries"),
      {
        "demo:query:metric:chart": () =>
          ok({
            windowStartMs: day1,
            windowEndMs: day1 + 9 * DAY,
            lines: [
              {
                key: "active",
                label: "aktiv",
                points: dailyPoints(10),
                legendValue: "gestern 412",
              },
            ],
          }),
      },
      { locale: "en" },
    );
    expect((await screen.findByTestId("chart-legend-active")).textContent).toBe(
      "aktiv, gestern 412",
    );
  });
});

describe("stacked-bars ranges with days", () => {
  const handlers = {
    "demo:query:metric:chart": () =>
      ok({
        windowStartMs: day1,
        windowEndMs: day1 + 9 * DAY,
        series: [{ key: "a", label: "A", points: dailyPoints(10) }],
      }),
  };
  const ranges = {
    default: "3d",
    options: [
      { value: "3d", label: "3 days", days: 3 },
      { value: "all", label: "All" },
    ],
  };

  test("the default option keeps only the last N days of buckets; an option without days shows all", async () => {
    renderDashboard(chartScreen("stacked-bars", { ranges }), handlers, { locale: "en" });
    await waitFor(() => expect(screen.getAllByTestId("chart-bar-segment-a")).toHaveLength(3));
    await userEvent.click(screen.getByRole("button", { name: "All" }));
    await waitFor(() => expect(screen.getAllByTestId("chart-bar-segment-a")).toHaveLength(10));
  });
});

describe("list panel head", () => {
  const listScreen = (extra: Record<string, unknown>) => ({
    id: "lists",
    type: "dashboard" as const,
    panels: [
      {
        kind: "list" as const,
        id: "open",
        label: "Open reports",
        query: "demo:query:open:rows",
        columns: ["name"],
        subtitle: "Newest first",
        ...extra,
      },
    ],
  });
  const rowsHandler = (openCount: number) => ({
    "demo:query:open:rows": () => ok({ openCount, rows: [{ name: "Row" }] }),
  });

  test("countBadge shows the number next to the title only while above 0", async () => {
    renderDashboard(listScreen({ countBadge: { field: "openCount" } }), rowsHandler(4), {
      locale: "en",
    });
    expect((await screen.findByText("4")).textContent).toBe("4");
  });

  test("countBadge draws nothing for 0", async () => {
    renderDashboard(listScreen({ countBadge: { field: "openCount" } }), rowsHandler(0), {
      locale: "en",
    });
    await screen.findByText("Row");
    expect(screen.queryByText("0")).toBeNull();
  });

  test("subtitlePlacement below puts the subtitle in the title column, aside keeps it on the right", async () => {
    renderDashboard(listScreen({ subtitlePlacement: "below" }), rowsHandler(1), { locale: "en" });
    const below = await screen.findByText("Newest first");
    const title = screen.getByRole("heading", { name: "Open reports" });
    expect(below.parentElement).toBe(title.parentElement);
  });

  test("subtitlePlacement aside draws the subtitle outside the title column", async () => {
    renderDashboard(listScreen({ subtitlePlacement: "aside" }), rowsHandler(1), { locale: "en" });
    const aside = await screen.findByText("Newest first");
    const title = screen.getByRole("heading", { name: "Open reports" });
    expect(aside.parentElement).not.toBe(title.parentElement);
  });
});

describe("text panel list items with icon and tone", () => {
  test("an object item draws its icon left of the text; a plain string stays a bullet", async () => {
    renderDashboard(
      {
        id: "texts",
        type: "dashboard",
        panels: [
          {
            kind: "text",
            id: "checks",
            label: "Checks",
            blocks: [
              {
                kind: "list",
                items: [
                  "Plain item",
                  { text: "Done item", icon: "check-circle", tone: "positive" },
                ],
              },
            ],
          },
        ],
      },
      {},
      { locale: "en" },
    );
    const done = await screen.findByText("Done item");
    const icon = done.parentElement?.querySelector("[data-list-item-icon]");
    expect(icon?.getAttribute("data-list-item-icon")).toBe("check-circle");
    expect(
      screen.getByText("Plain item").closest("li")?.querySelector("[data-list-item-icon]"),
    ).toBeNull();
  });
});

describe("dashboard header CSV action", () => {
  test("loads the query with the screen params and hands the CSV to the file saver", async () => {
    const saved: { fileName: string; text: string }[] = [];
    const queries: { type: string; payload: unknown }[] = [];
    const dispatcher = createMockDispatcher({
      query: async (type: string, payload: unknown) => {
        queries.push({ type, payload });
        return ok({ fileName: "orders.csv", csv: "a;b\n1;2" });
      },
    });
    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <TextFileSaverProvider saver={(fileName, text) => saved.push({ fileName, text })}>
          <DashboardHeaderCsvActions
            screenId="orders"
            translate={(key) => key}
            actions={[
              {
                kind: "exportCsv",
                id: "export",
                label: "Export CSV",
                query: `${FEATURE}:query:orders:csv`,
              },
            ]}
            screenParams={{
              filterParams: { status: "open" },
              rangeParams: { range: "30d" },
              recordParams: {},
            }}
          />
        </TextFileSaverProvider>
      </DispatcherProvider>,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Export CSV" }));
    await waitFor(() => expect(saved).toEqual([{ fileName: "orders.csv", text: "a;b\n1;2" }]));
    expect(queries[0]).toEqual({
      type: `${FEATURE}:query:orders:csv`,
      payload: { status: "open", range: "30d" },
    });
  });

  test("visibleWhen hides and a disabled gate locks a CSV button by its query answer", async () => {
    const gate = `${FEATURE}:query:orders:gate`;
    const csv = `${FEATURE}:query:orders:csv`;
    const dispatcher = createMockDispatcher({
      query: async (type: string) =>
        type === gate ? ok({ ready: true, locked: true }) : ok({ fileName: "x.csv", csv: "" }),
    });
    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <TextFileSaverProvider saver={() => undefined}>
          <DashboardHeaderCsvActions
            screenId="orders"
            translate={(key) => key}
            actions={[
              {
                kind: "exportCsv",
                id: "shown",
                label: "Shown CSV",
                query: csv,
                visibleWhen: { query: gate, field: "ready", eq: true },
              },
              {
                kind: "exportCsv",
                id: "hidden",
                label: "Hidden CSV",
                query: csv,
                visibleWhen: { query: gate, field: "ready", eq: false },
              },
              {
                kind: "exportCsv",
                id: "locked",
                label: "Locked CSV",
                query: csv,
                disabled: { query: gate, field: "locked", eq: true },
              },
            ]}
            screenParams={{ filterParams: {}, rangeParams: {}, recordParams: {} }}
          />
        </TextFileSaverProvider>
      </DispatcherProvider>,
    );
    expect(
      (await screen.findByRole("button", { name: "Shown CSV" })).hasAttribute("disabled"),
    ).toBe(false);
    expect(screen.queryByRole("button", { name: "Hidden CSV" })).toBeNull();
    expect(screen.getByRole("button", { name: "Locked CSV" }).hasAttribute("disabled")).toBe(true);
  });
});
