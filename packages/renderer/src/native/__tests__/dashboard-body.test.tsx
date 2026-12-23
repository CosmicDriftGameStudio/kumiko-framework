import { afterEach, describe, expect, spyOn, test } from "bun:test";
import type { DashboardScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { type ComponentType, type ReactElement, useEffect, useState } from "react";
import type { Dispatcher } from "../../headless/index.ts";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { type FeatureSchema, NavProvider } from "../../index.ts";
import { createStubNav } from "../../testing.ts";
import {
  cleanup,
  createMockDispatcher,
  fireEvent,
  render,
  screen,
  waitFor,
} from "../../web/__tests__/test-utils.tsx";
import type { HomeStatusProps } from "../dashboard-status-card.tsx";
import type { NativeTheme } from "../palette.ts";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 20 });

await import("../test-setup/react-native-web-alias.ts");
const { NativeDashboardBody } = await import("../dashboard-body.tsx");
const { StatBoardProvider, useStatBoard } = await import("../dashboard-stat-board.tsx");
const { HomeStatusCard, HomeStatusContext } = await import("../dashboard-status-card.tsx");
const { createGapCollector } = await import("../gaps.ts");
const { COLORS } = await import("../palette.ts");
const { GapCollectorProvider } = await import("../placeholders.tsx");
const { onPlatform, restoreWindowSizeAfterEach, setPlatform, setWindowSize, withNative } =
  await import("./native-test-utils.tsx");

afterEach(cleanup);
restoreWindowSizeAfterEach();

type Panels = DashboardScreenDefinition["panels"];

const dashboardOf = (id: string, panels: Panels): DashboardScreenDefinition => ({
  id,
  type: "dashboard",
  panels,
});

const stat = (id: string, label: string, query: string) =>
  ({ kind: "stat", id, label, query: `ops:query:${query}`, valueField: "count" }) as const;

const failedStat = { ...stat("failed", "Failed jobs", "failed"), tone: "negative" } as const;

const text = (id: string, paragraph: string) =>
  ({ kind: "text", id, blocks: [{ kind: "paragraph", text: paragraph }] }) as const;

const dashboard = dashboardOf("ops-overview", [
  {
    kind: "stat-group",
    id: "kpis",
    label: "Overview",
    stats: [
      {
        ...failedStat,
        iconKey: "alert-triangle",
        navigate: { screen: "ops:screen:jobs", namedFilter: "failed" },
      },
      stat("open", "Open jobs", "open"),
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
    ...text("secret-notes", "Only for the flagged tenant."),
    visibleWhen: { query: "ops:query:gate", field: "show", eq: true },
  },
  { kind: "chart", id: "trend", label: "Trend", query: "ops:query:trend", chart: "timeseries" },
]);

const linked = dashboardOf("ops-linked", [
  {
    kind: "stat-group",
    id: "inbox",
    link: { label: "ops.inbox", screen: "ops:screen:inbox" },
    stats: [{ ...failedStat, id: "waiting", label: "Waiting" }],
  },
]);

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

type ShowOptions = {
  /** `false` is a dashboard reached from the menu instead of the start page. */
  readonly asHome?: false;
  readonly dispatcher?: Dispatcher;
  readonly features?: readonly FeatureSchema[];
  readonly theme?: NativeTheme;
  readonly appStatus?: ComponentType<HomeStatusProps>;
};

function show(screenDefinition: DashboardScreenDefinition, options: ShowOptions = {}) {
  const navigations: unknown[][] = [];
  const gaps = createGapCollector();
  let body = (
    <GapCollectorProvider collector={gaps}>
      <NativeDashboardBody
        featureName="ops"
        screen={screenDefinition}
        translate={(key) => key}
        asHome={options.asHome ?? true}
      />
    </GapCollectorProvider>
  );
  if (options.appStatus) {
    body = <HomeStatusContext value={options.appStatus}>{body}</HomeStatusContext>;
  }
  const view = render(
    <LocaleProvider resolver={createStaticLocaleResolver()}>
      {withNative(body, {
        nav: { navigate: (target, navOptions) => void navigations.push([target, navOptions]) },
        dispatcher: options.dispatcher ?? dispatcher,
        header: { setSpec: () => {}, enableLargeTitle: () => {}, setTitle: () => {} },
        appFeatures: options.features,
        theme: options.theme,
      })}
    </LocaleProvider>,
  );
  return { navigations, gaps, view };
}

/** Answers `heldQuery` only after `release`. */
function holdingBack(heldQuery: string) {
  let release: () => void = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const slow = createMockDispatcher({
    query: async (qn: string) => {
      if (qn === heldQuery) await released;
      return { isSuccess: true, data: answers[qn] };
    },
  });
  return { slow, release: () => release() };
}

const found = (testId: string) => waitFor(() => screen.getByTestId(testId));
const textOf = (testId: string) => screen.getByTestId(testId).textContent;
const absent = (testId: string) => expect(screen.queryByTestId(testId)).toBeNull();
const shows = (testId: string, part: string) =>
  waitFor(() => expect(textOf(testId)).toContain(part));

function AppStatus({ tone, headline, onPress }: HomeStatusProps): ReactElement {
  return (
    <button type="button" data-testid="app-status" onClick={onPress}>
      {`${tone}: ${headline}`}
    </button>
  );
}

const narrowPanels = dashboardOf("narrow-panels", [
  { ...text("everywhere", "Always shown."), label: "Everywhere" },
  {
    ...text("no-phone", "Hidden on every narrow window."),
    label: "No phone",
    hideOnNarrow: true,
  },
  {
    ...text("web-only-narrow", "Hidden on a narrow web window only."),
    label: "Web narrow",
    hideOnNarrow: "web",
  },
  { ...text("browser-only", "Never in the app."), label: "Browser only", hideInNativeApp: true },
]);

describe("hideOnNarrow on the native start page", () => {
  test('true leaves a panel out on the phone, "web" keeps it', async () => {
    setWindowSize(400);
    show(narrowPanels);
    await found("dashboard-panel-everywhere");
    absent("dashboard-panel-no-phone");
    screen.getByTestId("dashboard-panel-web-only-narrow");
  });

  test("on a wide window every panel shows", async () => {
    setWindowSize(1024);
    show(narrowPanels);
    await found("dashboard-panel-everywhere");
    screen.getByTestId("dashboard-panel-no-phone");
    screen.getByTestId("dashboard-panel-web-only-narrow");
  });

  test.each([400, 1024])("hideInNativeApp leaves a panel out at width %d", async (width) => {
    setWindowSize(width);
    show(narrowPanels);
    await found("dashboard-panel-everywhere");
    absent("dashboard-panel-browser-only");
  });
});

describe("NativeDashboardBody", () => {
  test("draws stat tiles, a list group and a text card; the chart is drawn", async () => {
    const { gaps } = show(dashboard, { asHome: false });

    await shows("dashboard-stat-failed", "2");
    expect(textOf("dashboard-stat-failed")).toContain("Failed jobs");
    expect(textOf("dashboard-stat-open")).toContain("5");
    expect(screen.getByTestId("dashboard-stat-failed").getAttribute("aria-label")).toBe(
      "Failed jobs, 2",
    );

    const row = await found("dashboard-panel-recent-row-0");
    expect(row.textContent).toContain("Nightly backup");
    expect(row.textContent).toContain("failed");

    expect(textOf("dashboard-panel-notes")).toContain("Runbook");
    expect(textOf("dashboard-panel-notes")).toContain("Restart the worker first.");
    expect(screen.queryByText("Only for the flagged tenant.")).toBeNull();
    absent("dashboard-home-status");
    expect(gaps.names()).not.toContain("dashboard-chart");
    await found("dashboard-panel-trend");
  });

  test("on the start page a status card names the alarming stat", async () => {
    show(dashboard);

    const status = await found("dashboard-home-status");
    expect(status.textContent).toContain("2 Failed jobs");
    expect(status.textContent).not.toContain("Open jobs");
  });

  test("an app's own status drawing replaces the card and opens what is behind it", async () => {
    const { navigations } = show(dashboard, { appStatus: AppStatus });

    const status = await found("app-status");
    expect(status.textContent).toBe("negative: 2 Failed jobs");
    absent("dashboard-home-status");
    fireEvent.click(status);
    expect(navigations.length).toBe(1);
  });

  test("the status card waits until every tile on screen has answered", async () => {
    const { slow, release } = holdingBack("ops:query:open");
    show(dashboard, { dispatcher: slow });

    await shows("dashboard-stat-failed", "2");
    absent("dashboard-home-status");
    release();
    await found("dashboard-home-status");
  });

  test("a failing tile keeps the status card away instead of reporting all clear", async () => {
    const error = { code: "boom", httpStatus: 500, i18nKey: "e", message: "x" };
    const failing = createMockDispatcher({
      query: async (qn: string) =>
        qn === "ops:query:open"
          ? { isSuccess: false, error }
          : { isSuccess: true, data: answers[qn] },
    });
    show(dashboard, { dispatcher: failing });

    await shows("dashboard-stat-failed", "2");
    await shows("dashboard-stat-open", "–");
    absent("dashboard-home-status");
  });

  const gate = (eq: boolean) => ({ query: "ops:query:gate", field: "show", eq });
  const stuckStat = stat("stuck", "Stuck jobs", "open");

  test("a gated alarm stat holds the status card back until its gate has answered", async () => {
    const stuck = { ...stuckStat, tone: "negative", visibleWhen: gate(false) } as const;
    const gated = dashboardOf("gated-overview", [
      { kind: "stat-group", id: "kpis", stats: [failedStat, stuck] },
    ]);
    const { slow, release } = holdingBack("ops:query:gate");
    show(gated, { dispatcher: slow });

    await shows("dashboard-stat-failed", "2");
    absent("dashboard-home-status");
    release();
    await found("dashboard-home-status");
    expect(textOf("dashboard-home-status")).toContain("2 Failed jobs");
    expect(textOf("dashboard-home-status")).toContain("5 Stuck jobs");
  });

  test("a gate that hides its stat releases the status card", async () => {
    const stuck = { ...stuckStat, visibleWhen: gate(true) };
    const gated = dashboardOf("hidden-overview", [
      { kind: "stat-group", id: "kpis", stats: [failedStat, stuck] },
    ]);
    show(gated);

    const status = await found("dashboard-home-status");
    expect(status.textContent).toContain("2 Failed jobs");
    absent("dashboard-stat-stuck");
  });

  test("two cells with the same text in one row render without a duplicate key warning", async () => {
    const twins = dashboardOf("twins", [
      {
        kind: "list",
        id: "twin-rows",
        label: "Twin rows",
        query: "ops:query:twins",
        columns: ["name", "state", "category"],
      },
    ]);
    const rows = [{ id: "r-1", name: "Run", state: "failed", category: "failed" }];
    const twinData = createMockDispatcher({
      query: async () => ({ isSuccess: true, data: { rows, nextCursor: null } }),
    });
    const consoleError = spyOn(console, "error").mockImplementation(() => {});
    try {
      show(twins, { asHome: false, dispatcher: twinData });
      await found("dashboard-panel-twin-rows-row-0");
      expect(screen.getAllByText("failed")).toHaveLength(2);
      expect(
        consoleError.mock.calls.filter((args) => String(args[0]).includes("same key")),
      ).toEqual([]);
    } finally {
      consoleError.mockRestore();
    }
  });

  test("tapping a stat tile opens its list with the named filter", async () => {
    const { navigations } = show(dashboard, { asHome: false });

    const tile = await found("dashboard-stat-failed");
    await waitFor(() => expect(tile.textContent).toContain("2"));
    fireEvent.click(tile);

    expect(navigations).toEqual([
      [{ screenId: "jobs" }, { searchParams: { "jobs.filter": "failed" } }],
    ]);
  });

  async function tapTileAndStatusCard(): Promise<void> {
    const tile = await found("dashboard-stat-waiting");
    await waitFor(() => expect(tile.textContent).toContain("2"));
    fireEvent.click(tile);
    fireEvent.click(await found("dashboard-home-status"));
  }

  test("tiles and the status card without a target of their own open the group's link", async () => {
    const { navigations } = show(linked);
    await tapTileAndStatusCard();

    expect(navigations).toEqual([
      [{ screenId: "inbox" }, undefined],
      [{ screenId: "inbox" }, undefined],
    ]);
  });

  test("the group's link is no target for a viewer who may not open its screen", async () => {
    const adminOnly = { ...linked, id: "inbox", access: { roles: ["Admin"] } };
    const features = [{ featureName: "ops", entities: {}, screens: [adminOnly] }];
    const { navigations } = show(linked, { features });
    await tapTileAndStatusCard();

    expect(navigations).toEqual([]);
  });
});

const boardStat = (id: string) =>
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
      <NavProvider value={createStubNav()}>
        <StatBoardProvider>
          <Tile id="loud" answers />
          {quietShown ? <Tile id="quiet" answers={false} /> : null}
          <HomeStatusCard stats={[boardStat("loud"), boardStat("quiet")]} />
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
  onPlatform("ios");

  test("no filled card: the time is a grey line, the problem one cell, the stats rows with the count on the right", async () => {
    setWindowSize(400);
    show(dashboard);

    await found("dashboard-home-asof");
    absent("dashboard-home-status");
    expect(textOf("dashboard-home-asof")).toContain("statusAsOf");
    expect(textOf("dashboard-home-status-cell")).toContain("2 Failed jobs");
    const failed = screen.getByTestId("dashboard-stat-failed");
    expect(failed.textContent).toContain("Failed jobs");
    expect(failed.textContent).toMatch(/Failed jobs.*2/);
    expect(failed.getAttribute("aria-label")).toMatch(/^Failed jobs, .*statUrgent, 2$/);
    expect(screen.getByTestId("dashboard-stat-failed-urgent").getAttribute("aria-hidden")).toBe(
      "true",
    );
    expect(textOf("dashboard-stat-open")).toMatch(/Open jobs.*5/);
    absent("dashboard-stat-open-urgent");
  });

  test("a stat row opens its target", async () => {
    setWindowSize(400);
    const { navigations } = show(dashboard);
    fireEvent.click(await found("dashboard-stat-failed"));
    expect(navigations).toHaveLength(1);
  });

  test("a wide window keeps the tiles", async () => {
    setWindowSize(1024);
    show(dashboard);
    await found("dashboard-stat-failed");
    absent("dashboard-stat-failed-urgent");
    expect(screen.getByTestId("dashboard-stat-failed").getAttribute("aria-label")).toBe(
      "Failed jobs, 2",
    );
  });

  test.each<[string, "ios" | "android", NativeTheme | undefined]>([
    ["the brand look", "ios", { ...COLORS, brandLook: true }],
    ["Android", "android", undefined],
  ])("%s keeps the filled card", async (_name, os, theme) => {
    setPlatform(os);
    setWindowSize(400);
    show(dashboard, { theme });
    await found("dashboard-home-status");
    absent("dashboard-home-asof");
  });
});

describe('hideOnNarrow "native"', () => {
  const nativeHidden = dashboardOf("native-hidden", [
    { ...text("app-has-its-own", "Replaced in the app."), hideOnNarrow: "native" },
    text("stays", "Stays."),
  ]);

  test("leaves the panel out on the phone without a gap, a wide window shows it", async () => {
    setWindowSize(400);
    const { gaps, view } = show(nativeHidden);
    await found("dashboard-panel-stays");
    absent("dashboard-panel-app-has-its-own");
    expect(gaps.names()).toEqual([]);
    view.unmount();
    setWindowSize(1024);
    show(nativeHidden);
    await found("dashboard-panel-app-has-its-own");
  });
});
