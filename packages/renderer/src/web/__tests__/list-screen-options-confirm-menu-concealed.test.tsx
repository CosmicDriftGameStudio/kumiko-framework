import { describe, expect, mock, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import { DefaultTabs as Tabs } from "../primitives/tabs.tsx";
import { DataTable } from "./_primitives-helpers.tsx";
import { render, screen, within } from "./test-utils.tsx";

const columns = [{ field: "name", label: "Name", type: "string", sortable: false }] as never;
const rows = [{ id: "r1", values: { id: "r1", name: "Alpha" } }] as never;

describe("row action confirmTitle", () => {
  const cancelAction = (extra: Record<string, unknown>) =>
    [
      {
        id: "cancel-sub",
        label: "Mark Subscription as Cancelled",
        style: "danger",
        confirm: "This is permanent.",
        onTrigger: mock(),
        ...extra,
      },
    ] as never;

  test("the dialog heading is confirmTitle instead of the action label", async () => {
    const user = userEvent.setup();
    render(
      <DataTable
        columns={columns}
        rows={rows}
        testId="dt"
        rowActions={cancelAction({ confirmTitle: "Cancel this subscription?" })}
      />,
    );
    await user.click(screen.getByTestId("row-r1-action-cancel-sub"));
    const dialog = screen.getByTestId("row-r1-action-cancel-sub-dialog");
    within(dialog).getByRole("heading", { name: "Cancel this subscription?" });
    expect(within(dialog).queryByRole("heading", { name: /Mark Subscription/ })).toBeNull();
  });

  test("a confirmTitle function resolves with the values of its row", async () => {
    const user = userEvent.setup();
    render(
      <DataTable
        columns={columns}
        rows={rows}
        testId="dt"
        rowActions={cancelAction({
          confirmTitle: (row: { values: Record<string, unknown> }) =>
            `Cancel ${String(row.values["name"])}?`,
        })}
      />,
    );
    await user.click(screen.getByTestId("row-r1-action-cancel-sub"));
    within(screen.getByTestId("row-r1-action-cancel-sub-dialog")).getByRole("heading", {
      name: "Cancel Alpha?",
    });
  });

  test("without confirmTitle the heading stays the action label", async () => {
    const user = userEvent.setup();
    render(<DataTable columns={columns} rows={rows} testId="dt" rowActions={cancelAction({})} />);
    await user.click(screen.getByTestId("row-r1-action-cancel-sub"));
    within(screen.getByTestId("row-r1-action-cancel-sub-dialog")).getByRole("heading", {
      name: "Mark Subscription as Cancelled",
    });
  });
});

describe("row action inMenu true", () => {
  const open = (extra: Record<string, unknown>) =>
    [{ id: "open", label: "Open", rowClick: true, onTrigger: () => {}, ...extra }] as never;

  function renderClickable(extra: Record<string, unknown>): void {
    render(
      <DataTable columns={columns} rows={rows} onRowClick={() => {}} rowActions={open(extra)} />,
    );
  }

  test("a rowClick action is left out of the row actions of a clickable row by default", () => {
    renderClickable({});
    expect(screen.queryByTestId("row-r1-actions-menu")).toBeNull();
    expect(screen.queryByTestId("row-r1-action-open")).toBeNull();
  });

  test("inMenu true keeps the rowClick action among the row actions", () => {
    renderClickable({ inMenu: true });
    const shown =
      screen.queryByTestId("row-r1-actions-menu") ?? screen.queryByTestId("row-r1-action-open");
    expect(shown).not.toBeNull();
  });
});

describe("concealed list column", () => {
  const concealedColumns = [
    { field: "name", label: "Name", type: "string", sortable: false },
    { field: "iban", label: "IBAN", type: "string", sortable: false, concealed: true },
  ] as never;
  const concealedRows = [
    { id: "r1", values: { id: "r1", name: "Alpha", iban: "DE** **** 1234" } },
  ] as never;

  test("the cell shows its value muted with a lock icon, other cells stay plain", () => {
    render(<DataTable columns={concealedColumns} rows={concealedRows} testId="dt" />);
    const cell = screen.getByTestId("cell-r1-iban");
    expect(cell.className).toContain("text-muted-foreground");
    const marker = cell.querySelector("[data-concealed]");
    expect(marker?.textContent).toContain("DE** **** 1234");
    expect(marker?.querySelector("svg")).not.toBeNull();
    expect(screen.getByTestId("cell-r1-name").querySelector("[data-concealed]")).toBeNull();
  });
});

describe("tab badge", () => {
  test("a tab with a badge draws the text mark next to its label, others stay bare", () => {
    render(
      <Tabs
        items={[
          { id: "a", label: "Overview", badge: "New" },
          { id: "b", label: "History" },
        ]}
        activeId="a"
        onSelect={() => {}}
        testId="tabs"
      />,
    );
    expect(screen.getByTestId("tabs-a-badge").textContent).toBe("New");
    expect(screen.queryByTestId("tabs-b-badge")).toBeNull();
  });
});
