import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { type ReactElement, useEffect, useState } from "react";
import { fireEvent, screen } from "../../web/__tests__/test-utils.tsx";
import type { HomeStatusProps } from "../dashboard-status-card.tsx";
import {
  absent,
  found,
  listPanel,
  NARROW,
  openDashboard,
  type Panel,
  paragraph,
  shows,
  statOf,
  textOf,
  textPanel,
  WIDE,
} from "./_dashboard-stage.tsx";
import {
  onPlatform,
  renderNative,
  restoreWindowSizeAfterEach,
  setPlatform,
  setWindowSize,
} from "./native-test-utils.tsx";

const { StatBoardProvider, useStatBoard } = await import("../dashboard-stat-board.tsx");
const { HomeStatusCard } = await import("../dashboard-status-card.tsx");
const { COLORS } = await import("../palette.ts");

restoreWindowSizeAfterEach();
afterEach(() => mock.restore());

type StatGroup = Extract<Panel, { kind: "stat-group" }>;
const statGroup = (...stats: StatGroup["stats"]): StatGroup => ({
  kind: "stat-group",
  id: "kpis",
  stats,
});
const failedStat = { ...statOf("failed", "Failed jobs"), tone: "negative" } as const;
const openStat = statOf("open", "Open jobs");
const showGate = (eq: boolean) => ({ query: "ops:query:gate", field: "show", eq });

const overview: Panel[] = [
  statGroup(
    {
      ...failedStat,
      iconKey: "alert-triangle",
      navigate: { screen: "ops:screen:jobs", namedFilter: "failed" },
    },
    openStat,
  ),
  listPanel("recent", ["name", "state"]),
  textPanel("notes", { kind: "heading", text: "Runbook" }, paragraph("Restart the worker first.")),
  {
    ...textPanel("secret-notes", paragraph("Only for the flagged tenant.")),
    visibleWhen: showGate(true),
  },
  { kind: "chart", id: "trend", label: "Trend", query: "ops:query:trend", chart: "timeseries" },
];

const answers = {
  failed: { count: 2 },
  open: { count: 5 },
  stuck: { count: 5 },
  recent: { rows: [{ id: "r-1", name: "Nightly backup", state: "failed" }], nextCursor: null },
  gate: { show: false },
  trend: { points: [] },
};
const openHome = (panels: readonly Panel[] = overview) =>
  openDashboard(panels, { asHome: true, answers });

describe("panels an author hides on a narrow window or in the app", () => {
  const note = (id: string) => textPanel(id, paragraph(id));
  const panels: Panel[] = [
    note("everywhere"),
    { ...note("no-phone"), hideOnNarrow: true },
    { ...note("web-narrow"), hideOnNarrow: "web" },
    { ...note("replaced-in-app"), hideOnNarrow: "native" },
    { ...note("browser-only"), hideInNativeApp: true },
  ];

  test.each([
    ["phone", NARROW, ["everywhere", "web-narrow"]],
    ["wide window", WIDE, ["everywhere", "no-phone", "web-narrow", "replaced-in-app"]],
  ])("a %s leaves them out without reporting a gap", async (_name, width, visible) => {
    setWindowSize(width);
    const { gaps } = openHome(panels);
    await found("dashboard-panel-everywhere");
    const shown = panels.filter(({ id }) => screen.queryByTestId(`dashboard-panel-${id}`) !== null);
    expect(shown.map(({ id }) => id)).toEqual(visible);
    expect(gaps.names()).toEqual([]);
  });
});

describe("a dashboard reached from the menu", () => {
  test("draws stat tiles, a list group, a text card and the chart, no status card", async () => {
    const { gaps } = openDashboard(overview, { answers });
    await shows("dashboard-stat-failed", "2");
    expect(textOf("dashboard-stat-failed")).toContain("Failed jobs");
    expect(textOf("dashboard-stat-open")).toContain("5");
    const tile = screen.getByTestId("dashboard-stat-failed");
    expect(tile.getAttribute("aria-label")).toBe("Failed jobs, 2");

    const row = await found("dashboard-panel-recent-row-0");
    expect(row.textContent).toContain("Nightly backup");
    expect(row.textContent).toContain("failed");
    expect(textOf("dashboard-panel-notes")).toContain("Runbook");
    expect(textOf("dashboard-panel-notes")).toContain("Restart the worker first.");
    expect(screen.queryByText("Only for the flagged tenant.")).toBeNull();
    absent("dashboard-home-status");
    await found("dashboard-panel-trend");
    expect(gaps.names()).not.toContain("dashboard-chart");
  });

  test("tapping a stat tile opens its list with the named filter", async () => {
    const { navigations } = openDashboard(overview, { answers });
    await shows("dashboard-stat-failed", "2");
    fireEvent.click(screen.getByTestId("dashboard-stat-failed"));
    const options = { searchParams: { "jobs.filter": "failed" } };
    expect(navigations).toEqual([[{ screenId: "jobs" }, options]]);
  });

  test("two cells with the same text in one row cause no duplicate key warning", async () => {
    const consoleError = spyOn(console, "error").mockImplementation(() => {});
    const rows = [{ id: "r-1", name: "Run", state: "failed", category: "failed" }];
    openDashboard([listPanel("twins", ["name", "state", "category"])], {
      answers: { twins: { rows, nextCursor: null } },
    });
    await found("dashboard-panel-twins-row-0");
    expect(screen.getAllByText("failed")).toHaveLength(2);
    const warnings = consoleError.mock.calls.map(([message]) => String(message));
    expect(warnings.filter((message) => message.includes("same key"))).toEqual([]);
  });
});

function AppStatus({ tone, headline, onPress }: HomeStatusProps): ReactElement {
  return (
    <button type="button" data-testid="app-status" onClick={onPress}>
      {`${tone}: ${headline}`}
    </button>
  );
}

describe("the status card of the start page", () => {
  test("names the alarming stat only", async () => {
    openHome();
    const status = await found("dashboard-home-status");
    expect(status.textContent).toContain("2 Failed jobs");
    expect(status.textContent).not.toContain("Open jobs");
  });

  test("an app's own status drawing replaces it and opens what is behind it", async () => {
    const page = openDashboard(overview, { asHome: true, answers, appStatus: AppStatus });
    const status = await found("app-status");
    expect(status.textContent).toBe("negative: 2 Failed jobs");
    absent("dashboard-home-status");
    fireEvent.click(status);
    expect(page.navigations).toHaveLength(1);
  });

  const stuckStat = statOf("stuck", "Stuck jobs");
  const gatedAlarm = { ...stuckStat, tone: "negative", visibleWhen: showGate(false) } as const;
  test.each<[string, Panel[], heldQuery: "open" | "gate", parts: string[]]>([
    ["every tile on screen has answered", overview, "open", ["2 Failed jobs"]],
    [
      "the gate of an alarm stat has answered",
      [statGroup(failedStat, gatedAlarm)],
      "gate",
      ["2 Failed jobs", "5 Stuck jobs"],
    ],
  ])("waits until %s", async (_name, panels, heldQuery, parts) => {
    const held = Promise.withResolvers<unknown>();
    const slowAnswers = { ...answers, [heldQuery]: held.promise };
    openDashboard(panels, { asHome: true, answers: slowAnswers });
    await shows("dashboard-stat-failed", "2");
    absent("dashboard-home-status");
    held.resolve(answers[heldQuery]);
    await found("dashboard-home-status");
    for (const part of parts) expect(textOf("dashboard-home-status")).toContain(part);
  });

  test("a failing tile keeps it away instead of reporting all clear", async () => {
    const { open: _failing, ...rest } = answers;
    openDashboard(overview, { asHome: true, answers: rest });
    await shows("dashboard-stat-failed", "2");
    await shows("dashboard-stat-open", "–");
    expect(screen.queryByTestId("dashboard-home-status")).toBeNull();
  });

  test("a gate that hides its stat releases it", async () => {
    openHome([statGroup(failedStat, { ...stuckStat, visibleWhen: showGate(true) })]);
    await found("dashboard-home-status");
    expect(textOf("dashboard-home-status")).toContain("2 Failed jobs");
    absent("dashboard-stat-stuck");
  });

  const inbox = { id: "inbox", type: "dashboard", panels: [] } as const;
  const lockedInbox = { ...inbox, access: { roles: ["Admin"] } };
  const toInbox = [{ screenId: "inbox" }, undefined];
  test.each([
    ["open the group's link", inbox, [toInbox, toInbox]],
    ["stay put when the viewer may not open the link's screen", lockedInbox, []],
  ])("tile and card without a target of their own %s", async (_name, target, expected) => {
    const link = { label: "ops.inbox", screen: "ops:screen:inbox" };
    const appFeatures = [{ featureName: "ops", entities: {}, screens: [target] }];
    const { navigations } = openDashboard([{ ...statGroup(failedStat), link }], {
      asHome: true,
      answers,
      providers: { appFeatures },
    });
    await shows("dashboard-stat-failed", "2");
    fireEvent.click(screen.getByTestId("dashboard-stat-failed"));
    fireEvent.click(await found("dashboard-home-status"));
    expect(navigations).toEqual(expected);
  });
});

// `quiet` is on screen but never answers, like a tile whose query is still loading or failed.
function Tile({ id, reports }: { readonly id: string; readonly reports: boolean }): null {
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

function BoardWithQuietTile(): ReactElement {
  const [quietShown, setQuietShown] = useState(true);
  return (
    <StatBoardProvider>
      <Tile id="loud" reports />
      {quietShown ? <Tile id="quiet" reports={false} /> : null}
      <HomeStatusCard stats={[statOf("loud", "loud"), statOf("quiet", "quiet")]} />
      <button type="button" data-testid="hide-quiet" onClick={() => setQuietShown(false)} />
    </StatBoardProvider>
  );
}

test("a tile that leaves the screen no longer holds the status card back", async () => {
  renderNative(<BoardWithQuietTile />, { nav: {} });
  await found("hide-quiet");
  absent("dashboard-home-status");
  fireEvent.click(screen.getByTestId("hide-quiet"));
  await found("dashboard-home-status");
});

describe("the start page in the iPhone system look", () => {
  onPlatform("ios");

  test("a grey time line, the problem as one cell, stats as rows with the count last", async () => {
    setWindowSize(NARROW);
    const { navigations } = openHome();
    await found("dashboard-home-asof");
    absent("dashboard-home-status");
    expect(textOf("dashboard-home-asof")).toContain("As of");
    expect(textOf("dashboard-home-status-cell")).toContain("2 Failed jobs");
    const failed = screen.getByTestId("dashboard-stat-failed");
    expect(failed.textContent).toMatch(/Failed jobs.*2/);
    expect(failed.getAttribute("aria-label")).toBe("Failed jobs, urgent, 2");
    const mark = screen.getByTestId("dashboard-stat-failed-urgent");
    expect(mark.getAttribute("aria-hidden")).toBe("true");
    expect(textOf("dashboard-stat-open")).toMatch(/Open jobs.*5/);
    absent("dashboard-stat-open-urgent");

    fireEvent.click(failed);
    expect(navigations).toHaveLength(1);
  });

  test("a wide window keeps the tiles", async () => {
    setWindowSize(WIDE);
    openHome();
    await shows("dashboard-stat-failed", "2");
    absent("dashboard-stat-failed-urgent");
    const tile = screen.getByTestId("dashboard-stat-failed");
    expect(tile.getAttribute("aria-label")).toBe("Failed jobs, 2");
  });

  test.each([
    ["the brand look", "ios", true],
    ["Android", "android", false],
  ])("%s keeps the filled card", async (_name, os, brandLook) => {
    setPlatform(os);
    setWindowSize(NARROW);
    const providers = { theme: { ...COLORS, brandLook } };
    openDashboard(overview, { asHome: true, answers, providers });
    await found("dashboard-home-status");
    expect(screen.queryByTestId("dashboard-home-asof")).toBeNull();
  });
});
