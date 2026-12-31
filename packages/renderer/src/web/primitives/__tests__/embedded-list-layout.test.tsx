import { describe, expect, mock, spyOn, test } from "bun:test";
import type { EmbeddedListInputProps, FormProps } from "../../../index.ts";
import { PHONE } from "../../__tests__/_table-stage.tsx";
import {
  act,
  fireEvent,
  render,
  restoreViewportWidthAfterEach,
  screen,
  setViewportWidth,
  within,
} from "../../__tests__/test-utils.tsx";
import { DefaultForm } from "../default-form.tsx";
import { computeScrollAffordance } from "../embedded-list-input.tsx";
import {
  COLUMNS,
  column,
  control,
  desktop,
  mountList,
  mountPhoneList,
} from "./_embedded-list-stage.tsx";

restoreViewportWidthAfterEach();

describe("table or cards, never both", () => {
  const amountCells = () => document.querySelectorAll('[data-cell-id="lines-0-amount"]').length;

  test("a wide viewport mounts only the table", () => {
    mountList();
    screen.getByTestId("lines-desktop");
    expect(screen.queryByTestId("lines-mobile")).toBeNull();
    expect(amountCells()).toBe(1);
  });

  // An effect-based width hook would mount the table first and swap it out; effects flush
  // inside render(), so only spying on createElement proves that no <table> was ever built.
  test("a phone mounts only the cards and never creates the table first", () => {
    const createElementSpy = spyOn(document, "createElement");
    try {
      mountPhoneList();
      screen.getByTestId("lines-mobile");
      expect(screen.queryByTestId("lines-desktop")).toBeNull();
      expect(amountCells()).toBe(1);
      expect(createElementSpy.mock.calls.some(([tag]) => tag === "table")).toBe(false);
    } finally {
      createElementSpy.mockRestore();
    }
  });

  test("resizing past the breakpoint swaps the table for the cards", async () => {
    mountList();
    screen.getByTestId("lines-desktop");
    await act(async () => {
      setViewportWidth(PHONE);
      window.dispatchEvent(new Event("resize"));
    });
    expect(screen.queryByTestId("lines-desktop")).toBeNull();
    screen.getByTestId("lines-mobile");
    expect(amountCells()).toBe(1);
  });
});

describe("totals and currency", () => {
  const totalsText = () => desktop().getByTestId("lines-totals").textContent;
  const amountTotal = (value: number) => [{ field: "amount", label: "Grand total", value }];
  const editableAmount = {
    columns: [column("description", "Description", "text"), column("amount", "Amount", "money")],
    rows: [{ description: "A", amount: 150000 }],
  };

  test("a money total shows its label and value, in EUR by default", () => {
    mountList({ totals: amountTotal(1234) });
    within(desktop().getByTestId("lines-totals")).getByText("Grand total");
    // Intl decides the glyphs around them: assert the digits only.
    expect(totalsText()).toContain("12");
    expect(totalsText()).toContain("34");
    expect(totalsText()).toContain("€");
  });

  test("a plain number total renders as a number", () => {
    const totals = [{ field: "quantity", label: "Total qty", value: 7 }];
    mountList({ columns: COLUMNS.slice(0, 2), totals });
    within(desktop().getByTestId("lines-totals")).getByText("7");
  });

  test("the currency prop reaches the totals row", () => {
    mountList({ ...editableAmount, currency: "USD", totals: amountTotal(150000) });
    expect(totalsText()).toContain("$");
    expect(totalsText()).not.toContain("€");
  });

  test("the currency prop reaches the money cells", () => {
    mountList({ ...editableAmount, currency: "USD" });
    expect(control("0-amount")).toHaveProperty("value", "1,500.00");
    expect(desktop().getByTestId("lines-cell-0-amount").textContent).toContain("$");
  });

  test("totals follow the app locale, not the browser locale", () => {
    const quantityTotal = { field: "quantity", label: "Qty total", value: 1234.5 };
    mountList({ currency: "EUR", totals: [...amountTotal(150099), quantityTotal] }, "de-DE");
    expect(totalsText()).toContain("1.500,99");
    expect(totalsText()).toContain("1.234,5");
  });
});

describe("table width", () => {
  const columns = [
    column("description", "Description", "text", { required: true }),
    column("quantity", "Qty", "number", { required: true }),
    column("amount", "Amount", "money"),
    column("from", "From", "date"),
    column("kind", "Kind", "select"),
  ];

  function mountTableLayout(props: Partial<EmbeddedListInputProps> = {}) {
    mountList({ columns, rows: [{}], ...props });
    const layout = screen.getByTestId("lines-desktop");
    const table = layout.querySelector("table");
    if (table === null) throw new Error("expected a <table> in the desktop layout");
    return { layout, table };
  }

  test("the table fills its container and never shrinks below the sum of its columns", () => {
    const { table } = mountTableLayout();
    expect(table.className).toContain("w-full");
    expect(table.className).toContain("table-fixed");
    expect(table.className).not.toContain("min-w-max");
    // text 12 + number 7.5 + money 10 + date 10 + select 12 + actions 8.5
    expect(table.style.minWidth).toBe("60rem");
  });

  test("the minimum width omits the actions column when the list is disabled", () => {
    expect(mountTableLayout({ disabled: true }).table.style.minWidth).toBe("51.5rem");
  });

  test("a long header label truncates inside its column and keeps the full text as title", () => {
    const longLabel = "Vorauszahlungsbetrag";
    mountTableLayout({ columns: [column("quantity", longLabel, "number", { required: true })] });
    const header = desktop().getByText(longLabel);
    expect(header.className).toContain("truncate");
    expect(header.getAttribute("title")).toBe(longLabel);
  });

  test("short-value columns get a fixed <col> width, text columns and headers none", () => {
    const { layout } = mountTableLayout();
    const widths = Array.from(layout.querySelectorAll("col"), (col) => col.style.width);
    expect(widths).toEqual(["", "7.5rem", "10rem", "10rem", "12rem", "8.5rem"]);
    const headerWidths = Array.from(layout.querySelectorAll("th"), (header) => header.style.width);
    expect(new Set(headerWidths)).toEqual(new Set([""]));
  });

  test("the actions column sticks to the right edge in header and body", () => {
    const { layout } = mountTableLayout();
    const headerCell = layout.querySelectorAll("th")[columns.length];
    expect(headerCell?.className).toContain("sticky");
    expect(headerCell?.className).toContain("right-0");
    const actionsCell = screen.getByTestId("lines-row-0-remove").closest("td");
    expect(actionsCell?.className).toContain("sticky");
    expect(actionsCell?.className).toContain("right-0");
    expect(actionsCell?.className).toContain("bg-card");
  });

  test("cell controls may shrink below their intrinsic width", () => {
    mountTableLayout();
    const kind = screen.getByTestId("lines-cell-0-kind");
    expect(kind.querySelector("[data-cell-id]")?.className).toContain("min-w-0");
  });
});

// happy-dom performs no layout (widths read 0), so computeScrollAffordance is the only testable
// part of the affordance; the rest checks the single scroll container and its start position.
describe("horizontal scroll", () => {
  test.each<[string, number, number, number, boolean, boolean]>([
    ["content that fits shows none", 0, 500, 500, false, false],
    ["scrolled fully left shows only the right one", 0, 1200, 700, false, true],
    ["scrolled to the middle shows both", 250, 1200, 700, true, true],
    ["scrolled fully right shows only the left one", 500, 1200, 700, true, false],
    ["sub-pixel rounding at the right edge does not report more", 499.7, 1200, 700, true, false],
  ])("affordance: %s", (_name, left, width, client, canScrollLeft, canScrollRight) => {
    const affordance = computeScrollAffordance(left, width, client);
    expect(affordance).toEqual({ canScrollLeft, canScrollRight });
  });

  test("one scroll container, and it disables the vendored wrapper's own scrolling", () => {
    mountList();
    // getByTestId also proves there is exactly one.
    const scroll = desktop().getByTestId("lines-desktop-scroll");
    expect(scroll.className).toContain("overflow-x-auto");
    // Without this, ui/table.tsx's own `data-slot=table-container` wrapper (also overflow-x-auto)
    // would absorb the scrolling and the affordance/reset logic would be silently dead.
    expect(scroll.className).toContain("[&_[data-slot=table-container]]:overflow-x-visible");
    expect(scroll.querySelectorAll('[data-slot="table-container"]')).toHaveLength(1);
  });

  test("the add button sits outside the scroll container and stays visible", () => {
    const onAddRow = mock(() => {});
    mountList({ onAddRow });
    const add = desktop().getByTestId("lines-add");
    expect(screen.getByTestId("lines-desktop-scroll").contains(add)).toBe(false);
    fireEvent.click(add);
    expect(onAddRow).toHaveBeenCalledTimes(1);
  });

  test("every mount starts fully left, also after a scrolled one (a reopened dialog)", () => {
    const { unmount } = mountList();
    const first = screen.getByTestId("lines-desktop-scroll");
    expect(first.scrollLeft).toBe(0);
    first.scrollLeft = 200;
    expect(first.scrollLeft).toBe(200);
    unmount();

    mountList();
    expect(screen.getByTestId("lines-desktop-scroll").scrollLeft).toBe(0);
  });
});

describe("accessible names", () => {
  const referenceOptions = [{ value: "u1", label: "Una" }];
  const columns = [
    column("text", "Description", "text"),
    column("num", "Qty", "number"),
    column("flag", "Billable", "boolean"),
    column("day", "Day", "date"),
    column("at", "Starts", "timestamp"),
    column("amount", "Amount", "money"),
    column("kind", "Kind", "select", { options: ["a", "b"] }),
    column("owner", "Owner", "reference", { referenceOptions }),
  ];

  describe.each<[string, string, typeof mountPhoneList]>([
    ["table", "lines-desktop", mountList],
    ["cards", "lines-mobile", mountPhoneList],
  ])("in the %s", (_layout, testId, mount) => {
    test.each([
      ["textbox", "Description"],
      ["textbox", "Qty"],
      ["checkbox", "Billable"],
      ["textbox", "Day"],
      ["textbox", "Starts"],
      ["textbox", "Amount"],
      ["button", "Kind"],
      ["button", "Owner"],
    ])("a %s is named by its column %s and the row number", (role, label) => {
      mount({ columns, rows: [{ text: "x" }] });
      const layout = within(screen.getByTestId(testId));
      expect(layout.queryAllByRole(role, { name: `${label}, row 1` })).toHaveLength(1);
    });
  });

  test("the row-actions column header uses the translated actionsLabel", () => {
    mountList({ actionsLabel: "Aktionen" });
    expect(desktop().queryAllByRole("columnheader", { name: "Aktionen" })).toHaveLength(1);
  });
});

describe("a list too wide for the default form column", () => {
  const invoiceColumns = [
    column("description", "Description", "text"),
    column("quantity", "Qty", "number"),
    column("price", "Price", "money"),
    column("amount", "Amount", "money", { derived: true }),
  ];
  const marked = () => screen.getByTestId("lines-desktop").hasAttribute("data-wide-list");

  test("four invoice columns mark the list, the default three do not", () => {
    const narrow = mountList();
    expect(marked()).toBe(false);
    narrow.unmount();
    mountList({ columns: invoiceColumns });
    expect(marked()).toBe(true);
  });

  test("the empty list is marked too, so adding the first row does not resize the form", () => {
    mountList({ columns: invoiceColumns, rows: [] });
    expect(screen.getByTestId("lines-empty").hasAttribute("data-wide-list")).toBe(true);
  });

  test("the screen form column widens for a marked list unless the screen sets a width", () => {
    const columnClass = (width?: FormProps["width"]) => {
      const view = render(
        <DefaultForm testId="f" screenForm fillHeight onSubmit={() => {}} {...(width && { width })}>
          <div />
        </DefaultForm>,
      );
      const scroll = screen.getByTestId("f-scroll");
      const className = scroll.firstElementChild?.firstElementChild?.className;
      view.unmount();
      return className;
    };
    expect(columnClass()).toContain("has-[[data-wide-list]]:max-w-4xl");
    expect(columnClass("4xl")).not.toContain("data-wide-list");
  });
});
