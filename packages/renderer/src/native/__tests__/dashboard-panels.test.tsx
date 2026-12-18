import { afterEach, describe, expect, test } from "bun:test";
import type {
  DashboardPanelDefinition,
  DashboardScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { act } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { ExtensionSectionFallbackContext } from "../../app/extension-sections.tsx";
import type { Dispatcher, DispatcherError } from "../../headless/index.ts";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { DispatcherProvider, type NavApi, NavProvider } from "../../index.ts";
import {
  cleanup,
  createMockDispatcher,
  fireEvent,
  render,
  screen,
  waitFor,
} from "../../web/__tests__/test-utils.tsx";
import type { SystemMenuAction, SystemSwipeAction } from "../system-controls.ts";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 20 });

await import("../test-setup/react-native-web-alias.ts");
const { NativeDashboardBody } = await import("../dashboard-body.tsx");
const { createGapCollector } = await import("../gaps.ts");
const { panelCellText } = await import("../dashboard-cells.ts");
const { GapCollectorProvider, WebOnlySection } = await import("../placeholders.tsx");
const { ScreenHeaderContext } = await import("../screen-header.ts");
const { Platform } = await import("react-native");
const { SystemControlsContext } = await import("../system-controls.ts");
const { SheetChromeContext } = await import("../sheet-chrome-context.ts");

// react-native-web reads the window size from the visual viewport and re-reads it on a resize event.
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

type Answer = { readonly isSuccess: true; readonly data: unknown } | { readonly isSuccess: false };

const QUERY_ERROR: DispatcherError = {
  code: "failed",
  httpStatus: 500,
  i18nKey: "error.failed",
  message: "query failed",
};

function dispatcherAnswering(answers: Readonly<Record<string, Answer>>): Dispatcher {
  return createMockDispatcher({
    query: async (qn: string) => {
      const answer = answers[qn];
      return answer === undefined
        ? { isSuccess: false, error: QUERY_ERROR }
        : answer.isSuccess
          ? answer
          : { isSuccess: false, error: QUERY_ERROR };
    },
  });
}

function inDashboard(
  panels: readonly DashboardPanelDefinition[],
  options: {
    readonly dispatcher?: Dispatcher;
    readonly navigations?: unknown[];
    readonly gaps?: ReturnType<typeof createGapCollector>;
    readonly withFallback?: boolean;
    readonly translate?: (key: string) => string;
  } = {},
): ReactElement {
  const nav: NavApi = {
    route: undefined,
    navigate: (target) => {
      options.navigations?.push(target);
    },
    replace: () => {},
    hrefFor: () => "",
    searchParams: {},
    setSearchParams: () => {},
  };
  const screenDefinition: DashboardScreenDefinition = {
    id: "panels",
    type: "dashboard",
    panels,
  };
  const body = (
    <NativeDashboardBody
      featureName="demo"
      screen={screenDefinition}
      translate={options.translate ?? ((key) => key)}
      asHome={false}
    />
  );
  return (
    <LocaleProvider resolver={createStaticLocaleResolver()}>
      <NavProvider value={nav}>
        <DispatcherProvider dispatcher={options.dispatcher ?? dispatcherAnswering({})}>
          <GapCollectorProvider collector={options.gaps ?? createGapCollector()}>
            <ScreenHeaderContext
              value={{ setSpec: () => {}, enableLargeTitle: () => {}, setTitle: () => {} }}
            >
              {options.withFallback === true ? (
                <ExtensionSectionFallbackContext value={WebOnlySection}>
                  {body}
                </ExtensionSectionFallbackContext>
              ) : (
                body
              )}
            </ScreenHeaderContext>
          </GapCollectorProvider>
        </DispatcherProvider>
      </NavProvider>
    </LocaleProvider>
  );
}

const textPanel: DashboardPanelDefinition = {
  kind: "text",
  id: "tips",
  query: "demo:query:tips",
  blocks: [{ kind: "paragraph", text: "Declared tip" }],
};

describe("text panel with a query", () => {
  test("draws the blocks the query answers instead of the declared ones", async () => {
    render(
      inDashboard([textPanel], {
        dispatcher: dispatcherAnswering({
          "demo:query:tips": {
            isSuccess: true,
            data: {
              blocks: [
                { kind: "heading", text: "Fresh" },
                { kind: "paragraph", text: "Queried tip" },
                { kind: "paragraph" },
                { kind: "unknown", text: "dropped" },
              ],
            },
          },
        }),
      }),
    );
    await waitFor(() =>
      expect(screen.getByTestId("dashboard-panel-tips").textContent).toContain("Queried tip"),
    );
    const text = screen.getByTestId("dashboard-panel-tips").textContent;
    expect(text).toContain("Fresh");
    expect(text).not.toContain("Declared tip");
    expect(text).not.toContain("dropped");
  });

  test("keeps the declared blocks when the query answers no block", async () => {
    render(
      inDashboard([textPanel], {
        dispatcher: dispatcherAnswering({
          "demo:query:tips": { isSuccess: true, data: { blocks: [] } },
        }),
      }),
    );
    expect(screen.getByTestId("dashboard-panel-tips").textContent).toContain("Declared tip");
  });

  test("keeps the declared blocks when the query fails", async () => {
    render(inDashboard([textPanel], { dispatcher: dispatcherAnswering({}) }));
    expect(screen.getByTestId("dashboard-panel-tips").textContent).toContain("Declared tip");
  });
});

describe("screen panel", () => {
  test("is a row that opens the screen", async () => {
    const navigations: unknown[] = [];
    render(
      inDashboard(
        [{ kind: "screen", id: "profile", screen: "demo:screen:profile", label: "Profile" }],
        { navigations },
      ),
    );
    const row = screen.getByTestId("dashboard-panel-profile");
    expect(row.textContent).toContain("Profile");
    fireEvent.click(row);
    expect(navigations).toEqual([{ screenId: "profile" }]);
  });

  test("without a label it is titled like the web tile, by the screen's own title", () => {
    const titles: Readonly<Record<string, string>> = { "screen:my-passkeys.title": "Passkeys" };
    render(
      inDashboard(
        [
          { kind: "screen", id: "passkeys", screen: "auth-passkey:screen:my-passkeys" },
          { kind: "screen", id: "untitled", screen: "demo:screen:no-title" },
        ],
        { translate: (key) => titles[key] ?? key },
      ),
    );
    expect(screen.getByTestId("dashboard-panel-passkeys").textContent).toContain("Passkeys");
    expect(screen.getByTestId("dashboard-panel-untitled").textContent).toContain("no-title");
  });
});

describe("custom panel without a native component", () => {
  const custom: DashboardPanelDefinition = {
    kind: "custom",
    id: "new-entry",
    component: { react: { __component: "NotRegisteredHere" } },
  };

  test("draws nothing and reports the gap", () => {
    const gaps = createGapCollector();
    render(inDashboard([custom], { gaps, withFallback: true }));
    expect(screen.queryByTestId("dashboard-panel-new-entry")).toBeNull();
    expect(screen.queryByTestId("placeholder-dashboard-custom")).toBeNull();
    expect(gaps.names()).toContain("dashboard-custom");
  });

  test("shows the native hint as a note", () => {
    render(
      inDashboard(
        [{ ...custom, component: { react: { __component: "X" }, native: { hint: "demo.hint" } } }],
        { withFallback: true },
      ),
    );
    expect(screen.getByText("demo.hint").textContent).toBe("demo.hint");
  });

  test("keeps the note inside the page margin", () => {
    render(
      inDashboard(
        [{ ...custom, component: { react: { __component: "X" }, native: { hint: "demo.hint" } } }],
        { withFallback: true },
      ),
    );
    const margin = screen.getByText("demo.hint").parentElement;
    expect(margin === null ? "" : getComputedStyle(margin).paddingLeft).toBe("32px");
  });
});

describe("iconKey on list and stat-group panels", () => {
  test("a list panel and a stat-group draw the symbol left of the heading", async () => {
    render(
      inDashboard(
        [
          {
            kind: "list",
            id: "mails",
            label: "Mails",
            query: "demo:query:mails",
            columns: ["subject"],
            iconKey: "mail",
          },
          {
            kind: "stat-group",
            id: "kpis",
            label: "Figures",
            iconKey: "calendar",
            stats: [{ kind: "stat", id: "n", label: "N", query: "demo:query:n", valueField: "v" }],
          },
        ],
        {
          dispatcher: dispatcherAnswering({
            "demo:query:mails": { isSuccess: true, data: { rows: [{ id: "1", subject: "Hi" }] } },
            "demo:query:n": { isSuccess: true, data: { v: 1 } },
          }),
        },
      ),
    );
    const mails = await waitFor(() => screen.getByTestId("dashboard-panel-mails"));
    expect(mails.textContent).toContain("Hi");
    expect(screen.getAllByTestId("group-heading-icon-row")).toHaveLength(2);
  });
});

describe("stat tiles", () => {
  const statPanel = (count: number): DashboardPanelDefinition => ({
    kind: "stat-group",
    id: "tiles",
    stats: Array.from({ length: count }, (_, i) => ({
      kind: "stat" as const,
      id: `s${i}`,
      label: `Label ${i}`,
      query: `demo:query:s${i}`,
      valueField: "count",
    })),
  });
  const answersFor = (count: number): Readonly<Record<string, Answer>> =>
    Object.fromEntries(
      Array.from({ length: count }, (_, i) => [
        `demo:query:s${i}`,
        { isSuccess: true as const, data: { count: 40 + i } },
      ]),
    );

  test("the figure and the label both start at the left edge", async () => {
    render(inDashboard([statPanel(2)], { dispatcher: dispatcherAnswering(answersFor(2)) }));
    const tile = await waitFor(() => screen.getByTestId("dashboard-stat-s0"));
    await waitFor(() => expect(tile.textContent).toContain("40"));
    const figure = screen.getByText("40");
    expect(getComputedStyle(figure).textAlign).toBe("left");
    expect(getComputedStyle(figure.parentElement as Element).justifyContent).toBe("flex-start");
  });

  test("a tile alone in its row takes the whole width, paired tiles half", async () => {
    render(inDashboard([statPanel(3)], { dispatcher: dispatcherAnswering(answersFor(3)) }));
    const cellOf = (id: string): HTMLElement | null =>
      screen.getByTestId(id).closest<HTMLElement>("[data-testid='dashboard-stat-grid'] > div");
    await waitFor(() =>
      expect(screen.getByTestId("dashboard-stat-s2").textContent).toContain("42"),
    );
    expect(cellOf("dashboard-stat-s0")?.style.width).toBe("50%");
    expect(cellOf("dashboard-stat-s1")?.style.width).toBe("50%");
    expect(cellOf("dashboard-stat-s2")?.style.width).toBe("100%");
  });
});

describe("status cell of a list panel", () => {
  const labels: Readonly<Record<string, string>> = {
    "demo:status:resolved": "Behoben",
    "demo:status:done": "Erledigt",
  };
  const translate = (key: string): string => labels[key] ?? key;
  const column = {
    field: "status",
    renderer: { format: "enumOption", keyPrefix: "demo:status:" },
  } as const;

  test("shows the translated option instead of the stored value", () => {
    expect(panelCellText(column, { status: "resolved" }, "de", translate)).toBe("Behoben");
    expect(panelCellText(column, { status: "done" }, "de", translate)).toBe("Erledigt");
  });

  test("keeps the stored value of an option without a label", () => {
    expect(panelCellText(column, { status: "parked" }, "de", translate)).toBe("parked");
  });
});

describe("list panel row like the web card", () => {
  const casesPanel: DashboardPanelDefinition = {
    kind: "list",
    id: "cases",
    label: "Cases",
    query: "demo:query:cases",
    columns: [
      { field: "urgency", display: "badge", badgeToneField: "urgencyTone" },
      { field: "matter", cardTitle: true },
      { field: "note" },
      { field: "open", display: "button", linkScreenField: "openScreen" },
    ],
  };

  function renderCases(rows: readonly Readonly<Record<string, unknown>>[], navigations: unknown[]) {
    render(
      inDashboard([casesPanel], {
        navigations,
        dispatcher: dispatcherAnswering({
          "demo:query:cases": { isSuccess: true, data: { rows } },
        }),
      }),
    );
  }

  test("the cardTitle column is the heading, shown once, the badge carries its text", async () => {
    renderCases(
      [{ urgency: "Urgent", urgencyTone: "bad", matter: "Leaking roof", note: "Unit 4" }],
      [],
    );
    const row = await waitFor(() => screen.getByTestId("dashboard-panel-cases-row-0"));
    expect(row.textContent?.split("Leaking roof")).toHaveLength(2);
    expect(screen.getByTestId("dashboard-panel-cases-row-0-badge-urgency").textContent).toBe(
      "Urgent",
    );
    expect(row.textContent).toContain("Unit 4");
  });

  test("a button column is a tappable action that opens the screen the row names", async () => {
    const navigations: unknown[] = [];
    renderCases(
      [{ matter: "Leaking roof", open: "Open case", openScreen: "demo:screen:case" }],
      navigations,
    );
    const action = await waitFor(() =>
      screen.getByTestId("dashboard-panel-cases-row-0-action-open"),
    );
    expect(action.textContent).toBe("Open case");
    fireEvent.click(action);
    expect(navigations).toEqual([{ screenId: "case" }]);
  });

  test("a button without a target screen is left out", async () => {
    renderCases([{ matter: "Leaking roof", open: "Open case" }], []);
    await waitFor(() => screen.getByTestId("dashboard-panel-cases-row-0"));
    expect(screen.queryByTestId("dashboard-panel-cases-row-0-action-open")).toBeNull();
  });

  test("a data column whose link cannot be resolved keeps its text in the row", async () => {
    render(
      inDashboard(
        [
          {
            kind: "list",
            id: "customers",
            label: "Customers",
            query: "demo:query:customers",
            columns: [
              { field: "name", cardTitle: true },
              { field: "contact", linkScreenField: "contactScreen" },
            ],
          },
        ],
        {
          navigations: [],
          dispatcher: dispatcherAnswering({
            "demo:query:customers": {
              isSuccess: true,
              data: { rows: [{ name: "Acme", contact: "Ada Lovelace" }] },
            },
          }),
        },
      ),
    );
    const row = await waitFor(() => screen.getByTestId("dashboard-panel-customers-row-0"));
    expect(row.textContent).toContain("Ada Lovelace");
    expect(screen.queryByTestId("dashboard-panel-customers-row-0-action-contact")).toBeNull();
  });

  test("a linked cardTitle column opens its screen when the panel has no rowLink", async () => {
    const navigations: unknown[] = [];
    render(
      inDashboard(
        [
          {
            kind: "list",
            id: "customers",
            label: "Customers",
            query: "demo:query:customers",
            columns: [{ field: "name", cardTitle: true, linkScreenField: "nameScreen" }],
          },
        ],
        {
          navigations,
          dispatcher: dispatcherAnswering({
            "demo:query:customers": {
              isSuccess: true,
              data: { rows: [{ name: "Acme", nameScreen: "demo:screen:case" }] },
            },
          }),
        },
      ),
    );
    fireEvent.click(await waitFor(() => screen.getByTestId("dashboard-panel-customers-row-0")));
    expect(navigations).toEqual([{ screenId: "case" }]);
  });

  test("with a rowLink the actions sit beside the tappable row, not inside it", async () => {
    const navigations: unknown[] = [];
    render(
      inDashboard(
        [
          {
            ...casesPanel,
            rowLink: { screenField: "rowScreen" },
          },
        ],
        {
          navigations,
          dispatcher: dispatcherAnswering({
            "demo:query:cases": {
              isSuccess: true,
              data: {
                rows: [
                  {
                    matter: "Leaking roof",
                    open: "Open case",
                    openScreen: "demo:screen:case",
                    rowScreen: "demo:screen:other",
                  },
                ],
              },
            },
          }),
        },
      ),
    );
    const action = await waitFor(() =>
      screen.getByTestId("dashboard-panel-cases-row-0-action-open"),
    );
    const row = screen.getByTestId("dashboard-panel-cases-row-0");
    expect(row.contains(action)).toBe(false);
    fireEvent.click(action);
    expect(navigations).toEqual([{ screenId: "case" }]);
  });

  const taskDashboard = (): ReactElement =>
    inDashboard(
      [
        {
          kind: "list",
          id: "tasks",
          label: "Tasks",
          query: "demo:query:tasks",
          columns: [
            { field: "sentence", hint: { detailField: "due", narrowDetailField: "dueShort" } },
          ],
          narrow: { limit: 1, titleField: "short" },
        },
      ],
      {
        dispatcher: dispatcherAnswering({
          "demo:query:tasks": {
            isSuccess: true,
            data: {
              rows: [
                { sentence: "A long sentence", short: "Short", due: "in 2 days", dueShort: "2 d" },
                { sentence: "Second", short: "Second short", due: "today", dueShort: "0 d" },
              ],
            },
          },
        }),
      },
    );

  test("on a phone narrow.titleField and the short detail show and narrow.limit caps the rows", async () => {
    setWindowWidth(400);
    render(taskDashboard());
    const row = await waitFor(() => screen.getByTestId("dashboard-panel-tasks-row-0"));
    expect(row.textContent).toContain("Short");
    expect(row.textContent).not.toContain("A long sentence");
    expect(row.textContent).toContain("2 d");
    expect(screen.queryByTestId("dashboard-panel-tasks-row-1")).toBeNull();
  });

  test("a tablet shows every row with the full title and detail", async () => {
    setWindowWidth(1024);
    render(taskDashboard());
    const row = await waitFor(() => screen.getByTestId("dashboard-panel-tasks-row-0"));
    expect(row.textContent).toContain("A long sentence");
    expect(row.textContent).toContain("in 2 days");
    screen.getByTestId("dashboard-panel-tasks-row-1");
  });
});

// A chrome without the Modal's exit animation, so a closed sheet is gone at once.
function RecordingChrome(props: {
  readonly visible: boolean;
  readonly children: ReactNode;
}): ReactNode {
  return props.visible ? <div data-testid="plan-sheet">{props.children}</div> : null;
}

const swipes: SystemSwipeAction[][] = [];
const menus: SystemMenuAction[][] = [];
function SwipeStub({
  actions,
  children,
}: {
  readonly actions: readonly SystemSwipeAction[];
  readonly children: ReactNode;
}): ReactElement {
  swipes.push([...actions]);
  return <div data-testid="swipe-row">{children}</div>;
}
function MenuStub({
  actions,
  children,
}: {
  readonly actions: readonly SystemMenuAction[];
  readonly children: ReactNode;
}): ReactElement {
  menus.push([...actions]);
  return <div data-testid="menu-row">{children}</div>;
}

describe("the iPhone system look", () => {
  const originalOs = Platform.OS;
  afterEach(() => {
    Object.defineProperty(Platform, "OS", { value: originalOs, configurable: true });
    swipes.length = 0;
    menus.length = 0;
  });
  const setPlatformOs = (os: "ios" | "android"): void => {
    Object.defineProperty(Platform, "OS", { value: os, configurable: true });
  };
  const withControls = (body: ReactElement): ReactElement => (
    <SystemControlsContext value={{ SwipeRow: SwipeStub, Menu: MenuStub }}>
      {body}
    </SystemControlsContext>
  );

  const todoPanel: DashboardPanelDefinition = {
    kind: "list",
    id: "todo",
    label: "Now",
    query: "demo:query:todo",
    columns: [
      { field: "urgency", display: "badge", badgeToneField: "urgencyTone" },
      { field: "matter", cardTitle: true },
      { field: "note" },
      { field: "due" },
      { field: "show", display: "button", linkScreenField: "showScreen" },
      { field: "done", display: "button", variant: "primary", linkScreenField: "doneScreen" },
    ],
  };
  const todoRows = {
    rows: [
      {
        urgency: "Urgent",
        urgencyTone: "bad",
        matter: "Leaking roof",
        note: "Unit 4",
        due: "2020-03-04T10:00:00.000Z",
        show: "Show",
        showScreen: "demo:screen:case",
        done: "Done",
        doneScreen: "demo:screen:done",
      },
    ],
  };
  const todoDashboard = (navigations: unknown[]): ReactElement =>
    withControls(
      inDashboard([todoPanel], {
        navigations,
        dispatcher: dispatcherAnswering({
          "demo:query:todo": { isSuccess: true, data: todoRows },
        }),
      }),
    );

  const withRowLink: DashboardPanelDefinition = {
    ...todoPanel,
    rowLink: { screenField: "openScreen" },
  } as DashboardPanelDefinition;
  const rowsWithOpen = { rows: [{ ...todoRows.rows[0], openScreen: "demo:screen:open" }] };
  const dashboardOf = (
    panel: DashboardPanelDefinition,
    data: unknown,
    navigations: unknown[],
    controls: ReactElement | null = null,
  ): ReactElement => {
    const body = inDashboard([panel], {
      navigations,
      dispatcher: dispatcherAnswering({ "demo:query:todo": { isSuccess: true, data } }),
    });
    return controls === null ? withControls(body) : body;
  };

  test("a to-do row is a reminders cell: a tap opens the row link, the resolving action is the swipe, all are in the menu", async () => {
    setPlatformOs("ios");
    const navigations: unknown[] = [];
    render(dashboardOf(withRowLink, rowsWithOpen, navigations));
    const row = await waitFor(() => screen.getByTestId("dashboard-panel-todo-row-0"));
    expect(row.textContent).toContain("Leaking roof");
    expect(row.textContent).toContain("Urgent");
    expect(screen.queryByTestId("dashboard-panel-todo-row-0-action-show")).toBeNull();
    expect(swipes[0]?.map((a) => a.label)).toEqual(["Done", "Show"]);
    expect(menus[0]?.map((a) => a.title)).toEqual(expect.arrayContaining(["Done", "Show"]));
    fireEvent.click(row);
    expect(navigations).toEqual([{ screenId: "open" }]);
    act(() => swipes[0]?.[0]?.run());
    expect(navigations).toEqual([{ screenId: "open" }, { screenId: "done" }]);
  });

  test("a to-do row without a row link is no button, and its spoken text holds the time", async () => {
    setPlatformOs("ios");
    const navigations: unknown[] = [];
    render(dashboardOf(todoPanel, todoRows, navigations));
    const row = await waitFor(() => screen.getByTestId("dashboard-panel-todo-row-0"));
    expect(row.getAttribute("role")).not.toBe("button");
    expect(row.getAttribute("aria-label")).toMatch(/^Leaking roof, \d+\/\d+\/\d+, Unit 4, Urgent$/);
    fireEvent.click(row);
    expect(navigations).toEqual([]);
  });

  test("a to-do title may wrap to two lines instead of being cut after one", async () => {
    setPlatformOs("ios");
    render(dashboardOf(todoPanel, todoRows, []));
    const title = await waitFor(() => screen.getByText("Leaking roof"));
    // react-native-web keeps a single-line text on one line with white-space: nowrap; two lines clamp instead.
    expect(title.className).not.toMatch(/whiteSpace/);
  });

  test("without swipe rows and menus the actions stand as buttons in the cell", async () => {
    setPlatformOs("ios");
    const navigations: unknown[] = [];
    render(dashboardOf(withRowLink, rowsWithOpen, navigations, <span />));
    const show = await waitFor(() => screen.getByTestId("dashboard-panel-todo-row-0-action-show"));
    fireEvent.click(show);
    fireEvent.click(screen.getByTestId("dashboard-panel-todo-row-0-action-done"));
    expect(navigations).toEqual([{ screenId: "case" }, { screenId: "done" }]);
  });

  test("with a menu but no swipe rows the actions stand as buttons next to the menu-wrapped body", async () => {
    setPlatformOs("ios");
    const navigations: unknown[] = [];
    render(
      <SystemControlsContext value={{ Menu: MenuStub }}>
        {dashboardOf(withRowLink, rowsWithOpen, navigations, <span />)}
      </SystemControlsContext>,
    );
    const show = await waitFor(() => screen.getByTestId("dashboard-panel-todo-row-0-action-show"));
    expect(screen.getByTestId("menu-row").contains(show)).toBe(false);
    expect(screen.getByTestId("menu-row").textContent).toContain("Leaking roof");
    fireEvent.click(show);
    expect(navigations).toEqual([{ screenId: "case" }]);
  });

  test("the brand look keeps the card rows with their buttons", async () => {
    setPlatformOs("ios");
    const { NativeThemeProvider } = await import("../theme.tsx");
    const { COLORS } = await import("../palette.ts");
    render(
      <NativeThemeProvider theme={{ ...COLORS, brandLook: true }}>
        {todoDashboard([])}
      </NativeThemeProvider>,
    );
    await waitFor(() => screen.getByTestId("dashboard-panel-todo-row-0-action-show"));
    expect(swipes).toHaveLength(0);
  });

  test("Android keeps the card rows with their buttons", async () => {
    setPlatformOs("android");
    render(todoDashboard([]));
    await waitFor(() => screen.getByTestId("dashboard-panel-todo-row-0-action-show"));
    expect(swipes).toHaveLength(0);
  });

  test("a text panel with a sentence is the plan card: the top line, five lines at most, the long version in a sheet", async () => {
    setPlatformOs("ios");
    const navigations: unknown[] = [];
    render(
      inDashboard(
        [
          {
            kind: "text",
            id: "plan",
            label: "Plan for today",
            blocks: [
              { kind: "paragraph", text: "Three things are due." },
              { kind: "paragraph", text: "The long version." },
            ],
          },
        ],
        { navigations },
      ),
    );
    const card = await waitFor(() => screen.getByTestId("dashboard-panel-plan"));
    expect(screen.getByTestId("dashboard-plan-top").textContent).toBe("Plan for today");
    expect(screen.getByTestId("dashboard-plan-sentence").textContent).toBe("Three things are due.");
    expect(screen.queryByTestId("dashboard-panel-plan-sheet")).toBeNull();
    fireEvent.click(card);
    await waitFor(() => screen.getByTestId("dashboard-panel-plan-sheet"));
    expect(screen.getByTestId("dashboard-panel-plan-sheet").textContent).toContain(
      "The long version.",
    );
    expect(navigations).toEqual([]);
  });

  test("a text panel with one paragraph stays a plain card", async () => {
    setPlatformOs("ios");
    render(
      inDashboard([
        {
          kind: "text",
          id: "plan",
          label: "Plan",
          blocks: [{ kind: "paragraph", text: "Sentence" }],
        },
      ]),
    );
    await waitFor(() => screen.getByTestId("dashboard-panel-plan"));
    expect(screen.queryByTestId("dashboard-plan-top")).toBeNull();
  });

  test("a link in the plan sheet closes the sheet before it navigates", async () => {
    setPlatformOs("ios");
    const navigations: unknown[] = [];
    render(
      <SheetChromeContext value={RecordingChrome}>
        {inDashboard(
          [
            {
              kind: "text",
              id: "plan",
              label: "Plan",
              blocks: [
                { kind: "paragraph", text: "Short." },
                { kind: "paragraph", text: "Long." },
                { kind: "link", text: "Open the case", screen: "demo:screen:case" },
              ],
            },
          ],
          { navigations },
        )}
      </SheetChromeContext>,
    );
    fireEvent.click(await waitFor(() => screen.getByTestId("dashboard-panel-plan")));
    fireEvent.click(await waitFor(() => screen.getByTestId("dashboard-text-link-case")));
    expect(navigations).toEqual([{ screenId: "case" }]);
    expect(screen.queryByTestId("plan-sheet")).toBeNull();
  });

  test("Android draws the text panel as before", async () => {
    setPlatformOs("android");
    render(
      inDashboard([
        {
          kind: "text",
          id: "plan",
          label: "Plan",
          blocks: [{ kind: "paragraph", text: "Sentence" }],
        },
      ]),
    );
    await waitFor(() => screen.getByTestId("dashboard-panel-plan"));
    expect(screen.queryByTestId("dashboard-plan-top")).toBeNull();
  });
});
