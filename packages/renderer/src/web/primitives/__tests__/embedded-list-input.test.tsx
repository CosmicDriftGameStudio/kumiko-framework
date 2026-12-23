// embedded-list-input Tests — happy-dom + @testing-library/react. Every
// test interacts with the rendered DOM (click/type/paste) and asserts on
// the outcome; none merely check that the component mounts.

import { describe, expect, mock, spyOn, test } from "bun:test";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { act, useState } from "react";
import type { FieldIssue } from "../../../headless/index.ts";
import type { EmbeddedListColumn, EmbeddedListInputProps } from "../../../index.ts";
import {
  createStaticLocaleResolver,
  kumikoDefaultTranslations,
  LocaleProvider,
} from "../../../index.ts";
import { setViewportWidth } from "../../__tests__/test-utils.tsx";
import { computeScrollAffordance, EmbeddedListInput } from "../embedded-list-input.tsx";

function renderWithLocale(props: Partial<EmbeddedListInputProps>, locale?: string) {
  return render(
    <LocaleProvider
      resolver={createStaticLocaleResolver(locale === undefined ? undefined : { locale })}
      fallbackBundles={[kumikoDefaultTranslations]}
    >
      <EmbeddedListInput {...baseProps(props)} />
    </LocaleProvider>,
  );
}

function column(
  field: string,
  label: string,
  type: EmbeddedListColumn["type"],
  extra: Partial<EmbeddedListColumn> = {},
): EmbeddedListColumn {
  return { field, label, type, required: false, derived: false, ...extra };
}

const COLUMNS: readonly EmbeddedListColumn[] = [
  column("description", "Description", "text", { required: true }),
  column("quantity", "Qty", "number", { required: true }),
  column("amount", "Amount", "money", { derived: true }),
];
const LABELS = {
  addLabel: "Add row",
  actionsLabel: "Actions",
  removeLabel: "Remove row",
  duplicateLabel: "Duplicate row",
  moveUpLabel: "Move up",
  moveDownLabel: "Move down",
  emptyLabel: "No lines yet",
  emptyCtaLabel: "Add first line",
};

function baseProps(overrides: Partial<EmbeddedListInputProps> = {}): EmbeddedListInputProps {
  return {
    id: "lines",
    columns: COLUMNS,
    rows: [],
    onCellChange: () => {},
    onAddRow: () => {},
    onRemoveRow: () => {},
    onDuplicateRow: () => {},
    onMoveRow: () => {},
    testId: "lines",
    ...LABELS,
    ...overrides,
  };
}

// A real onAddRow that appends a row via useState, wired to the same
// pendingFocusCellId batching relies on — a mock onAddRow that
// never actually grows `rows` can't reproduce the auto-focus effect,
// since it targets a cell in a row that doesn't exist yet.
function ControlledFocusHarness({
  columns,
  initialRows,
}: {
  readonly columns: readonly EmbeddedListColumn[];
  readonly initialRows: ReadonlyArray<Record<string, unknown>>;
}) {
  const [rows, setRows] = useState(initialRows);
  return (
    <EmbeddedListInput
      {...baseProps({
        columns,
        rows,
        onAddRow: () => setRows((current) => [...current, {}]),
      })}
    />
  );
}

const ONE_ROW = [{ description: "A", quantity: 1, amount: 100 }];
const TWO_ROWS = [...ONE_ROW, { description: "B", quantity: 2, amount: 200 }];

const desktop = () => within(screen.getByTestId("lines-desktop"));
const totalsText = () => desktop().getByTestId("lines-totals").textContent;
const disabledOf = (testId: string) =>
  (desktop().getByTestId(testId) as HTMLButtonElement).disabled;

function control(cellId: string, selector = "input"): HTMLElement {
  const found = desktop().getByTestId(`lines-cell-${cellId}`).querySelector<HTMLElement>(selector);
  if (found === null) throw new Error(`expected ${selector} inside cell ${cellId}`);
  return found;
}

const pressKey = (element: HTMLElement, key: "Tab" | "Enter") =>
  fireEvent.keyDown(element, { key, code: key });

function onMobile(run: () => void): void {
  const originalWidth = window.innerWidth;
  setViewportWidth(500);
  try {
    run();
  } finally {
    setViewportWidth(originalWidth);
  }
}

describe("EmbeddedListInput — header + rows", () => {
  test("renders one header cell per column and one row per data row, with values", () => {
    renderWithLocale({
      rows: [
        { description: "Widget A", quantity: 2, amount: 1000 },
        { description: "Widget B", quantity: 5, amount: 2500 },
      ],
    });
    desktop().getByText("Description");
    desktop().getByText("Qty");
    desktop().getByText("Amount");

    const row0 = within(desktop().getByTestId("lines-row-0"));
    expect((row0.getByDisplayValue("Widget A") as HTMLInputElement).value).toBe("Widget A");
    expect((row0.getByDisplayValue("2") as HTMLInputElement).value).toBe("2");

    const row1 = within(desktop().getByTestId("lines-row-1"));
    expect((row1.getByDisplayValue("Widget B") as HTMLInputElement).value).toBe("Widget B");
  });
});

describe("EmbeddedListInput — desktop/mobile are mutually exclusive mounts", () => {
  const rows = [{ description: "Widget A", quantity: 2, amount: 1000 }];
  const amountCells = () => document.querySelectorAll('[data-cell-id="lines-0-amount"]').length;

  test("desktop viewport mounts only the table, not the card layout", () => {
    renderWithLocale({ rows });
    screen.getByTestId("lines-desktop");
    expect(screen.queryByTestId("lines-mobile")).toBeNull();
    expect(amountCells()).toBe(1);
  });

  test("mobile viewport mounts only the card layout, not the table", () => {
    onMobile(() => {
      renderWithLocale({ rows });
      screen.getByTestId("lines-mobile");
      expect(screen.queryByTestId("lines-desktop")).toBeNull();
      expect(amountCells()).toBe(1);
    });
  });

  // A useEffect-based isMobile hook would mount the table first and swap it out; effects flush
  // inside render(), so only spying on createElement proves that no <table> was ever built.
  test("mobile viewport at mount never creates the desktop table — no mount-then-discard flicker", () => {
    onMobile(() => {
      const createElementSpy = spyOn(document, "createElement");
      try {
        renderWithLocale({ rows });
        screen.getByTestId("lines-mobile");
        expect(screen.queryByTestId("lines-desktop")).toBeNull();
        expect(createElementSpy.mock.calls.some(([tag]) => tag === "table")).toBe(false);
      } finally {
        createElementSpy.mockRestore();
      }
    });
  });

  test("resizing past the breakpoint after mount swaps the table for the card layout", async () => {
    const originalWidth = window.innerWidth;
    try {
      renderWithLocale({ rows });
      screen.getByTestId("lines-desktop");

      await act(async () => {
        setViewportWidth(500);
        window.dispatchEvent(new Event("resize"));
      });

      expect(screen.queryByTestId("lines-desktop")).toBeNull();
      screen.getByTestId("lines-mobile");
      expect(amountCells()).toBe(1);
    } finally {
      setViewportWidth(originalWidth);
    }
  });
});

describe("EmbeddedListInput — row mutation callbacks", () => {
  const rows = [...TWO_ROWS, { description: "C", quantity: 3, amount: 300 }];

  test("duplicate/remove/move fire with the clicked row's index", () => {
    const onDuplicateRow = mock((_i: number) => {});
    const onRemoveRow = mock((_i: number) => {});
    const onMoveRow = mock((_from: number, _to: number) => {});
    renderWithLocale({ rows, onDuplicateRow, onRemoveRow, onMoveRow });
    const click = (action: string) =>
      fireEvent.click(desktop().getByTestId(`lines-row-1-${action}`));

    click("duplicate");
    expect(onDuplicateRow).toHaveBeenLastCalledWith(1);
    click("move-up");
    expect(onMoveRow).toHaveBeenLastCalledWith(1, 0);
    click("move-down");
    expect(onMoveRow).toHaveBeenLastCalledWith(1, 2);
    click("remove");
    expect(onRemoveRow).toHaveBeenLastCalledWith(1);
  });

  test("onCellChange fires with rowIndex/field/value on edit", () => {
    const onCellChange = mock((_r: number, _f: string, _v: unknown) => {});
    renderWithLocale({ rows, onCellChange });
    const input = within(desktop().getByTestId("lines-row-0")).getByDisplayValue("A");
    fireEvent.change(input, { target: { value: "Updated" } });
    expect(onCellChange).toHaveBeenCalledWith(0, "description", "Updated");
  });
});

describe("EmbeddedListInput — min/max item limits", () => {
  test.each<[string, Partial<EmbeddedListInputProps>, string, boolean]>([
    ["add row is disabled once maxItems is reached", { maxItems: 2 }, "lines-add", true],
    ["add row stays enabled below maxItems", { maxItems: 5 }, "lines-add", false],
    [
      "remove is disabled once row count would drop below minItems",
      { minItems: 2 },
      "lines-row-0-remove",
      true,
    ],
    ["remove stays enabled above minItems", { minItems: 1 }, "lines-row-0-remove", false],
  ])("%s", (_name, limit, testId, disabled) => {
    renderWithLocale({ rows: TWO_ROWS, ...limit });
    expect(disabledOf(testId)).toBe(disabled);
  });
});

describe("EmbeddedListInput — derived cells", () => {
  test("a derived column renders its cell disabled", () => {
    renderWithLocale({ rows: ONE_ROW });
    expect((control("0-amount") as HTMLInputElement).disabled).toBe(true);
  });
});

describe("EmbeddedListInput — issue rendering", () => {
  const issue = (path: string, message: string): FieldIssue => ({
    path,
    code: "custom",
    i18nKey: message,
  });
  const cellIssue = (message: string) => ({
    cellIssues: { "0.description": [issue("lines.0.description", message)] },
  });

  test.each<[string, Partial<EmbeddedListInputProps>, string, string]>([
    [
      "cellIssues render under the matching cell",
      cellIssue("Required"),
      "lines-cell-0-description-errors",
      "Required",
    ],
    [
      "rowIssues render under the matching row",
      { rowIssues: { 0: [issue("lines.0", "Row incomplete")] } },
      "lines-row-0-issues",
      "Row incomplete",
    ],
    [
      "listIssues render at the list level",
      { listIssues: [issue("lines", "Too few lines")] },
      "lines-list-issues",
      "Too few lines",
    ],
  ])("%s", (_name, issues, testId, message) => {
    renderWithLocale({ rows: ONE_ROW, ...issues });
    within(desktop().getByTestId(testId)).getByText(message);
  });

  // A long validation message in a narrow cell must wrap instead of
  // widening the column into horizontal scroll.
  test("cellIssues in the desktop table are width-constrained and wrap", () => {
    const long =
      "This is a deliberately long validation message that must wrap instead of widening the table";
    renderWithLocale({ rows: ONE_ROW, ...cellIssue(long) });
    const container = desktop().getByTestId("lines-cell-0-description-errors");
    expect(container.className).toContain("max-w-[16rem]");
    expect(container.className).toContain("whitespace-normal");
    expect(container.className).toContain("break-words");
  });
});

describe("EmbeddedListInput — empty state", () => {
  test("shows emptyLabel + CTA button, click fires onAddRow", () => {
    const onAddRow = mock(() => {});
    renderWithLocale({ rows: [], onAddRow });
    screen.getByText("No lines yet");
    const cta = screen.getByTestId("lines-empty-add");
    within(cta).getByText("Add first line");
    fireEvent.click(cta);
    expect(onAddRow).toHaveBeenCalledTimes(1);
  });
});

describe("EmbeddedListInput — totals", () => {
  test("renders each total's label and value", () => {
    renderWithLocale({
      rows: [{ description: "A", quantity: 1, amount: 1234 }],
      totals: [{ field: "amount", label: "Grand total", value: 1234 }],
    });
    within(desktop().getByTestId("lines-totals")).getByText("Grand total");
    // Money formats via Intl.NumberFormat (EUR): assert digits, not locale-specific glyphs.
    expect(totalsText()).toContain("12");
    expect(totalsText()).toContain("34");
  });

  test("a plain number total renders as a locale-formatted number", () => {
    renderWithLocale({
      rows: [{ description: "A", quantity: 7, amount: 100 }],
      columns: COLUMNS.slice(0, 2),
      totals: [{ field: "quantity", label: "Total qty", value: 7 }],
    });
    within(desktop().getByTestId("lines-totals")).getByText("7");
  });
});

// The last column ("amount") is derived, so its control is disabled and unreachable via Tab/Enter
// in a real browser: the append-row handler belongs on "quantity", the last EDITABLE column.
describe.each(["Tab", "Enter"] as const)("EmbeddedListInput — %s-to-add-row", (key) => {
  // preventDefault also matters for a wrapping form, which must not see Enter as submit.
  test("on the last editable cell of the last row fires onAddRow and prevents default", () => {
    const onAddRow = mock(() => {});
    renderWithLocale({ rows: ONE_ROW, onAddRow });
    // fireEvent returns false when the event's default was prevented.
    const notPrevented = pressKey(control("0-quantity"), key);
    expect(onAddRow).toHaveBeenCalledTimes(1);
    expect(notPrevented).toBe(false);
  });

  test("does not fire onAddRow once maxItems is reached", () => {
    const onAddRow = mock(() => {});
    renderWithLocale({ rows: ONE_ROW, onAddRow, maxItems: 1 });
    pressKey(control("0-quantity"), key);
    expect(onAddRow).not.toHaveBeenCalled();
  });
});

describe("EmbeddedListInput — keys that must not add a row", () => {
  test("Tab on the derived trailing cell ('amount') does not fire onAddRow — it isn't the last editable column", () => {
    const onAddRow = mock(() => {});
    renderWithLocale({ rows: ONE_ROW, onAddRow });
    pressKey(control("0-amount"), "Tab");
    expect(onAddRow).not.toHaveBeenCalled();
  });

  test("Enter on a select trigger in the last cell does not append a row", () => {
    const columns = [column("status", "Status", "select", { options: ["open"] })];
    const onAddRow = mock(() => {});
    renderWithLocale({ columns, rows: [{ status: "open" }], onAddRow });
    pressKey(control("0-status", "button"), "Enter");
    expect(onAddRow).not.toHaveBeenCalled();
  });
});

describe("EmbeddedListInput — paste", () => {
  function paste(text: string) {
    const onPasteCells = mock(
      (_r: number, _c: number, _grid: readonly (readonly string[])[]) => {},
    );
    renderWithLocale({ rows: ONE_ROW, onPasteCells });
    const clipboardData = { getData: (format: string) => (format === "text" ? text : "") };
    fireEvent.paste(control("0-description"), { clipboardData });
    return onPasteCells;
  }

  test("a two-row, two-column tab-separated paste fires onPasteCells with the parsed grid", () => {
    const onPasteCells = paste("Widget\t5\nGadget\t9");
    expect(onPasteCells).toHaveBeenCalledTimes(1);
    expect(onPasteCells.mock.calls[0]).toEqual([
      0,
      0,
      [
        ["Widget", "5"],
        ["Gadget", "9"],
      ],
    ]);
  });

  test("a single-value paste does not call onPasteCells", () => {
    expect(paste("Solo")).not.toHaveBeenCalled();
  });
});

/** Tabs out of the "desc" cell, which appends a row and moves the focus into it. */
function tabIntoNewRow(columns: readonly EmbeddedListColumn[], row: Record<string, unknown>) {
  render(
    <LocaleProvider
      resolver={createStaticLocaleResolver()}
      fallbackBundles={[kumikoDefaultTranslations]}
    >
      <ControlledFocusHarness columns={columns} initialRows={[row]} />
    </LocaleProvider>,
  );
  pressKey(control(`0-${columns.at(-1)?.field}`), "Tab");
}

describe("EmbeddedListInput — auto-focus into wrapped cell types", () => {
  const desc = column("desc", "Desc", "text");

  test.each<[string, EmbeddedListColumn, unknown]>([
    ["date", column("due", "Due", "date"), ""],
    ["timestamp", column("loggedAt", "Logged at", "timestamp"), ""],
    ["money", column("amount", "Amount", "money"), 0],
  ])("a %s first-column focuses the inner input, not the wrapper div", (_type, first, value) => {
    tabIntoNewRow([first, desc], { [first.field]: value, desc: "x" });
    const cell = desktop().getByTestId(`lines-cell-1-${first.field}`);
    expect(cell.tagName).not.toBe("INPUT");
    const focusable = cell.querySelector("input");
    expect(focusable).not.toBeNull();
    expect(document.activeElement).toBe(focusable);
  });

  // The hidden name-input is a no-op focus target: the focus must land on the operable trigger.
  test.each<[string, EmbeddedListColumn, string]>([
    ["select", column("unit", "Unit", "select", { options: ["hour", "day"] }), "hour"],
    [
      "reference",
      column("product", "Product", "reference", {
        referenceOptions: [{ value: "p1", label: "Widget" }],
      }),
      "p1",
    ],
  ])(
    "a %s first-column focuses the combobox trigger button, not the hidden name-input or the wrapper div",
    (_type, first, value) => {
      tabIntoNewRow([first, desc], { [first.field]: value, desc: "x" });
      const cell = desktop().getByTestId(`lines-cell-1-${first.field}`);
      const hiddenInput = cell.querySelector('input[type="hidden"]');
      const trigger = cell.querySelector("button");
      expect(hiddenInput).not.toBeNull();
      expect(trigger).not.toBeNull();
      expect(document.activeElement).not.toBe(hiddenInput);
      expect(document.activeElement).toBe(trigger);
    },
  );

  test("a readOnly leading column is skipped: focus lands on the first editable cell of the new row", () => {
    const columns = [
      column("label", "Label", "text", { readOnly: true }),
      column("note", "Note", "text"),
    ];
    tabIntoNewRow(columns, { label: "A", note: "x" });
    expect(document.activeElement).toBe(control("1-note"));
  });
});

describe("EmbeddedListInput — currency", () => {
  const columns = [
    column("description", "Description", "text", { required: true }),
    column("amount", "Amount", "money"),
  ];
  const rows = [{ description: "A", amount: 150000 }];
  const totals = [{ field: "amount", label: "Total", value: 150000 }];

  test("currency prop formats the totals row in that currency instead of the EUR default", () => {
    renderWithLocale({ columns, rows, currency: "USD", totals });
    expect(totalsText()).toContain("$");
    expect(totalsText()).not.toContain("€");
  });

  test("currency prop is passed through to money-cell MoneyInput", () => {
    renderWithLocale({ columns, rows, currency: "USD" });
    expect((control("0-amount") as HTMLInputElement).value).toBe("1,500.00");
    expect(desktop().getByTestId("lines-cell-0-amount").textContent).toContain("$");
  });

  test("without a currency prop, totals row still formats as EUR (backward-compatible default)", () => {
    renderWithLocale({ columns, rows, totals });
    expect(totalsText()).toContain("€");
  });
});

describe("EmbeddedListInput — totals follow the app locale, not the browser locale", () => {
  test("a de-DE app locale formats both the money total and a plain number total with '.' thousands / ',' decimal", () => {
    renderWithLocale(
      {
        rows: [{ description: "A", quantity: 1234.5, amount: 150099 }],
        currency: "EUR",
        totals: [
          { field: "amount", label: "Sum", value: 150099 },
          { field: "quantity", label: "Qty total", value: 1234.5 },
        ],
      },
      "de-DE",
    );
    expect(totalsText()).toContain("1.500,99");
    expect(totalsText()).toContain("1.234,5");
  });
});

describe("EmbeddedListInput — desktop table width", () => {
  const columns = [
    column("description", "Description", "text", { required: true }),
    column("quantity", "Qty", "number", { required: true }),
    column("amount", "Amount", "money"),
    column("from", "From", "date"),
    column("kind", "Kind", "select"),
  ];

  function renderTable(props: Partial<EmbeddedListInputProps> = {}) {
    renderWithLocale({ columns, rows: [{}], ...props });
    const layout = screen.getByTestId("lines-desktop");
    const table = layout.querySelector("table");
    if (table === null) throw new Error("expected a <table> in the desktop layout");
    return { layout, table };
  }

  test("the table is fixed-layout, fills its container and never shrinks below the column sum", () => {
    const { table } = renderTable();
    expect(table.className).toContain("w-full");
    expect(table.className).toContain("table-fixed");
    expect(table.className).not.toContain("min-w-max");
    // text 12 + number 7.5 + money 10 + date 10 + select 12 + actions 8.5
    expect(table.style.minWidth).toBe("60rem");
  });

  test("header labels truncate inside their fixed column instead of overlapping the neighbour", () => {
    const longLabel = "Vorauszahlungsbetrag";
    renderTable({ columns: [column("quantity", longLabel, "number", { required: true })] });
    const header = desktop().getByText(longLabel);
    expect(header.className).toContain("truncate");
    expect(header.getAttribute("title")).toBe(longLabel);
  });

  test("the minimum width omits the actions column when the list is disabled", () => {
    expect(renderTable({ disabled: true }).table.style.minWidth).toBe("51.5rem");
  });

  test("short-value columns get a fixed <col> width, text columns none, scroll container scrolls", () => {
    const { layout } = renderTable();
    const widths = Array.from(layout.querySelectorAll("col"), (col) => col.style.width);
    expect(widths).toEqual(["", "7.5rem", "10rem", "10rem", "12rem", "8.5rem"]);
    for (const header of layout.querySelectorAll("th")) expect(header.style.width).toBe("");
    expect(screen.getByTestId("lines-desktop-scroll").className).toContain("overflow-x-auto");
  });

  test("the table minimum width is the sum of every column floor, so narrow containers scroll", () => {
    const { layout, table } = renderTable();
    const floor = Array.from(layout.querySelectorAll("col"), (col) =>
      Number.parseFloat(col.style.width || "12"),
    ).reduce((sum, rem) => sum + rem, 0);
    expect(Number.parseFloat(table.style.minWidth)).toBeGreaterThanOrEqual(floor);
  });

  test("the actions column sticks to the right edge in header and body", () => {
    const { layout } = renderTable();
    const headerCell = layout.querySelectorAll("th")[columns.length];
    expect(headerCell?.className).toContain("sticky");
    expect(headerCell?.className).toContain("right-0");
    const actionsCell = screen.getByTestId("lines-row-0-remove").closest("td");
    expect(actionsCell?.className).toContain("sticky");
    expect(actionsCell?.className).toContain("right-0");
    expect(actionsCell?.className).toContain("bg-card");
  });

  test("cell controls may shrink below their intrinsic width", () => {
    renderTable();
    const cell = screen.getByTestId("lines-cell-0-kind");
    expect(cell.querySelector("[data-cell-id]")?.className).toContain("min-w-0");
  });
});

// happy-dom performs no layout (widths read 0), so computeScrollAffordance is the only testable
// part of the affordance; the rest checks the single scroll container and its start position.
describe("EmbeddedListInput — horizontal scroll", () => {
  test.each<[string, number, number, number, boolean, boolean]>([
    ["no affordance when content fits (scrollWidth <= clientWidth)", 0, 500, 500, false, false],
    ["scrolled fully left: only the right affordance shows", 0, 1200, 700, false, true],
    ["scrolled to the middle: both affordances show", 250, 1200, 700, true, true],
    ["scrolled fully right: only the left affordance shows", 500, 1200, 700, true, false],
    ["sub-pixel rounding at the right edge does not report more", 499.7, 1200, 700, true, false],
  ])("computeScrollAffordance: %s", (_name, left, width, client, canScrollLeft, canScrollRight) => {
    expect(computeScrollAffordance(left, width, client)).toEqual({
      canScrollLeft,
      canScrollRight,
    });
  });

  test("the desktop table has exactly one horizontally-scrollable container, and it neutralizes the vendored table wrapper's own overflow", () => {
    renderWithLocale({ rows: ONE_ROW });
    const scrollContainers = screen
      .getByTestId("lines-desktop")
      .querySelectorAll('[data-testid="lines-desktop-scroll"]');
    expect(scrollContainers.length).toBe(1);
    const scrollContainer = scrollContainers[0] as HTMLElement;
    expect(scrollContainer.className).toContain("overflow-x-auto");
    // Without this, ui/table.tsx's own `data-slot=table-container` wrapper (also overflow-x-auto)
    // would absorb the scrolling and the affordance/reset logic would be silently dead.
    expect(scrollContainer.className).toContain(
      "[&_[data-slot=table-container]]:overflow-x-visible",
    );
    expect(scrollContainer.querySelectorAll('[data-slot="table-container"]').length).toBe(1);
  });

  test("the add-row button sits outside the scroll container so it stays visible while the columns scroll", () => {
    const onAddRow = mock(() => {});
    renderWithLocale({ rows: ONE_ROW, onAddRow });
    const add = screen.getByTestId("lines-add");
    expect(screen.getByTestId("lines-desktop-scroll").contains(add)).toBe(false);
    expect(screen.getByTestId("lines-desktop").contains(add)).toBe(true);
    fireEvent.click(add);
    expect(onAddRow).toHaveBeenCalledTimes(1);
  });

  test("a fresh desktop table always mounts scrolled fully left", () => {
    renderWithLocale({ rows: ONE_ROW });
    expect(screen.getByTestId("lines-desktop-scroll").scrollLeft).toBe(0);
  });

  test("a scrolled-right container never carries its position into the next mount (e.g. a reopened dialog)", () => {
    const { unmount } = renderWithLocale({ rows: ONE_ROW });
    const firstContainer = screen.getByTestId("lines-desktop-scroll");
    firstContainer.scrollLeft = 200;
    expect(firstContainer.scrollLeft).toBe(200);
    unmount();

    renderWithLocale({ rows: ONE_ROW });
    expect(screen.getByTestId("lines-desktop-scroll").scrollLeft).toBe(0);
  });
});

describe("EmbeddedListInput — accessible names", () => {
  const columns = [
    column("text", "Description", "text"),
    column("num", "Qty", "number"),
    column("flag", "Billable", "boolean"),
    column("day", "Day", "date"),
    column("at", "Starts", "timestamp"),
    column("amount", "Amount", "money"),
    column("kind", "Kind", "select", { options: ["a", "b"] }),
    column("owner", "Owner", "reference", { referenceOptions: [{ value: "u1", label: "Una" }] }),
  ];
  const rows = [{ text: "x" }];

  function expectEveryCellControlNamed(layout: "desktop" | "mobile"): void {
    const container = within(screen.getByTestId(`lines-${layout}`));
    for (const [role, label] of [
      ["textbox", "Description"],
      ["textbox", "Qty"],
      ["checkbox", "Billable"],
      ["textbox", "Day"],
      ["textbox", "Starts"],
      ["textbox", "Amount"],
      ["button", "Kind"],
      ["button", "Owner"],
    ] as const) {
      container.getByRole(role, { name: `${label}, row 1` });
    }
  }

  test("every desktop cell control carries the column label and row number as its name", () => {
    renderWithLocale({ columns, rows });
    expectEveryCellControlNamed("desktop");
  });

  test("every mobile card cell control is named too", () => {
    onMobile(() => {
      renderWithLocale({ columns, rows });
      expectEveryCellControlNamed("mobile");
    });
  });

  test("the row-actions column header uses the translated actionsLabel", () => {
    renderWithLocale({ rows, actionsLabel: "Aktionen" });
    desktop().getByRole("columnheader", { name: "Aktionen" });
  });
});

describe("EmbeddedListInput — read-only cells, fixed rows, segmented select", () => {
  const result = column("result", "Result", "select", {
    options: ["ok", "bad"],
    optionLabels: { ok: "OK", bad: "Defect" },
    display: "radio",
  });
  const columns = [
    column("text", "Checkpoint", "text", { required: true, readOnly: true }),
    result,
    column("note", "Note", "text"),
  ];
  const rows = [{ text: "Brakes", result: "", note: "" }];
  const withResult = (patch: Partial<EmbeddedListColumn>) =>
    columns.map((c) => (c === result ? { ...c, ...patch } : c));

  const noteCell = () =>
    desktop()
      .getByTestId("lines-row-0")
      .querySelector('[data-cell-id="lines-0-note"]') as HTMLInputElement;

  test("a readOnly cell is plain text while its sibling cells stay editable", () => {
    renderWithLocale({ columns, rows });
    const row = within(desktop().getByTestId("lines-row-0"));
    expect(row.queryByDisplayValue("Brakes")).toBeNull();
    row.getByText("Brakes");
    expect(noteCell().disabled).toBe(false);
  });

  test("fixedRows removes add, remove, duplicate and move but keeps cells editable", () => {
    const onCellChange = mock((_r: number, _f: string, _v: unknown) => {});
    renderWithLocale({ columns, rows, fixedRows: true, onCellChange });
    expect(screen.queryByTestId("lines-add")).toBeNull();
    for (const action of ["remove", "duplicate", "move-up"]) {
      expect(desktop().queryByTestId(`lines-row-0-${action}`)).toBeNull();
    }
    fireEvent.change(noteCell(), { target: { value: "worn" } });
    expect(onCellChange).toHaveBeenCalledWith(0, "note", "worn");
  });

  test("fixedRows: Tab in the last editable cell does not append a row", () => {
    const onAddRow = mock(() => {});
    renderWithLocale({ columns, rows, fixedRows: true, onAddRow });
    fireEvent.keyDown(noteCell(), { key: "Tab" });
    expect(onAddRow).not.toHaveBeenCalled();
  });

  test("a select cell with display radio renders segments and reports the chosen option", () => {
    const onCellChange = mock((_r: number, _f: string, _v: unknown) => {});
    renderWithLocale({ columns, rows, onCellChange });
    const group = desktop().getByTestId("segmented-lines-0-result");
    expect(group.getAttribute("aria-label")).toContain("Result");
    fireEvent.click(desktop().getByTestId("segmented-lines-0-result-bad"));
    expect(onCellChange).toHaveBeenCalledWith(0, "result", "bad");
  });

  test("a select cell without display stays a dropdown", () => {
    renderWithLocale({ columns: withResult({ display: undefined }), rows });
    expect(screen.queryByTestId("segmented-lines-0-result")).toBeNull();
  });

  test("a readOnly radio cell renders the option label as plain text", () => {
    renderWithLocale({ columns: withResult({ readOnly: true }), rows });
    expect(screen.queryByTestId("segmented-lines-0-result-ok")).toBeNull();
  });
});

describe("EmbeddedListInput — readOnly cells as plain text", () => {
  const longText = "Schutzeinrichtungen auf Funktion pruefen und dokumentieren";
  const columns = [
    column("label", "Check", "text", { readOnly: true }),
    column("kind", "Kind", "select", {
      readOnly: true,
      options: ["a", "b"],
      optionLabels: { a: "Alpha", b: "Beta" },
    }),
    column("due", "Due", "date", { readOnly: true }),
    column("note", "Note", "text"),
  ];
  const rows = [{ label: longText, kind: "b", due: "2026-04-25", note: "n1" }];

  test("renders formatted text without input or disabled control; neighbor stays an input", () => {
    renderWithLocale({ columns, rows });
    const row = within(desktop().getByTestId("lines-row-0"));
    const textCell = row.getByTestId("lines-cell-0-label");
    expect(textCell.textContent).toBe(longText);
    expect(textCell.querySelector("input, button")).toBeNull();
    expect(row.getByTestId("lines-cell-0-kind").textContent).toBe("Beta");
    expect(row.getByTestId("lines-cell-0-due").textContent).toContain("2026");
    expect(row.getByTestId("lines-cell-0-due").textContent).not.toContain("2026-04-25");
    expect((row.getByDisplayValue("n1") as HTMLInputElement).disabled).toBe(false);
  });

  test("an empty readOnly cell renders empty text", () => {
    renderWithLocale({ columns, rows: [{ label: "", note: "x" }] });
    const cell = screen.getByTestId("lines-cell-0-label");
    expect(cell.textContent).toBe("");
    expect(cell.querySelector("input")).toBeNull();
  });

  test("mobile card layout also renders plain text", () => {
    onMobile(() => {
      renderWithLocale({ columns, rows });
      const mobile = within(screen.getByTestId("lines-mobile"));
      // The read-only first text column becomes the card title: "<row number> <value>".
      expect(mobile.getByTestId("lines-row-0-title").textContent).toBe(`1 ${longText}`);
      expect(mobile.getByText("Beta").tagName).toBe("DIV");
      expect(mobile.queryByDisplayValue(longText)).toBeNull();
    });
  });
});
