import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { act, fireEvent } from "@testing-library/react";
import type { DataTableProps } from "../../primitives.tsx";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { Platform } = await import("react-native");
const { NativeDataTable } = await import("../data-table.tsx");
const { RowDetailContext } = await import("../row-detail-store.ts");
const { LEASE_COLUMNS, LEASE_ROWS } = await import("../test-setup/lease-fixture.ts");

afterEach(cleanup);

const originalOs = Platform.OS;
beforeEach(() => {
  Object.defineProperty(Platform, "OS", { value: "android", configurable: true });
});
afterEach(() => {
  Object.defineProperty(Platform, "OS", { value: originalOs, configurable: true });
});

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
    expect(labels).toEqual(["Update posten", "Beheben", "Bearbeiten", "Cancel"]);
    fireEvent.click(screen.getByText("Beheben"));
    expect(called).toEqual(["fix:l1"]);
    expect(opened).toEqual([]);
  });

  test("tapping the row still opens the detail page", () => {
    const opened: string[] = [];
    renderWithDetail(tableWith([]), opened);
    fireEvent.click(screen.getByTestId("row-l1-open"));
    expect(opened).toHaveLength(1);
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
