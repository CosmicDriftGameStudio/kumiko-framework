import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import type { ReactElement } from "react";
import { EmbeddedScreenProvider } from "../../context/embedded-screen-context.tsx";
import type { DataTableViewOptions } from "../../data-table-view-types.ts";
import { classesOf } from "./_primitives-helpers.tsx";
import {
  absent,
  byId,
  col,
  headerFields,
  mountTable,
  PHONE,
  rowsOf,
  type TableProps,
  viewOptions,
  WIDE,
} from "./_table-stage.tsx";
import { act, fireEvent, restoreViewportWidthAfterEach, screen, waitFor } from "./test-utils.tsx";

restoreViewportWidthAfterEach();
afterEach(() => mock.restore());

const columns = [col("name", { sortable: true }), col("city"), col("age", { type: "number" })];
const rows = rowsOf(
  { name: "Ada", city: "Wien", age: 36 },
  { name: "Bob", city: "Graz", age: 41 },
  { name: "Cy", city: "Linz", age: 29 },
);
const rowActions = [{ id: "open", label: "Open", onTrigger: () => {} }];

const mountView = (
  view: Partial<DataTableViewOptions> = {},
  props: Partial<TableProps> = {},
  width = WIDE,
) => mountTable({ columns, rows, view: viewOptions(view), ...props }, width);

const styleOf = (testId: string) => byId(testId).style;
const pinned = (pins: Record<string, "left" | "right">) => ({ pins, onPinsChange: () => {} });

/** Every element measures this wide; the function gets its testId. */
const measureWidths = (widthOf: (testId: string) => number) =>
  spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    return new DOMRect(0, 0, widthOf(this.getAttribute("data-testid") ?? ""), 0);
  });

describe("DataTable column pinning", () => {
  test("left pins move to the front, right pins behind the data columns, all sticky", () => {
    mountView(pinned({ age: "left", name: "right" }), { rowActions });
    expect(headerFields()).toStrictEqual(["age", "city", "name", "actions"]);
    expect(styleOf("column-age").position).toBe("sticky");
    expect(styleOf("column-age").left).toBe("0px");
    expect(styleOf("column-name").right).toBe("0px");
    expect(styleOf("cell-r1-age").position).toBe("sticky");
    expect(styleOf("column-city").position).toBe("");
  });

  test("header sits above pins, pins above the actions column", () => {
    mountView(pinned({ name: "left" }), { rowActions });
    const headers = ["column-name", "column-city", "column-actions"];
    expect(headers.map((testId) => styleOf(testId).zIndex)).toEqual(["40", "30", "30"]);
    expect(styleOf("cell-r1-name").zIndex).toBe("20");
  });

  test("without pins there are no sticky styles and no column-field attribute", () => {
    mountView();
    expect(document.querySelector("[data-column-field]")).toBeNull();
    expect(byId("column-name").getAttribute("style")).toBeNull();
    expect(byId("cell-r1-name").getAttribute("style")).toBeNull();
  });

  test("the view menu pins a column, a second click on the same side releases it", () => {
    const onPinsChange = mock((_next: Record<string, string>) => {});
    mountView({ pins: { city: "right" }, onPinsChange });
    fireEvent.click(byId("list-view-menu"));
    fireEvent.click(byId("list-view-pin-name-left"));
    expect(onPinsChange).toHaveBeenLastCalledWith({ city: "right", name: "left" });
    fireEvent.click(byId("list-view-pin-city-right"));
    expect(onPinsChange).toHaveBeenLastCalledWith({});
    expect(byId("list-view-pin-city-right").getAttribute("aria-pressed")).toBe("true");
  });

  test("below md pins have no effect", () => {
    mountView(pinned({ age: "left" }), {}, PHONE);
    expect(document.querySelector("[style*='sticky']")).toBeNull();
  });

  test("the select cell of the totals row sticks with the pinned select column", () => {
    mountView(pinned({ name: "left" }), {
      rowActions,
      bulk: { actions: [], reload: async () => {} },
      totals: { measures: [{ field: "age", kind: "sum", value: 106 }] },
    });
    const bodyCell = byId("row-r1-select").closest("td");
    expect(bodyCell?.style.position).toBe("sticky");
    expect(styleOf("list-totals-__select").position).toBe("sticky");
    expect(styleOf("list-totals-__select").left).toBe(bodyCell?.style.left ?? "missing");
    expect(byId("list-totals-age").textContent).toContain("106");
  });

  test("a right pin sits beside the outermost actions column; layers: header, pin, actions, cells", () => {
    measureWidths((testId) => (testId === "column-actions" ? 90 : 200));
    mountView(pinned({ age: "right" }), { rowActions });
    for (const testId of ["column-actions", "cell-r1-actions"]) {
      expect(classesOf(testId)).toContain("md:right-0");
    }
    expect(styleOf("column-age").right).toBe("90px");
    expect(styleOf("cell-r1-age").right).toBe("90px");
    const pinnedBody = Number(styleOf("cell-r1-age").zIndex);
    expect(Number(styleOf("column-age").zIndex)).toBeGreaterThan(pinnedBody);
    expect(pinnedBody).toBeGreaterThan(10);
    expect(classesOf("cell-r1-actions")).toContain("md:z-10");
    expect(styleOf("column-actions").zIndex).toBe("30");
    expect(styleOf("cell-r1-name").zIndex).toBe("");
  });
});

describe("DataTable column resizing", () => {
  const widths = { name: 200, city: 150, age: 100 };
  const minWidths = { name: 120, city: 100, age: 80 };

  function mountResizable(view: Partial<DataTableViewOptions> = {}, props = {}, width = WIDE) {
    const onWidthChange = mock();
    mountView({ widths, minWidths, onWidthChange, ...view }, props, width);
    return onWidthChange;
  }

  const handle = (field: string) => byId(`column-resize-${field}`);
  const layout = () => styleOf("t").tableLayout;
  const colCount = () => byId("t").querySelectorAll("colgroup > col").length;

  test("chosen widths switch to a fixed layout with a colgroup", () => {
    mountResizable();
    expect(layout()).toBe("fixed");
    expect(colCount()).toBe(3);
  });

  test("without resizing the table stays auto", () => {
    mountView();
    expect(layout()).toBe("");
    expect(byId("t").querySelector("colgroup")).toBeNull();
  });

  test("resizable without a chosen width sizes by content, the first column is wider and truncates", () => {
    mountResizable({ widths: {} }, { onRowClick: () => {} });
    expect(layout()).toBe("");
    expect(byId("t").querySelector("colgroup")).toBeNull();
    handle("name");
    expect(classesOf("cell-r1-name")).toEqual(expect.arrayContaining(["max-w-md", "truncate"]));
    expect(classesOf("cell-r1-name")).not.toContain("max-w-xs");
    expect(classesOf("cell-r1-city")).toContain("max-w-xs");
    expect(screen.getByRole("button", { name: "Ada" }).className).not.toContain("truncate");
  });

  const dated = {
    columns: [
      ...columns,
      col("expiresAt", { type: "timestamp" }),
      col("createdAt", { type: "text", renderer: { format: "timestamp" } }),
    ],
    rows: rowsOf({ name: "Ada", expiresAt: "2026-11-26T10:26:00Z" }),
  };

  test("dates keep one line in a resizable table", () => {
    mountResizable({ widths: {} }, dated);
    expect(classesOf("cell-r1-expiresAt")).toContain("whitespace-nowrap");
    expect(classesOf("cell-r1-createdAt")).toContain("whitespace-nowrap");
  });

  test("dates keep one line without resizing", () => {
    mountView({}, dated);
    // `truncate` sets white-space: nowrap itself; tailwind-merge drops the separate class next to it.
    expect(byId("cell-r1-expiresAt").className).toMatch(/(^|\s)(whitespace-nowrap|truncate)(\s|$)/);
  });

  test("the first resize hands over the displayed widths of the other columns", () => {
    const onWidthChange = mountResizable({ widths: { age: 100 } });
    // happy-dom lays nothing out, so the displayed width falls back to the default start width.
    expect(layout()).toBe("fixed");
    fireEvent.keyDown(handle("name"), { key: "ArrowRight" });
    expect(onWidthChange).toHaveBeenLastCalledWith("name", 176, { city: 160 });
  });

  test("arrow keys resize by 16px and clamp at the minimum width", () => {
    const onWidthChange = mountResizable();
    fireEvent.keyDown(handle("name"), { key: "ArrowRight" });
    expect(onWidthChange).toHaveBeenLastCalledWith("name", 216, {});
    fireEvent.keyDown(handle("age"), { key: "ArrowLeft" });
    fireEvent.keyDown(handle("age"), { key: "ArrowLeft", shiftKey: true });
    expect(onWidthChange).toHaveBeenLastCalledWith("age", 80, {});
  });

  test("a table stretched to its box resizes by 16px from what is on screen", () => {
    measureWidths((testId) => (testId === "column-name" ? 300 : 150));
    const onWidthChange = mountResizable();
    fireEvent.keyDown(handle("name"), { key: "ArrowRight" });
    expect(onWidthChange).toHaveBeenLastCalledWith("name", 316, { age: 150 });
  });

  test("the arrow keys stop at the maximum width", () => {
    const onWidthChange = mountResizable({ widths: { ...widths, name: 1990 } });
    fireEvent.keyDown(handle("name"), { key: "ArrowRight" });
    expect(onWidthChange).toHaveBeenLastCalledWith("name", 2000, {});
  });

  test("the handle is a focusable separator with a value range, a click on it does not sort", () => {
    const onSortChange = mock();
    mountResizable({}, { onSortChange });
    expect(handle("name").tagName).toBe("HR");
    expect(handle("name").tabIndex).toBe(0);
    const range = ["now", "min", "max"].map((end) =>
      handle("name").getAttribute(`aria-value${end}`),
    );
    expect(range).toEqual(["200", "120", "2000"]);
    expect(handle("name").closest("button")).toBeNull();
    fireEvent.click(handle("name"));
    expect(onSortChange).not.toHaveBeenCalled();
  });

  test("below md there is no handle", () => {
    mountResizable({}, {}, PHONE);
    expect(absent("column-resize-name")).toBe(true);
  });
});

describe("DataTable keyboard navigation", () => {
  const keyboard = { keyboardNavigation: true };
  const tabStops = () => rows.map(({ id }) => byId(`row-${id}`).tabIndex);
  const pressOn = (rowId: string, key: string) => fireEvent.keyDown(byId(`row-${rowId}`), { key });

  test("exactly one row is a tab stop; arrows, Home and End move focus and the tab stop", () => {
    mountView(keyboard, { onRowClick: () => {} });
    expect(tabStops()).toEqual([0, -1, -1]);
    byId("row-r1").focus();
    pressOn("r1", "ArrowDown");
    expect(document.activeElement).toBe(byId("row-r2"));
    expect(tabStops()).toEqual([-1, 0, -1]);
    pressOn("r2", "End");
    expect(document.activeElement).toBe(byId("row-r3"));
    pressOn("r3", "Home");
    expect(document.activeElement).toBe(byId("row-r1"));
  });

  test("Enter opens a clickable row, Space is left alone, keys from a child are ignored", () => {
    const onRowClick = mock();
    mountView(keyboard, { onRowClick });
    byId("row-r1").focus();
    const spaceLeftAlone = pressOn("r1", " ");
    expect(spaceLeftAlone).toBe(true);
    pressOn("r1", "Enter");
    expect(onRowClick).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(byId("cell-r1-city"), { key: "ArrowDown" });
    expect(document.activeElement).toBe(byId("row-r1"));
  });

  test("pinned and actions cells repeat the focus ring because they paint over the row outline", () => {
    mountView({ ...keyboard, ...pinned({ name: "left" }) }, { rowActions });
    expect(classesOf("row-r1")).toContain("group/row");
    for (const testId of ["cell-r1-name", "cell-r1-actions"]) {
      expect(byId(testId).className).toContain("group-focus-visible/row:after:border-ring");
    }
  });

  test("without keyboardNavigation or below md rows carry no tabindex", () => {
    const { unmount } = mountView();
    expect(byId("row-r1").getAttribute("tabindex")).toBeNull();
    unmount();
    mountView(keyboard, {}, PHONE);
    expect(document.querySelector("[data-keyboard-row]")).toBeNull();
  });
});

describe("DataTable density", () => {
  test("compact shrinks the row of a full-height list", () => {
    mountView({ density: "compact" }, { scrollBody: true });
    expect(classesOf("row-r1")).toContain("h-8");
    expect(classesOf("row-r1")).not.toContain("h-[50px]");
  });

  test("comfortable keeps the row height and adds no cell padding", () => {
    mountView({}, { scrollBody: true });
    expect(classesOf("row-r1")).toContain("h-[50px]");
    expect(classesOf("cell-r1-name")).not.toContain("sm:py-3!");
  });

  test("relaxed puts sm:py-3 on the body cells and leaves the header alone", () => {
    mountView({ density: "relaxed" });
    expect(classesOf("cell-r1-name")).toContain("sm:py-3!");
    expect(byId("column-name").className).not.toContain("py-3");
  });
});

// hideWhenDocked reacts to the table's container width; hideOnNarrow only to the viewport.
describe("DataTable in a docked (narrow) container on a wide viewport", () => {
  const PANEL_WIDTH = "--agent-panel-width";
  const original = globalThis.ResizeObserver;
  afterEach(() => {
    globalThis.ResizeObserver = original;
    document.documentElement.style.removeProperty(PANEL_WIDTH);
  });

  function mountDocked(containerWidth: number, panelWidth = "0px") {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    measureWidths(() => containerWidth);
    // happy-dom does not inherit custom properties; a browser hands the shell's variable down.
    const shell = document.createElement("div");
    shell.style.setProperty(PANEL_WIDTH, panelWidth);
    spyOn(window, "getComputedStyle").mockReturnValue(shell.style);
    const docked = [
      col("name"),
      col("gives", { hideWhenDocked: true }),
      col("intent", { hideOnNarrow: true }),
    ];
    mountTable({ columns: docked, rows: rowsOf({ name: "Alpha", gives: "yes" }) }, 1920);
    return shell;
  }

  test.each([
    ["a narrow container", 500, "0px", ["name", "intent"]],
    ["a docked assistant panel beside a wide container", 1200, "440px", ["name", "intent"]],
    ["a wide container", 1200, "0px", ["name", "gives", "intent"]],
  ])("%s decides on hideWhenDocked only", (_name, containerWidth, panelWidth, shown) => {
    mountDocked(containerWidth, panelWidth);
    expect(headerFields()).toEqual(shown);
  });

  test("the panel docking after mount hides the column although the table width never changes", async () => {
    const shell = mountDocked(1200);
    expect(headerFields()).toContain("gives");
    shell.style.setProperty(PANEL_WIDTH, "440px");
    await act(async () => {
      document.documentElement.style.setProperty(PANEL_WIDTH, "440px");
    });
    await waitFor(() => expect(headerFields()).toStrictEqual(["name", "intent"]));
  });
});

describe("DataTable of a list screen inside a dashboard column on a wide viewport", () => {
  const embedded = (table: ReactElement) => (
    <EmbeddedScreenProvider>{table}</EmbeddedScreenProvider>
  );

  test.each([
    ["a side column shows cards", 376, embedded, false],
    ["the main column keeps the table", 900, embedded, true],
    ["a narrow table outside a dashboard stays a table", 376, undefined, true],
  ])("%s", (_name, width, frame, isTable) => {
    measureWidths(() => width);
    mountTable({ columns, rows }, 1440, frame);
    expect(screen.queryByRole("table") !== null).toBe(isTable);
    expect(byId("t").textContent).toContain("Linz");
  });

  test("a multiline title column may use two lines on its card", () => {
    measureWidths(() => 376);
    const [title, ...rest] = columns;
    if (title === undefined) throw new Error("the fixture has no columns");
    mountTable({ columns: [{ ...title, multiline: true }, ...rest], rows }, 1440, embedded);
    expect(document.querySelectorAll(".line-clamp-2").length).toBe(rows.length);
  });
});
