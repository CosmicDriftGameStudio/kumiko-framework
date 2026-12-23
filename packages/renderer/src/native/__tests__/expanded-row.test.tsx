import { afterEach, describe, expect, mock, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import type { ListColumnViewModel, ListRowViewModel } from "../../headless/index.ts";
import type { DataTableProps } from "../../primitives.tsx";
import { cleanup, render, screen, within } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { NativeDataTable } = await import("../data-table.tsx");
const { RowDetailContext } = await import("../row-detail-store.ts");
const { RowSelectionContext } = await import("../row-selection.ts");

afterEach(cleanup);

const columns: readonly ListColumnViewModel[] = [
  { field: "name", label: "Name", type: "text", sortable: false, cardTitle: true },
  {
    field: "status",
    label: "Status",
    type: "text",
    sortable: false,
    cardBadge: true,
    badgeDetailField: "partsAffected",
  },
];
const product: ListRowViewModel = {
  id: "p1",
  values: { name: "Portal", status: "Operational", partsAffected: "1 of 4 parts affected" },
};
const plain: ListRowViewModel = { id: "p2", values: { name: "Archive", status: "Operational" } };
const part: ListRowViewModel = { id: "c1", values: { name: "API", status: "Down" } };

function addPart(onTrigger = mock((_row: ListRowViewModel) => {})) {
  return { id: "add-part", label: "Add part", display: "button" as const, onTrigger };
}

function expandable(expanded: boolean, inner: Partial<DataTableProps> = {}): DataTableProps {
  return {
    columns,
    rows: [product, plain],
    expandedRowIds: new Set(expanded ? ["p1"] : []),
    onToggleRowExpanded: () => {},
    renderExpandedRow: () => (
      <NativeDataTable testId="parts" columns={columns} rows={[part]} {...inner} />
    ),
  };
}

describe("a native row with a status detail", () => {
  test("shows it behind the status, a row without one stays as it was", () => {
    render(<NativeDataTable columns={columns} rows={[product, plain]} />);
    expect(screen.getByTestId("row-p1").textContent).toContain(
      "Operational · 1 of 4 parts affected",
    );
    expect(screen.getByTestId("row-p2").textContent).toBe("ArchiveOperational");
    // react-native-web: one line is `nowrap`, two lines wrap.
    const line = screen.getByText("1 of 4 parts affected").parentElement;
    expect(line === null ? "" : getComputedStyle(line).whiteSpace).not.toBe("nowrap");
  });

  test("a muted row does not lift its status detail above the rest", () => {
    const colorOf = (id: string) =>
      getComputedStyle(within(screen.getByTestId(id)).getByText("1 of 4 parts affected")).color;
    const twin = { ...product, id: "p3" };
    render(
      <NativeDataTable
        columns={columns}
        rows={[product, twin]}
        rowMuted={(row) => row.id === "p3"}
      />,
    );
    expect(colorOf("row-p1")).not.toBe(colorOf("row-p3"));
  });
});

describe("an expandable native row", () => {
  test("keeps its button out of the closed row and draws it below the opened content", async () => {
    const onTrigger = mock((_row: ListRowViewModel) => {});
    const rowActions = [addPart(onTrigger)];
    const { rerender } = render(<NativeDataTable {...expandable(false)} rowActions={rowActions} />);
    expect(screen.queryByTestId("row-p1-button-add-part")).toBeNull();

    rerender(<NativeDataTable {...expandable(true)} rowActions={rowActions} />);
    const button = within(screen.getByTestId("row-p1-expansion")).getByTestId(
      "row-p1-button-add-part",
    );
    expect(
      screen.getByTestId("parts").compareDocumentPosition(button) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    await userEvent.setup().click(button);
    expect(onTrigger.mock.calls.map(([row]) => row.id)).toEqual(["p1"]);
  });

  test("a row that does not expand keeps its button at its end", () => {
    render(<NativeDataTable columns={columns} rows={[product]} rowActions={[addPart()]} />);
    within(screen.getByTestId("row-p1")).getByTestId("row-p1-button-add-part");
  });

  test("the detail page of an inner row names the row it belongs to", async () => {
    const openDetail = mock((_detail: { readonly entries: readonly object[] }) => {});
    const edit = { id: "edit", label: "Edit", onTrigger: () => {} };
    render(
      <RowDetailContext value={openDetail}>
        <NativeDataTable {...expandable(true, { rowActions: [edit] })} rowActions={[edit]} />
      </RowDetailContext>,
    );
    const user = userEvent.setup();
    await user.click(screen.getByTestId("row-c1-open"));
    await user.click(screen.getByTestId("row-p1-open"));
    const [inner, outer] = openDetail.mock.calls.map(([detail]) => detail.entries);
    expect(inner?.[0]).toMatchObject({ label: "Belongs to", value: "Portal" });
    expect(outer).toEqual([
      expect.objectContaining({
        field: "status",
        value: "Operational · 1 of 4 parts affected",
      }),
    ]);
  });

  test("a tap on an inner row opens it while the outer list selects", async () => {
    const openDetail = mock((_detail: { readonly title: string }) => {});
    const toggle = mock((_id: string) => {});
    const edit = { id: "edit", label: "Edit", onTrigger: () => {} };
    render(
      <RowDetailContext value={openDetail}>
        <RowSelectionContext value={{ selecting: true, selectedIds: new Set(), toggle }}>
          <NativeDataTable {...expandable(true, { rowActions: [edit] })} rowActions={[edit]} />
        </RowSelectionContext>
      </RowDetailContext>,
    );
    await userEvent.setup().click(screen.getByTestId("row-c1-open"));
    expect(toggle).not.toHaveBeenCalled();
    expect(openDetail.mock.calls.map(([detail]) => detail.title)).toEqual(["API"]);
  });

  test("the inner list keeps its groups: heading, rows, folding and loading more", async () => {
    const onHeaderVisible = mock((_key: string) => {});
    const onToggle = mock((_key: string) => {});
    const onLoadMore = mock((_key: string) => {});
    const group = {
      count: 3,
      measures: [],
      loading: false,
      collapsed: false,
      hasMore: false,
      rowCount: 0,
    };
    render(
      <NativeDataTable
        {...expandable(true, {
          serverGroups: {
            field: "status",
            groups: [
              { ...group, key: "down", value: "Down", rowCount: 1, hasMore: true },
              { ...group, key: "done", value: "Done", collapsed: true },
            ],
            totalCount: 6,
            onHeaderVisible,
            onToggle,
            onLoadMore,
          },
        })}
      />,
    );
    const parts = within(screen.getByTestId("parts"));
    parts.getByTestId("row-c1");
    expect(onHeaderVisible.mock.calls.map(([key]) => key)).toEqual(["down", "done"]);
    const user = userEvent.setup();
    await user.click(parts.getByTestId("list-section-done"));
    await user.click(parts.getByTestId("list-section-down-more"));
    expect(onToggle).toHaveBeenCalledWith("done");
    expect(onLoadMore).toHaveBeenCalledWith("down");
  });

  test("an inner list without rows sets its empty text off from the card's edge", () => {
    render(
      <NativeDataTable
        {...expandable(true, { rows: [], emptyState: <span>No parts yet</span> })}
      />,
    );
    const box = screen.getByText("No parts yet").parentElement;
    expect(box === null ? "" : getComputedStyle(box).padding).toBe("16px");
  });

  test("the inner list loads its next page through a button", async () => {
    const onReachEnd = mock(() => {});
    const { rerender } = render(
      <NativeDataTable {...expandable(true, { onReachEnd, hasMore: true })} />,
    );
    await userEvent.setup().click(screen.getByRole("button", { name: "Load more" }));
    expect(onReachEnd).toHaveBeenCalledTimes(1);
    rerender(<NativeDataTable {...expandable(true, { onReachEnd, hasMore: false })} />);
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  test("the inner list draws a replacement body instead of its rows", () => {
    render(<NativeDataTable {...expandable(true, { bodyOverride: <span>Photos</span> })} />);
    screen.getByText("Photos");
    expect(screen.queryByTestId("row-c1")).toBeNull();
  });
});
