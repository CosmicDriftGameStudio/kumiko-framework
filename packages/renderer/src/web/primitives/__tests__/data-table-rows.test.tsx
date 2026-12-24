import { afterEach, describe, expect, mock, test } from "bun:test";
import { createPortal } from "react-dom";
import type {
  DataTableServerGroup,
  DataTableServerGroups,
} from "../../../data-table-aggregate-types.ts";
import type { DataTableBulk } from "../../../data-table-bulk-types.ts";
import { ColumnRenderersProvider } from "../../../index.ts";
import { DataTable } from "../../__tests__/_primitives-helpers.tsx";
import {
  absent,
  byId,
  col,
  mountTable,
  PHONE,
  rowsOf,
  type TableProps,
} from "../../__tests__/_table-stage.tsx";
import {
  fireEvent,
  restoreViewportWidthAfterEach,
  screen,
  within,
} from "../../__tests__/test-utils.tsx";

restoreViewportWidthAfterEach();

describe("expandable rows", () => {
  /** The stage's rows r1 (Ada) and r2 (Bob); `expanded` lists the open ones. */
  function mountExpandable(expanded: string[], props: Partial<TableProps> = {}, width?: number) {
    const onToggleRowExpanded = mock();
    mountTable(
      {
        onToggleRowExpanded,
        renderExpandedRow: (row) => <div data-testid={`content-${row.id}`}>{row.id}</div>,
        expandedRowIds: new Set(expanded),
        ...props,
      },
      width,
    );
    return onToggleRowExpanded;
  }

  test("without the expansion props there is no toggle column", () => {
    mountTable();
    expect(absent("row-r1-toggle")).toBe(true);
    expect(absent("column-expand")).toBe(true);
  });

  test.each(["r1", "r2"])("row %s starts collapsed with a toggle button", (id) => {
    mountExpandable([]);
    const toggle = byId(`row-${id}-toggle`);
    expect(toggle.tagName).toBe("BUTTON");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(absent(`row-${id}-expansion`)).toBe(true);
  });

  test("the toggle reports the row id and its label names the row", () => {
    const onToggle = mountExpandable([]);
    expect(byId("row-r1-toggle").getAttribute("aria-label")).toContain("Ada");
    fireEvent.click(byId("row-r1-toggle"));
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(onToggle).toHaveBeenCalledWith("r1");
  });

  test("an expanded row renders a full-width expansion row that the toggle controls", () => {
    mountExpandable(["r1"]);
    const toggle = byId("row-r1-toggle");
    const expansion = byId("row-r1-expansion");
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(toggle.getAttribute("aria-controls")).toBe(expansion.id);
    expect(expansion.querySelector("td")?.getAttribute("colspan")).toBe("3");
    byId("content-r1");
    expect(absent("row-r2-expansion")).toBe(true);
  });

  test("several rows can be open at once", () => {
    mountExpandable(["r1", "r2"]);
    expect(absent("row-r1-expansion")).toBe(false);
    expect(absent("row-r2-expansion")).toBe(false);
  });

  test("clicks on the toggle or inside the expansion do not trigger the row click", () => {
    const onRowClick = mock();
    const onToggle = mountExpandable(["r1"], { onRowClick });
    fireEvent.click(byId("row-r1-toggle"));
    fireEvent.click(byId("content-r1"));
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(onRowClick).not.toHaveBeenCalled();
  });

  test("keyboard events on the toggle stay inside it (no ancestor key handling)", () => {
    const onAncestorKeyDown = mock();
    mountTable(
      {
        onToggleRowExpanded: mock(),
        renderExpandedRow: () => null,
        expandedRowIds: new Set<string>(),
      },
      undefined,
      (table) => (
        // biome-ignore lint/a11y/noStaticElementInteractions: probes that key events do not bubble out of the toggle
        <div onKeyDown={onAncestorKeyDown}>{table}</div>
      ),
    );
    fireEvent.keyDown(byId("row-r1-toggle"), { key: "Enter" });
    expect(onAncestorKeyDown).not.toHaveBeenCalled();
  });

  test("a fixed-height table styles only its own header and cells, not nested tables", () => {
    mountExpandable(["r1"], { scrollBody: true });
    const { className } = byId("t");
    expect(className).toContain("[&>thead>tr>th]:sticky");
    expect(className).not.toContain("[&_th]");
    expect(className).not.toContain("[&_td]");
  });

  test("as a card the toggle sits in the row, the expansion beside it", () => {
    const onRowClick = mock();
    const onToggle = mountExpandable(["r1"], { onRowClick }, PHONE);
    const item = byId("row-r1");
    const expansion = byId("row-r1-expansion");
    expect(item.tagName).toBe("LI");
    expect(item.contains(byId("row-r1-toggle"))).toBe(true);
    expect(item.contains(expansion)).toBe(false);
    expect(expansion.tagName).toBe("LI");

    fireEvent.click(byId("row-r1-toggle"));
    fireEvent.click(byId("content-r1"));
    expect(onToggle).toHaveBeenCalledWith("r1");
    expect(onRowClick).not.toHaveBeenCalled();
  });

  test("a card's toggle label names the row by its card title, not the first column", () => {
    const columns = [col("code"), col("name", { cardTitle: true })];
    mountExpandable([], { columns, rows: rowsOf({ code: "K-17", name: "Spring" }) }, PHONE);
    const label = byId("row-r1-toggle").getAttribute("aria-label");
    expect(label).toContain("Spring");
    expect(label).not.toContain("K-17");
  });
});

function ActionCell() {
  return (
    <span>
      <button type="button" data-testid="cell-button">
        Reply
      </button>
      {createPortal(
        <button type="button" data-testid="portal-button">
          In drawer
        </button>,
        document.body,
      )}
    </span>
  );
}

test.each([
  ["a button inside a custom cell", "cell-button", 0],
  ["portaled content", "portal-button", 0],
  ["the row itself", "row-r1", 1],
])("a click on %s (%s) opens the row %d times", (_name, target, opened) => {
  const onRowClick = mock();
  const note = col("note", { renderer: { react: { __component: "ActionCell" } } });
  mountTable(
    { columns: [col("name"), note], rows: rowsOf({ name: "Ada", note: "hello" }), onRowClick },
    undefined,
    (table) => <ColumnRenderersProvider value={{ ActionCell }}>{table}</ColumnRenderersProvider>,
  );
  fireEvent.click(byId(target));
  expect(onRowClick).toHaveBeenCalledTimes(opened);
});

const ledger = {
  columns: [col("title"), col("status"), col("amount", { type: "number" })],
  rows: rowsOf(
    { title: "Rent", status: "open", amount: 900 },
    { title: "Power", status: "open", amount: 80 },
  ),
};

function group(key: string, overrides: Partial<DataTableServerGroup>): DataTableServerGroup {
  return {
    key,
    value: key,
    count: 0,
    measures: [],
    collapsed: false,
    rowCount: 0,
    hasMore: false,
    loading: false,
    ...overrides,
  };
}

/** An open group with 2 of 7 rows loaded and a collapsed one with 3 rows. */
function openAndDone() {
  return {
    field: "status",
    groups: [
      group("open", {
        count: 7,
        rowCount: 2,
        hasMore: true,
        measures: [{ field: "amount", kind: "sum", value: 4321 }],
      }),
      group("done", { count: 3, collapsed: true }),
    ],
    totalCount: 10,
    onToggle: mock(),
    onLoadMore: mock(),
    onHeaderVisible: mock(),
  } satisfies DataTableServerGroups;
}

const totals: TableProps["totals"] = {
  measures: [{ field: "amount", kind: "sum", value: 980 }],
};

describe("server groups", () => {
  test("the header shows the server count and measure, not a count of loaded rows", () => {
    mountTable({ ...ledger, serverGroups: openAndDone() });
    expect(byId("row-group-open-count").textContent).toBe("7");
    expect(byId("row-group-open-sum-amount").textContent).toContain("4,321");
    expect(byId("row-group-done-count").textContent).toBe("3");
  });

  test("rows sit under their open group; a collapsed group shows only its header", () => {
    mountTable({ ...ledger, serverGroups: openAndDone() });
    expect(byId("row-group-open-toggle").getAttribute("aria-expanded")).toBe("true");
    expect(byId("row-group-done-toggle").getAttribute("aria-expanded")).toBe("false");
    screen.getByText("Rent");
    expect(absent("row-group-done-load-more")).toBe(true);
  });

  test("toggle and load more report the group key; the global pager is gone", () => {
    const serverGroups = openAndDone();
    const pager = { page: 1, limit: 2, total: 10, onPageChange: () => undefined };
    mountTable({ ...ledger, serverGroups, pager });
    fireEvent.click(byId("row-group-done-toggle"));
    fireEvent.click(byId("row-group-open-load-more"));
    expect(serverGroups.onToggle).toHaveBeenCalledWith("done");
    expect(serverGroups.onLoadMore).toHaveBeenCalledWith("open");
    expect(absent("t-pager")).toBe(true);
  });

  test("cards show the group headers as list items and the totals card", () => {
    const serverGroups = openAndDone();
    mountTable({ ...ledger, serverGroups, totals }, PHONE);
    const header = byId("row-group-open-toggle");
    expect(header.closest("li")).not.toBeNull();
    fireEvent.click(header);
    expect(serverGroups.onToggle).toHaveBeenCalledWith("open");
    within(byId("t-cards")).getByTestId("list-totals-amount");
  });

  describe("loading on scroll", () => {
    type Observed = (entries: readonly { readonly isIntersecting: boolean }[]) => void;
    const original = Object.getOwnPropertyDescriptor(globalThis, "IntersectionObserver");

    afterEach(() => {
      if (original === undefined) Reflect.deleteProperty(globalThis, "IntersectionObserver");
      else Object.defineProperty(globalThis, "IntersectionObserver", original);
    });

    test("a header asks for its rows only once it scrolls near the viewport", () => {
      const observed: Observed[] = [];
      class FakeIntersectionObserver {
        constructor(callback: Observed) {
          observed.push(callback);
        }
        observe(): void {}
        disconnect(): void {}
      }
      Object.defineProperty(globalThis, "IntersectionObserver", {
        value: FakeIntersectionObserver,
        configurable: true,
        writable: true,
      });
      const first = openAndDone();
      const view = mountTable({ ...ledger, serverGroups: first });
      expect(first.onHeaderVisible).not.toHaveBeenCalled();
      observed[0]?.([{ isIntersecting: true }]);
      expect(first.onHeaderVisible).toHaveBeenCalledWith("open");
      expect(first.onHeaderVisible).not.toHaveBeenCalledWith("done");

      const afterFilterChange = openAndDone();
      view.rerender(<DataTable {...ledger} testId="t" serverGroups={afterFilterChange} />);
      observed[2]?.([{ isIntersecting: true }]);
      expect(afterFilterChange.onHeaderVisible).toHaveBeenCalledWith("open");
    });
  });
});

test("the totals row renders each measure under its column", () => {
  mountTable({ ...ledger, totals });
  byId("list-totals");
  expect(byId("list-totals-amount").textContent).toContain("980");
});

test("cards carry the bulk checkbox and report the selection in the bar", () => {
  const archive = {
    id: "archive",
    label: "Archive",
    appliesTo: () => true,
    writeRow: async () => ({ kind: "succeeded" as const }),
  };
  const bulk: DataTableBulk = { actions: [archive], reload: async () => {} };
  mountTable({ bulk }, PHONE);
  const card = within(byId("t-cards")).getByTestId("row-r1");
  fireEvent.click(within(card).getByTestId("row-r1-select"));
  expect(byId("bulk-selected-count").textContent).toBe("1 selected");
});
