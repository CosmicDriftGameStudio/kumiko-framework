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
import { DispatcherProvider, NavProvider } from "../../index.ts";
import { createStubNav } from "../../testing.ts";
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
const { onPlatform, restoreWindowSizeAfterEach, setPlatform, setWindowSize } = await import(
  "./native-test-utils.tsx"
);
const { NativeDashboardBody } = await import("../dashboard-body.tsx");
const { createGapCollector } = await import("../gaps.ts");
const { panelCellText } = await import("../dashboard-cells.ts");
const { GapCollectorProvider, WebOnlySection } = await import("../placeholders.tsx");
const { ScreenHeaderContext } = await import("../screen-header.ts");
const { SystemControlsContext } = await import("../system-controls.ts");
const { SheetChromeContext } = await import("../sheet-chrome-context.ts");

afterEach(cleanup);
restoreWindowSizeAfterEach();

const QUERY_ERROR: DispatcherError = {
  code: "failed",
  httpStatus: 500,
  i18nKey: "error.failed",
  message: "query failed",
};

/** Answers each named query with its data; every other query fails. */
function dispatcherAnswering(answers: Readonly<Record<string, unknown>>): Dispatcher {
  return createMockDispatcher({
    query: async (qn: string) =>
      qn in answers
        ? { isSuccess: true, data: answers[qn] }
        : { isSuccess: false, error: QUERY_ERROR },
  });
}

type DashboardOptions = {
  readonly answers?: Readonly<Record<string, unknown>>;
  readonly navigations?: unknown[];
  readonly gaps?: ReturnType<typeof createGapCollector>;
  readonly withFallback?: boolean;
  readonly translate?: (key: string) => string;
};

function inDashboard(
  panels: readonly DashboardPanelDefinition[],
  options: DashboardOptions = {},
): ReactElement {
  const nav = createStubNav({
    navigate: (target) => {
      options.navigations?.push(target);
    },
  });
  const screenDefinition: DashboardScreenDefinition = { id: "panels", type: "dashboard", panels };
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
        <DispatcherProvider dispatcher={dispatcherAnswering(options.answers ?? {})}>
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

const showDashboard = (
  panels: readonly DashboardPanelDefinition[],
  options: DashboardOptions = {},
) => render(inDashboard(panels, options));

const byId = (testId: string) => screen.getByTestId(testId);
const found = (testId: string) => waitFor(() => screen.getByTestId(testId));
const gone = (testId: string) => expect(screen.queryByTestId(testId)).toBeNull();
const textOf = (testId: string) => byId(testId).textContent;

type ListPanel = Extract<DashboardPanelDefinition, { kind: "list" }>;
type TextPanel = Extract<DashboardPanelDefinition, { kind: "text" }>;

function listPanel(id: string, label: string, columns: ListPanel["columns"]): ListPanel {
  return { kind: "list", id, label, query: `demo:query:${id}`, columns };
}

function planPanel(label: string, ...blocks: NonNullable<TextPanel["blocks"]>): TextPanel {
  return { kind: "text", id: "plan", label, blocks };
}

const paragraph = (text: string) => ({ kind: "paragraph" as const, text });

const textPanel: DashboardPanelDefinition = {
  kind: "text",
  id: "tips",
  query: "demo:query:tips",
  blocks: [paragraph("Declared tip")],
};

describe("text panel with a query", () => {
  test("draws the blocks the query answers instead of the declared ones", async () => {
    const blocks = [
      { kind: "heading", text: "Fresh" },
      paragraph("Queried tip"),
      { kind: "paragraph" },
      { kind: "unknown", text: "dropped" },
    ];
    showDashboard([textPanel], { answers: { "demo:query:tips": { blocks } } });
    await waitFor(() => expect(textOf("dashboard-panel-tips")).toContain("Queried tip"));
    const text = textOf("dashboard-panel-tips");
    expect(text).toContain("Fresh");
    expect(text).not.toContain("Declared tip");
    expect(text).not.toContain("dropped");
  });

  test.each<[string, Record<string, unknown>]>([
    ["answers no block", { "demo:query:tips": { blocks: [] } }],
    ["fails", {}],
  ])("keeps the declared blocks when the query %s", async (_name, answers) => {
    showDashboard([textPanel], { answers });
    await act(async () => {});
    expect(textOf("dashboard-panel-tips")).toContain("Declared tip");
  });
});

describe("screen panel", () => {
  test("is a row that opens the screen", () => {
    const navigations: unknown[] = [];
    const profile = { kind: "screen", id: "profile", screen: "demo:screen:profile" } as const;
    showDashboard([{ ...profile, label: "Profile" }], { navigations });
    const row = byId("dashboard-panel-profile");
    expect(row.textContent).toContain("Profile");
    fireEvent.click(row);
    expect(navigations).toEqual([{ screenId: "profile" }]);
  });

  test("without a label it is titled like the web tile, by the screen's own title", () => {
    const titles: Readonly<Record<string, string>> = { "screen:my-passkeys.title": "Passkeys" };
    showDashboard(
      [
        { kind: "screen", id: "passkeys", screen: "auth-passkey:screen:my-passkeys" },
        { kind: "screen", id: "untitled", screen: "demo:screen:no-title" },
      ],
      { translate: (key) => titles[key] ?? key },
    );
    expect(textOf("dashboard-panel-passkeys")).toContain("Passkeys");
    expect(textOf("dashboard-panel-untitled")).toContain("no-title");
  });
});

describe("custom panel without a native component", () => {
  const custom: DashboardPanelDefinition = {
    kind: "custom",
    id: "new-entry",
    component: { react: { __component: "NotRegisteredHere" } },
  };
  const hinted: DashboardPanelDefinition = {
    ...custom,
    component: { react: { __component: "X" }, native: { hint: "demo.hint" } },
  };

  test("draws nothing and reports the gap", () => {
    const gaps = createGapCollector();
    showDashboard([custom], { gaps, withFallback: true });
    gone("dashboard-panel-new-entry");
    gone("placeholder-dashboard-custom");
    expect(gaps.names()).toContain("dashboard-custom");
  });

  test("shows the native hint as a note", () => {
    showDashboard([hinted], { withFallback: true });
    expect(screen.getByText("demo.hint").textContent).toBe("demo.hint");
  });

  test("keeps the note inside the page margin", () => {
    showDashboard([hinted], { withFallback: true });
    const margin = screen.getByText("demo.hint").parentElement;
    expect(margin === null ? "" : getComputedStyle(margin).paddingLeft).toBe("32px");
  });
});

describe("iconKey on list and stat-group panels", () => {
  test("a list panel and a stat-group draw the symbol left of the heading", async () => {
    showDashboard(
      [
        { ...listPanel("mails", "Mails", ["subject"]), iconKey: "mail" },
        {
          kind: "stat-group",
          id: "kpis",
          label: "Figures",
          iconKey: "calendar",
          stats: [{ kind: "stat", id: "n", label: "N", query: "demo:query:n", valueField: "v" }],
        },
      ],
      {
        answers: {
          "demo:query:mails": { rows: [{ id: "1", subject: "Hi" }] },
          "demo:query:n": { v: 1 },
        },
      },
    );
    const mails = await found("dashboard-panel-mails");
    expect(mails.textContent).toContain("Hi");
    expect(screen.getAllByTestId("group-heading-icon-row")).toHaveLength(2);
  });
});

describe("stat tiles", () => {
  function showStats(count: number): void {
    const numbers = Array.from({ length: count }, (_, index) => index);
    const stats = numbers.map((index) => ({
      kind: "stat" as const,
      id: `s${index}`,
      label: `Label ${index}`,
      query: `demo:query:s${index}`,
      valueField: "count",
    }));
    const answers = Object.fromEntries(
      numbers.map((index) => [`demo:query:s${index}`, { count: 40 + index }]),
    );
    showDashboard([{ kind: "stat-group", id: "tiles", stats }], { answers });
  }

  test("the figure and the label both start at the left edge", async () => {
    showStats(2);
    const tile = await found("dashboard-stat-s0");
    await waitFor(() => expect(tile.textContent).toContain("40"));
    const figure = screen.getByText("40");
    expect(getComputedStyle(figure).textAlign).toBe("left");
    expect(getComputedStyle(figure.parentElement as Element).justifyContent).toBe("flex-start");
  });

  test("a tile alone in its row takes the whole width, paired tiles half", async () => {
    showStats(3);
    const widthOf = (id: string) =>
      byId(id).closest<HTMLElement>("[data-testid='dashboard-stat-grid'] > div")?.style.width;
    await waitFor(() => expect(textOf("dashboard-stat-s2")).toContain("42"));
    expect(widthOf("dashboard-stat-s0")).toBe("50%");
    expect(widthOf("dashboard-stat-s1")).toBe("50%");
    expect(widthOf("dashboard-stat-s2")).toBe("100%");
  });
});

describe("status cell of a list panel", () => {
  const labels: Readonly<Record<string, string>> = {
    "demo:status:resolved": "Behoben",
    "demo:status:done": "Erledigt",
  };
  const column = {
    field: "status",
    renderer: { format: "enumOption", keyPrefix: "demo:status:" },
  } as const;
  const cell = (status: string) =>
    panelCellText(column, { status }, "de", (key) => labels[key] ?? key);

  test("shows the translated option instead of the stored value", () => {
    expect(cell("resolved")).toBe("Behoben");
    expect(cell("done")).toBe("Erledigt");
  });

  test("keeps the stored value of an option without a label", () => {
    expect(cell("parked")).toBe("parked");
  });
});

describe("list panel row like the web card", () => {
  const casesPanel = listPanel("cases", "Cases", [
    { field: "urgency", display: "badge", badgeToneField: "urgencyTone" },
    { field: "matter", cardTitle: true },
    { field: "note" },
    { field: "open", display: "button", linkScreenField: "openScreen" },
  ]);
  const openCase = { matter: "Leaking roof", open: "Open case", openScreen: "demo:screen:case" };

  function showList(panel: ListPanel, row: object, navigations: unknown[] = []): void {
    showDashboard([panel], {
      navigations,
      answers: { [`demo:query:${panel.id}`]: { rows: [row] } },
    });
  }

  test("the cardTitle column is the heading, shown once, the badge carries its text", async () => {
    const urgent = { urgency: "Urgent", urgencyTone: "bad" };
    showList(casesPanel, { ...urgent, matter: "Leaking roof", note: "Unit 4" });
    const row = await found("dashboard-panel-cases-row-0");
    expect(row.textContent?.split("Leaking roof")).toHaveLength(2);
    expect(textOf("dashboard-panel-cases-row-0-badge-urgency")).toBe("Urgent");
    expect(row.textContent).toContain("Unit 4");
  });

  test("a button column is a tappable action that opens the screen the row names", async () => {
    const navigations: unknown[] = [];
    showList(casesPanel, openCase, navigations);
    const action = await found("dashboard-panel-cases-row-0-action-open");
    expect(action.textContent).toBe("Open case");
    fireEvent.click(action);
    expect(navigations).toEqual([{ screenId: "case" }]);
  });

  test("a button without a target screen is left out", async () => {
    showList(casesPanel, { matter: "Leaking roof", open: "Open case" });
    await found("dashboard-panel-cases-row-0");
    gone("dashboard-panel-cases-row-0-action-open");
  });

  test("a data column whose link cannot be resolved keeps its text in the row", async () => {
    const customers = listPanel("customers", "Customers", [
      { field: "name", cardTitle: true },
      { field: "contact", linkScreenField: "contactScreen" },
    ]);
    showList(customers, { name: "Acme", contact: "Ada Lovelace" });
    const row = await found("dashboard-panel-customers-row-0");
    expect(row.textContent).toContain("Ada Lovelace");
    gone("dashboard-panel-customers-row-0-action-contact");
  });

  test("a linked cardTitle column opens its screen when the panel has no rowLink", async () => {
    const customers = listPanel("customers", "Customers", [
      { field: "name", cardTitle: true, linkScreenField: "nameScreen" },
    ]);
    const navigations: unknown[] = [];
    showList(customers, { name: "Acme", nameScreen: "demo:screen:case" }, navigations);
    fireEvent.click(await found("dashboard-panel-customers-row-0"));
    expect(navigations).toEqual([{ screenId: "case" }]);
  });

  test("with a rowLink the actions sit beside the tappable row, not inside it", async () => {
    const navigations: unknown[] = [];
    const linked = { ...casesPanel, rowLink: { screenField: "rowScreen" } };
    showList(linked, { ...openCase, rowScreen: "demo:screen:other" }, navigations);
    const action = await found("dashboard-panel-cases-row-0-action-open");
    expect(byId("dashboard-panel-cases-row-0").contains(action)).toBe(false);
    fireEvent.click(action);
    expect(navigations).toEqual([{ screenId: "case" }]);
  });

  const tasksPanel: DashboardPanelDefinition = {
    ...listPanel("tasks", "Tasks", [
      { field: "sentence", hint: { detailField: "due", narrowDetailField: "dueShort" } },
    ]),
    narrow: { limit: 1, titleField: "short" },
  };
  const tasks = [
    { sentence: "A long sentence", short: "Short", due: "in 2 days", dueShort: "2 d" },
    { sentence: "Second", short: "Second short", due: "today", dueShort: "0 d" },
  ];

  async function firstTaskRowAt(width: number): Promise<HTMLElement> {
    setWindowSize(width);
    showDashboard([tasksPanel], { answers: { "demo:query:tasks": { rows: tasks } } });
    return found("dashboard-panel-tasks-row-0");
  }

  test("on a phone narrow.titleField and the short detail show and narrow.limit caps the rows", async () => {
    const row = await firstTaskRowAt(400);
    expect(row.textContent).toContain("Short");
    expect(row.textContent).not.toContain("A long sentence");
    expect(row.textContent).toContain("2 d");
    gone("dashboard-panel-tasks-row-1");
  });

  test("a tablet shows every row with the full title and detail", async () => {
    const row = await firstTaskRowAt(1024);
    expect(row.textContent).toContain("A long sentence");
    expect(row.textContent).toContain("in 2 days");
    byId("dashboard-panel-tasks-row-1");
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
  onPlatform("ios");
  afterEach(() => {
    swipes.length = 0;
    menus.length = 0;
  });
  const bothControls = { SwipeRow: SwipeStub, Menu: MenuStub };

  const todoPanel = listPanel("todo", "Now", [
    { field: "urgency", display: "badge", badgeToneField: "urgencyTone" },
    { field: "matter", cardTitle: true },
    { field: "note" },
    { field: "due" },
    { field: "show", display: "button", linkScreenField: "showScreen" },
    { field: "done", display: "button", variant: "primary", linkScreenField: "doneScreen" },
  ]);
  const todoRow = {
    urgency: "Urgent",
    urgencyTone: "bad",
    matter: "Leaking roof",
    note: "Unit 4",
    due: "2020-03-04T10:00:00.000Z",
    show: "Show",
    showScreen: "demo:screen:case",
    done: "Done",
    doneScreen: "demo:screen:done",
  };
  const linkedPanel: DashboardPanelDefinition = {
    ...todoPanel,
    rowLink: { screenField: "openScreen" },
  } as DashboardPanelDefinition;
  const linkedRow = { ...todoRow, openScreen: "demo:screen:open" };

  function todoDashboard(
    navigations: unknown[],
    panel: DashboardPanelDefinition = todoPanel,
    row: object = todoRow,
  ): ReactElement {
    return inDashboard([panel], { navigations, answers: { "demo:query:todo": { rows: [row] } } });
  }
  const withControls = (body: ReactElement): ReactElement => (
    <SystemControlsContext value={bothControls}>{body}</SystemControlsContext>
  );

  test("a to-do row is a reminders cell: a tap opens the row link, the resolving action is the swipe, all are in the menu", async () => {
    const navigations: unknown[] = [];
    render(withControls(todoDashboard(navigations, linkedPanel, linkedRow)));
    const row = await found("dashboard-panel-todo-row-0");
    expect(row.textContent).toContain("Leaking roof");
    expect(row.textContent).toContain("Urgent");
    gone("dashboard-panel-todo-row-0-action-show");
    expect(swipes[0]?.map((a) => a.label)).toEqual(["Done", "Show"]);
    expect(menus[0]?.map((a) => a.title)).toEqual(expect.arrayContaining(["Done", "Show"]));
    fireEvent.click(row);
    expect(navigations).toEqual([{ screenId: "open" }]);
    act(() => swipes[0]?.[0]?.run());
    expect(navigations).toEqual([{ screenId: "open" }, { screenId: "done" }]);
  });

  test("a to-do row without a row link is no button, and its spoken text holds the time", async () => {
    const navigations: unknown[] = [];
    render(withControls(todoDashboard(navigations)));
    const row = await found("dashboard-panel-todo-row-0");
    expect(row.getAttribute("role")).not.toBe("button");
    expect(row.getAttribute("aria-label")).toMatch(/^Leaking roof, \d+\/\d+\/\d+, Unit 4, Urgent$/);
    fireEvent.click(row);
    expect(navigations).toEqual([]);
  });

  test("a to-do title may wrap to two lines instead of being cut after one", async () => {
    render(withControls(todoDashboard([])));
    const title = await waitFor(() => screen.getByText("Leaking roof"));
    // react-native-web keeps a single-line text on one line with white-space: nowrap; two lines clamp instead.
    expect(title.className).not.toMatch(/whiteSpace/);
  });

  test("without swipe rows and menus the actions stand as buttons in the cell", async () => {
    const navigations: unknown[] = [];
    render(todoDashboard(navigations, linkedPanel, linkedRow));
    fireEvent.click(await found("dashboard-panel-todo-row-0-action-show"));
    fireEvent.click(byId("dashboard-panel-todo-row-0-action-done"));
    expect(navigations).toEqual([{ screenId: "case" }, { screenId: "done" }]);
  });

  test("with a menu but no swipe rows the actions stand as buttons next to the menu-wrapped body", async () => {
    const navigations: unknown[] = [];
    render(
      <SystemControlsContext value={{ Menu: MenuStub }}>
        {todoDashboard(navigations, linkedPanel, linkedRow)}
      </SystemControlsContext>,
    );
    const show = await found("dashboard-panel-todo-row-0-action-show");
    expect(byId("menu-row").contains(show)).toBe(false);
    expect(textOf("menu-row")).toContain("Leaking roof");
    fireEvent.click(show);
    expect(navigations).toEqual([{ screenId: "case" }]);
  });

  test("the brand look keeps the card rows with their buttons", async () => {
    const { NativeThemeProvider } = await import("../theme.tsx");
    const { COLORS } = await import("../palette.ts");
    render(
      <NativeThemeProvider theme={{ ...COLORS, brandLook: true }}>
        {withControls(todoDashboard([]))}
      </NativeThemeProvider>,
    );
    await found("dashboard-panel-todo-row-0-action-show");
    expect(swipes).toHaveLength(0);
  });

  test("Android keeps the card rows with their buttons", async () => {
    setPlatform("android");
    render(withControls(todoDashboard([])));
    await found("dashboard-panel-todo-row-0-action-show");
    expect(swipes).toHaveLength(0);
  });

  test("a text panel with a sentence is the plan card: the top line, five lines at most, the long version in a sheet", async () => {
    const navigations: unknown[] = [];
    const blocks = [paragraph("Three things are due."), paragraph("The long version.")];
    showDashboard([planPanel("Plan for today", ...blocks)], { navigations });
    const card = await found("dashboard-panel-plan");
    expect(textOf("dashboard-plan-top")).toBe("Plan for today");
    expect(textOf("dashboard-plan-sentence")).toBe("Three things are due.");
    gone("dashboard-panel-plan-sheet");
    fireEvent.click(card);
    await found("dashboard-panel-plan-sheet");
    expect(textOf("dashboard-panel-plan-sheet")).toContain("The long version.");
    expect(navigations).toEqual([]);
  });

  test("a text panel with one paragraph stays a plain card", async () => {
    showDashboard([planPanel("Plan", paragraph("Sentence"))]);
    await found("dashboard-panel-plan");
    gone("dashboard-plan-top");
  });

  test("a link in the plan sheet closes the sheet before it navigates", async () => {
    const navigations: unknown[] = [];
    const link = { kind: "link" as const, text: "Open the case", screen: "demo:screen:case" };
    const panel = planPanel("Plan", paragraph("Short."), paragraph("Long."), link);
    render(
      <SheetChromeContext value={RecordingChrome}>
        {inDashboard([panel], { navigations })}
      </SheetChromeContext>,
    );
    fireEvent.click(await found("dashboard-panel-plan"));
    fireEvent.click(await found("dashboard-text-link-case"));
    expect(navigations).toEqual([{ screenId: "case" }]);
    gone("plan-sheet");
  });

  test("Android draws the text panel as before", async () => {
    setPlatform("android");
    showDashboard([planPanel("Plan", paragraph("Sentence"))]);
    await found("dashboard-panel-plan");
    gone("dashboard-plan-top");
  });
});
