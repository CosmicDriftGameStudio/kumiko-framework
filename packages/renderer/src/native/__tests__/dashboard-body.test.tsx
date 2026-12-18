import { afterEach, describe, expect, spyOn, test } from "bun:test";
import type { DashboardScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { act } from "@testing-library/react";
import { type ReactElement, useEffect, useState } from "react";
import type { Dispatcher } from "../../headless/index.ts";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import {
  AppFeaturesProvider,
  DispatcherProvider,
  type FeatureSchema,
  type NavApi,
  NavProvider,
} from "../../index.ts";
import {
  cleanup,
  createMockDispatcher,
  fireEvent,
  render,
  screen,
  waitFor,
} from "../../web/__tests__/test-utils.tsx";
import type { HomeStatusProps } from "../dashboard-status-card.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 20 });

await import("../test-setup/react-native-web-alias.ts");
const { NativeDashboardBody } = await import("../dashboard-body.tsx");
const { StatBoardProvider, useStatBoard } = await import("../dashboard-stat-board.tsx");
const { HomeStatusCard, HomeStatusContext } = await import("../dashboard-status-card.tsx");
const { createGapCollector } = await import("../gaps.ts");
const { Platform } = await import("react-native");
const { COLORS } = await import("../palette.ts");
const { NativeThemeProvider } = await import("../theme.tsx");
const { GapCollectorProvider } = await import("../placeholders.tsx");
const { ScreenHeaderContext } = await import("../screen-header.ts");

const originalVisualViewport = Object.getOwnPropertyDescriptor(window, "visualViewport");
function setWindowWidth(width: number): void {
  Object.defineProperty(window, "visualViewport", {
    configurable: true,
    value: { width, height: 800, scale: 1 },
  });
  act(() => {
    window.dispatchEvent(new Event("resize"));
  });
}

afterEach(() => {
  cleanup();
  if (originalVisualViewport === undefined) {
    Reflect.deleteProperty(window, "visualViewport");
  } else {
    Object.defineProperty(window, "visualViewport", originalVisualViewport);
  }
  window.dispatchEvent(new Event("resize"));
});

const dashboard: DashboardScreenDefinition = {
  id: "ops-overview",
  type: "dashboard",
  panels: [
    {
      kind: "stat-group",
      id: "kpis",
      label: "Overview",
      stats: [
        {
          kind: "stat",
          id: "failed",
          label: "Failed jobs",
          query: "ops:query:failed",
          valueField: "count",
          tone: "negative",
          iconKey: "alert-triangle",
          navigate: { screen: "ops:screen:jobs", namedFilter: "failed" },
        },
        {
          kind: "stat",
          id: "open",
          label: "Open jobs",
          query: "ops:query:open",
          valueField: "count",
        },
      ],
    },
    {
      kind: "list",
      id: "recent",
      label: "Recent runs",
      query: "ops:query:recent",
      columns: ["name", "state"],
    },
    {
      kind: "text",
      id: "notes",
      label: "Notes",
      blocks: [
        { kind: "heading", text: "Runbook" },
        { kind: "paragraph", text: "Restart the worker first." },
      ],
    },
    {
      kind: "text",
      id: "secret-notes",
      blocks: [{ kind: "paragraph", text: "Only for the flagged tenant." }],
      visibleWhen: { query: "ops:query:gate", field: "show", eq: true },
    },
    { kind: "chart", id: "trend", label: "Trend", query: "ops:query:trend", chart: "timeseries" },
  ],
};

const linked: DashboardScreenDefinition = {
  id: "ops-linked",
  type: "dashboard",
  panels: [
    {
      kind: "stat-group",
      id: "inbox",
      link: { label: "ops.inbox", screen: "ops:screen:inbox" },
      stats: [
        {
          kind: "stat",
          id: "waiting",
          label: "Waiting",
          query: "ops:query:failed",
          valueField: "count",
          tone: "negative",
        },
      ],
    },
  ],
};

const answers: Readonly<Record<string, unknown>> = {
  "ops:query:failed": { count: 2 },
  "ops:query:open": { count: 5 },
  "ops:query:recent": {
    rows: [{ id: "r-1", name: "Nightly backup", state: "failed" }],
    nextCursor: null,
  },
  "ops:query:gate": { show: false },
  "ops:query:trend": { points: [] },
};

const dispatcher: Dispatcher = createMockDispatcher({
  query: async (qn: string) => ({ isSuccess: true, data: answers[qn] }),
});

function inNativeDashboard(
  navigations: unknown[][],
  gaps: ReturnType<typeof createGapCollector>,
  asHome: boolean,
  withDispatcher: Dispatcher = dispatcher,
  screenDefinition: DashboardScreenDefinition = dashboard,
): ReactElement {
  const nav: NavApi = {
    route: undefined,
    navigate: (target, options) => {
      navigations.push([target, options]);
    },
    replace: () => {},
    hrefFor: () => "",
    searchParams: {},
    setSearchParams: () => {},
  };
  return (
    <LocaleProvider resolver={createStaticLocaleResolver()}>
      <NavProvider value={nav}>
        <DispatcherProvider dispatcher={withDispatcher}>
          <GapCollectorProvider collector={gaps}>
            <ScreenHeaderContext
              value={{ setSpec: () => {}, enableLargeTitle: () => {}, setTitle: () => {} }}
            >
              <NativeDashboardBody
                featureName="ops"
                screen={screenDefinition}
                translate={(key) => key}
                asHome={asHome}
              />
            </ScreenHeaderContext>
          </GapCollectorProvider>
        </DispatcherProvider>
      </NavProvider>
    </LocaleProvider>
  );
}

function AppStatus({ tone, headline, onPress }: HomeStatusProps): ReactElement {
  return (
    <button type="button" data-testid="app-status" onClick={onPress}>
      {`${tone}: ${headline}`}
    </button>
  );
}

const narrowPanels: DashboardScreenDefinition = {
  id: "narrow-panels",
  type: "dashboard",
  panels: [
    {
      kind: "text",
      id: "everywhere",
      label: "Everywhere",
      blocks: [{ kind: "paragraph", text: "Always shown." }],
    },
    {
      kind: "text",
      id: "no-phone",
      label: "No phone",
      hideOnNarrow: true,
      blocks: [{ kind: "paragraph", text: "Hidden on every narrow window." }],
    },
    {
      kind: "text",
      id: "web-only-narrow",
      label: "Web narrow",
      hideOnNarrow: "web",
      blocks: [{ kind: "paragraph", text: "Hidden on a narrow web window only." }],
    },
    {
      kind: "text",
      id: "browser-only",
      label: "Browser only",
      hideInNativeApp: true,
      blocks: [{ kind: "paragraph", text: "Never in the app." }],
    },
  ],
};

describe("hideOnNarrow on the native start page", () => {
  test('true leaves a panel out on the phone, "web" keeps it', async () => {
    setWindowWidth(400);
    render(inNativeDashboard([], createGapCollector(), true, dispatcher, narrowPanels));
    await waitFor(() => screen.getByTestId("dashboard-panel-everywhere"));
    expect(screen.queryByTestId("dashboard-panel-no-phone")).toBeNull();
    screen.getByTestId("dashboard-panel-web-only-narrow");
  });

  test("on a wide window every panel shows", async () => {
    setWindowWidth(1024);
    render(inNativeDashboard([], createGapCollector(), true, dispatcher, narrowPanels));
    await waitFor(() => screen.getByTestId("dashboard-panel-everywhere"));
    screen.getByTestId("dashboard-panel-no-phone");
    screen.getByTestId("dashboard-panel-web-only-narrow");
  });

  test.each([400, 1024])("hideInNativeApp leaves a panel out at width %d", async (width) => {
    setWindowWidth(width);
    render(inNativeDashboard([], createGapCollector(), true, dispatcher, narrowPanels));
    await waitFor(() => screen.getByTestId("dashboard-panel-everywhere"));
    expect(screen.queryByTestId("dashboard-panel-browser-only")).toBeNull();
  });
});

describe("NativeDashboardBody", () => {
  test("draws stat tiles, a list group and a text card; the chart is drawn", async () => {
    const gaps = createGapCollector();
    render(inNativeDashboard([], gaps, false));

    await waitFor(() =>
      expect(screen.getByTestId("dashboard-stat-failed").textContent).toContain("2"),
    );
    expect(screen.getByTestId("dashboard-stat-failed").textContent).toContain("Failed jobs");
    expect(screen.getByTestId("dashboard-stat-open").textContent).toContain("5");
    expect(screen.getByTestId("dashboard-stat-failed").getAttribute("aria-label")).toBe(
      "Failed jobs, 2",
    );

    const row = await waitFor(() => screen.getByTestId("dashboard-panel-recent-row-0"));
    expect(row.textContent).toContain("Nightly backup");
    expect(row.textContent).toContain("failed");

    expect(screen.getByTestId("dashboard-panel-notes").textContent).toContain("Runbook");
    expect(screen.getByTestId("dashboard-panel-notes").textContent).toContain(
      "Restart the worker first.",
    );
    expect(screen.queryByText("Only for the flagged tenant.")).toBeNull();
    expect(screen.queryByTestId("dashboard-home-status")).toBeNull();
    expect(gaps.names()).not.toContain("dashboard-chart");
    await waitFor(() => screen.getByTestId("dashboard-panel-trend"));
  });

  test("on the start page a status card names the alarming stat", async () => {
    render(inNativeDashboard([], createGapCollector(), true));

    const status = await waitFor(() => screen.getByTestId("dashboard-home-status"));
    expect(status.textContent).toContain("2 Failed jobs");
    expect(status.textContent).not.toContain("Open jobs");
  });

  test("an app's own status drawing replaces the card and opens what is behind it", async () => {
    const navigations: unknown[][] = [];
    render(
      <HomeStatusContext value={AppStatus}>
        {inNativeDashboard(navigations, createGapCollector(), true)}
      </HomeStatusContext>,
    );

    const status = await waitFor(() => screen.getByTestId("app-status"));
    expect(status.textContent).toBe("negative: 2 Failed jobs");
    expect(screen.queryByTestId("dashboard-home-status")).toBeNull();
    fireEvent.click(status);
    expect(navigations.length).toBe(1);
  });

  test("the status card waits until every tile on screen has answered", async () => {
    let answerOpen: () => void = () => {};
    const openAnswered = new Promise<void>((resolve) => {
      answerOpen = resolve;
    });
    const slow = createMockDispatcher({
      query: async (qn: string) => {
        if (qn === "ops:query:open") await openAnswered;
        return { isSuccess: true, data: answers[qn] };
      },
    });
    render(inNativeDashboard([], createGapCollector(), true, slow));

    await waitFor(() =>
      expect(screen.getByTestId("dashboard-stat-failed").textContent).toContain("2"),
    );
    expect(screen.queryByTestId("dashboard-home-status")).toBeNull();
    answerOpen();
    await waitFor(() => screen.getByTestId("dashboard-home-status"));
  });

  test("a failing tile keeps the status card away instead of reporting all clear", async () => {
    const failing = createMockDispatcher({
      query: async (qn: string) =>
        qn === "ops:query:open"
          ? {
              isSuccess: false,
              error: { code: "boom", httpStatus: 500, i18nKey: "e", message: "x" },
            }
          : { isSuccess: true, data: answers[qn] },
    });
    render(inNativeDashboard([], createGapCollector(), true, failing));

    await waitFor(() =>
      expect(screen.getByTestId("dashboard-stat-failed").textContent).toContain("2"),
    );
    await waitFor(() =>
      expect(screen.getByTestId("dashboard-stat-open").textContent).toContain("–"),
    );
    expect(screen.queryByTestId("dashboard-home-status")).toBeNull();
  });

  test("a gated alarm stat holds the status card back until its gate has answered", async () => {
    let answerGate: () => void = () => {};
    const gateAnswered = new Promise<void>((resolve) => {
      answerGate = resolve;
    });
    const gated: DashboardScreenDefinition = {
      id: "gated-overview",
      type: "dashboard",
      panels: [
        {
          kind: "stat-group",
          id: "kpis",
          stats: [
            {
              kind: "stat",
              id: "failed",
              label: "Failed jobs",
              query: "ops:query:failed",
              valueField: "count",
              tone: "negative",
            },
            {
              kind: "stat",
              id: "stuck",
              label: "Stuck jobs",
              query: "ops:query:open",
              valueField: "count",
              tone: "negative",
              visibleWhen: { query: "ops:query:gate", field: "show", eq: false },
            },
          ],
        },
      ],
    };
    const slowGate = createMockDispatcher({
      query: async (qn: string) => {
        if (qn === "ops:query:gate") await gateAnswered;
        return { isSuccess: true, data: answers[qn] };
      },
    });
    render(inNativeDashboard([], createGapCollector(), true, slowGate, gated));

    await waitFor(() =>
      expect(screen.getByTestId("dashboard-stat-failed").textContent).toContain("2"),
    );
    expect(screen.queryByTestId("dashboard-home-status")).toBeNull();
    answerGate();
    await waitFor(() => screen.getByTestId("dashboard-home-status"));
    expect(screen.getByTestId("dashboard-home-status").textContent).toContain("2 Failed jobs");
    expect(screen.getByTestId("dashboard-home-status").textContent).toContain("5 Stuck jobs");
  });

  test("a gate that hides its stat releases the status card", async () => {
    const gated: DashboardScreenDefinition = {
      id: "hidden-overview",
      type: "dashboard",
      panels: [
        {
          kind: "stat-group",
          id: "kpis",
          stats: [
            {
              kind: "stat",
              id: "failed",
              label: "Failed jobs",
              query: "ops:query:failed",
              valueField: "count",
              tone: "negative",
            },
            {
              kind: "stat",
              id: "stuck",
              label: "Stuck jobs",
              query: "ops:query:open",
              valueField: "count",
              visibleWhen: { query: "ops:query:gate", field: "show", eq: true },
            },
          ],
        },
      ],
    };
    render(inNativeDashboard([], createGapCollector(), true, dispatcher, gated));

    const status = await waitFor(() => screen.getByTestId("dashboard-home-status"));
    expect(status.textContent).toContain("2 Failed jobs");
    expect(screen.queryByTestId("dashboard-stat-stuck")).toBeNull();
  });

  test("two cells with the same text in one row render without a duplicate key warning", async () => {
    const twins: DashboardScreenDefinition = {
      id: "twins",
      type: "dashboard",
      panels: [
        {
          kind: "list",
          id: "twin-rows",
          label: "Twin rows",
          query: "ops:query:twins",
          columns: ["name", "state", "category"],
        },
      ],
    };
    const twinData = createMockDispatcher({
      query: async () => ({
        isSuccess: true,
        data: {
          rows: [{ id: "r-1", name: "Run", state: "failed", category: "failed" }],
          nextCursor: null,
        },
      }),
    });
    const consoleError = spyOn(console, "error").mockImplementation(() => {});
    try {
      render(inNativeDashboard([], createGapCollector(), false, twinData, twins));
      await waitFor(() => screen.getByTestId("dashboard-panel-twin-rows-row-0"));
      expect(screen.getAllByText("failed")).toHaveLength(2);
      expect(
        consoleError.mock.calls.filter((args) => String(args[0]).includes("same key")),
      ).toEqual([]);
    } finally {
      consoleError.mockRestore();
    }
  });

  test("tapping a stat tile opens its list with the named filter", async () => {
    const navigations: unknown[][] = [];
    render(inNativeDashboard(navigations, createGapCollector(), false));

    const tile = await waitFor(() => screen.getByTestId("dashboard-stat-failed"));
    await waitFor(() => expect(tile.textContent).toContain("2"));
    fireEvent.click(tile);

    expect(navigations).toEqual([
      [{ screenId: "jobs" }, { searchParams: { "jobs.filter": "failed" } }],
    ]);
  });
  test("tiles and the status card without a target of their own open the group's link", async () => {
    const navigations: unknown[][] = [];
    render(inNativeDashboard(navigations, createGapCollector(), true, dispatcher, linked));

    const tile = await waitFor(() => screen.getByTestId("dashboard-stat-waiting"));
    await waitFor(() => expect(tile.textContent).toContain("2"));
    fireEvent.click(tile);
    const status = await waitFor(() => screen.getByTestId("dashboard-home-status"));
    fireEvent.click(status);

    expect(navigations).toEqual([
      [{ screenId: "inbox" }, undefined],
      [{ screenId: "inbox" }, undefined],
    ]);
  });

  test("the group's link is no target for a viewer who may not open its screen", async () => {
    const navigations: unknown[][] = [];
    const features: readonly FeatureSchema[] = [
      {
        featureName: "ops",
        entities: {},
        screens: [{ ...linked, id: "inbox", access: { roles: ["Admin"] } }],
      },
    ];
    render(
      <AppFeaturesProvider features={features}>
        {inNativeDashboard(navigations, createGapCollector(), true, dispatcher, linked)}
      </AppFeaturesProvider>,
    );

    const tile = await waitFor(() => screen.getByTestId("dashboard-stat-waiting"));
    await waitFor(() => expect(tile.textContent).toContain("2"));
    fireEvent.click(tile);
    fireEvent.click(await waitFor(() => screen.getByTestId("dashboard-home-status")));

    expect(navigations).toEqual([]);
  });
});

const stat = (id: string) =>
  ({ kind: "stat", id, label: id, query: "q", valueField: "v" }) as const;

// `quiet` is on screen but never answers, like a tile whose query is still loading or failed.
function Tile({ id, answers: reports }: { id: string; answers: boolean }): null {
  const { register, forget, report } = useStatBoard();
  useEffect(() => {
    register(id);
    return () => forget(id);
  }, [id, register, forget]);
  useEffect(() => {
    if (reports) report(id, { value: 0, tone: "default", label: id, answeredAtMs: 1 });
  }, [id, reports, report]);
  return null;
}

function Harness(): ReactElement {
  const [quietShown, setQuietShown] = useState(true);
  return (
    <LocaleProvider resolver={createStaticLocaleResolver()}>
      <NavProvider
        value={{
          route: undefined,
          navigate: () => {},
          replace: () => {},
          hrefFor: () => "",
          searchParams: {},
          setSearchParams: () => {},
        }}
      >
        <StatBoardProvider>
          <Tile id="loud" answers />
          {quietShown ? <Tile id="quiet" answers={false} /> : null}
          <HomeStatusCard stats={[stat("loud"), stat("quiet")]} />
          <button type="button" data-testid="hide-quiet" onClick={() => setQuietShown(false)} />
        </StatBoardProvider>
      </NavProvider>
    </LocaleProvider>
  );
}

describe("stat board", () => {
  test("a tile that leaves the screen no longer holds the status card back", async () => {
    render(<Harness />);
    await waitFor(() => screen.getByTestId("hide-quiet"));
    expect(screen.queryByTestId("dashboard-home-status")).toBeNull();
    fireEvent.click(screen.getByTestId("hide-quiet"));
    await waitFor(() => screen.getByTestId("dashboard-home-status"));
  });
});

describe("the start page in the iPhone system look", () => {
  const originalOs = Platform.OS;
  afterEach(() => {
    Object.defineProperty(Platform, "OS", { value: originalOs, configurable: true });
  });
  const setPlatformOs = (os: "ios" | "android"): void => {
    Object.defineProperty(Platform, "OS", { value: os, configurable: true });
  };

  test("no filled card: the time is a grey line, the problem one cell, the stats rows with the count on the right", async () => {
    setPlatformOs("ios");
    setWindowWidth(400);
    render(inNativeDashboard([], createGapCollector(), true));

    await waitFor(() => screen.getByTestId("dashboard-home-asof"));
    expect(screen.queryByTestId("dashboard-home-status")).toBeNull();
    expect(screen.getByTestId("dashboard-home-asof").textContent).toContain("statusAsOf");
    expect(screen.getByTestId("dashboard-home-status-cell").textContent).toContain("2 Failed jobs");
    const failed = screen.getByTestId("dashboard-stat-failed");
    expect(failed.textContent).toContain("Failed jobs");
    expect(failed.textContent).toMatch(/Failed jobs.*2/);
    expect(failed.getAttribute("aria-label")).toMatch(/^Failed jobs, .*statUrgent, 2$/);
    expect(screen.getByTestId("dashboard-stat-failed-urgent").getAttribute("aria-hidden")).toBe(
      "true",
    );
    expect(screen.getByTestId("dashboard-stat-open").textContent).toMatch(/Open jobs.*5/);
    expect(screen.queryByTestId("dashboard-stat-open-urgent")).toBeNull();
  });

  test("a stat row opens its target", async () => {
    setPlatformOs("ios");
    setWindowWidth(400);
    const navigations: unknown[][] = [];
    render(inNativeDashboard(navigations, createGapCollector(), true));
    fireEvent.click(await waitFor(() => screen.getByTestId("dashboard-stat-failed")));
    expect(navigations).toHaveLength(1);
  });

  test("a wide window keeps the tiles", async () => {
    setPlatformOs("ios");
    setWindowWidth(1024);
    render(inNativeDashboard([], createGapCollector(), true));
    await waitFor(() => screen.getByTestId("dashboard-stat-failed"));
    expect(screen.queryByTestId("dashboard-stat-failed-urgent")).toBeNull();
    expect(screen.getByTestId("dashboard-stat-failed").getAttribute("aria-label")).toBe(
      "Failed jobs, 2",
    );
  });

  test("the brand look keeps the filled card", async () => {
    setPlatformOs("ios");
    setWindowWidth(400);
    render(
      <NativeThemeProvider theme={{ ...COLORS, brandLook: true }}>
        {inNativeDashboard([], createGapCollector(), true)}
      </NativeThemeProvider>,
    );
    await waitFor(() => screen.getByTestId("dashboard-home-status"));
    expect(screen.queryByTestId("dashboard-home-asof")).toBeNull();
  });

  test("Android keeps the filled card", async () => {
    setPlatformOs("android");
    setWindowWidth(400);
    render(inNativeDashboard([], createGapCollector(), true));
    await waitFor(() => screen.getByTestId("dashboard-home-status"));
    expect(screen.queryByTestId("dashboard-home-asof")).toBeNull();
  });
});

describe('hideOnNarrow "native"', () => {
  const nativeHidden: DashboardScreenDefinition = {
    id: "native-hidden",
    type: "dashboard",
    panels: [
      {
        kind: "text",
        id: "app-has-its-own",
        hideOnNarrow: "native",
        blocks: [{ kind: "paragraph", text: "Replaced in the app." }],
      },
      {
        kind: "text",
        id: "stays",
        blocks: [{ kind: "paragraph", text: "Stays." }],
      },
    ],
  };

  test("leaves the panel out on the phone without a gap, a wide window shows it", async () => {
    setWindowWidth(400);
    const gaps = createGapCollector();
    const view = render(inNativeDashboard([], gaps, true, dispatcher, nativeHidden));
    await waitFor(() => screen.getByTestId("dashboard-panel-stays"));
    expect(screen.queryByTestId("dashboard-panel-app-has-its-own")).toBeNull();
    expect(gaps.names()).toEqual([]);
    view.unmount();
    setWindowWidth(1024);
    render(inNativeDashboard([], createGapCollector(), true, dispatcher, nativeHidden));
    await waitFor(() => screen.getByTestId("dashboard-panel-app-has-its-own"));
  });
});
