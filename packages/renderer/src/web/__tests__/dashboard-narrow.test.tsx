// Phone variants of dashboard panels: hidden panels, limited list cards, one-line list, short text,
// stat columns.
import { describe, expect, test } from "bun:test";
import type { DashboardScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import { EMPTY_VALUE_PLACEHOLDER } from "../../headless/index.ts";
import {
  AppFeaturesProvider,
  createStaticLocaleResolver,
  DashboardBodyProvider,
  DispatcherProvider,
  type FeatureSchema,
  KumikoScreen,
  kumikoDefaultTranslations,
  LocaleProvider,
  NavProvider,
} from "../../index.ts";
import { WebDashboardBody } from "../app/dashboard-body.tsx";
import { useBrowserNavApi } from "../app/nav.tsx";
import {
  cleanup,
  createMockDispatcher,
  fireEvent,
  render,
  restoreViewportWidthAfterEach,
  screen,
  setViewportWidth,
  waitFor,
} from "./test-utils.tsx";

restoreViewportWidthAfterEach();

type Panel = DashboardScreenDefinition["panels"][number];
type Answers = Readonly<Record<string, unknown>>;

function BrowserNav({ children }: { readonly children: ReactNode }): ReactNode {
  const nav = useBrowserNavApi({ hasWorkspaces: false, features: [] });
  return <NavProvider value={nav}>{children}</NavProvider>;
}

const TRANSLATIONS = {
  "en-US": {
    "demo.total": "{shown} urgent of {total}",
    "demo.total-short": "{shown}/{total}",
    "demo.more": "plus {count} further",
    "demo.more-short": "+{count}",
    "demo.answers": { one: "{count} answer", other: "{count} answers" },
  },
};

function renderDashboard(dashboard: DashboardScreenDefinition, answers: Answers): void {
  const dispatcher = createMockDispatcher({
    query: async (type: string) => ({ isSuccess: true, data: answers[type] ?? {} }),
  });
  const schema: FeatureSchema = { featureName: "demo", entities: {}, screens: [dashboard] };
  render(
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale: "en-US" })}
      fallbackBundles={[kumikoDefaultTranslations, TRANSLATIONS]}
    >
      <AppFeaturesProvider features={[]}>
        <BrowserNav>
          <DispatcherProvider dispatcher={dispatcher}>
            <DashboardBodyProvider value={WebDashboardBody}>
              <KumikoScreen schema={schema} qn={`demo:screen:${dashboard.id}`} />
            </DashboardBodyProvider>
          </DispatcherProvider>
        </BrowserNav>
      </AppFeaturesProvider>
    </LocaleProvider>,
  );
}

const PHONE = 500;
const DESKTOP = 1280;
const dashboardOf = (...panels: Panel[]): DashboardScreenDefinition => ({
  id: "home",
  type: "dashboard",
  panels,
});

function showAt(width: number, panel: Panel, answers: Answers = {}): void {
  setViewportWidth(width);
  renderDashboard(dashboardOf(panel), answers);
}
const phone = (panel: Panel, answers?: Answers) => showAt(PHONE, panel, answers);
const desktop = (panel: Panel, answers?: Answers) => showAt(DESKTOP, panel, answers);

const LIST = "demo:query:task:list";
const ROWS = Array.from({ length: 5 }, (_unused, index) => ({
  id: `t${index}`,
  title: `Task ${index}`,
  due: `Due ${index}`,
  tone: "warn",
}));
const LIST_ANSWER = { [LIST]: { rows: ROWS, total: 11 } };
const rowsAnswer = (...rows: object[]) => ({ [LIST]: { rows } });
const TASK = { id: "t0", title: "Task 0" };

// Panel shapes here go beyond the declared type on purpose, hence one cast for all of them.
const asPanel = (raw: object): Panel => raw as unknown as Panel;
const listBase = (narrow: object) => ({
  kind: "list",
  id: "open",
  label: "Open tasks",
  query: LIST,
  rowToneField: "tone",
  showTotal: true,
  footerLink: { screen: "demo:screen:all", label: "Show all" },
  columns: [{ field: "title", hint: { detailField: "due", plainSentence: true } }],
  narrow,
});
const listPanel = (narrow: object) => asPanel(listBase(narrow));
const listWith = (overrides: object) => asPanel({ ...listBase({}), ...overrides });
const bareList = (columns: readonly object[], extra: object = {}) =>
  asPanel({ kind: "list", id: "open", label: "Open tasks", query: LIST, columns, ...extra });

const textPanel = (id: string, text: string, extra: object = {}) =>
  asPanel({ kind: "text", id, blocks: [{ kind: "paragraph", text }], ...extra });

const STAT_A = { kind: "stat", id: "a", label: "A", query: "demo:query:a", valueField: "total" };
const statGroup = (id: string, label: string, extra: object) =>
  asPanel({ kind: "stat-group", id, label, stats: [STAT_A], ...extra });
const total = (value: number) => ({ "demo:query:a": { total: value } });

const cards = () => screen.queryAllByTestId("dashboard-list-card");
const expectCards = (count: number) => waitFor(() => expect(cards()).toHaveLength(count));
const openLinks = () => screen.queryAllByRole("link", { name: "Open" });
const panelText = () => screen.getByTestId("dashboard-panel-open").textContent;
const expectPanelText = (text: string | RegExp) => waitFor(() => expect(panelText()).toMatch(text));
const reasonToggle = () => document.body.querySelector("[data-hint-reason-toggle]");
const statusDot = () => document.body.querySelector("[data-status-dot]");

describe("dashboard panels on a phone", () => {
  test("hideOnNarrow drops the panel below sm only", async () => {
    desktop(textPanel("tips", "Tip", { hideOnNarrow: true }));
    await screen.findByTestId("dashboard-panel-tips");
  });

  test.each([true, "web"])("hideOnNarrow %p leaves nothing on a phone", async (hideOnNarrow) => {
    setViewportWidth(PHONE);
    const hidden = textPanel("tips", "Tip", { hideOnNarrow });
    renderDashboard(dashboardOf(hidden, textPanel("kept", "Kept")), {});
    await screen.findByTestId("dashboard-panel-kept");
    expect(screen.queryByTestId("dashboard-panel-tips")).toBeNull();
  });

  test("narrow cards show the first rows with a count in subtitle and footer", async () => {
    phone(listPanel({ layout: "cards", limit: 3 }), LIST_ANSWER);
    await expectCards(3);
    screen.getByText("3 of 11");
    screen.getByText(/8 more/);
    screen.getByText("Due 0");
  });

  test("a card without a tone next to toned cards keeps the grey stripe and inset", async () => {
    const rows = [{ ...ROWS[0], tone: undefined }, ROWS[1]];
    phone(listPanel({ layout: "cards", limit: 2 }), { [LIST]: { rows, total: 2 } });
    await expectCards(2);
    const [neutral, toned] = cards();
    expect(neutral?.className).toContain("before:bg-border-strong");
    expect(neutral?.className).toContain("pl-5");
    expect(toned?.className).toContain("pl-5");
  });

  test("narrow without a layout defaults to cards", async () => {
    phone(listPanel({ limit: 2 }), LIST_ANSWER);
    await expectCards(2);
  });

  test("the same list stays a table on a wide screen", async () => {
    desktop(listPanel({ layout: "cards", limit: 3 }), LIST_ANSWER);
    await screen.findByText("Task 4");
    expect(cards()).toHaveLength(0);
  });

  test("the line layout collapses the list to one link with the remaining count", async () => {
    phone(listPanel({ layout: "line" }), LIST_ANSWER);
    await expectPanelText("10 more");
    expect(panelText()).toContain("Open tasks");
    expect(panelText()).toContain("Task 0");
  });

  test("narrowBlocks from the query replace the blocks below sm", async () => {
    const brief = textPanel("brief", "static", { query: "demo:query:brief" });
    phone(brief, {
      "demo:query:brief": {
        blocks: [{ kind: "paragraph", text: "Long briefing" }],
        narrowBlocks: [{ kind: "paragraph", text: "Short briefing" }],
      },
    });
    await screen.findByText("Short briefing");
    expect(screen.queryByText("Long briefing")).toBeNull();
  });

  test("static narrowBlocks replace the static blocks below sm", async () => {
    const narrowBlocks = [{ kind: "paragraph", text: "Short help" }];
    phone(textPanel("help", "Long help", { narrowBlocks }));
    await screen.findByText("Short help");
    expect(screen.queryByText("Long help")).toBeNull();
  });
});

describe("dashboard list texts and row link", () => {
  const countTexts = listWith({
    showTotal: { text: "demo.total", narrowText: "demo.total-short" },
    footerLink: {
      screen: "demo:screen:all",
      label: "Show all",
      moreText: "demo.more",
      narrowMoreText: "demo.more-short",
    },
    narrow: { layout: "cards", limit: 3 },
  });

  test.each([
    ["wide screen", DESKTOP, "5 urgent of 11", /plus 6 further/],
    ["phone", PHONE, "3/11", /\+8/],
  ])("showTotal and moreText texts on a %s", async (_screen, width, shownTotal, more) => {
    showAt(width, countTexts, LIST_ANSWER);
    await screen.findByText(shownTotal);
    screen.getByText(more);
  });

  test("the label-less 'k more' text under phone cards is primary, not muted", async () => {
    const footerLink = { screen: "demo:screen:all", moreText: "demo.more" };
    phone(listWith({ footerLink, narrow: { layout: "cards", limit: 3 } }), LIST_ANSWER);
    const more = await screen.findByTestId("dashboard-list-more");
    expect(more.className).not.toContain("text-muted-foreground");
    expect(screen.getByTestId("dashboard-list-more-bar").className).toContain("text-primary");
  });

  const dueDate = { field: "due", renderer: { format: "date", dateStyle: "medium" } };
  const lineList = (field: string, ...columns: object[]) =>
    listWith({ columns: [{ field: "title" }, ...columns], narrow: { layout: "line", field } });
  const datedRows = rowsAnswer(
    { ...TASK, due: "2026-11-16" },
    { id: "t1", title: "Task 1", due: null },
  );

  test("narrow.field picks the column behind the label in the line layout", async () => {
    phone(lineList("due", { field: "due" }), LIST_ANSWER);
    await expectPanelText("Due 0");
    expect(panelText()).not.toContain("Task 0");
  });

  test("a date FormatSpec column shows the formatted date, an empty one a placeholder", async () => {
    desktop(listWith({ columns: [{ field: "title" }, dueDate] }), datedRows);
    await screen.findByText("Nov 16, 2026");
    expect(screen.queryByText("2026-11-16")).toBeNull();
    expect(screen.getAllByText(EMPTY_VALUE_PLACEHOLDER)).toHaveLength(1);
  });

  test("narrow.field on a column with a date FormatSpec shows the formatted date", async () => {
    phone(lineList("due", dueDate), rowsAnswer({ ...TASK, due: "2026-11-16" }));
    await expectPanelText("Nov 16, 2026");
    expect(panelText()).not.toContain("2026-11-16");
  });

  test.each([
    ["an empty date leaves no dangling separator", "due", dueDate, null, "·"],
    ["a non-text value draws no [object Object]", "nested", { field: "nested" }, {}, "object"],
  ])("narrow.field: %s", async (_case, field, column, value, forbidden) => {
    phone(lineList(field, column), rowsAnswer({ ...TASK, [field]: value }));
    await expectPanelText("Open tasks");
    expect(panelText()).not.toContain(forbidden);
  });

  test("narrow.field on a timestamp FormatSpec shows its emptyLabel when empty", async () => {
    const due = { field: "due", renderer: { format: "timestamp", emptyLabel: "Never" } };
    phone(lineList("due", due), rowsAnswer({ ...TASK, due: null }));
    await expectPanelText("Never");
  });

  test("phone cards format a FormatSpec column, emptyPlaceholder false stays empty", async () => {
    const columns = [{ field: "title" }, { ...dueDate, emptyPlaceholder: false }];
    phone(listWith({ columns, narrow: { layout: "cards" } }), datedRows);
    await screen.findByText("Nov 16, 2026");
    expect(screen.queryByText("2026-11-16")).toBeNull();
    expect(screen.queryByText(EMPTY_VALUE_PLACEHOLDER)).toBeNull();
  });

  test("narrow.field on a number or datetime value is formatted like the cells", async () => {
    const columns = [{ field: "amount" }, { field: "due", display: "datetime" }];
    const answer = rowsAnswer({ ...TASK, amount: 1234.5, due: "2026-11-03T10:00:00Z" });
    phone(lineList("amount", ...columns), answer);
    await expectPanelText("1,234.5");
    cleanup();
    phone(lineList("due", ...columns), answer);
    await expectPanelText(/2026/);
    expect(panelText()).not.toContain("T10:00");
  });

  test("narrow.field on a bar column shows a percent and translates an i18n key value", async () => {
    const columns = [{ field: "share", display: "bar" }, { field: "reason" }];
    const answer = rowsAnswer({ ...TASK, share: 0.42, reason: "kumiko.list.empty.title" });
    phone(lineList("share", ...columns), answer);
    await expectPanelText("42%");
    cleanup();
    phone(lineList("reason", ...columns), answer);
    await expectPanelText("No entries yet.");
    expect(panelText()).not.toContain("kumiko.list.empty.title");
  });

  const rowLinkAnswer = rowsAnswer(
    { ...TASK, target: { entityId: "e0" } },
    { id: "t1", title: "Task 1", target: "not-an-object" },
  );
  const rowLinkPanel = (narrow?: object) =>
    listWith({
      columns: [{ field: "title" }],
      rowLink: { screen: "demo:screen:all", paramField: "target" },
      ...(narrow !== undefined && { narrow }),
    });

  test("a row link makes the row clickable and keeps the icon as a real link", async () => {
    desktop(rowLinkPanel(), rowLinkAnswer);
    await screen.findByText("Task 0");
    expect(openLinks()).toHaveLength(2);
    expect(openLinks()[0]?.getAttribute("href")).toContain("e0");
    expect(screen.getByText("Task 0").closest("tr")?.className).toContain("cursor-pointer");
    fireEvent.click(screen.getByText("Task 0"));
    expect(window.location.href).toContain("e0");
  });

  test("a cards phone layout keeps the wide table row link and draws none itself", async () => {
    desktop(rowLinkPanel({ layout: "cards" }), rowLinkAnswer);
    await waitFor(() => expect(openLinks()).toHaveLength(2));
    cleanup();
    phone(rowLinkPanel({ layout: "cards" }), rowLinkAnswer);
    await expectCards(2);
    expect(openLinks()).toHaveLength(0);
  });
});

describe("dashboard board gaps (round 6)", () => {
  test("the panel head puts the title left and the subtitle right", async () => {
    desktop(listWith({ subtitle: "demo.more" }), LIST_ANSWER);
    const title = await screen.findByText("Open tasks");
    const subtitle = document.querySelector("[data-slot=panel-subtitle]");
    expect(subtitle?.parentElement?.className).toContain("ml-auto");
    expect(title.closest("header")?.contains(subtitle ?? null)).toBe(true);
  });

  test("a titled stat strip bundles its boxes on the left instead of spreading them", async () => {
    desktop(statGroup("numbers", "Numbers", { layout: "strip" }), total(1));
    const panel = await screen.findByTestId("dashboard-panel-numbers");
    const container = panel.querySelector(".items-stretch");
    if (container === null) throw new Error("stat strip container missing");
    const containerClasses = container.className.split(" ");
    expect(containerClasses).toContain("gap-3");
    for (const spread of ["grow", "flex-1", "justify-between", "sm:grow", "sm:flex-1"]) {
      expect(containerClasses).not.toContain(spread);
      expect(panel.className.split(" ")).not.toContain(spread);
    }
    expect(container.children.length).toBeGreaterThan(0);
    for (const box of Array.from(container.children)) {
      expect(box.className.split(" ")).not.toContain("sm:flex-1");
      expect(box.className.split(" ")).not.toContain("flex-1");
    }
  });

  test("a leading badge column renders inline before the title, in the same cell", async () => {
    const columns = [
      { field: "tone", display: "badge" },
      { field: "title", hint: { detailField: "due", plainSentence: true } },
    ];
    desktop(listWith({ columns }), LIST_ANSWER);
    await waitFor(() => expect(screen.getAllByText("Task 0").length).toBeGreaterThan(0));
    const cell = screen.getByText("Task 0").closest("td");
    expect(cell?.textContent).toContain("warn");
    expect(cell?.textContent).toContain("Due 0");
  });

  test("rowToneMarker dot draws a tone dot instead of the bar", async () => {
    desktop(listWith({ rowToneMarker: "dot" }), LIST_ANSWER);
    await waitFor(() => expect(screen.getAllByTestId("dashboard-list-tone-dot")).toHaveLength(5));
  });

  test("rowLink.screenField takes the target screen and params from the row", async () => {
    const rowLink = { screenField: "targetScreen", paramsField: "target" };
    const linked = { ...TASK, targetScreen: "demo:screen:all", target: { entityId: "e0" } };
    const unlinked = { id: "t1", title: "Task 1", target: { entityId: "e1" } };
    desktop(listWith({ columns: [{ field: "title" }], rowLink }), rowsAnswer(linked, unlinked));
    await screen.findByText("Task 0");
    expect(openLinks()).toHaveLength(1);
    fireEvent.click(screen.getByText("Task 0"));
    expect(window.location.href).toContain("e0");
  });

  test("narrow.titleField replaces the card title below sm", async () => {
    const row = { id: "t0", title: "A very long desktop sentence", short: "Short title" };
    phone(
      listWith({ narrow: { layout: "cards", titleField: "short" } }),
      rowsAnswer({ ...row, due: "Due 0" }),
    );
    await screen.findByText("Short title");
    expect(screen.queryByText("A very long desktop sentence")).toBeNull();
  });

  test("narrowOnly footer link serves the line below sm, not drawn on wide screens", async () => {
    const panel = listWith({
      columns: [{ field: "title" }],
      footerLink: { screen: "demo:screen:all", label: "Show all", narrowOnly: true },
      narrow: { layout: "line", field: "extra", moreText: "demo.more" },
    });
    const answer = rowsAnswer(
      { ...TASK, extra: "Not a column" },
      { id: "t1", title: "Task 1", extra: "x" },
    );
    desktop(panel, answer);
    await screen.findByText("Task 0");
    expect(screen.queryByText("Show all")).toBeNull();
    cleanup();
    phone(panel, answer);
    await expectPanelText("Not a column");
    expect(panelText()).toContain("plus 1 further");
  });
});

describe("stat-group columns", () => {
  test("columns sets the card grid from md up and one column below sm", async () => {
    desktop(statGroup("numbers", "Numbers", { layout: "cards", columns: 3 }), total(1));
    const panel = await screen.findByTestId("dashboard-panel-numbers");
    const grid = panel.querySelector("section");
    expect(grid?.className).toContain("md:grid-cols-3");
    expect(grid?.className).toContain("grid-cols-1");
  });
});

describe("stat-group narrow tone", () => {
  test("narrow.tone tints the titled strip", async () => {
    phone(statGroup("inbox", "Inbox", { layout: "strip", narrow: { tone: "accent" } }), total(2));
    await screen.findByText("Inbox");
    const tinted = () => document.body.querySelector("[data-narrow-tone]");
    await waitFor(() => expect(tinted()?.getAttribute("data-narrow-tone")).toBe("accent"));
  });
});

describe("stat-group narrowLabel with a count", () => {
  const strip = (narrowLabel: string) =>
    statGroup("inbox", "Inbox", {
      layout: "strip",
      stats: [{ ...STAT_A, label: "Answers received", narrowLabel }],
    });
  const cellText = async (label: string) =>
    (await screen.findByText(label))
      .closest("[data-testid='dashboard-panel-a']")
      ?.textContent?.trim();

  test.each([
    [1, "1 answer"],
    [3, "3 answers"],
  ])("a plural narrowLabel states the number once for %d", async (count, text) => {
    phone(strip("demo.answers"), total(count));
    expect(await cellText(text)).toBe(text);
  });

  test("a narrowLabel without a count still gets the number in front", async () => {
    phone(strip("demo.plain"), total(4));
    expect(await cellText("demo.plain")).toBe("4 demo.plain");
  });
});

describe("dashboard list reason box and badge dot", () => {
  const hintColumn = {
    field: "title",
    hint: {
      reasonField: "why",
      reasonOpenField: "whyOpen",
      reasonTitleField: "whyTitle",
      reasonLabel: "Why",
    },
  };
  const reminder = { id: "r1", title: "Remind" };
  const reasonAnswer = rowsAnswer({
    ...reminder,
    why: "Overdue 14 days.",
    whyOpen: true,
    whyTitle: "Rule 10",
  });
  const reason = /Overdue 14 days\./;

  test("the box is open from sm, closes and reopens with the (i), never doubled", async () => {
    desktop(bareList([hintColumn]), reasonAnswer);
    await screen.findByText(reason);
    screen.getByText("Rule 10");
    const toggle = reasonToggle() as HTMLElement;
    fireEvent.click(toggle);
    expect(screen.queryByText(reason)).toBeNull();
    fireEvent.click(toggle);
    expect(screen.getAllByText(reason)).toHaveLength(1);
  });

  test("below sm the box starts closed and the (i) opens it", async () => {
    phone(bareList([hintColumn]), reasonAnswer);
    await waitFor(() => expect(reasonToggle()).not.toBeNull());
    expect(screen.queryByText(reason)).toBeNull();
    fireEvent.click(reasonToggle() as HTMLElement);
    expect(screen.getAllByText(reason)).toHaveLength(1);
  });

  test("badgeDot: false draws the badge without its dot", async () => {
    const badges = (extra: object) =>
      bareList([{ field: "title" }, { field: "state", display: "badge", ...extra }]);
    const answer = rowsAnswer({ ...reminder, state: "7 open" });
    desktop(badges({}), answer);
    await screen.findByText("7 open");
    expect(statusDot()).not.toBeNull();
    cleanup();
    desktop(badges({ badgeDot: false }), answer);
    await screen.findByText("7 open");
    expect(statusDot()).toBeNull();
  });
});

describe("phone card headline tone", () => {
  const panel = (hint: object) =>
    bareList([{ field: "title", hint: { toneField: "tone", ...hint } }], {
      narrow: { layout: "cards" },
    });

  test.each([
    [
      "neutral dims the headline",
      {},
      "neutral",
      ["text-muted-foreground", "font-normal"],
      ["font-semibold"],
    ],
    [
      "a toned value stays semibold in the tone color",
      {},
      "warn",
      ["font-semibold", "text-status-warn"],
      [],
    ],
    [
      "plainSentence with neutral is not dimmed",
      { plainSentence: true },
      "neutral",
      ["font-semibold"],
      ["text-muted-foreground"],
    ],
  ])("%s", async (_case, hint, tone, present, absent) => {
    phone(panel(hint), rowsAnswer({ id: "r1", title: "Remind", tone }));
    const headline = (await screen.findByText("Remind")).className;
    for (const token of present) expect(headline).toContain(token);
    for (const token of absent) expect(headline).not.toContain(token);
  });
});

describe("board look: text panel lead and progress-list head", () => {
  test("a text panel starting with a lead paragraph gets the accent bar and bold", async () => {
    const lead = { kind: "paragraph", emphasis: "lead", text: "**Good morning.** Three tasks." };
    desktop(asPanel({ kind: "text", id: "brief", blocks: [lead] }));
    const panel = await screen.findByTestId("dashboard-panel-brief");
    expect(panel.className).toContain("border-l-primary");
    expect(screen.getByText("Good morning.").tagName).toBe("STRONG");
  });

  test("a text panel without a lead has no accent bar", async () => {
    desktop(textPanel("plain", "Plain"));
    const panel = await screen.findByTestId("dashboard-panel-plain");
    expect(panel.className).not.toContain("border-l-primary");
  });

  test("progress-list subtitleField shows the answer field muted in the head", async () => {
    const quota = {
      kind: "progress-list",
      id: "quota",
      label: "Quota",
      query: "demo:query:quota",
      subtitleField: "period",
    };
    const rows = [{ label: "A", value: "1", fraction: 0.5 }];
    desktop(asPanel(quota), { "demo:query:quota": { period: "November", rows } });
    const period = await screen.findByText("November");
    expect(period.getAttribute("data-slot")).toBe("panel-subtitle");
    expect(period.closest("header")).not.toBeNull();
    expect(period.className).toContain("text-muted-foreground");
  });

  test("the detail line of a warn card is drawn in the warn tone, not as a badge", async () => {
    phone(listPanel({ layout: "cards", limit: 3 }), LIST_ANSWER);
    await expectCards(3);
    const detail = screen.getAllByText("Due 0")[0];
    expect(detail?.tagName).toBe("SMALL");
    expect(detail?.className).toContain("text-status-warn");
    expect(detail?.className).not.toContain("rounded-full");
  });
});

describe("stat labelNarrow and AI badge", () => {
  const statPanel = asPanel({
    ...STAT_A,
    id: "answers",
    label: "Answers received",
    labelNarrow: "demo.answers",
  });

  test.each([
    [1, "1 answer"],
    [2, "2 answers"],
  ])("below sm labelNarrow resolves the plural for %d", async (count, text) => {
    phone(statPanel, total(count));
    await screen.findByText(text);
    expect(screen.queryByText("Answers received")).toBeNull();
  });

  test("from sm the full label stays", async () => {
    desktop(statPanel, total(2));
    await screen.findByText("Answers received");
  });

  test("badgeIcon sparkles draws the soft AI pill with an icon and no dot", async () => {
    const ai = { field: "ai", display: "badge", badgeToneField: "aiTone", badgeIcon: "sparkles" };
    desktop(
      bareList([{ field: "title" }, ai], { label: "Open" }),
      rowsAnswer({ id: "r1", title: "Remind", ai: "AI", aiTone: "muted" }),
    );
    const pill = (await screen.findByText("AI")).closest("span");
    expect(pill?.className).toContain("bg-primary/10");
    expect(pill?.querySelector("svg")).not.toBeNull();
    expect(statusDot()).toBeNull();
  });
});
