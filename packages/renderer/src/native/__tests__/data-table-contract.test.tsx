// What a list promises on the phone as on the web, and what only the native one adds.
import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import {
  fireEvent,
  render,
  screen,
  setViewportWidth,
  within,
} from "../../web/__tests__/test-utils.tsx";
import { defaultPrimitives } from "../../web/primitives/index.tsx";
import { LEASE_COLUMNS, LEASE_ROWS } from "../test-setup/lease-fixture.ts";
import { isDisabled, leaseTable, renderTable, type TableProps } from "./_list-stage.tsx";
import { renderNative } from "./native-test-utils.tsx";

const { Alert } = await import("react-native");
const { NativeDataTable } = await import("../data-table.tsx");
const { NativeToastHost } = await import("../toast.tsx");

const inRow = (id: string) => within(screen.getByTestId(`row-${id}`));
const openMenu = (id: string) =>
  userEvent.setup().click(inRow(id).getByRole("button", { name: "More actions" }));

/** Opens the menu of Familie Yilmaz (l3) and picks an action. */
async function choose(label: string): Promise<void> {
  await openMenu("l3");
  await userEvent.setup().click(await screen.findByRole("menuitem", { name: label }));
}

const originalWidth = window.innerWidth;
beforeEach(() => setViewportWidth(390));
afterEach(() => setViewportWidth(originalWidth));

describe.each([
  ["web", defaultPrimitives.DataTable],
  ["native", NativeDataTable],
])("DataTable contract: %s", (_name, DataTable) => {
  const table = (props: TableProps = {}) => (
    <DataTable columns={LEASE_COLUMNS} rows={LEASE_ROWS} testId="leases" {...props} />
  );

  test("every row has its test id and shows its values, money and date formatted", () => {
    render(table());
    for (const { id, values } of LEASE_ROWS) {
      inRow(id).getByText(String(values["tenant"]));
      inRow(id).getByText(String(values["property"]));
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
    render(table({ onRowClick }));
    await userEvent.setup().click(screen.getByText("Jonas Weber"));
    expect(onRowClick).toHaveBeenCalledTimes(1);
    expect(onRowClick).toHaveBeenCalledWith(LEASE_ROWS[1]);
  });

  test("empty rows show the emptyState", () => {
    render(table({ rows: [], emptyState: <span>Keine Mietverträge</span> }));
    screen.getByText("Keine Mietverträge");
    expect(screen.queryByText("Anna Becker")).toBeNull();
  });

  test("bodyOverride replaces the rows while the toolbar stays", () => {
    render(table({ toolbarEnd: <span>Toolbar end</span>, bodyOverride: <span>Override</span> }));
    screen.getByText("Toolbar end");
    screen.getByText("Override");
    expect(screen.queryByText("Anna Becker")).toBeNull();
  });

  test("choosing an action in the row menu triggers it with the row, not onRowClick", async () => {
    const onRowClick = mock(() => {});
    const onTrigger = mock(() => {});
    const onPrint = mock(() => {});
    render(
      table({
        onRowClick,
        rowActions: [
          { id: "terminate", label: "Kündigen", onTrigger },
          { id: "print", label: "Print", onTrigger: onPrint },
        ],
      }),
    );
    await choose("Kündigen");
    expect(onTrigger).toHaveBeenCalledTimes(1);
    expect(onTrigger).toHaveBeenCalledWith(LEASE_ROWS[2]);
    expect(onPrint).not.toHaveBeenCalled();
    expect(onRowClick).not.toHaveBeenCalled();
  });

  test("pager: next asks for the following page and is disabled on the last one", async () => {
    const onPageChange = mock((_page: number) => {});
    const onPage = (page: number) => table({ pager: { page, limit: 6, total: 14, onPageChange } });
    const nextButton = () => screen.getByRole("button", { name: "Next page" });
    const { rerender } = render(onPage(1));
    await userEvent.setup().click(nextButton());
    expect(onPageChange.mock.calls).toEqual([[2]]);

    rerender(onPage(3));
    expect(isDisabled(nextButton())).toBe(true);
    fireEvent.click(nextButton());
    expect(onPageChange).toHaveBeenCalledTimes(1);
  });

  test("expanding: the toggle reports the row, expandedRowIds shows its content", async () => {
    const onToggleRowExpanded = mock((_id: string) => {});
    const expanded = (...ids: string[]) =>
      table({
        expandedRowIds: new Set(ids),
        onToggleRowExpanded,
        renderExpandedRow: (row) => <span>{`Mietverlauf ${row.id}`}</span>,
      });
    const { rerender } = render(expanded());
    expect(screen.queryByText("Mietverlauf l2")).toBeNull();
    await userEvent.setup().click(inRow("l2").getByRole("button", { name: /Expand/ }));
    expect(onToggleRowExpanded.mock.calls).toEqual([["l2"]]);

    rerender(expanded("l2"));
    screen.getByText("Mietverlauf l2");
    expect(screen.queryByText("Mietverlauf l1")).toBeNull();
  });
});

describe("the row menu of the native list", () => {
  afterEach(() => mock.restore());

  const print = { id: "print", label: "Print", onTrigger: () => {} };

  test.each([
    ["Delete", [LEASE_ROWS[2]]],
    ["Cancel", []],
  ])("a danger action asks first; answering %s", async (answer, runs) => {
    const alert = spyOn(Alert, "alert");
    const onTrigger = mock((_row: unknown) => {});
    renderTable({ rowActions: [{ id: "delete", label: "Delete", style: "danger", onTrigger }] });
    await choose("Delete");
    expect(alert).toHaveBeenCalledTimes(1);
    expect(onTrigger).not.toHaveBeenCalled();
    const button = alert.mock.calls[0]?.[2]?.find(({ text }) => text === answer);
    expect(button).toBeDefined();
    button?.onPress?.();
    expect(onTrigger.mock.calls.map(([row]) => row)).toEqual(runs);
  });

  test("an action without a confirm need runs at once", async () => {
    const alert = spyOn(Alert, "alert");
    const onTrigger = mock(() => {});
    renderTable({ rowActions: [{ ...print, onTrigger }] });
    await choose("Print");
    expect(alert).not.toHaveBeenCalled();
    expect(onTrigger).toHaveBeenCalledTimes(1);
  });

  test("names its row and offers an action that wants a typed confirmation", async () => {
    const wipe = { ...print, id: "wipe", label: "Wipe", typeToConfirm: () => "l3" };
    renderTable({ rowActions: [wipe, print] });
    await openMenu("l3");
    screen.getByRole("heading", { name: "Familie Yilmaz" });
    screen.getByRole("menuitem", { name: "Print" });
    screen.getByRole("menuitem", { name: "Wipe" });
    await userEvent.setup().click(screen.getByRole("menuitem", { name: "Cancel" }));
    expect(screen.queryByRole("heading", { name: "Familie Yilmaz" })).toBeNull();
  });

  test("a failing action shows the failure as a toast", async () => {
    const onTrigger = () => Promise.reject(new Error("Server sagt nein"));
    const table = leaseTable({ rowActions: [{ ...print, onTrigger }] });
    renderNative(<NativeToastHost>{table}</NativeToastHost>);
    await choose("Print");
    const toast = await screen.findByTestId("toast");
    expect(toast.textContent).toContain("Action failed");
    expect(toast.textContent).toContain("Server sagt nein");
  });
});

test.each<[string, number, number, boolean]>([
  ["every entry fits on one page", 10, 2, false],
  ["there is more than one page", 2, 5, true],
])("the native pager when %s", (_name, limit, total, drawn) => {
  const pager = { page: 1, limit, total, onPageChange: () => {} };
  renderTable({ rows: LEASE_ROWS.slice(0, 2), pager });
  expect(screen.queryAllByTestId("pager-next")).toHaveLength(drawn ? 1 : 0);
});

test("a boolean in a text column shows its column label with Yes or No, not true", () => {
  const text = (field: string, label: string) =>
    ({ field, label, type: "text", sortable: false }) as const;
  renderTable({
    columns: [text("tenant", "Mieter"), text("active", "Aktiv")],
    rows: [{ id: "m1", values: { tenant: "Anna Becker", active: true } }],
  });
  expect(screen.queryByText("true")).toBeNull();
  screen.getByText("Aktiv: Yes");
});
