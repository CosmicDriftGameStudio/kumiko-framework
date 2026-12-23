import { afterEach, describe, expect, mock, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import type { ListColumnViewModel, ListRowViewModel } from "../../headless/index.ts";
import type { DataTableProps } from "../../primitives.tsx";
import { cleanup, render, screen, within } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { NativeDataTable } = await import("../data-table.tsx");
const { RowDetailContext } = await import("../row-detail-store.ts");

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
});
