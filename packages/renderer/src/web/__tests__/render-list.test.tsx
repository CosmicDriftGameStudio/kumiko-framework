import { afterEach, beforeEach, describe, expect, type Mock, mock, spyOn, test } from "bun:test";
import { useState } from "react";
import type { ExtensionSectionProps } from "../../index.ts";
import { type DataTableProps, PrimitivesProvider } from "../../primitives.tsx";
import { createStubPrimitives } from "../../testing.ts";
import { PageHeaderSlotProvider } from "../layout/page-header-slot.tsx";
import { ShellHeader } from "../layout/shell-header.tsx";
import { mountList } from "./_render-list-stage.tsx";
import { fireEvent, renderWithSidebar, screen } from "./test-utils.tsx";

const rows = [{ id: "r1", title: "Foo", status: "open" }];

describe("columns and rows", () => {
  test("a column marked onlyWhenDiffering goes away when every row says the same", () => {
    const columns = ["title", { field: "status", onlyWhenDiffering: true as const }];
    const { update } = mountList({
      columns,
      rows: [...rows, { id: "r2", title: "Bar", status: "open" }],
    });
    expect(screen.queryByTestId("column-status")).toBeNull();
    update({ rows: [...rows, { id: "r2", title: "Bar", status: "done" }] });
    expect(screen.queryByTestId("column-status")).not.toBeNull();
  });

  test("a header cell per column, labelled via translate, only sortable ones marked", () => {
    mountList({ rows, translate: (key) => `T(${key})` });
    const title = screen.getByTestId("column-title");
    const status = screen.getByTestId("column-status");
    expect(title.textContent).toBe("T(tasks:entity:task:field:title)");
    expect(status.textContent).toBe("T(tasks:entity:task:field:status)");
    expect(title.getAttribute("data-sortable")).toBe("true");
    expect(status.getAttribute("data-sortable")).toBeNull();
  });

  test("onRowClick gets the view model of the row", () => {
    const onRowClick = mock();
    mountList({ rows, onRowClick });
    fireEvent.click(screen.getByTestId("row-r1"));
    expect(onRowClick).toHaveBeenCalledTimes(1);
    expect(onRowClick.mock.lastCall?.[0]).toMatchObject({ id: "r1", values: { title: "Foo" } });
  });

  test("an unknown field in a column fails loud, the boot validator missed it", () => {
    expect(() => mountList({ columns: ["ghost"], rows: [{ id: "r1", ghost: "x" }] })).toThrow(
      /unknown field "ghost"/,
    );
  });
});

const ListHeader = ({ entityName, entityId, screenId }: ExtensionSectionProps) => (
  <div data-testid="list-header-slot">{`${entityName} ${entityId} ${screenId}`}</div>
);

const Counter = () => {
  const [count, setCount] = useState(0);
  return (
    <button type="button" onClick={() => setCount(count + 1)}>
      {count}
    </button>
  );
};

const headerSlots: DataTableProps["headerSlot"][] = [];
const CapturingTable = ({ headerSlot }: DataTableProps) => {
  headerSlots.push(headerSlot);
  return null;
};

describe("slots.header", () => {
  let warn: Mock<typeof console.warn>;
  beforeEach(() => {
    warn = spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    warn.mockRestore();
  });

  test("the component renders once, in the toolbar, and learns which list it filters", () => {
    mountList({ headerSlot: "header", extensions: { header: ListHeader } });
    const header = screen.getByTestId("list-header-slot");
    // A list has no record, so the id is null; the screen id drives the url filter state.
    expect(header.textContent).toBe("task null tasks:screen:task-list");
    expect(screen.getByTestId("render-list-table-toolbar").contains(header)).toBe(true);
  });

  test("the component keeps its state when notices appear and disappear", () => {
    const { update } = mountList({ headerSlot: "header", extensions: { header: Counter } });
    const counter = screen.getByRole("button", { name: "0" });
    fireEvent.click(counter);
    expect(counter.textContent).toBe("1");
    for (const notices of [<p key="failed">failed</p>, undefined]) {
      update({ notices });
      expect(screen.getByRole("button", { name: "1" })).toBe(counter);
    }
  });

  test("without the slot nothing renders", () => {
    mountList({ extensions: { header: ListHeader } });
    expect(screen.queryByTestId("list-header-slot")).toBeNull();
  });

  test("an unregistered component leaves the slot empty and warns", () => {
    headerSlots.length = 0;
    mountList({
      headerSlot: "missing",
      around: (list) => (
        <PrimitivesProvider value={createStubPrimitives({ DataTable: CapturingTable })}>
          {list}
        </PrimitivesProvider>
      ),
    });
    expect(headerSlots.length).toBeGreaterThan(0);
    expect(headerSlots.at(-1)).toBeUndefined();
    expect(String(warn.mock.calls[0]?.[0])).toContain('"missing"');
  });
});

// A screen like the audit log declares a dateRange facet and nothing else, so the toolbar has to
// show it without any option facet next to it.
describe("dateRange facet", () => {
  const bound = (name: "from" | "to") => screen.getByTestId(`facet-daterange-createdAt-${name}`);

  test("as the only facet it shows both date inputs", () => {
    const dateRangeFacets = [{ field: "createdAt", label: "When", from: "", to: "" }];
    mountList({ rows, dateRangeFacets, onDateRangeChange: () => {} });
    expect(bound("from").getAttribute("type")).toBe("date");
    expect(bound("to").getAttribute("type")).toBe("date");
  });

  test("a picked bound is reported and limits the other one, so no range is inverted", () => {
    const onDateRangeChange = mock();
    const dateRangeFacets = [{ field: "createdAt", label: "When", from: "2020-06-10", to: "" }];
    mountList({ rows, dateRangeFacets, onDateRangeChange });
    expect(bound("to").getAttribute("min")).toBe("2020-06-10");
    fireEvent.change(bound("to"), { target: { value: "2020-06-14" } });
    expect(onDateRangeChange).toHaveBeenCalledWith("createdAt", "to", "2020-06-14");
  });
});

describe("empty list", () => {
  const onCreate = () => {};
  const invitation = "Create the first one to get started.";

  test("the default box offers the create button, without table and entry count", () => {
    mountList({ onCreate });
    screen.getByTestId("render-list-table-empty");
    screen.getByText("No entries yet.");
    screen.getByText(invitation);
    screen.getByTestId("render-list-empty-create");
    expect(screen.queryByTestId("render-list-table")).toBeNull();
    expect(screen.queryByTestId("render-list-footer")).toBeNull();
    expect(screen.queryByTestId("render-list-footer-count")).toBeNull();
  });

  test("a custom emptyState overrides the default box", () => {
    mountList({ emptyState: <span data-testid="custom-empty" /> });
    screen.getByTestId("custom-empty");
  });

  test("a blocked create prints its reason once, under the disabled button", () => {
    mountList({ onCreate, createDisabledReason: "Limit reached" });
    expect(screen.getByTestId("render-list-empty-create").hasAttribute("disabled")).toBe(true);
    expect(screen.getByTestId("render-list-empty-create-reason").textContent).toBe("Limit reached");
  });

  test("an authored box replaces title and hint but keeps the create button", () => {
    const description = "Leases appear after activation.";
    mountList({ onCreate, emptyContent: { title: "No leases open", description } });
    screen.getByText("No leases open");
    screen.getByText(description);
    expect(screen.queryByText(invitation)).toBeNull();
    screen.getByTestId("render-list-empty-create");
  });

  test("the authored action button triggers its handler", () => {
    const onPress = mock();
    const action = { id: "import", label: "Import leases", onPress };
    mountList({ emptyContent: { title: "No leases open", action } });
    fireEvent.click(screen.getByTestId("render-edit-action-import"));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  test("a narrowed list says nothing matches instead of inviting to create", () => {
    mountList({ onCreate, narrowed: true, emptyContent: { title: "No leases open" } });
    screen.getByText("No entries match the current search or filters.");
    expect(screen.queryByText("No leases open")).toBeNull();
    expect(screen.queryByTestId("render-list-empty-create")).toBeNull();
  });

  test("with create in the page header the box shows no second create button", () => {
    mountList({
      onCreate,
      into: renderWithSidebar,
      around: (list) => (
        <PageHeaderSlotProvider>
          <ShellHeader schema={{ features: [] }} />
          {list}
        </PageHeaderSlotProvider>
      ),
    });
    screen.getByTestId("render-list-create");
    screen.getByText("No entries yet.");
    expect(screen.queryByTestId("render-list-empty-create")).toBeNull();
  });

  test("records nested under the rows count towards offering the search field", () => {
    const { container } = mountList({ searchable: true, rows, totalWithNested: 14 });
    expect(container.querySelector("#render-list-search")).not.toBeNull();
  });

  test("the description has its own row below the toolbar", () => {
    const text = "Open leases of the current month";
    const { container } = mountList({
      searchable: true,
      description: text,
      rows: Array.from({ length: 6 }, (_, i) => ({ id: `r${i}`, title: "Foo" })),
    });
    const description = screen.getByTestId("render-list-table-description");
    expect(description.textContent).toBe(text);
    expect(container.querySelector("#render-list-search")).not.toBeNull();
    expect(screen.getByTestId("render-list-table-toolbar").contains(description)).toBe(false);
  });

  test.each([true, false])(
    "the description is spaced and set like a form, search: %s",
    (searchable) => {
      mountList({ searchable, description: "Open leases" });
      const { className } = screen.getByTestId("render-list-table-description");
      expect(className).toContain("pb-2");
      expect(className).toContain("text-sm");
    },
  );
});
