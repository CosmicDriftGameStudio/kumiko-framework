import { afterEach, describe, expect, mock, test } from "bun:test";
import { act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ContextType, ReactNode } from "react";
import type { DataTableProps } from "../../primitives.tsx";
import { cleanup, render, screen, within } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { NativeDataTable } = await import("../data-table.tsx");
const { NativeButton } = await import("../button.tsx");
const { RowDetailView } = await import("../row-detail.tsx");
const { RowDetailContext } = await import("../row-detail-store.ts");
const { ScreenHeaderContext } = await import("../screen-header.ts");
const { ScreenTitleContext } = await import("../screen-title-context.ts");
const { LEASE_COLUMNS, LEASE_ROWS } = await import("../test-setup/lease-fixture.ts");

afterEach(cleanup);

type RowDetail = Parameters<NonNullable<ContextType<typeof RowDetailContext>>>[0];

function openedDetail(openDetail: ReturnType<typeof mock>): RowDetail {
  const detail: RowDetail | undefined = openDetail.mock.calls[0]?.[0];
  if (detail === undefined) throw new Error("no detail was opened");
  return detail;
}

describe("a row with actions and no opener", () => {
  test("tapping it opens the detail page with columns and actions, and has no menu", async () => {
    const openDetail = mock((_detail: RowDetail) => {});
    const onTrigger = mock(() => {});
    render(
      <RowDetailContext value={openDetail}>
        <NativeDataTable
          columns={LEASE_COLUMNS}
          rows={LEASE_ROWS}
          rowActions={[{ id: "print", label: "Drucken", onTrigger }]}
        />
      </RowDetailContext>,
    );
    expect(screen.queryByRole("button", { name: "More actions" })).toBeNull();
    await userEvent.setup().click(screen.getByTestId("row-l3-open"));
    expect(openDetail).toHaveBeenCalledTimes(1);

    const onActionDone = mock(() => {});
    render(<RowDetailView detail={openedDetail(openDetail)} onActionDone={onActionDone} />);
    screen.getByTestId("row-detail");
    expect(openedDetail(openDetail).title).toBe("Familie Yilmaz");
    within(screen.getByTestId("row-detail-entry-tenant")).getByText("Familie Yilmaz");
    within(screen.getByTestId("row-detail-entry-status")).getByText("Gekündigt");
    await act(async () => {
      await userEvent.setup().click(screen.getByTestId("row-detail-action-print"));
    });
    expect(onTrigger).toHaveBeenCalledWith(LEASE_ROWS[2]);
    expect(onActionDone).toHaveBeenCalledTimes(1);
  });

  test("a danger action in the detail page asks first and sits in its own group", async () => {
    const onTrigger = mock(() => {});
    const openDetail = mock((_detail: RowDetail) => {});
    render(
      <RowDetailContext value={openDetail}>
        <NativeDataTable
          columns={LEASE_COLUMNS}
          rows={LEASE_ROWS}
          rowActions={[{ id: "delete", label: "Löschen", style: "danger", onTrigger }]}
        />
      </RowDetailContext>,
    );
    await userEvent.setup().click(screen.getByTestId("row-l1-open"));
    cleanup();
    render(<RowDetailView detail={openedDetail(openDetail)} onActionDone={() => {}} />);
    await userEvent.setup().click(screen.getByTestId("row-detail-action-delete"));
    expect(onTrigger).not.toHaveBeenCalled();
  });

  test("without a navigation to push into, the row keeps its menu", () => {
    render(
      <NativeDataTable
        columns={LEASE_COLUMNS}
        rows={LEASE_ROWS}
        rowActions={[{ id: "print", label: "Drucken", onTrigger: mock(() => {}) }]}
      />,
    );
    screen.getAllByRole("button", { name: "More actions" });
  });
});

describe("a row with its own opener", () => {
  test("keeps the menu and opens through the opener, not the detail page", async () => {
    const openDetail = mock((_detail: RowDetail) => {});
    const onRowClick = mock(() => {});
    render(
      <RowDetailContext value={openDetail}>
        <NativeDataTable
          columns={LEASE_COLUMNS}
          rows={LEASE_ROWS}
          onRowClick={onRowClick}
          rowActions={[{ id: "print", label: "Drucken", onTrigger: mock(() => {}) }]}
        />
      </RowDetailContext>,
    );
    screen.getAllByRole("button", { name: "More actions" });
    await userEvent.setup().click(screen.getByTestId("row-l2-open"));
    expect(onRowClick).toHaveBeenCalledWith(LEASE_ROWS[1]);
    expect(openDetail).not.toHaveBeenCalled();
  });
});

describe("the time of a row", () => {
  const columns: DataTableProps["columns"] = [
    { field: "title", label: "Titel", type: "text", sortable: false },
    { field: "at", label: "Zeit", type: "timestamp", sortable: false, cardTime: true },
  ];

  test("today shows the clock time once, an older day a short date", () => {
    const nowMs = Date.now();
    const earlierToday = new Date(nowMs).toISOString();
    const clock = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(
      nowMs,
    );
    const oldMs = Date.parse("2020-01-05T10:00:00Z");
    const oldDay = new Intl.DateTimeFormat(undefined, { dateStyle: "short" }).format(oldMs);
    render(
      <NativeDataTable
        columns={columns}
        rows={[
          { id: "a", values: { id: "a", title: "Heute", at: earlierToday } },
          { id: "b", values: { id: "b", title: "Alt", at: "2020-01-05T10:00:00Z" } },
        ]}
      />,
    );
    expect(screen.getAllByText(clock)).toHaveLength(1);
    expect(screen.getAllByText(oldDay)).toHaveLength(1);
  });
});

describe("the pager", () => {
  const rows = LEASE_ROWS.slice(0, 2);

  test("is not drawn when every entry fits on one page", () => {
    render(
      <NativeDataTable
        columns={LEASE_COLUMNS}
        rows={rows}
        pager={{ page: 1, limit: 10, total: 2, onPageChange: () => {} }}
      />,
    );
    expect(screen.queryByTestId("pager-next")).toBeNull();
  });

  test("is drawn when there is more than one page", () => {
    render(
      <NativeDataTable
        columns={LEASE_COLUMNS}
        rows={rows}
        pager={{ page: 1, limit: 2, total: 5, onPageChange: () => {} }}
      />,
    );
    screen.getByTestId("pager-next");
  });
});

describe("a list that is the screen", () => {
  function inScreen(node: ReactNode, header: ContextType<typeof ScreenHeaderContext>) {
    return (
      <ScreenTitleContext value="Vorfälle">
        <ScreenHeaderContext value={header}>{node}</ScreenHeaderContext>
      </ScreenTitleContext>
    );
  }

  test("puts the create action into the header as a plus and pins the search", async () => {
    const onClick = mock(() => {});
    let headerNode: ReactNode = null;
    const enableLargeTitle = mock(() => {});
    render(
      inScreen(
        <NativeDataTable
          columns={LEASE_COLUMNS}
          rows={LEASE_ROWS}
          toolbarTitle="Vorfälle"
          toolbarStart={<span>Suchfeld</span>}
          toolbarEnd={
            <NativeButton testId="render-list-create" onClick={onClick}>
              Vorfall öffnen
            </NativeButton>
          }
        />,
        {
          setActions: (node) => {
            headerNode = node;
          },
          enableLargeTitle,
          bottomInset: 0,
        },
      ),
    );
    expect(enableLargeTitle).toHaveBeenCalled();
    expect(screen.queryByText("Vorfall öffnen")).toBeNull();
    within(screen.getByTestId("list-search")).getByText("Suchfeld");
    render(<div>{headerNode}</div>);
    await userEvent.setup().click(screen.getByRole("button", { name: "Vorfall öffnen" }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
