import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import type { ComponentProps } from "react";
import type { DataTableViewOptions } from "../../data-table-view-types.ts";
import { DataTable } from "./_primitives-helpers.tsx";
import { atViewportWidth, fireEvent, render, screen } from "./test-utils.tsx";

const columns = [
  { field: "name", label: "Name", type: "string" as const, sortable: true },
  { field: "city", label: "City", type: "string" as const, sortable: false },
  { field: "age", label: "Age", type: "number" as const, sortable: false },
];
const rows = [
  { id: "r1", values: { name: "Ada", city: "Wien", age: 36 } },
  { id: "r2", values: { name: "Bob", city: "Graz", age: 41 } },
  { id: "r3", values: { name: "Cy", city: "Linz", age: 29 } },
];
const actions = [{ id: "open", label: "Open", onTrigger: () => {} }];

function view(overrides: Partial<DataTableViewOptions> = {}): DataTableViewOptions {
  return { density: "comfortable", viewIsDefault: true, onViewReset: () => {}, ...overrides };
}

function headerFields(): string[] {
  return Array.from(document.querySelectorAll("th[data-testid^='column-']")).map(
    (th) => th.getAttribute("data-testid")?.replace("column-", "") ?? "",
  );
}

const sizing = {
  widths: { name: 200, city: 150, age: 100 },
  minWidths: { name: 120, city: 100, age: 80 },
};

const pinned = (pins: Record<string, "left" | "right">) => ({ pins, onPinsChange: () => {} });
const resizable = (overrides: Partial<DataTableViewOptions> = {}) => ({
  ...sizing,
  onWidthChange: () => {},
  ...overrides,
});

function renderTable(
  viewOverrides: Partial<DataTableViewOptions> = {},
  props: Partial<ComponentProps<typeof DataTable>> = {},
) {
  return render(
    <DataTable columns={columns} rows={rows} testId="t" {...props} view={view(viewOverrides)} />,
  );
}

const cell = (testId: string) => screen.getByTestId(testId);
const classesOf = (testId: string) => cell(testId).className.split(/\s+/);

describe("DataTable column pinning", () => {
  test("left pins move to the front, right pins behind the data columns, all sticky", () => {
    renderTable(pinned({ age: "left", name: "right" }), { rowActions: actions });
    expect(headerFields()).toEqual(["age", "city", "name", "actions"]);
    expect(cell("column-age").style.position).toBe("sticky");
    expect(cell("column-age").style.left).toBe("0px");
    expect(cell("column-name").style.right).toBe("0px");
    expect(cell("cell-r1-age").style.position).toBe("sticky");
    expect(cell("column-city").style.position).toBe("");
  });

  test("header sits above pins, pins above the actions column", () => {
    renderTable(pinned({ name: "left" }), { rowActions: actions });
    expect(cell("column-name").style.zIndex).toBe("40");
    expect(cell("column-city").style.zIndex).toBe("30");
    expect(cell("column-actions").style.zIndex).toBe("30");
    expect(cell("cell-r1-name").style.zIndex).toBe("20");
  });

  test("without pins there are no sticky styles and no column-field attribute", () => {
    renderTable();
    expect(document.querySelector("[data-column-field]")).toBeNull();
    expect(screen.getByTestId("column-name").getAttribute("style")).toBeNull();
    expect(screen.getByTestId("cell-r1-name").getAttribute("style")).toBeNull();
  });

  test("the view menu pins a column and a second click on the same side releases it", () => {
    const onPinsChange = mock((_next: Record<string, string>) => {});
    renderTable({ pins: { city: "right" }, onPinsChange });
    fireEvent.click(screen.getByTestId("list-view-menu"));
    fireEvent.click(screen.getByTestId("list-view-pin-name-left"));
    expect(onPinsChange).toHaveBeenLastCalledWith({ city: "right", name: "left" });
    fireEvent.click(screen.getByTestId("list-view-pin-city-right"));
    expect(onPinsChange).toHaveBeenLastCalledWith({});
    expect(screen.getByTestId("list-view-pin-city-right").getAttribute("aria-pressed")).toBe(
      "true",
    );
  });

  test("below md pins have no effect", () => {
    atViewportWidth(500, () => {
      renderTable(pinned({ age: "left" }));
      expect(document.querySelector("[style*='sticky']")).toBeNull();
    });
  });
});

describe("DataTable totals row under pinned columns", () => {
  test("the leading select cell of the totals row sticks with the pinned select column", () => {
    renderTable(pinned({ name: "left" }), {
      rowActions: actions,
      bulk: { actions: [], reload: async () => {} },
      totals: { measures: [{ field: "age", kind: "sum", value: 106 }] },
    });
    const bodySelectCell = screen.getByTestId("row-r1-select").closest("td");
    const totalsSelectCell = screen.getByTestId("list-totals-__select");
    expect(bodySelectCell?.style.position).toBe("sticky");
    expect(totalsSelectCell.style.position).toBe("sticky");
    expect(totalsSelectCell.style.left).toBe(bodySelectCell?.style.left ?? "");
    expect(screen.getByTestId("list-totals-age").textContent).toContain("106");
  });
});

describe("DataTable right pin next to the actions column", () => {
  afterEach(() => mock.restore());

  function measureHeaderWidths(widths: Record<string, number>): void {
    spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const width = widths[this.getAttribute("data-testid") ?? ""] ?? 0;
      return new DOMRect(0, 0, width, 0);
    });
  }

  test("the actions column stays outermost, the right pin sits beside it, layers stack header > pin > actions > cells", () => {
    measureHeaderWidths({ "column-actions": 90, "column-name": 200 });
    renderTable(pinned({ age: "right" }), { rowActions: actions });
    const actionsHeader = screen.getByTestId("column-actions");
    const actionsCell = screen.getByTestId("cell-r1-actions");
    expect(actionsHeader.className).toContain("md:right-0");
    expect(actionsCell.className).toContain("md:right-0");
    expect(screen.getByTestId("column-age").style.right).toBe("90px");
    expect(screen.getByTestId("cell-r1-age").style.right).toBe("90px");

    const pinnedBody = Number(screen.getByTestId("cell-r1-age").style.zIndex);
    expect(Number(screen.getByTestId("column-age").style.zIndex)).toBeGreaterThan(pinnedBody);
    expect(pinnedBody).toBeGreaterThan(10);
    expect(actionsCell.className).toContain("md:z-10");
    expect(actionsHeader.style.zIndex).toBe("30");
    expect(screen.getByTestId("cell-r1-name").style.zIndex).toBe("");
  });
});

describe("DataTable column resizing", () => {
  test("widths switch to a fixed layout with a colgroup, without widths the table stays auto", () => {
    const { unmount } = renderTable(resizable());
    const table = screen.getByTestId("t");
    expect(table.style.tableLayout).toBe("fixed");
    expect(table.querySelectorAll("colgroup > col").length).toBe(3);
    unmount();
    renderTable();
    expect(screen.getByTestId("t").querySelector("colgroup")).toBeNull();
    expect(screen.getByTestId("t").style.tableLayout).toBe("");
  });

  test("without a chosen width the table stays auto and sizes by content, the first column is wider and truncates", () => {
    renderTable(resizable({ widths: {} }), { onRowClick: () => {} });
    const table = screen.getByTestId("t");
    expect(table.style.tableLayout).toBe("");
    expect(table.querySelector("colgroup")).toBeNull();
    screen.getByTestId("column-resize-name");
    const firstCell = classesOf("cell-r1-name");
    expect(firstCell).toContain("max-w-md");
    expect(firstCell).toContain("truncate");
    expect(firstCell).not.toContain("max-w-xs");
    expect(classesOf("cell-r1-city")).toContain("max-w-xs");
    expect(screen.getByRole("button", { name: "Ada" }).className).not.toContain("truncate");
  });

  test("dates keep one line, in a resizable table and without resizing", () => {
    const datedColumns = [
      ...columns,
      { field: "expiresAt", label: "Expires", type: "timestamp" as const, sortable: false },
      {
        field: "createdAt",
        label: "Created",
        type: "text" as const,
        sortable: false,
        renderer: { format: "timestamp" as const },
      },
    ];
    const datedRows = [
      { id: "r1", values: { ...rows[0]?.values, expiresAt: "2026-11-26T10:26:00Z" } },
    ];
    const dated = { columns: datedColumns, rows: datedRows };
    const { unmount } = renderTable(resizable({ widths: {} }), dated);
    expect(classesOf("cell-r1-expiresAt")).toContain("whitespace-nowrap");
    expect(classesOf("cell-r1-createdAt")).toContain("whitespace-nowrap");
    unmount();
    renderTable({}, dated);
    // `truncate` sets white-space: nowrap itself; tailwind-merge drops the separate class next to it.
    const autoLayoutClasses = classesOf("cell-r1-expiresAt");
    expect(
      autoLayoutClasses.includes("whitespace-nowrap") || autoLayoutClasses.includes("truncate"),
    ).toBe(true);
  });

  test("the first resize hands over the displayed widths of the other columns", () => {
    const onWidthChange = mock(
      (_field: string, _width: number, _others?: Readonly<Record<string, number>>) => {},
    );
    renderTable({ widths: { age: 100 }, minWidths: sizing.minWidths, onWidthChange });
    // happy-dom lays nothing out, so the displayed width falls back to the default start width.
    expect(screen.getByTestId("t").style.tableLayout).toBe("fixed");
    fireEvent.keyDown(screen.getByTestId("column-resize-name"), { key: "ArrowRight" });
    expect(onWidthChange).toHaveBeenLastCalledWith("name", 176, { city: 160 });
  });

  test("arrow keys on the handle resize by 16px and clamp at the minimum width", () => {
    const onWidthChange = mock((_field: string, _width: number) => {});
    renderTable(resizable({ onWidthChange }));
    const handle = screen.getByTestId("column-resize-name");
    fireEvent.keyDown(handle, { key: "ArrowRight" });
    expect(onWidthChange).toHaveBeenLastCalledWith("name", 216, {});
    const narrow = screen.getByTestId("column-resize-age");
    fireEvent.keyDown(narrow, { key: "ArrowLeft" });
    fireEvent.keyDown(narrow, { key: "ArrowLeft", shiftKey: true });
    expect(onWidthChange).toHaveBeenLastCalledWith("age", 80, {});
  });

  test("the handle is a focusable separator with a value range and sits beside the sort button", () => {
    renderTable(resizable(), { onSortChange: () => {} });
    const handle = screen.getByTestId("column-resize-name");
    expect(handle.tagName).toBe("HR");
    expect(handle.tabIndex).toBe(0);
    expect(handle.getAttribute("aria-valuenow")).toBe("200");
    expect(handle.getAttribute("aria-valuemin")).toBe("120");
    expect(handle.getAttribute("aria-valuemax")).toBe("2000");
    expect(handle.closest("button")).toBeNull();
  });

  test("the arrow keys stop at the maximum width", () => {
    const onWidthChange = mock((_field: string, _width: number) => {});
    renderTable(resizable({ widths: { ...sizing.widths, name: 1990 }, onWidthChange }));
    fireEvent.keyDown(screen.getByTestId("column-resize-name"), { key: "ArrowRight" });
    expect(onWidthChange).toHaveBeenLastCalledWith("name", 2000, {});
  });

  test("clicking the handle does not sort", () => {
    const onSortChange = mock(() => {});
    renderTable(resizable(), { onSortChange });
    fireEvent.click(screen.getByTestId("column-resize-name"));
    expect(onSortChange).not.toHaveBeenCalled();
  });

  test("below md there is no handle and no fixed layout", () => {
    atViewportWidth(500, () => {
      renderTable(resizable());
      expect(screen.queryByTestId("column-resize-name")).toBeNull();
    });
  });
});

describe("DataTable keyboard navigation", () => {
  function rowEl(id: string): HTMLElement {
    return screen.getByTestId(`row-${id}`);
  }

  test("exactly one row is a tab stop; arrows, Home and End move focus and the tab stop", () => {
    renderTable({ keyboardNavigation: true }, { onRowClick: () => {} });
    expect(rowEl("r1").tabIndex).toBe(0);
    expect(rowEl("r2").tabIndex).toBe(-1);
    rowEl("r1").focus();
    fireEvent.keyDown(rowEl("r1"), { key: "ArrowDown" });
    expect(document.activeElement).toBe(rowEl("r2"));
    expect(rowEl("r2").tabIndex).toBe(0);
    expect(rowEl("r1").tabIndex).toBe(-1);
    fireEvent.keyDown(rowEl("r2"), { key: "End" });
    expect(document.activeElement).toBe(rowEl("r3"));
    fireEvent.keyDown(rowEl("r3"), { key: "Home" });
    expect(document.activeElement).toBe(rowEl("r1"));
  });

  test("Enter opens a clickable row, Space is left alone, keys from a child are ignored", () => {
    const onRowClick = mock((_row: unknown) => {});
    renderTable({ keyboardNavigation: true }, { onRowClick });
    rowEl("r1").focus();
    const space = fireEvent.keyDown(rowEl("r1"), { key: " " });
    expect(space).toBe(true);
    fireEvent.keyDown(rowEl("r1"), { key: "Enter" });
    expect(onRowClick).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(screen.getByTestId("cell-r1-city"), { key: "ArrowDown" });
    expect(document.activeElement).toBe(rowEl("r1"));
  });

  test("pinned and actions cells repeat the focus ring because they paint over the row outline", () => {
    renderTable({ keyboardNavigation: true, ...pinned({ name: "left" }) }, { rowActions: actions });
    expect(rowEl("r1").className).toContain("group/row");
    for (const id of ["cell-r1-name", "cell-r1-actions"]) {
      expect(screen.getByTestId(id).className).toContain(
        "group-focus-visible/row:after:border-ring",
      );
    }
  });

  test("without keyboardNavigation or below md rows carry no tabindex", () => {
    const { unmount } = renderTable();
    expect(rowEl("r1").getAttribute("tabindex")).toBeNull();
    unmount();
    atViewportWidth(500, () => {
      renderTable({ keyboardNavigation: true });
      expect(document.querySelector("[data-keyboard-row]")).toBeNull();
    });
  });
});
