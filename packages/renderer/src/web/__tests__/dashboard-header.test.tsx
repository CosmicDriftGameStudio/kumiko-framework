// The board around its panels: record binding, header, columns, refresh and clock.
import { afterEach, beforeEach, describe, expect, jest, setSystemTime, test } from "bun:test";
import type {
  DashboardScreenDefinition,
  ScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { TextFileSaverProvider } from "../../app/text-file-saver-context.tsx";
import { DispatcherProvider } from "../../index.ts";
import { noteServerClock, resetServerClock } from "../../server-clock.ts";
import { DashboardHeaderCsvActions } from "../app/dashboard-header-csv.tsx";
import { type ScreenParams, useLoadedAt } from "../app/dashboard-shared.tsx";
import {
  button,
  findPanel,
  noPanel,
  PHONE,
  resetBrowserAfterEach,
  showDashboard,
  stat,
  text,
} from "./_dashboard-stage.tsx";
import {
  act,
  click,
  createMockDispatcher,
  precedes,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "./test-utils.tsx";

resetBrowserAfterEach();

type Board = Partial<DashboardScreenDefinition>;
const quiet = { showUpdatedAt: false };
const byMonitor = { param: "monitorId" };
const withRecordQuery = { ...byMonitor, query: "demo:query:monitor" };
const monitor = { id: "m-1", name: "API monitor", intervalSeconds: 1 };
const at = "?monitorId=m-1";

describe("record binding", () => {
  test.each<[string, NonNullable<Board["record"]>, Record<string, string>, object]>([
    ["the record id lands in the payload", byMonitor, {}, { monitorId: "m-1" }],
    ["payloadKey renames it", { ...byMonitor, payloadKey: "id" }, {}, { id: "m-1" }],
    ["panel params win", byMonitor, { monitorId: "pinned" }, { monitorId: "pinned" }],
  ])("%s", async (_name, record, params, payload) => {
    const board = { ...quiet, record };
    const { asked } = showDashboard(
      stat("main", { params }),
      { main: { value: "ok" } },
      { board, at },
    );
    await screen.findByText("ok");
    expect(asked("main")[0]).toEqual(payload);
  });

  test("a missing param shows the hint and runs no query", async () => {
    const { queries } = showDashboard(stat("main"), {}, { board: { record: withRecordQuery } });
    await screen.findByTestId("dashboard-board-record-missing");
    expect(queries).toEqual([]);
  });

  test("the row of record.query supplies the title", async () => {
    const board = { ...quiet, record: { ...withRecordQuery, titleField: "name" } };
    const { asked } = showDashboard(stat("main"), { monitor }, { board, at });
    await screen.findByText("API monitor");
    expect(asked("monitor")[0]).toEqual({ monitorId: "m-1" });
  });

  const checkNow = {
    kind: "writeHandler",
    id: "check-now",
    label: "Check now",
    handler: "demo:write:check-now",
  } as const;

  test("a header action sends the record's id, then record and panels load again", async () => {
    const board = { ...quiet, record: withRecordQuery, actions: [checkNow] };
    const { asked, dispatcher } = showDashboard(stat("main"), { monitor }, { board, at });
    const action = await screen.findByText("Check now");
    const [recordBefore, panelBefore] = [asked("monitor").length, asked("main").length];
    click(action);
    await waitFor(() => {
      expect(asked("monitor").length).toBeGreaterThan(recordBefore);
      expect(asked("main").length).toBeGreaterThan(panelBefore);
    });
    expect(dispatcher.sent).toEqual([{ type: "demo:write:check-now", payload: { id: "m-1" } }]);
  });

  test("without record.query a header action sends the id from the URL", async () => {
    const board = { ...quiet, record: byMonitor, actions: [checkNow] };
    const { dispatcher } = showDashboard(stat("main"), {}, { board, at });
    click(await screen.findByText("Check now"));
    await waitFor(() => expect(dispatcher.sent).toHaveLength(1));
    expect(dispatcher.sent[0]?.payload).toEqual({ id: "m-1" });
  });
});

describe("refresh and relative time", () => {
  const nowMs = Date.UTC(2026, 9, 19, 12);
  beforeEach(() => {
    jest.useFakeTimers();
    setSystemTime(new Date(nowMs));
  });
  afterEach(() => {
    jest.useRealTimers();
    setSystemTime();
  });
  const advance = (ms: number) => act(async () => void jest.advanceTimersByTime(ms));

  test("refresh seconds asks again on every tick, until the board is gone", async () => {
    const board = { ...quiet, refresh: { seconds: 10 } };
    const { asked, unmount } = showDashboard(stat("main"), {}, { board });
    await advance(0);
    const initial = asked("main").length;
    expect(initial).toBeGreaterThan(0);
    await advance(10_000);
    expect(asked("main")).toHaveLength(initial + 1);
    await advance(10_000);
    expect(asked("main")).toHaveLength(initial + 2);
    unmount();
    await advance(30_000);
    expect(asked("main")).toHaveLength(initial + 2);
  });

  test("refresh field reads the interval from the record row, at least 5 s", async () => {
    const board = { ...quiet, record: withRecordQuery, refresh: { field: "intervalSeconds" } };
    const { asked } = showDashboard(stat("main"), { monitor }, { board, at });
    await advance(0);
    await advance(0);
    const initial = asked("main").length;
    await advance(4_000);
    expect(asked("main")).toHaveLength(initial);
    await advance(1_000);
    expect(asked("main")).toHaveLength(initial + 1);
  });

  test("a relativeTime stat ticks with the clock while mounted", async () => {
    const lastCheck = stat("main", { valueFormat: { kind: "relativeTime" } });
    showDashboard(lastCheck, { main: { value: nowMs - 65_000 } }, { board: quiet });
    await advance(0);
    await advance(0);
    screen.getByText("1 min. ago");
    await advance(60_000);
    screen.getByText("2 min. ago");
  });
});

describe("date in the header", () => {
  afterEach(resetServerClock);

  test("shows the day of the pinned server clock from the answer, not the device's", async () => {
    // 2031-05-06 is a Tuesday, at 12:00 UTC the same day in every zone from UTC-12 to UTC+11.
    const pinnedAnswer = () => {
      noteServerClock(new Headers({ "x-kumiko-now": "2031-05-06T12:00:00Z" }));
      return { value: 3 };
    };
    showDashboard(stat("main"), { main: pinnedAnswer }, { locale: "de-DE" });
    const stamp = await screen.findByTestId("dashboard-board-updated-at");
    await waitFor(() => expect(stamp.textContent).toBe("Dienstag, 6. Mai 2031"));
  });

  test("the first answer sets the stamp, even behind the device; later only forward", () => {
    const params: ScreenParams = { filterParams: {}, rangeParams: {}, recordParams: {} };
    const { result } = renderHook(() => useLoadedAt(params));
    const first = result.current.loadedAtMs - 24 * 3_600_000;
    for (const [reported, shown] of [
      [first, first],
      [first + 5_000, first + 5_000],
      [first + 1_000, first + 5_000],
    ] as const) {
      act(() => result.current.reportLoaded(reported));
      expect(result.current.loadedAtMs).toBe(shown);
    }
  });
});

describe("title and subtitle", () => {
  const headerSubtitle = { query: "demo:query:header", field: "text" };
  const answers = { header: { text: "Subtitle text" } };
  const texts = { "screen:board.title": "Overview" };
  const subtitle = () => screen.findByTestId("dashboard-board-header-subtitle");

  test("showTitle draws the screen title above the loaded header subtitle", async () => {
    showDashboard([], answers, { board: { showTitle: true, headerSubtitle }, texts });
    const below = await subtitle();
    expect(below.textContent).toBe("Subtitle text");
    expect(precedes(screen.getByText("Overview"), below)).toBe(true);
  });

  test("without showTitle only the subtitle shows", async () => {
    showDashboard([], answers, { board: { headerSubtitle }, texts });
    await subtitle();
    expect(screen.queryByText("Overview")).toBeNull();
  });

  test("below the app shell a desktop heading stands in the title bar, without a record", async () => {
    const board = { layout: "main-side", showTitle: true, headerSubtitle } as const;
    showDashboard(stat("main"), answers, { board, texts, shell: true });
    const heading = await screen.findByRole("heading", { level: 1 });
    expect(heading.textContent).toBe("Overview");
    expect(screen.queryByTestId("dashboard-board-title")).toBeNull();
    await subtitle();
  });
});

describe("layout main-side", () => {
  const panels = [
    text("a", "A"),
    text("s1", "S1", { column: "side" }),
    text("b", "B"),
    text("s2", "S2", { column: "side", narrowOrder: 1 }),
  ];
  const top1 = text("t1", "T1", { column: "top" });
  const top2 = text("t2", "T2", { column: "top" });
  const board = { layout: "main-side" } as const;
  const column = (id: string) => screen.getByTestId(`dashboard-column-${id}`);
  const panelIds = (area: HTMLElement) =>
    within(area)
      .getAllByTestId(/^dashboard-panel-/)
      .map((element) => element.dataset["testid"]?.replace("dashboard-panel-", ""));

  test("a desktop stacks main panels left, side panels right, no top row", async () => {
    showDashboard(panels, {}, { board, width: 1280 });
    await findPanel("a");
    expect(panelIds(column("main"))).toStrictEqual(["a", "b"]);
    expect(panelIds(column("side")).sort()).toStrictEqual(["s1", "s2"]);
    expect(screen.queryByTestId("dashboard-column-top")).toBeNull();
  });

  test("top panels stand above both columns, in declared order", async () => {
    showDashboard([top1, text("a", "A"), top2], {}, { board, width: 1280 });
    await findPanel("a");
    expect(panelIds(column("top"))).toStrictEqual(["t1", "t2"]);
    expect(panelIds(column("main"))).toStrictEqual(["a"]);
    expect(within(column("side")).queryByTestId(/^dashboard-panel-/)).toBeNull();
  });

  test("a phone shows one column in narrowOrder", async () => {
    const { container } = showDashboard(panels, {}, { board, width: PHONE });
    await findPanel("a");
    expect(noPanel("s1")).toBe(false);
    expect(screen.queryByTestId("dashboard-column-side")).toBeNull();
    expect(panelIds(container)).toStrictEqual(["a", "s1", "b", "s2"]);
  });

  test("sideWidth wide gives the side column two fifths, by default a third", async () => {
    const { unmount } = showDashboard(panels, {}, { board: { ...board, sideWidth: "wide" } });
    expect((await screen.findByTestId("dashboard-columns")).className).toContain("lg:grid-cols-5");
    expect(column("main").className).toContain("lg:col-span-3");
    expect(column("side").className).toContain("lg:col-span-2");
    unmount();
    showDashboard(panels, {}, { board });
    expect((await screen.findByTestId("dashboard-columns")).className).toContain("lg:grid-cols-3");
    expect(column("side").className).not.toContain("col-span");
  });
});

describe("CSV action", () => {
  type CsvActionProps = Parameters<typeof DashboardHeaderCsvActions>[0];
  const showCsv = (actions: CsvActionProps["actions"], answer: object) => {
    const saved: object[] = [];
    const queries: object[] = [];
    const dispatcher = createMockDispatcher({
      query: async (type: string, payload: unknown) => {
        queries.push({ type, payload });
        return { isSuccess: true, data: answer };
      },
    });
    const screenParams = {
      filterParams: { status: "open" },
      rangeParams: { range: "30d" },
      recordParams: {},
    };
    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <TextFileSaverProvider saver={(fileName, csv) => saved.push({ fileName, csv })}>
          <DashboardHeaderCsvActions
            screenId="orders"
            translate={(key) => key}
            actions={actions}
            screenParams={screenParams}
          />
        </TextFileSaverProvider>
      </DispatcherProvider>,
    );
    return { saved, queries };
  };
  const csv = (label: string) =>
    ({ kind: "exportCsv", id: label, label, query: "demo:query:csv" }) as const;
  const gate = (field: string, eq: boolean) => ({ query: "demo:query:gate", field, eq });

  test("asks with the screen params and hands the CSV to the file saver", async () => {
    const file = { fileName: "orders.csv", csv: "a;b\n1;2" };
    const { saved, queries } = showCsv([csv("Export")], file);
    click(await screen.findByRole("button", { name: "Export" }));
    await waitFor(() => expect(saved).toEqual([file]));
    expect(queries).toEqual([
      { type: "demo:query:csv", payload: { status: "open", range: "30d" } },
    ]);
  });

  test("visibleWhen hides and disabled locks a button by the query's answer", async () => {
    const actions = [
      { ...csv("Shown"), visibleWhen: gate("ready", true) },
      { ...csv("Hidden"), visibleWhen: gate("ready", false) },
      { ...csv("Locked"), disabled: gate("locked", true) },
    ];
    showCsv(actions, { ready: true, locked: true });
    expect((await screen.findByRole("button", { name: "Shown" })).hasAttribute("disabled")).toBe(
      false,
    );
    expect(screen.queryByRole("button", { name: "Hidden" })).toBeNull();
    expect(button("Locked").hasAttribute("disabled")).toBe(true);
  });
});

describe("heading row", () => {
  const texts = { "screen:board.title": "Today" };
  const callDrawer = {
    id: "log-call",
    type: "actionForm",
    handler: "demo:write:log-call",
    fields: {},
    layout: { sections: [] },
  } as ScreenDefinition;
  const headerNavigation = [
    { kind: "drawer", id: "call", label: "Log call", screen: "log-call" },
  ] as const;

  test("with showTitle the title, the weekday date and the actions share the bar", async () => {
    showDashboard(
      stat("main"),
      { main: { value: "ok" } },
      {
        board: { showTitle: true, headerNavigation },
        screens: [callDrawer],
        texts,
        shell: true,
        locale: "en",
      },
    );
    await screen.findByText("ok");
    const heading = screen.getByRole("heading", { level: 1 });
    const stamp = screen.getByTestId("dashboard-board-updated-at");
    expect(stamp.textContent).toMatch(/^[A-Z][a-z]+day, [A-Z][a-z]+ \d{1,2}$/);
    expect(precedes(heading, stamp)).toBe(true);
    screen.getByRole("button", { name: "Log call" });
  });

  const emptyStart = {
    query: "demo:query:all",
    title: "demo:empty",
    actions: [{ kind: "drawer", id: "first", label: "First call", screen: "log-call" }],
  } as const;

  test.each([
    [[], true],
    [[{ id: "1" }], false],
  ])("records %j: the empty start replaces panels and header actions: %p", async (rows, empty) => {
    showDashboard(
      stat("main"),
      { main: { value: "ok" }, all: { rows } },
      {
        board: { showTitle: true, headerNavigation, emptyStart },
        screens: [callDrawer],
        texts: { ...texts, "demo:empty": "No customers yet" },
        locale: "en",
      },
    );
    await screen.findByText(empty ? "No customers yet" : "ok");
    expect(screen.queryByText("ok") === null).toBe(empty);
    expect(screen.queryByRole("button", { name: "Log call" }) === null).toBe(empty);
    expect(screen.queryByRole("button", { name: "First call" }) !== null).toBe(empty);
  });
});
