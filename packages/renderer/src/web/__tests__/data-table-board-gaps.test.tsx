import { describe, expect, mock, spyOn, test } from "bun:test";
import type { ComponentProps } from "react";
import { LINK_BUTTON_CLASS } from "../primitives/data-table-cell.tsx";
import { defaultPrimitives } from "../primitives/index.tsx";
import { StepBar } from "../widgets/step-bar.tsx";
import * as testUtils from "./test-utils.tsx";

const { fireEvent, render, screen, setViewportWidth, within } = testUtils;
const { DataTable } = defaultPrimitives;
type TableProps = ComponentProps<typeof DataTable>;
type Column = TableProps["columns"][number];
type Values = TableProps["rows"][number]["values"];

testUtils.restoreViewportWidthAfterEach();
const PHONE = 500;
const WIDE = 1280;

const col = (field: string, label: string, extra: Partial<Column> = {}): Column => ({
  field,
  label,
  type: "string",
  sortable: false,
  ...extra,
});
const NAME = col("name", "Name");
const COLUMNS = [
  col("name", "Name", { sortable: true }),
  col("due", "Due", { sortable: true }),
] as const;
const ROWS = [
  { id: "r1", values: { name: "Alpha", due: "2026-01-01" } },
  { id: "r2", values: { name: "Beta", due: "2026-02-01" } },
];
const row = (values: Values) => [{ id: "r1", values }];

const renderTable = (props: Partial<TableProps> = {}) =>
  render(<DataTable columns={COLUMNS} rows={ROWS} {...props} />);

const SORT_OPTIONS = [
  { field: "due", dir: "desc", label: "Urgency" },
  { field: "name", dir: "asc", label: "Customer" },
] as const;
const sortProps = (sort: TableProps["sort"], onSortChange = mock()): Partial<TableProps> => ({
  sort,
  onSortChange,
  sortOptions: SORT_OPTIONS,
});
const sortLabel = () => screen.getByTestId("render-list-sort-options-label").textContent ?? "";

const linkFor = () => ({ href: "/x", onPress: () => {} });
const replyRows = row({ name: "Alpha", act: "Reply" });
const actionColumns = (extra: Partial<Column>) => [
  NAME,
  col("act", "Action", { linkFor, ...extra }),
];
const headLabel = () => within(screen.getByTestId("column-act")).getByText("Action");
const replyCell = () => screen.getByText("Reply").closest("td");

function hasAllClasses(element: Element | null | undefined, classes: string): boolean {
  return (
    element !== null &&
    element !== undefined &&
    classes.split(" ").every((token) => element.classList.contains(token))
  );
}

describe("DataTable sortOptions", () => {
  test("shows the active option and reports the picked one", () => {
    const onSortChange = mock();
    renderTable({ ...sortProps({ field: "due", dir: "desc" }, onSortChange), toolbarSort: true });
    expect(sortLabel()).toContain("Urgency");
    fireEvent.change(screen.getByTestId("render-list-sort-options"), {
      target: { value: "name:asc" },
    });
    expect(onSortChange).toHaveBeenCalledWith({ field: "name", dir: "asc" });
  });

  test("narrow viewport: the cards offer the same labelled options", () => {
    setViewportWidth(PHONE);
    renderTable({ ...sortProps(null), testId: "t" });
    within(screen.getByTestId("t-sort")).getByText("Customer");
  });

  test("without a matching option only the prefix shows, no order the list is not in", () => {
    renderTable({ ...sortProps({ field: "name", dir: "desc" }), toolbarSort: true });
    expect(sortLabel()).not.toContain("Customer");
    expect(sortLabel()).not.toContain(":");
  });
});

describe("DataTable header styles", () => {
  test("headers: 13.5px, no small caps; action column right-aligned, sr-only label", () => {
    renderTable({ columns: actionColumns({ rowActionLink: true }), rows: replyRows });
    const nameHead = screen.getByTestId("column-name");
    expect(nameHead.className).not.toContain("uppercase");
    expect(nameHead.className).toContain("text-[13.5px]");
    expect(screen.getByTestId("column-act").className).toContain("sm:text-right");
    expect(headLabel().className).toContain("sm:sr-only");
    const tableLink = screen.getByText("Reply").closest("a");
    expect(tableLink).not.toBeNull();
    expect(hasAllClasses(tableLink, LINK_BUTTON_CLASS)).toBe(false);
    expect(replyCell()?.className).toContain("sm:text-right");
  });

  test("a display: button column is an action column too", () => {
    renderTable({ columns: actionColumns({ display: "button" }), rows: replyRows });
    expect(headLabel().className).toContain("sm:sr-only");
    expect(replyCell()?.className).toContain("sm:text-right");
  });

  test("on cards the action link is a plain primary link, not an outline button", () => {
    setViewportWidth(PHONE);
    renderTable({
      columns: actionColumns({ rowActionLink: true }),
      rows: replyRows,
      testId: "t",
    });
    const link = screen.getByText("Reply").closest("a");
    expect(link).not.toBeNull();
    expect(hasAllClasses(link, LINK_BUTTON_CLASS)).toBe(false);
    expect(link?.className).toContain("text-primary");
  });
});

const ORDERS = { label: "Orders", value: "8" };

describe("DataTable summaryRow", () => {
  test("renders label value pairs above the totals", () => {
    const overdue = { label: "Overdue", value: "1.200 EUR", tone: "bad" as const };
    renderTable({ summaryRow: { items: [ORDERS, overdue] } });
    const items = screen.getAllByTestId("list-summary-item");
    expect(items.map((item) => item.textContent)).toEqual(["Orders 8", " · Overdue 1.200 EUR"]);
  });

  test("an item without a label shows its value alone", () => {
    renderTable({ summaryRow: { items: [{ value: "7 open" }] } });
    expect(screen.getByTestId("list-summary").textContent).toBe("7 open");
  });

  test("two identical column items render both without a duplicate-key warning", () => {
    const consoleError = spyOn(console, "error").mockImplementation(() => {});
    try {
      const item = { column: "due", value: "0" };
      renderTable({ summaryRow: { items: [item, { ...item }] } });
      expect(screen.getAllByTestId("list-summary-item")).toHaveLength(2);
      const keyWarnings = consoleError.mock.calls.filter((call) =>
        String(call[0]).includes("same key"),
      );
      expect(keyWarnings).toHaveLength(0);
    } finally {
      consoleError.mockRestore();
    }
  });

  test("items with a column sit under it, unknown columns fall back to the first", () => {
    const items = [
      { column: "due", value: "2 overdue" },
      { column: "hidden-column", value: "9 open" },
    ];
    renderTable({ summaryRow: { items } });
    expect(screen.getByTestId("list-summary-due").textContent).toBe("2 overdue");
    expect(screen.getByTestId("list-summary-name").textContent).toBe("9 open");
  });

  test("below sm: no summary row", () => {
    setViewportWidth(PHONE);
    renderTable({ summaryRow: { items: [ORDERS] } });
    expect(screen.queryByTestId("list-summary")).toBeNull();
  });

  test("summary row and totals row share one tfoot", () => {
    renderTable({
      summaryRow: { items: [ORDERS] },
      totals: { measures: [{ field: "due", kind: "count", value: 2 }] },
    });
    expect(document.querySelectorAll("tfoot")).toHaveLength(1);
    const footer = document.querySelector("tfoot");
    expect(footer?.contains(screen.getByTestId("list-summary"))).toBe(true);
    expect(footer?.contains(screen.getByTestId("list-totals"))).toBe(true);
  });
});

describe("DataTable hint column width", () => {
  const hint = { emptyLabel: "-", reasonLabel: "Why" };
  const columns = [COLUMNS[0], col("note", "Note", { hint, width: 320, minWidth: 240 })];

  test("a hint column sizes itself without resizing, other columns do not", () => {
    setViewportWidth(1024);
    renderTable({ columns, rows: row({ name: "Alpha", note: "x" }) });
    const headers = Array.from(document.querySelectorAll("th"));
    const header = (text: string) => headers.find((th) => th.textContent?.includes(text));
    expect(header("Note")?.style.width).toBe("320px");
    expect(header("Note")?.style.minWidth).toBe("240px");
    expect(header("Name")?.style.width).toBe("");
  });
});

const cardButtons = (rowId: string) => screen.getByTestId(`row-${rowId}-card-buttons`);

describe("DataTable card buttons", () => {
  test("display button actions render under the card, the rest stay in the kebab", () => {
    const onTrigger = mock();
    setViewportWidth(PHONE);
    renderTable({
      rowActions: [
        { id: "pay", label: "Pay", display: "button", onTrigger },
        { id: "a", label: "A", onTrigger: mock() },
        { id: "b", label: "B", onTrigger: mock() },
        {
          id: "hidden",
          label: "Hidden",
          display: "button",
          onTrigger: mock(),
          isVisible: (candidate) => candidate.id === "r2",
        },
      ],
      testId: "t",
    });
    const buttons = cardButtons("r1");
    within(buttons).getByText("Pay");
    expect(within(buttons).queryByText("Hidden")).toBeNull();
    fireEvent.click(within(buttons).getByText("Pay"));
    expect(onTrigger).toHaveBeenCalledTimes(1);
    expect(cardButtons("r2").textContent).toContain("Hidden");
  });

  test("a card button does not open the row", () => {
    const onRowClick = mock();
    const onTrigger = mock();
    setViewportWidth(PHONE);
    renderTable({
      onRowClick,
      rowActions: [{ id: "pay", label: "Pay", display: "button", onTrigger }],
      testId: "t",
    });
    fireEvent.click(within(cardButtons("r1")).getByText("Pay"));
    expect(onTrigger).toHaveBeenCalledTimes(1);
    expect(onRowClick).not.toHaveBeenCalled();
  });
});

describe("DataTable row tone on a pinned first column", () => {
  test("the stripe survives the pin's own box-shadow", () => {
    renderTable({
      rowTone: () => "warn",
      view: {
        density: "comfortable",
        viewIsDefault: true,
        onViewReset: () => {},
        pins: { name: "left" },
        onPinsChange: () => {},
      },
    });
    const cell = screen.getByTestId("cell-r1-name");
    expect(cell.style.boxShadow).toContain("var(--row-stripe");
    expect(cell.parentElement?.className).toContain("[--row-stripe:var(--color-status-warn)]");
  });
});

describe("StepBar stacked", () => {
  test("lists every step with its subtitle", () => {
    render(
      <StepBar
        steps={["Placed", "Paid"]}
        currentIndex={1}
        compactLabel="Paid"
        orientation="stacked"
        subtitles={["21 Aug", undefined]}
        testId="stages"
      />,
    );
    const list = screen.getByTestId("stages");
    expect(list.tagName).toBe("OL");
    expect(list.querySelectorAll("li")).toHaveLength(2);
    within(list).getByText("21 Aug");
  });
});

describe("DataTable showOnNarrowOnly and plainSentence", () => {
  const columns = [...COLUMNS, col("rent", "Rent", { showOnNarrowOnly: true })];
  const rentRows = row({ name: "Alpha", due: "x", rent: "890 EUR cold" });

  test.each([
    ["is left out of the table", WIDE, false],
    ["shows on the cards", PHONE, true],
  ])("the narrow-only column %s", (_case, width, shown) => {
    setViewportWidth(width);
    renderTable({ columns, rows: rentRows, testId: "t" });
    expect(screen.queryByText("890 EUR cold") !== null).toBe(shown);
  });

  const reasonHint = (plainSentence: boolean): Column[] => [
    col("next", "Next", {
      type: "text",
      hint: {
        emptyLabel: "Nothing open",
        reasonLabel: "Why?",
        reasonField: "why",
        toneField: "tone",
        ...(plainSentence && { plainSentence: true }),
      },
    }),
  ];
  const hintRows = row({ next: "Ship it", why: "Paid", tone: "bad" });

  test.each([
    ["takes the tone color", false, true],
    ["keeps the normal text color with plainSentence", true, false],
  ])("the sentence %s", (_case, plainSentence, toned) => {
    renderTable({ columns: reasonHint(plainSentence), rows: hintRows });
    expect(screen.getByText("Ship it").className.includes("text-status-bad")).toBe(toned);
  });

  test("cards drop the reason and its toggle", () => {
    setViewportWidth(PHONE);
    renderTable({ columns: reasonHint(false), rows: hintRows, testId: "cards" });
    screen.getByText("Ship it");
    expect(screen.queryByRole("button", { name: "Why?" })).toBeNull();
    expect(screen.queryByText("Paid")).toBeNull();
  });
});

const reasonColumns = (reasonTitleField?: string): Column[] => [
  COLUMNS[0],
  col("note", "Note", {
    hint: {
      emptyLabel: "-",
      reasonLabel: "Why",
      reasonField: "why",
      reasonOpenField: "whyOpen",
      ...(reasonTitleField && { reasonTitleField }),
    },
  }),
];
const openReason = { name: "Alpha", note: "Send", why: "14 days overdue.", whyOpen: true };
const openBoxes = () => screen.queryAllByText(/14 days overdue\./);

describe("DataTable hint reason box", () => {
  test("opens the reason box with its title on rows flagged open", () => {
    const closed = { name: "Beta", note: "Call", why: "Asked twice.", whyOpen: false };
    const rows = [
      { id: "r1", values: { ...openReason, whyTitle: "Rule 10" } },
      { id: "r2", values: { ...closed, whyTitle: "" } },
    ];
    renderTable({ columns: reasonColumns("whyTitle"), rows });
    expect(openBoxes()).toHaveLength(1);
    screen.getByText("Rule 10");
    expect(screen.queryByText(/Asked twice\./)).toBeNull();
  });

  test("the (i) closes the open box and reopens it, never doubling it", () => {
    renderTable({ columns: reasonColumns(), rows: row(openReason) });
    expect(openBoxes()).toHaveLength(1);
    const toggle = document.body.querySelector("[data-hint-reason-toggle]") as HTMLElement;
    fireEvent.click(toggle);
    expect(openBoxes()).toHaveLength(0);
    fireEvent.click(toggle);
    expect(openBoxes()).toHaveLength(1);
  });
});

describe("DataTable badgeDot", () => {
  const rows = row({ name: "Alpha", state: "open" });
  const columns = (extra: Partial<Column>) => [
    COLUMNS[0],
    col("state", "State", { display: "badge", ...extra }),
  ];
  const dot = () => document.body.querySelector("[data-status-dot]");

  test("the dot is drawn by default and left out with badgeDot: false", () => {
    const { unmount } = renderTable({ columns: columns({}), rows });
    expect(dot()).not.toBeNull();
    unmount();
    renderTable({ columns: columns({ badgeDot: false }), rows });
    expect(dot()).toBeNull();
  });
});

describe("DataTable toolbarSort", () => {
  const sort = sortProps({ field: "due", dir: "desc" });
  const props: Partial<TableProps> = { ...sort, toolbarSort: true, testId: "dt" };

  test("from sm the toolbar shows a bordered sort select", () => {
    setViewportWidth(WIDE);
    renderTable(props);
    const label = screen.getByTestId("dt-sort-options-label");
    expect(label.parentElement?.classList.contains("border")).toBe(true);
  });

  test("between sm and md exactly one sort select is shown", () => {
    setViewportWidth(700);
    renderTable(props);
    expect(document.body.querySelectorAll("select[aria-label]")).toHaveLength(1);
  });
});

describe("DataTable rowActionMode menu", () => {
  const menu: Partial<TableProps> = {
    rowActionMode: "menu",
    rowActions: [
      { id: "open", label: "Open", display: "button", onTrigger: mock() },
      { id: "archive", label: "Archive", onTrigger: mock() },
    ],
  };
  const kebab = () => screen.queryByTestId("row-r1-actions-menu");

  test("the table puts every action in the kebab", () => {
    setViewportWidth(WIDE);
    renderTable(menu);
    expect(kebab()).not.toBeNull();
    expect(screen.queryByTestId("row-r1-action-open")).toBeNull();
  });

  test.each([
    ["with a row target draws no kebab", mock(), false],
    ["without a row target keeps its kebab", undefined, true],
  ])("a phone card %s", (_case, onRowClick, hasKebab) => {
    setViewportWidth(PHONE);
    renderTable({ ...menu, ...(onRowClick && { onRowClick }) });
    expect(kebab() !== null).toBe(hasKebab);
  });
});

describe("DataTable multiline and cardAbove columns", () => {
  const columns = [
    NAME,
    col("channel", "Channel", { cardAbove: true }),
    col("text", "Text", { multiline: true }),
  ];
  const rows = row({ name: "Alpha", channel: "Mail", text: "one\ntwo" });
  const multilineCell = () =>
    screen.getByText((_c, el) => el?.textContent === "one\ntwo" && el.tagName === "TD");

  test("a multiline cell keeps the line break", () => {
    setViewportWidth(WIDE);
    renderTable({ columns, rows, testId: "wide" });
    expect(multilineCell().className).toContain("whitespace-pre-line");
  });

  test("a multiline cell wraps long text instead of truncating, a plain one truncates", () => {
    setViewportWidth(WIDE);
    renderTable({ columns, rows, testId: "wide" });
    expect(multilineCell().className).not.toContain("truncate");
    expect(multilineCell().className).toContain("break-words");
    expect(screen.getByText("Alpha").closest("td")?.className).toContain("truncate");
  });

  test("on the phone card the cardAbove column stands above the title", () => {
    setViewportWidth(PHONE);
    renderTable({ columns, rows, testId: "phone" });
    const above = screen.getByTestId("card-above-r1");
    expect(above.textContent).toContain("Mail");
    const title = screen.getByText("Alpha");
    expect(above.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByTestId("card-meta-r1").textContent).not.toContain("Mail");
  });

  test("an emphasis column above the title stays bold foreground on the phone card", () => {
    setViewportWidth(PHONE);
    renderTable({
      columns: [
        NAME,
        col("todo", "To do", { emphasis: true }),
        col("channel", "Channel", { emphasis: true, cardAbove: true }),
      ],
      rows: row({ name: "Alpha", todo: "Reply", channel: "Mail" }),
      testId: "phone",
    });
    const channel = within(screen.getByTestId("card-above-r1")).getByTestId("cell-r1-channel");
    expect(channel.className).toContain("font-semibold");
    expect(channel.className).toContain("text-foreground");
  });
});

describe("DataTable cardLabel columns", () => {
  const OLD_IBAN = "DE02120300000000202051";
  const labelled = (field: string, label: string, extra: Partial<Column> = {}) =>
    col(field, label, { cardLabel: true, ...extra });
  const columns = [NAME, labelled("current", "Current value"), labelled("next", "New value")];
  const values = { name: "Owner", current: OLD_IBAN, next: "DE89" };
  const renderCard = (extraColumns: Column[] = [], extraValues: Values = {}) => {
    setViewportWidth(PHONE);
    const rows = row({ ...values, ...extraValues });
    renderTable({ columns: [...columns, ...extraColumns], rows, testId: "phone" });
    return within(screen.getByTestId("card-meta-r1"));
  };

  test("on the phone card each labelled column has its own line starting with the label", () => {
    const meta = renderCard();
    const current = meta.getByTestId("cell-r1-current");
    const next = meta.getByTestId("cell-r1-next");
    expect(current.textContent).toBe(`Current value: ${OLD_IBAN}`);
    expect(next.textContent).toBe("New value: DE89");
    expect(current.parentElement).not.toBe(next.parentElement);
    // The value moves below its label as one piece before it breaks inside.
    expect(within(current).getByText(OLD_IBAN).className).toContain("inline-block");
  });

  test("a labelled amount puts its name left and the figure right, like the totals card", () => {
    const meta = renderCard([labelled("paid", "Paid", { type: "money" })], {
      paid: { amount: 25496, currency: "EUR" },
    });
    const paid = meta.getByTestId("cell-r1-paid");
    expect(paid.className).toContain("justify-between");
    expect(paid.firstElementChild?.textContent).toBe("Paid");
    expect(paid.textContent).not.toContain("Paid:");
    // A text value keeps the inline "Label: value" form.
    expect(screen.getByTestId("cell-r1-next").className).not.toContain("justify-between");
  });

  test("a labelled amount that shares its line (narrowInline) stays inline", () => {
    const debits = labelled("count", "Debits", { type: "number", narrowInline: true });
    const count = renderCard([debits], { count: 3 }).getByTestId("cell-r1-count");
    expect(count.className).not.toContain("justify-between");
    expect(count.textContent).toBe("Debits: 3");
  });

  test("a labelled date keeps date and time together when the card line runs out of room", () => {
    const by = labelled("by", "Requested by", { narrowInline: true });
    const at = labelled("at", "Requested at", {
      narrowInline: true,
      renderer: { format: "timestamp" },
    });
    const meta = renderCard([by, at], { by: "Lukas", at: "2026-11-18T12:46:00Z" });
    const valueSpan = (field: string): Element | null =>
      meta.getByTestId(`cell-r1-${field}`).querySelector("span.inline-block");
    expect(valueSpan("at")?.className).toContain("whitespace-nowrap");
    expect(valueSpan("by")?.className).not.toContain("whitespace-nowrap");
  });

  test("the wide table keeps the label in the header only", () => {
    setViewportWidth(WIDE);
    renderTable({ columns, rows: row(values), testId: "wide" });
    expect(screen.getByText(OLD_IBAN).closest("td")?.textContent).toBe(OLD_IBAN);
  });
});
