// metricsStyle "tiles": the metrics render as dashboard KPI tiles whose icon chip carries the tone.

import { describe, expect, test } from "bun:test";
import type { ProjectionDetailScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { NavApi } from "../../index.ts";
import { DispatcherProvider, KumikoScreen, NavProvider } from "../../index.ts";
import {
  createMockDispatcher,
  type MockQueryHandler,
  render,
  screen,
  waitFor,
} from "./test-utils.tsx";

const tilesScreen: ProjectionDetailScreenDefinition = {
  id: "check-detail",
  type: "projectionDetail",
  query: "checks:query:run:detail",
  idParam: "id",
  metricsStyle: "tiles",
  metrics: [
    { field: "okCount", label: "Passed", tone: "ok", icon: "check-circle" },
    { field: "failedCount", label: "Failed", tone: "negative", icon: "x-circle" },
  ],
  layout: { sections: [{ title: "Run", fields: ["okCount"] }] },
};

const toneFieldScreen: ProjectionDetailScreenDefinition = {
  ...tilesScreen,
  metrics: [
    {
      field: "openCount",
      label: "Open",
      tone: "ok",
      toneField: "openTone",
      icon: "check-circle",
    },
  ],
};

function renderTiles(
  data: Readonly<Record<string, unknown>>,
  detail: ProjectionDetailScreenDefinition = tilesScreen,
): void {
  const query: MockQueryHandler = async () => ({ isSuccess: true, data });
  render(
    <DispatcherProvider dispatcher={createMockDispatcher({ query })}>
      <KumikoScreen
        schema={{ featureName: "checks", entities: {}, screens: [detail] }}
        qn="checks:screen:check-detail"
        entityId="run-1"
      />
    </DispatcherProvider>,
  );
}

const tabbedMetricsScreen: ProjectionDetailScreenDefinition = {
  ...tilesScreen,
  metrics: [
    { field: "okCount", label: "Passed" },
    { field: "failedCount", label: "Failed", showOnTabs: ["history"] },
  ],
  layout: {
    mode: "tabs",
    sections: [
      { id: "overview", title: "Overview", fields: ["okCount"] },
      { id: "history", title: "History", fields: ["failedCount"] },
    ],
  },
};

function renderTabbed(tab: string | undefined, detail: ProjectionDetailScreenDefinition): void {
  const query: MockQueryHandler = async () => ({
    isSuccess: true,
    data: { okCount: 4, failedCount: 1 },
  });
  const navApi: NavApi = {
    route: undefined,
    navigate: () => {},
    replace: () => {},
    hrefFor: () => "",
    searchParams: tab === undefined ? {} : { tab },
    setSearchParams: () => {},
  };
  render(
    <NavProvider value={navApi}>
      <DispatcherProvider dispatcher={createMockDispatcher({ query })}>
        <KumikoScreen
          schema={{ featureName: "checks", entities: {}, screens: [detail] }}
          qn="checks:screen:check-detail"
          entityId="run-1"
        />
      </DispatcherProvider>
    </NavProvider>,
  );
}

function chipOf(testId: string): Element | null {
  return screen.getByTestId(testId).querySelector("svg")?.parentElement ?? null;
}

describe("KumikoScreen / projectionDetail — metric tiles", () => {
  test("draws each metric as a tile with label, value and a toned icon chip", async () => {
    renderTiles({ okCount: 4, failedCount: 1 });

    await waitFor(() => screen.getByTestId("kumiko-screen-projection-detail-metric-okCount"));
    const okTile = screen.getByTestId("kumiko-screen-projection-detail-metric-okCount");
    expect(okTile.textContent).toContain("Passed");
    expect(okTile.textContent).toContain("4");
    expect(okTile.closest("dl")).toBeNull();
    expect(chipOf("kumiko-screen-projection-detail-metric-okCount")?.className).toContain(
      "text-status-ok",
    );
    expect(chipOf("kumiko-screen-projection-detail-metric-failedCount")?.className).toContain(
      "text-status-bad",
    );
  });

  test("a zero value keeps the neutral tone instead of the alarm color", async () => {
    renderTiles({ okCount: 4, failedCount: 0 });

    await waitFor(() => screen.getByTestId("kumiko-screen-projection-detail-metric-failedCount"));
    const chipClass = chipOf("kumiko-screen-projection-detail-metric-failedCount")?.className;
    expect(chipClass).toContain("bg-muted");
    expect(chipClass).not.toContain("text-status-bad");
  });

  test("a valid toneField value paints the tile, also at value 0", async () => {
    renderTiles({ openCount: 0, openTone: "bad" }, toneFieldScreen);

    await waitFor(() => screen.getByTestId("kumiko-screen-projection-detail-metric-openCount"));
    expect(chipOf("kumiko-screen-projection-detail-metric-openCount")?.className).toContain(
      "text-status-bad",
    );
  });

  test("showOnTabs shows a metric only on its tab", async () => {
    renderTabbed("history", tabbedMetricsScreen);
    await waitFor(() => screen.getByTestId("kumiko-screen-projection-detail-metric-failedCount"));
    screen.getByTestId("kumiko-screen-projection-detail-metric-okCount");
  });

  test("showOnTabs hides the metric on another tab", async () => {
    renderTabbed("overview", tabbedMetricsScreen);
    await waitFor(() => screen.getByTestId("kumiko-screen-projection-detail-metric-okCount"));
    expect(screen.queryByTestId("kumiko-screen-projection-detail-metric-failedCount")).toBeNull();
  });

  test("showOnTabs metric stays hidden while no tab is active, like a header action", async () => {
    renderTabbed(undefined, {
      ...tabbedMetricsScreen,
      layout: { sections: tabbedMetricsScreen.layout.sections },
    });
    await waitFor(() => screen.getByTestId("kumiko-screen-projection-detail-metric-okCount"));
    expect(screen.queryByTestId("kumiko-screen-projection-detail-metric-failedCount")).toBeNull();
  });

  test("an unknown or empty toneField value falls back to the static tone", async () => {
    renderTiles({ openCount: 3, openTone: "purple" }, toneFieldScreen);

    await waitFor(() => screen.getByTestId("kumiko-screen-projection-detail-metric-openCount"));
    expect(chipOf("kumiko-screen-projection-detail-metric-openCount")?.className).toContain(
      "text-status-ok",
    );
  });
});
