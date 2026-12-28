// Phone forms of dashboard panels: hidden panels, limited list cards, one-line list, short text.
import { describe, expect, test } from "bun:test";
import type { DashboardPanelDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { PII_ERASED_SENTINEL } from "@cosmicdrift/kumiko-types/kms-adapter-types";
import { EMPTY_VALUE_PLACEHOLDER } from "../../headless/index.ts";
import {
  type DashboardSetup,
  findPanel,
  list,
  noPanel,
  type PanelOf,
  PHONE,
  panel,
  resetBrowserAfterEach,
  showDashboard,
  text,
} from "./_dashboard-stage.tsx";
import { type Answer, fireEvent, screen, waitFor } from "./test-utils.tsx";

resetBrowserAfterEach();

type ListOptions = Partial<PanelOf<"list">>;
const DESKTOP = 1280;
const texts = {
  "demo.total": "{shown} urgent of {total}",
  "demo.total-short": "{shown}/{total}",
  "demo.more": "plus {count} further",
  "demo.more-short": "+{count}",
};

const showAt = (
  width: number,
  definition: DashboardPanelDefinition | readonly DashboardPanelDefinition[],
  answers?: Readonly<Record<string, Answer>>,
  setup?: DashboardSetup,
) => showDashboard(definition, answers, { width, texts, locale: "en-US", ...setup });

const ROWS = Array.from({ length: 5 }, (_unused, i) => ({
  id: `t${i}`,
  title: `Task ${i}`,
  due: `Due ${i}`,
  tone: "warn",
}));
const FIVE_OF_ELEVEN = { open: { rows: ROWS, total: 11 } };
const tasks = (extra: ListOptions = {}) =>
  list("open", [{ field: "title", hint: { detailField: "due", plainSentence: true } }], {
    rowToneField: "tone",
    showTotal: true,
    footerLink: { screen: "demo:screen:all", label: "Show all" },
    ...extra,
  });

const cards = () => screen.queryAllByTestId("dashboard-list-card");
const expectCards = (count: number) => waitFor(() => expect(cards()).toHaveLength(count));
const panelText = () => panel("open").textContent;
const expectPanelText = (shown: string | RegExp) =>
  waitFor(() => expect(panelText()).toMatch(shown));

describe("panels on a phone", () => {
  test.each([
    [DESKTOP, true as const, false],
    [PHONE, true as const, true],
    [PHONE, "web" as const, true],
  ])("at width %d hideOnNarrow %p drops the panel: %p", async (width, hideOnNarrow, hidden) => {
    showAt(width, [text("tips", "Tip", { hideOnNarrow }), text("kept", "Kept")]);
    await findPanel("kept");
    expect(noPanel("tips")).toBe(hidden);
  });

  const short = [{ kind: "paragraph" as const, text: "Short" }];
  const long = [{ kind: "paragraph" as const, text: "Long" }];

  test.each<[string, PanelOf<"text">, object]>([
    ["query", text("help", "static", { query: "demo:query:help" }), { narrowBlocks: short }],
    ["panel", text("help", long, { narrowBlocks: short }), {}],
  ])("narrowBlocks of the %s replace the blocks", async (_source, help, answer) => {
    showAt(PHONE, help, { help: { blocks: long, ...answer } });
    await screen.findByText("Short");
    expect(screen.queryByText("Long")).toBeNull();
  });
});

describe("narrow cards", () => {
  test("show the first rows with a count in subtitle and footer", async () => {
    showAt(PHONE, tasks({ narrow: { layout: "cards", limit: 3 } }), FIVE_OF_ELEVEN);
    await expectCards(3);
    screen.getByText("3 of 11");
    screen.getByText(/8 more/);
    const detail = screen.getByText("Due 0");
    // The warn tone colors the detail line, it is no badge.
    expect(detail.tagName).toBe("SMALL");
    expect(detail.className).toContain("text-status-warn");
    expect(detail.className).not.toContain("rounded-full");
  });

  test("a card without a tone next to toned ones keeps the grey stripe and inset", async () => {
    const rows = [{ ...ROWS[0], tone: undefined }, ROWS[1]];
    showAt(PHONE, tasks({ narrow: { layout: "cards" } }), { open: { rows, total: 2 } });
    await expectCards(2);
    const [neutral, toned] = cards();
    expect(neutral?.className).toContain("before:bg-border-strong");
    expect(neutral?.className).toContain("pl-5");
    expect(toned?.className).toContain("pl-5");
  });

  test("are the default layout of narrow", async () => {
    showAt(PHONE, tasks({ narrow: { limit: 2 } }), FIVE_OF_ELEVEN);
    await expectCards(2);
  });

  test("leave the list a table on a wide screen", async () => {
    showAt(DESKTOP, tasks({ narrow: { layout: "cards", limit: 3 } }), FIVE_OF_ELEVEN);
    await screen.findByText("Task 4");
    expect(cards()).toHaveLength(0);
  });

  test("format a FormatSpec column, emptyPlaceholder false stays empty", async () => {
    const renderer = { format: "date", dateStyle: "medium" } as const;
    const due = { field: "due", renderer, emptyPlaceholder: false } as const;
    const rows = [
      { title: "Task 0", due: "2026-11-16" },
      { title: "Task 1", due: null },
    ];
    showAt(PHONE, list("open", ["title", due], { narrow: { layout: "cards" } }), {
      open: { rows },
    });
    await screen.findByText("Nov 16, 2026");
    expect(screen.queryByText("2026-11-16")).toBeNull();
    expect(screen.queryByText(EMPTY_VALUE_PLACEHOLDER)).toBeNull();
  });

  test("titleField replaces the card title", async () => {
    const rows = [{ title: "A very long desktop sentence", short: "Short title", due: "Due 0" }];
    showAt(PHONE, tasks({ narrow: { layout: "cards", titleField: "short" } }), { open: { rows } });
    await screen.findByText("Short title");
    expect(screen.queryByText("A very long desktop sentence")).toBeNull();
  });

  test("draw no row link, the wide table keeps it", async () => {
    const target = { entityId: "e0" };
    const rows = [
      { ...ROWS[0], target },
      { ...ROWS[1], target: "not-an-object" },
    ];
    const linked = list("open", ["title"], {
      rowLink: { screen: "demo:screen:all", paramField: "target" },
      narrow: { layout: "cards" },
    });
    const openLinks = () => screen.queryAllByRole("link", { name: "Open" });
    const wide = showAt(DESKTOP, linked, { open: { rows } });
    await waitFor(() => expect(openLinks()).toHaveLength(2));
    wide.unmount();
    showAt(PHONE, linked, { open: { rows } });
    await expectCards(2);
    expect(openLinks()).toHaveLength(0);
  });

  test.each<[string, object, string, string[], string[]]>([
    ["neutral dims it", {}, "neutral", ["text-muted-foreground", "font-normal"], ["font-semibold"]],
    ["a tone colors it", {}, "warn", ["font-semibold", "text-status-warn"], []],
    [
      "a neutral plainSentence is not dimmed",
      { plainSentence: true },
      "neutral",
      ["font-semibold"],
      ["text-muted-foreground"],
    ],
  ])("headline: %s", async (_name, hint, tone, present, absent) => {
    const columns = [{ field: "title", hint: { toneField: "tone", ...hint } }];
    const rows = [{ title: "Remind", tone }];
    showAt(PHONE, list("open", columns, { narrow: { layout: "cards" } }), { open: { rows } });
    const headline = (await screen.findByText("Remind")).className;
    for (const token of present) expect(headline).toContain(token);
    for (const token of absent) expect(headline).not.toContain(token);
  });

  test("a reason open from the start is closed, the (i) opens it", async () => {
    const hint = { reasonField: "why", reasonOpenField: "whyOpen", reasonLabel: "Why" };
    const rows = [{ title: "Remind", why: "Overdue 14 days.", whyOpen: true }];
    showAt(PHONE, list("open", [{ field: "title", hint }]), { open: { rows } });
    await screen.findByText("Remind");
    const toggle = document.body.querySelector("[data-hint-reason-toggle]") as HTMLElement;
    expect(screen.queryByText(/Overdue 14 days\./)).toBeNull();
    fireEvent.click(toggle);
    expect(screen.getAllByText(/Overdue 14 days\./)).toHaveLength(1);
  });
});

describe("count texts", () => {
  const cardsOfThree = { layout: "cards", limit: 3 } as const;

  test.each([
    ["wide screen", DESKTOP, "5 urgent of 11", /plus 6 further/],
    ["phone", PHONE, "3/11", /\+8/],
  ])("showTotal and moreText on a %s", async (_screen, width, shownTotal, more) => {
    const counted = tasks({
      showTotal: { text: "demo.total", narrowText: "demo.total-short" },
      footerLink: {
        screen: "demo:screen:all",
        label: "Show all",
        moreText: "demo.more",
        narrowMoreText: "demo.more-short",
      },
      narrow: cardsOfThree,
    });
    showAt(width, counted, FIVE_OF_ELEVEN);
    await screen.findByText(shownTotal);
    screen.getByText(more);
  });

  test("without a link label the rest count under the cards is primary, not muted", async () => {
    const footerLink = { screen: "demo:screen:all", moreText: "demo.more" };
    showAt(PHONE, tasks({ footerLink, narrow: cardsOfThree }), FIVE_OF_ELEVEN);
    const more = await screen.findByTestId("dashboard-list-more");
    expect(more.className).not.toContain("text-muted-foreground");
    expect(screen.getByTestId("dashboard-list-more-bar").className).toContain("text-primary");
  });
});

describe("narrow line", () => {
  test("collapses the list to one link with the remaining count", async () => {
    showAt(PHONE, tasks({ narrow: { layout: "line" } }), FIVE_OF_ELEVEN);
    await expectPanelText("10 more");
    expect(panelText()).toContain("demo:open");
    expect(panelText()).toContain("Task 0");
  });

  const date = { format: "date", dateStyle: "medium" } as const;
  const stamp = { format: "timestamp", emptyLabel: "Never" } as const;
  const i18nKey = "kumiko.list.empty.title";

  test.each<[string, object, unknown, string | RegExp, string]>([
    ["plain text", {}, "Due 0", "Due 0", "Task 0"],
    ["a date FormatSpec", { renderer: date }, "2026-11-16", "Nov 16, 2026", "2026-11-16"],
    ["an empty date without separator", { renderer: date }, null, /^demo:open/, "·"],
    ["an empty timestamp by its label", { renderer: stamp }, null, "Never", "Task 0"],
    ["an object as nothing", {}, {}, "demo:open", "object"],
    ["a number", {}, 1234.5, "1,234.5", "1234.5"],
    ["a datetime", { display: "datetime" }, "2026-11-03T10:00:00Z", /2026/, "T10:00"],
    ["a bar in percent", { display: "bar" }, 0.42, "42%", "0.42"],
    ["an i18n key", {}, i18nKey, "No entries yet.", i18nKey],
  ])("field shows %s", async (_name, column, value, shown, hidden) => {
    const columns = ["title", { field: "extra", ...column }];
    const narrow = { layout: "line", field: "extra" } as const;
    const rows = [{ title: "Task 0", extra: value }];
    showAt(PHONE, tasks({ columns, narrow }), { open: { rows } });
    // The loading placeholder already carries the panel label; the link only exists with data.
    await screen.findByRole("link");
    await expectPanelText(shown);
    expect(panelText()).not.toContain(hidden);
  });

  test("a narrowOnly footer link serves the line, a wide screen does not draw it", async () => {
    const lined = list("open", ["title"], {
      footerLink: { screen: "demo:screen:all", label: "Show all", narrowOnly: true },
      narrow: { layout: "line", field: "extra", moreText: "demo.more" },
    });
    const rows = [
      { title: "Task 0", extra: "Not a column" },
      { title: "Task 1", extra: "x" },
    ];
    const wide = showAt(DESKTOP, lined, { open: { rows } });
    await screen.findByText("Task 0");
    expect(screen.queryByText("Show all")).toBeNull();
    wide.unmount();
    showAt(PHONE, lined, { open: { rows } });
    await expectPanelText("Not a column");
    expect(panelText()).toContain("plus 1 further");
  });
});

test.each(["cards", "line"] as const)(
  "erased data reads as deleted in the %s layout",
  async (layout) => {
    const row = { id: "t1", title: PII_ERASED_SENTINEL, due: PII_ERASED_SENTINEL, tone: "warn" };
    showAt(PHONE, tasks({ narrow: { layout } }), { open: { rows: [row], total: 1 } });
    await expectPanelText(/deleted/i);
    expect(panelText()).not.toContain(PII_ERASED_SENTINEL);
  },
);
