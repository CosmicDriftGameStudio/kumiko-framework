import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import type { ComponentType } from "react";
import type { DataTableProps } from "../../primitives.tsx";
import {
  fireEvent,
  render,
  screen,
  setViewportWidth,
  within,
} from "../../web/__tests__/test-utils.tsx";
import { defaultPrimitives } from "../../web/primitives/index.tsx";

await import("../test-setup/react-native-web-alias.ts");
const reactNative = await import("react-native");
const { NativeDataTable } = await import("../data-table.tsx");
const { NativeToastHost } = await import("../toast.tsx");
const { ScreenTitleContext } = await import("../screen-title-context.ts");
const { LEASE_COLUMNS, LEASE_ROWS } = await import("../test-setup/lease-fixture.ts");

const PHONE_WIDTH = 390;

function describeDataTableContract(name: string, DataTable: ComponentType<DataTableProps>): void {
  describe(`DataTable contract: ${name}`, () => {
    let originalWidth = 0;
    beforeEach(() => {
      originalWidth = window.innerWidth;
      setViewportWidth(PHONE_WIDTH);
    });
    afterEach(() => setViewportWidth(originalWidth));

    const base = { columns: LEASE_COLUMNS, rows: LEASE_ROWS, testId: "leases" } as const;

    test("values of all rows are visible as text, money and date formatted", () => {
      render(<DataTable {...base} />);
      for (const row of LEASE_ROWS) {
        screen.getByText(String(row.values["tenant"]));
        screen.getByText(String(row.values["property"]));
      }
      screen.getByText("€850.00");
      screen.getByText("€1,290.00");
      screen.getByText("03/01/2021");
      expect(screen.queryByText("2021-03-01")).toBeNull();
      expect(screen.getAllByText("Laufend")).toHaveLength(4);
      screen.getByText("Gekündigt");
    });

    test("clicking a row calls onRowClick with exactly that row", async () => {
      const onRowClick = mock(() => {});
      render(<DataTable {...base} onRowClick={onRowClick} />);
      await userEvent.setup().click(screen.getByText("Jonas Weber"));
      expect(onRowClick).toHaveBeenCalledTimes(1);
      expect(onRowClick).toHaveBeenCalledWith(LEASE_ROWS[1]);
    });

    test("empty rows show the emptyState", () => {
      render(<DataTable {...base} rows={[]} emptyState={<span>Keine Mietverträge</span>} />);
      screen.getByText("Keine Mietverträge");
      expect(screen.queryByText("Anna Becker")).toBeNull();
    });

    test("bodyOverride replaces the rows while the toolbar stays", () => {
      render(
        <DataTable
          {...base}
          toolbarEnd={<span>Toolbar end</span>}
          bodyOverride={<span>Override body</span>}
        />,
      );
      screen.getByText("Toolbar end");
      screen.getByText("Override body");
      expect(screen.queryByText("Anna Becker")).toBeNull();
    });

    test("rows carry row-<id> as test id", () => {
      render(<DataTable {...base} />);
      for (const row of LEASE_ROWS) {
        screen.getByTestId(`row-${row.id}`);
      }
    });

    test("row action: menu opens, choosing the action triggers it with the row, not onRowClick", async () => {
      const user = userEvent.setup();
      const onRowClick = mock(() => {});
      const onTrigger = mock(() => {});
      render(
        <DataTable
          {...base}
          onRowClick={onRowClick}
          rowActions={[
            { id: "terminate", label: "Kündigen", onTrigger },
            { id: "print", label: "Drucken", onTrigger: mock(() => {}) },
          ]}
        />,
      );
      await user.click(
        within(screen.getByTestId("row-l3")).getByRole("button", { name: "More actions" }),
      );
      await user.click(await screen.findByRole("menuitem", { name: "Kündigen" }));
      expect(onTrigger).toHaveBeenCalledTimes(1);
      expect(onTrigger).toHaveBeenCalledWith(LEASE_ROWS[2]);
      expect(onRowClick).not.toHaveBeenCalled();
    });

    test("pager: next calls onPageChange(page + 1), next is disabled on the last page", async () => {
      const user = userEvent.setup();
      const onPageChange = mock(() => {});
      const { rerender } = render(
        <DataTable {...base} pager={{ page: 1, limit: 6, total: 14, onPageChange }} />,
      );
      await user.click(screen.getByRole("button", { name: "Next page" }));
      expect(onPageChange).toHaveBeenCalledTimes(1);
      expect(onPageChange).toHaveBeenCalledWith(2);

      rerender(<DataTable {...base} pager={{ page: 3, limit: 6, total: 14, onPageChange }} />);
      const next = screen.getByRole("button", { name: "Next page" });
      expect(next.hasAttribute("disabled") || next.getAttribute("aria-disabled") === "true").toBe(
        true,
      );
      fireEvent.click(next);
      expect(onPageChange).toHaveBeenCalledTimes(1);
    });

    test("expanding: toggle calls onToggleRowExpanded(id), expandedRowIds shows renderExpandedRow", async () => {
      const user = userEvent.setup();
      const onToggleRowExpanded = mock(() => {});
      const renderExpandedRow = (row: { readonly id: string }) => (
        <span>{`Mietverlauf ${row.id}`}</span>
      );
      const { rerender } = render(
        <DataTable
          {...base}
          expandedRowIds={new Set<string>()}
          onToggleRowExpanded={onToggleRowExpanded}
          renderExpandedRow={renderExpandedRow}
        />,
      );
      expect(screen.queryByText("Mietverlauf l2")).toBeNull();
      await user.click(
        within(screen.getByTestId("row-l2")).getByRole("button", { name: /Expand/ }),
      );
      expect(onToggleRowExpanded).toHaveBeenCalledTimes(1);
      expect(onToggleRowExpanded).toHaveBeenCalledWith("l2");

      rerender(
        <DataTable
          {...base}
          expandedRowIds={new Set(["l2"])}
          onToggleRowExpanded={onToggleRowExpanded}
          renderExpandedRow={renderExpandedRow}
        />,
      );
      screen.getByText("Mietverlauf l2");
      expect(screen.queryByText("Mietverlauf l1")).toBeNull();
    });
  });
}

describeDataTableContract("web", defaultPrimitives.DataTable);
describeDataTableContract("native", NativeDataTable);

describe("DataTable native: confirm before a row action", () => {
  const { Alert } = reactNative;
  const base: DataTableProps = { columns: LEASE_COLUMNS, rows: LEASE_ROWS };
  type AlertButton = { readonly text?: string; readonly onPress?: () => void };
  let alertSpy: ReturnType<typeof spyOn<typeof Alert, "alert">>;
  let originalWidth = 0;

  beforeEach(() => {
    originalWidth = window.innerWidth;
    setViewportWidth(PHONE_WIDTH);
    alertSpy = spyOn(Alert, "alert");
  });
  afterEach(() => {
    alertSpy.mockRestore();
    setViewportWidth(originalWidth);
  });

  async function chooseAction(label: string): Promise<void> {
    const user = userEvent.setup();
    await user.click(
      within(screen.getByTestId("row-l3")).getByRole("button", { name: "More actions" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: label }));
  }

  function alertButtons(): readonly AlertButton[] {
    const buttons: unknown = alertSpy.mock.calls[0]?.[2];
    return Array.isArray(buttons) ? buttons : [];
  }

  test("a danger action asks first and runs only after confirming", async () => {
    const onTrigger = mock(() => {});
    render(
      <NativeDataTable
        {...base}
        rowActions={[{ id: "delete", label: "Löschen", style: "danger", onTrigger }]}
      />,
    );
    await chooseAction("Löschen");
    expect(alertSpy).toHaveBeenCalledTimes(1);
    expect(onTrigger).not.toHaveBeenCalled();
    alertButtons()
      .find((button) => button.text === "Löschen")
      ?.onPress?.();
    expect(onTrigger).toHaveBeenCalledWith(LEASE_ROWS[2]);
  });

  test("the row menu names the row it belongs to", async () => {
    const user = userEvent.setup();
    render(
      <NativeDataTable
        {...base}
        rowActions={[{ id: "print", label: "Drucken", onTrigger: mock(() => {}) }]}
      />,
    );
    await user.click(
      within(screen.getByTestId("row-l3")).getByRole("button", { name: "More actions" }),
    );
    screen.getByRole("heading", { name: "Familie Yilmaz" });
    await user.click(screen.getByRole("menuitem", { name: "Cancel" }));
    expect(screen.queryByRole("heading", { name: "Familie Yilmaz" })).toBeNull();
  });

  test("cancelling the confirmation does not run the action", async () => {
    const onTrigger = mock(() => {});
    render(
      <NativeDataTable
        {...base}
        rowActions={[{ id: "delete", label: "Löschen", style: "danger", onTrigger }]}
      />,
    );
    await chooseAction("Löschen");
    const cancel = alertButtons().find((button) => button.text === "Cancel");
    expect(cancel).toBeDefined();
    cancel?.onPress?.();
    expect(onTrigger).not.toHaveBeenCalled();
  });

  test("an action without a confirm need runs at once", async () => {
    const onTrigger = mock(() => {});
    render(
      <NativeDataTable {...base} rowActions={[{ id: "print", label: "Drucken", onTrigger }]} />,
    );
    await chooseAction("Drucken");
    expect(alertSpy).not.toHaveBeenCalled();
    expect(onTrigger).toHaveBeenCalledTimes(1);
  });

  test("a failing action shows the failure as a toast", async () => {
    const onTrigger = mock(() => Promise.reject(new Error("Server sagt nein")));
    render(
      <NativeToastHost>
        <NativeDataTable {...base} rowActions={[{ id: "print", label: "Drucken", onTrigger }]} />
      </NativeToastHost>,
    );
    await chooseAction("Drucken");
    const toast = await screen.findByTestId("toast");
    expect(toast.textContent).toContain("Action failed");
    expect(toast.textContent).toContain("Server sagt nein");
  });

  test("an action with typeToConfirm is not offered in the menu", async () => {
    const user = userEvent.setup();
    render(
      <NativeDataTable
        {...base}
        rowActions={[
          { id: "wipe", label: "Endgültig", typeToConfirm: () => "l3", onTrigger: mock(() => {}) },
          { id: "print", label: "Drucken", onTrigger: mock(() => {}) },
        ]}
      />,
    );
    await user.click(
      within(screen.getByTestId("row-l3")).getByRole("button", { name: "More actions" }),
    );
    await screen.findByRole("menuitem", { name: "Drucken" });
    expect(screen.queryByRole("menuitem", { name: "Endgültig" })).toBeNull();
  });
});

describe("NativeDataTable header title and boolean cells", () => {
  const rows = LEASE_ROWS;
  const columns = LEASE_COLUMNS;

  test("a toolbar title equal to the header title is left out, another one stays", () => {
    const { rerender } = render(
      <ScreenTitleContext value="Mietverträge">
        <NativeDataTable columns={columns} rows={rows} toolbarTitle="Mietverträge" />
      </ScreenTitleContext>,
    );
    expect(screen.queryByText("Mietverträge")).toBeNull();
    rerender(
      <ScreenTitleContext value="Mietverträge">
        <NativeDataTable columns={columns} rows={rows} toolbarTitle="Alte Verträge" />
      </ScreenTitleContext>,
    );
    screen.getByText("Alte Verträge");
  });

  test("without a header title the toolbar title stays", () => {
    render(<NativeDataTable columns={columns} rows={rows} toolbarTitle="Mietverträge" />);
    screen.getByText("Mietverträge");
  });

  test("a boolean value in a text-typed column shows its column label with Yes or No, not true", () => {
    render(
      <NativeDataTable
        columns={[
          { field: "tenant", label: "Mieter", type: "text", sortable: false },
          { field: "active", label: "Aktiv", type: "text", sortable: false },
        ]}
        rows={[{ id: "m1", values: { id: "m1", tenant: "Anna Becker", active: true } }]}
      />,
    );
    expect(screen.queryByText("true")).toBeNull();
    screen.getByText("Aktiv: Yes");
  });
});
