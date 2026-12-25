import { describe, expect, mock, test } from "bun:test";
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
import {
  fireEvent,
  precedes,
  restoreViewportWidthAfterEach,
  screen,
  within,
} from "./test-utils.tsx";

restoreViewportWidthAfterEach();

const search = <input aria-label="search" />;

describe("DataTable sortOptions", () => {
  const sorted = (sort: TableProps["sort"], onSortChange = mock()): Partial<TableProps> => ({
    sort,
    onSortChange,
    sortOptions: [
      { field: "due", dir: "desc", label: "Urgency" },
      { field: "name", dir: "asc", label: "Customer" },
    ],
    toolbarSort: true,
  });
  const byUrgency = { field: "due", dir: "desc" } as const;
  const label = () => byId("t-sort-options-label");

  test("shows the active option in a bordered select and reports the picked one", () => {
    const onSortChange = mock();
    mountTable(sorted(byUrgency, onSortChange));
    expect(label().textContent).toContain("Urgency");
    expect(label().parentElement?.classList.contains("border")).toBe(true);
    fireEvent.change(byId("t-sort-options"), { target: { value: "name:asc" } });
    expect(onSortChange.mock.calls).toEqual([[{ field: "name", dir: "asc" }]]);
  });

  test("without a matching option only the prefix shows, no order the list is not in", () => {
    mountTable(sorted({ field: "name", dir: "desc" }));
    expect(label().textContent).not.toContain("Customer");
    expect(label().textContent).not.toContain(":");
  });

  test("the cards of a phone offer the same labelled options", () => {
    const pager = { page: 1, limit: 50, total: 60, onPageChange: () => {} };
    mountTable({ ...sorted(null), toolbarSort: undefined, pager }, PHONE);
    within(byId("t-sort")).getByText("Customer");
  });

  test("between sm and md exactly one sort select is shown", () => {
    const { container } = mountTable(sorted(byUrgency), 700);
    expect(container.querySelectorAll("select[aria-label]")).toHaveLength(1);
  });
});

describe("DataTable view menu", () => {
  const shown = (field: string) => ({ field, visible: true });
  const hidden = (field: string) => ({ field, visible: false });

  function mountView(columns: NonNullable<DataTableViewOptions["columns"]>) {
    const onColumnsChange = mock();
    mountTable({
      columns: [col("name"), col("city"), col("age", { type: "number" })],
      rows: rowsOf({ name: "Ada", city: "Wien", age: 36 }),
      view: viewOptions({ columns, onColumnsChange }),
    });
    return onColumnsChange;
  }

  test("hidden columns disappear and the saved order applies in the table", () => {
    mountView([shown("age"), hidden("city"), shown("name")]);
    expect(headerFields()).toStrictEqual(["age", "name"]);
    expect(absent("cell-r1-city")).toBe(true);
  });

  test("toggles a column and keeps the last visible one", () => {
    const onColumnsChange = mountView([shown("name"), hidden("city"), hidden("age")]);
    fireEvent.click(byId("list-view-menu"));
    const [name, city] = within(byId("list-view-menu-content")).getAllByRole("checkbox");
    expect(name?.matches(":disabled, [aria-disabled='true'], [data-disabled]")).toBe(true);
    fireEvent.click(city as HTMLElement);
    expect(onColumnsChange).toHaveBeenCalledWith([shown("name"), shown("city"), hidden("age")]);
  });

  test("move buttons reorder columns", () => {
    const onColumnsChange = mountView([shown("name"), shown("city"), shown("age")]);
    fireEvent.click(byId("list-view-menu"));
    fireEvent.click(screen.getByLabelText("Move Name down"));
    expect(onColumnsChange).toHaveBeenCalledWith([shown("city"), shown("name"), shown("age")]);
  });
});

describe("DataTable resetAll", () => {
  const resetAll = (active: boolean, onReset = mock()) => ({ resetAll: { active, onReset } });

  test("calls its handler from a list with an active facet", () => {
    const onReset = mock();
    const options = [{ value: "open", label: "Open" }];
    mountTable({
      filterFacets: [{ field: "status", label: "Status", options }],
      filterValues: { status: ["open"] },
      onFilterChange: () => {},
      ...resetAll(true, onReset),
    });
    fireEvent.click(byId("list-reset-all"));
    expect(onReset).toHaveBeenCalledTimes(1);
  });

  test.each([
    ["shows without facets while something deviates", true],
    ["hides at the default", false],
  ])("%s", (_name, active) => {
    mountTable({ toolbarStart: search, ...resetAll(active) });
    expect(absent("list-reset-all")).toBe(!active);
  });

  test("below sm a search without filters shows the button in the bar, no filter icon", () => {
    mountTable({ scrollBody: true, toolbarStart: search, ...resetAll(true) }, PHONE);
    byId("list-reset-all");
    expect(absent("t-filter-toggle")).toBe(true);
  });

  test("alone it opens no toolbar row, so sorting does not move the table", () => {
    mountTable(resetAll(true));
    expect(absent("t-toolbar")).toBe(true);
    expect(absent("list-reset-all")).toBe(true);
  });
});

describe("DataTable description placement", () => {
  const described = {
    toolbarDescription: "Explains the section",
    toolbarEnd: <button type="button">Act</button>,
  };

  test.each([
    ["embedded", false],
    ["full-height", true],
  ])(
    "with only actions an %s table puts the description first in their row",
    (_mode, scrollBody) => {
      mountTable({ ...described, scrollBody });
      const action = screen.getByRole("button", { name: "Act" });
      const description = byId("t-description");
      expect(byId("t-toolbar").contains(description)).toBe(true);
      expect(byId("t-toolbar").contains(action)).toBe(true);
      expect(precedes(description, action)).toBe(true);
      expect(classesOf("t-toolbar")).toEqual(
        expect.arrayContaining(["justify-between", "flex-wrap"]),
      );
      expect(classesOf("t-description")).toContain("flex-1");
      expect(classesOf("t-description")).not.toContain("pb-2");
    },
  );

  test.each([
    ["an embedded table keeps the description above", false, "t-description", "t-toolbar"],
    ["a full-height list keeps the description below", true, "t-toolbar", "t-description"],
  ])("with search %s the toolbar", (_name, scrollBody, upper, lower) => {
    mountTable({ ...described, scrollBody, toolbarStart: search });
    expect(byId("t-toolbar").contains(byId("t-description"))).toBe(false);
    expect(precedes(byId(upper), byId(lower))).toBe(true);
  });

  test("inside an embedded screen the merged full-height row has no horizontal inset", () => {
    mountTable({ ...described, scrollBody: true }, WIDE, (table) => (
      <EmbeddedScreenProvider>{table}</EmbeddedScreenProvider>
    ));
    expect(classesOf("t-toolbar")).toContain("px-0");
    expect(classesOf("t-toolbar")).not.toContain("px-6");
  });
});
