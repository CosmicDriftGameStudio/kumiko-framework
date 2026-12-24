import { afterEach, describe, expect, mock, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import type { ComponentProps, ReactNode } from "react";
import type { ListColumnViewModel, ListRowViewModel } from "../../headless/index.ts";
import type { DataTableProps } from "../../primitives.tsx";
import { createStubNav } from "../../testing.ts";
import { cleanup, fireEvent, render, screen, within } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { NativeDataTable } = await import("../data-table.tsx");
const { RowDetailContext, RowsOpenOwnPageContext } = await import("../row-detail-store.ts");
const { RowDetailView } = await import("../row-detail.tsx");
const { NavProvider } = await import("../../app/nav.tsx");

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

function addPart(onTrigger: (row: ListRowViewModel) => void | Promise<void> = () => {}) {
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

type OpenDetail = NonNullable<ComponentProps<typeof RowDetailContext>["value"]>;
type Detail = Parameters<OpenDetail>[0];

async function openPage(list: ReactNode, rowId: string): Promise<Detail> {
  const openDetail = mock((_detail: Detail) => {});
  render(<RowDetailContext value={openDetail}>{list}</RowDetailContext>);
  await userEvent.setup().click(screen.getByTestId(`row-${rowId}-open`));
  const detail = openDetail.mock.calls[0]?.[0];
  if (detail === undefined) throw new Error("the row opened no page");
  cleanup();
  return detail;
}

function renderPage(detail: Detail, onActionDone = () => {}): void {
  cleanup();
  render(<RowDetailView detail={detail} onActionDone={onActionDone} />);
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

describe("an expandable native row where rows have a detail page", () => {
  test("shows no toggle and no opened content in the list", () => {
    render(
      <RowDetailContext value={() => {}}>
        <NativeDataTable {...expandable(true)} rowActions={[addPart()]} />
      </RowDetailContext>,
    );
    expect(screen.queryByTestId("row-p1-toggle")).toBeNull();
    expect(screen.queryByTestId("row-p1-expansion")).toBeNull();
    expect(screen.queryByTestId("row-p1-button-add-part")).toBeNull();
  });

  test("keeps the toggle where rows open a page of their own", () => {
    render(
      <RowDetailContext value={() => {}}>
        <RowsOpenOwnPageContext value>
          <NativeDataTable {...expandable(true)} />
        </RowsOpenOwnPageContext>
      </RowDetailContext>,
    );
    screen.getByTestId("row-p1-toggle");
    screen.getByTestId("row-p1-expansion");
  });

  async function openProductPage(
    onTrigger = mock((_row: ListRowViewModel): void | Promise<void> => {}),
  ) {
    const table = { ...expandable(false), rowActions: [addPart(onTrigger)] };
    const openInner = mock((_detail: Detail) => {});
    const detail = await openPage(<NativeDataTable {...table} expandedRowsTitle="Parts" />, "p1");
    const related = detail.related && { ...detail.related, openDetail: openInner };
    renderPage({ ...detail, related });
    return { onTrigger, openInner, card: within(screen.getByTestId("row-detail-related")) };
  }

  test("draws the sub-list and the add row in one card on the row's page", async () => {
    const { onTrigger, card } = await openProductPage();
    screen.getByText("Parts");
    expect(card.getByTestId("row-c1").textContent).toBe("APIDown›");
    expect(screen.getAllByTestId("row-detail-action-add-part")).toHaveLength(1);
    await userEvent.setup().click(card.getByTestId("row-detail-action-add-part"));
    expect(onTrigger.mock.calls.map(([row]) => row.id)).toEqual(["p1"]);
  });

  test("a second tap on the add row waits for the running write", async () => {
    const onTrigger = mock((_row: ListRowViewModel) => new Promise<void>(() => {}));
    const { card } = await openProductPage(onTrigger);
    fireEvent.click(card.getByTestId("row-detail-action-add-part"));
    fireEvent.click(card.getByTestId("row-detail-action-add-part"));
    expect(onTrigger).toHaveBeenCalledTimes(1);
  });

  test("a row opened under its parent in the list names the parent without leading back", async () => {
    const rowActions = [{ id: "check", label: "Check", onTrigger: () => {} }];
    const detail = await openPage(
      <RowsOpenOwnPageContext value>
        <NativeDataTable {...expandable(true, { rowActions })} />
      </RowsOpenOwnPageContext>,
      "c1",
    );
    renderPage(detail);
    screen.getByText("Belongs to");
    expect(screen.queryByRole("link", { name: "Belongs to, Portal" })).toBeNull();
  });

  test("a sub-list row opens its own page, which names the parent and leads back", async () => {
    const { openInner, card } = await openProductPage();
    await userEvent.setup().click(card.getByTestId("row-c1-open"));
    const inner = openInner.mock.calls[0]?.[0];
    if (inner === undefined) throw new Error("the row opened no page");
    const goBack = mock(() => {});
    renderPage(inner, goBack);
    await userEvent.setup().click(screen.getByRole("link", { name: "Belongs to, Portal" }));
    expect(goBack).toHaveBeenCalledTimes(1);
  });
});

describe("a phone row description", () => {
  const phoneRow = {
    summaryField: "summary",
    link: { titleField: "incident", screen: "incident-detail", entityIdField: "incidentId" },
    pageStatusField: "state",
  };
  const hit: ListRowViewModel = {
    id: "p1",
    values: {
      ...product.values,
      summary: "API is down",
      state: "Down",
      incident: "Outage",
      incidentId: "i1",
    },
  };
  const calm: ListRowViewModel = { id: "p2", values: { ...plain.values, summary: "" } };

  test("replaces the subtitle with the summary where the row has one", () => {
    render(<NativeDataTable columns={columns} rows={[hit, calm]} phoneRow={phoneRow} />);
    expect(screen.getByTestId("row-p1").textContent).toBe("PortalAPI is down");
    expect(screen.getByTestId("row-p2").textContent).toBe("ArchiveOperational");
  });

  const navigate = mock((_target: object) => {});
  const list = (
    <NavProvider value={createStubNav({ navigate })}>
      <NativeDataTable
        columns={columns}
        rows={[hit, calm]}
        phoneRow={phoneRow}
        rowActions={[{ id: "edit", label: "Edit", onTrigger: () => {} }]}
      />
    </NavProvider>
  );
  const fieldsOf = (detail: Detail) => detail.entries.map((entry) => entry.field);

  test("puts the status line and the link card on the page of a row that names a target", async () => {
    const detail = await openPage(list, "p1");
    expect(fieldsOf(detail)).not.toContain("status");
    renderPage(detail);
    expect(screen.getByTestId("row-detail-status").textContent).toBe("Down");
    await userEvent.setup().click(screen.getByTestId("row-detail-link"));
    expect(navigate).toHaveBeenCalledWith({ screenId: "incident-detail", entityId: "i1" });
  });

  test("a row without a target keeps its status column and has no link card", async () => {
    const detail = await openPage(list, "p2");
    expect(detail.link).toBeUndefined();
    expect(fieldsOf(detail)).toContain("status");
  });
});
