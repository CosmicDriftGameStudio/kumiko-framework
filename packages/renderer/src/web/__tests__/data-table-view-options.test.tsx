import { describe, expect, mock, test } from "bun:test";
import type { ComponentProps } from "react";
import type { DataTableViewOptions } from "../../data-table-view-types.ts";
import { DataTable } from "./_primitives-helpers.tsx";
import { atViewportWidth, fireEvent, render, screen, within } from "./test-utils.tsx";

const columns = [
  { field: "name", label: "Name", type: "string" as const, sortable: false },
  { field: "city", label: "City", type: "string" as const, sortable: false },
  { field: "age", label: "Age", type: "number" as const, sortable: false },
];
const rows = [{ id: "r1", values: { name: "Ada", city: "Wien", age: 36 } }];

const shown = (field: string) => ({ field, visible: true });
const hidden = (field: string) => ({ field, visible: false });

function view(overrides: Partial<DataTableViewOptions> = {}): DataTableViewOptions {
  return {
    columns: [shown("name"), shown("city"), shown("age")],
    onColumnsChange: () => {},
    density: "comfortable",
    onDensityChange: () => {},
    viewIsDefault: true,
    onViewReset: () => {},
    ...overrides,
  };
}

const reorderedView = () => view({ columns: [shown("age"), hidden("city"), shown("name")] });

function renderTable(props: Partial<ComponentProps<typeof DataTable>>) {
  return render(<DataTable columns={columns} rows={rows} testId="t" {...props} />);
}

function headerFields(): string[] {
  return Array.from(document.querySelectorAll("th[data-testid^='column-']"))
    .map((th) => th.getAttribute("data-testid")?.replace("column-", "") ?? "")
    .filter((field) => columns.some((c) => c.field === field));
}

describe("DataTable view options", () => {
  test("hidden columns disappear and the saved order applies in the table layout", () => {
    renderTable({ view: reorderedView() });
    expect(headerFields()).toEqual(["age", "name"]);
    expect(screen.queryByTestId("cell-r1-city")).toBeNull();
  });

  test("below md visibility applies but the order does not", () => {
    atViewportWidth(500, () => {
      renderTable({ view: reorderedView() });
      expect(screen.queryByTestId("cell-r1-city")).toBeNull();
      expect(screen.getByTestId("cell-r1-name").className).toContain("font-semibold");
    });
  });

  test("compact density shrinks the row, comfortable and no view add nothing", () => {
    const { unmount } = renderTable({ scrollBody: true, view: view({ density: "compact" }) });
    expect(screen.getByTestId("row-r1").className).toContain("h-8");
    expect(screen.getByTestId("row-r1").className).not.toContain("h-[50px]");
    unmount();
    renderTable({ scrollBody: true, view: view() });
    expect(screen.getByTestId("row-r1").className).toContain("h-[50px]");
  });

  test("the view menu toggles a column and keeps the last visible one", () => {
    const onColumnsChange = mock();
    const onlyName = [shown("name"), hidden("city"), hidden("age")];
    renderTable({ view: view({ onColumnsChange, columns: onlyName }) });
    fireEvent.click(screen.getByTestId("list-view-menu"));
    const panel = within(screen.getByTestId("list-view-menu-content"));
    const checkboxes = panel.getAllByRole("checkbox");
    expect(
      checkboxes[0]?.hasAttribute("disabled") ||
        checkboxes[0]?.getAttribute("aria-disabled") === "true" ||
        checkboxes[0]?.getAttribute("data-disabled") !== null,
    ).toBe(true);
    fireEvent.click(checkboxes[1] as HTMLElement);
    expect(onColumnsChange).toHaveBeenCalledWith([shown("name"), shown("city"), hidden("age")]);
  });

  test("move buttons reorder columns", () => {
    const onColumnsChange = mock();
    renderTable({ view: view({ onColumnsChange }) });
    fireEvent.click(screen.getByTestId("list-view-menu"));
    fireEvent.click(screen.getByLabelText("Move Name down"));
    expect(onColumnsChange).toHaveBeenCalledWith([shown("city"), shown("name"), shown("age")]);
  });

  test("resetAll calls its handler from a list with an active facet", () => {
    const onReset = mock();
    const facet = { field: "status", label: "Status", options: [{ value: "open", label: "Open" }] };
    renderTable({
      filterFacets: [facet],
      filterValues: { status: ["open"] },
      onFilterChange: () => {},
      resetAll: { active: true, onReset },
    });
    fireEvent.click(screen.getByTestId("list-reset-all"));
    expect(onReset).toHaveBeenCalledTimes(1);
  });

  const search = <input aria-label="search" />;

  test("resetAll shows without facets while something deviates and hides at the default", () => {
    const { unmount } = renderTable({
      toolbarStart: search,
      resetAll: { active: true, onReset: () => {} },
    });
    screen.getByTestId("list-reset-all");
    unmount();
    renderTable({ toolbarStart: search, resetAll: { active: false, onReset: () => {} } });
    expect(screen.queryByTestId("list-reset-all")).toBeNull();
  });

  test("below sm a search without filters shows the reset button in the bar, no filter icon", () => {
    atViewportWidth(500, () => {
      renderTable({
        scrollBody: true,
        toolbarStart: search,
        resetAll: { active: true, onReset: () => {} },
      });
      screen.getByTestId("list-reset-all");
      expect(screen.queryByTestId("t-filter-toggle")).toBeNull();
    });
  });

  test("resetAll alone opens no toolbar row, so sorting does not move the table", () => {
    renderTable({ resetAll: { active: true, onReset: () => {} } });
    expect(screen.queryByTestId("t-toolbar")).toBeNull();
    expect(screen.queryByTestId("list-reset-all")).toBeNull();
  });
});
