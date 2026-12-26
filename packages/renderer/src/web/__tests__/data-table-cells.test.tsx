import { describe, expect, spyOn, test } from "bun:test";
import type { ComponentProps } from "react";
import { EMPTY_VALUE_PLACEHOLDER } from "../../headless/index.ts";
import {
  DataTableCell,
  LINK_BUTTON_CLASS,
  LIST_BADGE_TONE,
} from "../primitives/data-table-cell.tsx";
import { classesOf } from "./_primitives-helpers.tsx";
import { byId, type Column, col, mountTable, rowsOf } from "./_table-stage.tsx";
import { fireEvent, render, restoreViewportWidthAfterEach, screen, within } from "./test-utils.tsx";

restoreViewportWidthAfterEach();

type CellProps = ComponentProps<typeof DataTableCell>;

const renderCell = (props: Pick<CellProps, "value"> & Partial<CellProps>) =>
  render(<DataTableCell row={{}} field="state" type="string" {...props} />);

const link = { href: "/order-detail/o1", onPress: () => {} };
const linkFor = () => link;
const buttonClasses = LINK_BUTTON_CLASS.split(" ");

describe("DataTableCell badge", () => {
  test("draws the value as a pill toned by the row's tone field", () => {
    renderCell({
      value: "Failed",
      row: { state: "Failed", stateTone: "negative" },
      display: "badge",
      badgeToneField: "stateTone",
    });
    expect(screen.getByText("Failed").className).toContain("bg-status-bad-surface");
  });

  test.each<[string, Partial<CellProps>]>([
    ["badge without a value", { value: null, display: "badge" }],
    ["badge with a renderer", { value: "", display: "badge", renderer: () => null, link }],
    ["button with a renderer", { value: "", display: "button", renderer: () => null, link }],
  ])("%s: an empty value is the plain placeholder, no pill, no link", (_name, props) => {
    renderCell({ value: null, emptyPlaceholder: EMPTY_VALUE_PLACEHOLDER, ...props });
    expect(screen.getByText(EMPTY_VALUE_PLACEHOLDER).className).not.toContain("bg-status-");
    expect(screen.queryByRole("link")).toBeNull();
  });

  const nameOf = (value: unknown) => (value === "uuid-1" ? "Ada Lovelace" : "?");
  const longDate = { format: "date", locale: "en-US", dateStyle: "long" } as const;

  test.each<[string, Partial<CellProps>, string]>([
    ["open", { type: "select", optionLabels: { open: "Open now" } }, "Open now"],
    ["uuid-1", { renderer: nameOf }, "Ada Lovelace"],
    ["2026-03-04", { renderer: longDate }, "March 4, 2026"],
  ])("%s is drawn as the label or rendered text, not raw", (value, props, text) => {
    const { container } = renderCell({ value, display: "badge", ...props });
    expect(container.textContent).toBe(text);
  });

  test("understands the SelectOptionTone words next to the list tone words", () => {
    expect(LIST_BADGE_TONE).toMatchObject({
      ok: "ok",
      positive: "ok",
      bad: "bad",
      critical: "bad",
      negative: "bad",
      warn: "warn",
      neutral: "muted",
      accent: "muted",
    });
  });

  test("the dot is drawn by default and left out with badgeDot: false", () => {
    const rows = rowsOf({ name: "Alpha", state: "open" });
    const dots = (badgeDot?: false) => {
      const state = col("state", { display: "badge", badgeDot });
      const { container, unmount } = mountTable({ columns: [col("name"), state], rows });
      const count = container.querySelectorAll("[data-status-dot]").length;
      unmount();
      return count;
    };
    expect([dots(), dots(false)]).toEqual([1, 0]);
  });
});

describe("DataTableCell", () => {
  test("button draws a linked value as an outline button, not as a text link", () => {
    renderCell({ value: "Open order", display: "button", link });
    const classes = [...screen.getByRole("link", { name: "Open order" }).classList];
    expect(classes).toEqual(expect.arrayContaining(buttonClasses));
    expect(classes).not.toContain("hover:underline");
  });

  test("button without a link stays plain text", () => {
    renderCell({ value: "Open order", display: "button" });
    expect(screen.queryByRole("link")).toBeNull();
    screen.getByText("Open order");
  });

  test("pillField draws the row's pill label beside the value, toned by pillToneField", () => {
    renderCell({
      value: "Golf",
      row: { state: "Free", stateTone: "positive" },
      pillField: "state",
      pillToneField: "stateTone",
    });
    screen.getByText("Golf");
    expect(screen.getByText("Free").className).toContain("bg-status-ok-surface");
  });

  test("an empty pill field leaves the plain cell", () => {
    const withEmptyPill = renderCell({ value: "Golf", row: { state: "" }, pillField: "state" });
    const plain = renderCell({ value: "Golf" });
    expect(withEmptyPill.container.textContent).toBe("Golf");
    expect(withEmptyPill.container.innerHTML).toBe(plain.container.innerHTML);
  });

  test("format phone is a tel: link with only digits and a leading plus", () => {
    renderCell({ value: "+49 (30) 123-45", renderer: { format: "phone" } });
    const phone = screen.getByRole("link", { name: "+49 (30) 123-45" });
    expect(phone.getAttribute("href")).toBe("tel:+493012345");
  });
});

describe("DataTable column options", () => {
  const textOf = (testId: string) => byId(testId).textContent;

  test("ellipsis keeps one line with the full text as title; emphasis is bold foreground", () => {
    mountTable({
      columns: [col("name"), col("msg", { ellipsis: true }), col("todo", { emphasis: true })],
      rows: rowsOf({ name: "A", msg: "long text", todo: "Reply" }),
    });
    expect(classesOf("cell-r1-msg")).toContain("truncate");
    expect(byId("cell-r1-msg").getAttribute("title")).toBe("long text");
    expect(classesOf("cell-r1-todo")).toContain("font-semibold");
    expect(classesOf("cell-r1-todo")).toContain("text-foreground");
    expect(byId("cell-r1-name").className).not.toContain("font-medium");
    expect(classesOf("cell-r1-name")).toContain("truncate");
  });

  test("multiline keeps line breaks and wraps long text, its neighbour wraps instead of holding the width", () => {
    mountTable({
      columns: [col("name"), col("text", { multiline: true })],
      rows: rowsOf({ name: "Alpha", text: "one\ntwo" }),
    });
    expect(textOf("cell-r1-text")).toBe("one\ntwo");
    expect(classesOf("cell-r1-text")).toContain("whitespace-pre-line");
    expect(classesOf("cell-r1-text")).toContain("break-words");
    expect(classesOf("cell-r1-text")).not.toContain("truncate");
    expect(classesOf("cell-r1-name")).not.toContain("truncate");
    expect(classesOf("cell-r1-name")).toContain("break-words");
  });

  test("dateOnlyAfterDays drops the time of an old timestamp and keeps a recent one", () => {
    mountTable({
      columns: [col("at", { renderer: { format: "timestamp" }, dateOnlyAfterDays: 7 })],
      rows: rowsOf({ at: "2020-03-12T11:00:00Z" }, { at: new Date().toISOString() }),
    });
    expect(textOf("cell-r1-at")).toContain("2020");
    expect(textOf("cell-r1-at")).not.toMatch(/\d:\d\d/);
    expect(textOf("cell-r2-at")).toMatch(/\d:\d\d/);
  });

  test("dateOnlyAfterDays leaves an unparsable or out-of-range value as it is, no throw", () => {
    const rows = rowsOf({ at: "not a date" }, { at: 9e15 });
    mountTable({ columns: [col("at", { dateOnlyAfterDays: 7 })], rows });
    expect(textOf("cell-r1-at")).toBe("not a date");
    expect(textOf("cell-r2-at")).toBe("9000000000000000");
  });

  test("a hint column sizes itself without resizing, other columns do not", () => {
    const hint = { emptyLabel: "-", reasonLabel: "Why" };
    mountTable({ columns: [col("name"), col("note", { hint, width: 320, minWidth: 240 })] }, 1024);
    expect(byId("column-note").style.width).toBe("320px");
    expect(byId("column-note").style.minWidth).toBe("240px");
    expect(byId("column-name").style.width).toBe("");
  });

  test("headers: 13.5px, no small caps", () => {
    mountTable();
    expect(byId("column-name").className).not.toContain("uppercase");
    expect(classesOf("column-name")).toContain("text-[13.5px]");
  });

  test.each<[string, Partial<Column>, boolean]>([
    ["a rowActionLink", { rowActionLink: true }, false],
    ['a display "button"', { display: "button" }, true],
  ])("%s column is an action column: right-aligned, sr-only header", (_name, extra, outlined) => {
    mountTable({
      columns: [col("name"), col("act", { linkFor, ...extra })],
      rows: rowsOf({ name: "Alpha", act: "Reply" }),
    });
    expect(within(byId("column-act")).getByText("Act").className).toContain("sm:sr-only");
    expect(classesOf("column-act")).toContain("sm:text-right");
    expect(classesOf("cell-r1-act")).toContain("sm:text-right");
    const classes = [...screen.getByRole("link", { name: "Reply" }).classList];
    expect(buttonClasses.every((name) => classes.includes(name))).toBe(outlined);
  });
});

describe("DataTable hint column", () => {
  const hintColumns = (hint: Partial<NonNullable<Column["hint"]>>) => [
    col("name"),
    col("next", {
      hint: { emptyLabel: "Nothing open", reasonLabel: "Why?", reasonField: "why", ...hint },
    }),
  ];

  test.each([
    ["takes the tone color", undefined, true],
    ["keeps the normal text color with plainSentence", true, false],
  ] as const)("the sentence %s", (_name, plainSentence, toned) => {
    mountTable({
      columns: hintColumns({ toneField: "tone", plainSentence }),
      rows: rowsOf({ next: "Ship it", why: "Paid", tone: "bad" }),
    });
    expect(screen.getByText("Ship it").className.includes("text-status-bad")).toBe(toned);
  });

  const overdue = { name: "Alpha", next: "Send", why: "14 days overdue.", whyOpen: true };
  const openBoxes = () => screen.queryAllByText(/14 days overdue\./).length;

  test("opens the reason box with its title on rows flagged open", () => {
    mountTable({
      columns: hintColumns({ reasonOpenField: "whyOpen", reasonTitleField: "whyTitle" }),
      rows: rowsOf(
        { ...overdue, whyTitle: "Rule 10" },
        { name: "Beta", next: "Call", why: "Asked twice.", whyOpen: false, whyTitle: "" },
      ),
    });
    expect(openBoxes()).toBe(1);
    screen.getByText("Rule 10");
    expect(screen.queryByText(/Asked twice\./)).toBeNull();
  });

  test("the (i) closes the open box and reopens it, never doubling it", () => {
    const columns = hintColumns({ reasonOpenField: "whyOpen" });
    const { container } = mountTable({ columns, rows: rowsOf(overdue) });
    const toggle = container.querySelector("[data-hint-reason-toggle]") as HTMLElement;
    expect(openBoxes()).toBe(1);
    fireEvent.click(toggle);
    expect(openBoxes()).toBe(0);
    fireEvent.click(toggle);
    expect(openBoxes()).toBe(1);
  });
});

describe("DataTable summaryRow", () => {
  const orders = { label: "Orders", value: "8" };
  const texts = () => screen.getAllByTestId("list-summary-item").map((item) => item.textContent);

  test("draws label value pairs; an item without a label shows its value alone", () => {
    const overdue = { label: "Overdue", value: "1.200 EUR", tone: "bad" as const };
    mountTable({ summaryRow: { items: [orders, overdue, { value: "7 open" }] } });
    expect(texts()).toEqual(["Orders 8", " · Overdue 1.200 EUR", " · 7 open"]);
  });

  test("two identical column items render both without a duplicate-key warning", () => {
    const consoleError = spyOn(console, "error").mockImplementation(() => {});
    const item = { column: "city", value: "0" };
    mountTable({ summaryRow: { items: [item, { ...item }] } });
    const messages = consoleError.mock.calls.map(([message]) => String(message));
    consoleError.mockRestore();
    expect(texts()).toHaveLength(2);
    expect(messages.filter((message) => message.includes("same key"))).toEqual([]);
  });

  test("items with a column sit under it, unknown columns fall back to the first", () => {
    const items = [
      { column: "city", value: "2 overdue" },
      { column: "hidden-column", value: "9 open" },
    ];
    mountTable({ summaryRow: { items } });
    expect(byId("list-summary-city").textContent).toBe("2 overdue");
    expect(byId("list-summary-name").textContent).toBe("9 open");
  });

  test("below sm: no summary row", () => {
    mountTable({ summaryRow: { items: [orders] } }, 500);
    expect(screen.queryByTestId("list-summary")).toBeNull();
  });

  test("summary row and totals row share one tfoot", () => {
    const { container } = mountTable({
      summaryRow: { items: [orders] },
      totals: { measures: [{ field: "city", kind: "count", value: 2 }] },
    });
    const footer = within(container.querySelector("tfoot") as HTMLElement);
    expect(container.querySelectorAll("tfoot")).toHaveLength(1);
    expect(footer.getByTestId("list-summary").textContent).toBe("Orders 8");
    expect(footer.getByTestId("list-totals").textContent).toContain("2");
  });
});
