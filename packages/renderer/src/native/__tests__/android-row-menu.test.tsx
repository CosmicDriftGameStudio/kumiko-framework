import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { act, fireEvent } from "@testing-library/react";
import type { DataTableProps } from "../../primitives.tsx";
import { cleanup, render, screen, within } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { Platform } = await import("react-native");
const { NativeDataTable } = await import("../data-table.tsx");
const { RowMenu } = await import("../row-menu.tsx");
const { SystemControlsContext } = await import("../system-controls.ts");
const { RowDetailContext, RowsOpenOwnPageContext } = await import("../row-detail-store.ts");
const { LEASE_COLUMNS, LEASE_ROWS } = await import("../test-setup/lease-fixture.ts");

afterEach(cleanup);

const originalOs = Platform.OS;
beforeEach(() => {
  Object.defineProperty(Platform, "OS", { value: "android", configurable: true });
});
afterEach(() => {
  Object.defineProperty(Platform, "OS", { value: originalOs, configurable: true });
});

function SymbolProbe({ name }: { readonly name: string }) {
  return <span data-testid={`symbol-${name}`} />;
}

const PRESS_HOLD_MS = 550;

const ROWS = LEASE_ROWS.slice(0, 2);

function renderWithDetail(table: DataTableProps, opened: string[]): void {
  render(
    <RowDetailContext value={(detail) => opened.push(detail.title)}>
      <NativeDataTable {...table} />
    </RowDetailContext>,
  );
}

function tableWith(called: string[], withActions = true): DataTableProps {
  return {
    columns: LEASE_COLUMNS,
    rows: ROWS,
    rowActions: withActions
      ? [
          {
            id: "post",
            label: "Update posten",
            onTrigger: (row) => {
              called.push(`post:${row.id}`);
            },
          },
          {
            id: "fix",
            label: "Beheben",
            onTrigger: (row) => {
              called.push(`fix:${row.id}`);
            },
          },
          {
            id: "edit",
            label: "Bearbeiten",
            onTrigger: (row) => {
              called.push(`edit:${row.id}`);
            },
          },
        ]
      : [],
  };
}

describe("Android row menu behind the vertical dots", () => {
  test("a row with a detail page shows the dots; a tap opens the three actions, an entry runs its action", () => {
    const called: string[] = [];
    const opened: string[] = [];
    renderWithDetail(tableWith(called), opened);
    const dots = screen.getByTestId("row-l1-menu");
    expect(dots.getAttribute("aria-label")).toBe("More actions");
    expect(screen.queryByText("Beheben")).toBeNull();
    fireEvent.click(dots);
    const labels = screen.getAllByRole("menuitem").map((item) => item.textContent);
    expect(labels).toEqual(["Update posten", "Beheben", "Bearbeiten"]);
    screen.getByTestId("sheet-handle");
    expect(screen.queryByTestId("row-l1-cancel")).toBeNull();
    fireEvent.click(screen.getByText("Beheben"));
    expect(called).toEqual(["fix:l1"]);
    expect(opened).toEqual([]);
  });

  test("a button action running from the row button cannot be sent again from the menu", async () => {
    let finish = (): void => {};
    const onTrigger = mock(() => new Promise<void>((resolve) => (finish = resolve)));
    render(
      <RowDetailContext value={() => {}}>
        <NativeDataTable
          columns={LEASE_COLUMNS}
          rows={ROWS.slice(0, 1)}
          rowActions={[{ id: "check-in", label: "Check in", display: "button", onTrigger }]}
        />
      </RowDetailContext>,
    );
    fireEvent.click(screen.getByTestId("row-l1-button-check-in"));
    fireEvent.click(screen.getByTestId("row-l1-menu"));
    fireEvent.click(screen.getByTestId("row-l1-action-check-in"));
    expect(onTrigger).toHaveBeenCalledTimes(1);
    await act(async () => finish());
  });

  test("a platform without the system sheet keeps the cancel entry and draws no handle", () => {
    Object.defineProperty(Platform, "OS", { value: "web", configurable: true });
    const [row] = ROWS;
    if (row === undefined) throw new Error("fixture has no rows");
    render(
      <RowMenu
        title="Mietvertrag"
        row={row}
        actions={tableWith([]).rowActions ?? []}
        testId="row-l1"
      />,
    );
    fireEvent.click(screen.getByTestId("row-l1-menu"));
    screen.getByTestId("row-l1-cancel");
    expect(screen.queryByTestId("sheet-handle")).toBeNull();
  });

  test("an action with an icon draws its symbol before the text, entries without one stay aligned", () => {
    const table = tableWith([]);
    const withIcon: DataTableProps = {
      ...table,
      rowActions: table.rowActions?.map((action, index) =>
        index === 0 ? { ...action, icon: "trash" } : action,
      ),
    };
    render(
      <SystemControlsContext.Provider value={{ Symbol: SymbolProbe }}>
        <RowDetailContext value={() => {}}>
          <NativeDataTable {...withIcon} />
        </RowDetailContext>
      </SystemControlsContext.Provider>,
    );
    fireEvent.click(screen.getByTestId("row-l1-menu"));
    const first = screen.getByTestId("row-l1-action-post");
    expect(within(first).queryByTestId("symbol-trash")).not.toBeNull();
    const second = screen.getByTestId("row-l1-action-fix");
    expect(within(second).queryByTestId("symbol-trash")).toBeNull();
    expect(second.children).toHaveLength(2);
  });

  test("tapping the row still opens the detail page", () => {
    const opened: string[] = [];
    renderWithDetail(tableWith([]), opened);
    fireEvent.click(screen.getByTestId("row-l1-open"));
    expect(opened).toHaveLength(1);
  });

  test("tapping a row of an entity with its own detail page opens that page and keeps the dots", () => {
    const opened: string[] = [];
    const clicked: string[] = [];
    render(
      <RowDetailContext value={(detail) => opened.push(detail.title)}>
        <RowsOpenOwnPageContext value={true}>
          <NativeDataTable {...tableWith([])} onRowClick={(row) => clicked.push(row.id)} />
        </RowsOpenOwnPageContext>
      </RowDetailContext>,
    );
    fireEvent.click(screen.getByTestId("row-l1-open"));
    expect(clicked).toEqual(["l1"]);
    expect(opened).toEqual([]);
    expect(screen.queryByTestId("row-l1-menu")).not.toBeNull();
  });

  test("a row without actions has no dots", () => {
    renderWithDetail(tableWith([], false), []);
    expect(screen.queryByTestId("row-l1-menu")).toBeNull();
  });

  test("the dots are gone while a selection is running", async () => {
    renderWithDetail(tableWith([]), []);
    expect(screen.getAllByTestId(/^row-l\d-menu$/)).toHaveLength(2);
    const target = screen.getByTestId("row-l1-open");
    fireEvent.mouseDown(target);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, PRESS_HOLD_MS));
    });
    fireEvent.mouseUp(target);
    expect(screen.queryByTestId("selection-bar")).not.toBeNull();
    expect(screen.queryAllByTestId(/^row-l\d-menu$/)).toEqual([]);
  });
});
