import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { act, fireEvent } from "@testing-library/react";
import type { ReactNode } from "react";
import type { DataTableProps } from "../../primitives.tsx";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { Alert, Platform } = await import("react-native");
const { NativeDataTable } = await import("../data-table.tsx");
const { NativeToastHost } = await import("../toast.tsx");
const { SystemControlsContext } = await import("../system-controls.ts");
const { LEASE_COLUMNS, LEASE_ROWS } = await import("../test-setup/lease-fixture.ts");

afterEach(cleanup);

const originalOs = Platform.OS;
beforeEach(() => {
  Object.defineProperty(Platform, "OS", { value: "android", configurable: true });
});
afterEach(() => {
  Object.defineProperty(Platform, "OS", { value: originalOs, configurable: true });
});

function StandInSwipeRow({
  actions,
  children,
}: {
  readonly actions: readonly { readonly id: string; readonly run: () => void }[];
  readonly children: ReactNode;
}): ReactNode {
  return (
    <>
      {actions.map((action) => (
        <button
          key={action.id}
          type="button"
          data-testid={`swipe-${action.id}`}
          onClick={action.run}
        >
          swipe
        </button>
      ))}
      {children}
    </>
  );
}

function renderList(table: DataTableProps): void {
  render(
    <SystemControlsContext value={{ SwipeRow: StandInSwipeRow }}>
      <NativeToastHost schedule={() => () => {}}>
        <NativeDataTable {...table} />
      </NativeToastHost>
    </SystemControlsContext>,
  );
}

const PRESS_HOLD_MS = 550;

async function longPress(testId: string): Promise<void> {
  const target = screen.getByTestId(testId);
  fireEvent.mouseDown(target);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, PRESS_HOLD_MS));
  });
  fireEvent.mouseUp(target);
}

const ROWS = LEASE_ROWS.slice(0, 2);

describe("only the delete action counts as delete on Android", () => {
  test("a dangerous action that is not delete gets no swipe and no delete button in the selection", async () => {
    const revoked: string[] = [];
    renderList({
      columns: LEASE_COLUMNS,
      rows: ROWS,
      rowActions: [
        {
          id: "revoke",
          label: "Widerrufen",
          style: "danger",
          confirm: "Alle Sitzungen enden sofort",
          onTrigger: (row) => {
            revoked.push(row.id);
          },
        },
      ],
    });
    expect(screen.queryAllByTestId(/^swipe-/)).toHaveLength(0);
    await longPress("row-l1-open");
    expect(screen.getByTestId("selection-count").textContent).toBe("1 selected");
    expect(screen.queryByTestId("selection-delete")).toBeNull();
    expect(revoked).toEqual([]);
  });

  test("a delete with an author confirm is not swiped away, and the selection asks with that text", async () => {
    const deleted: string[] = [];
    const alert = spyOn(Alert, "alert").mockImplementation(() => {});
    renderList({
      columns: LEASE_COLUMNS,
      rows: ROWS,
      rowActions: [
        {
          id: "delete",
          label: "Löschen",
          style: "danger",
          confirm: "Löscht auch alle Rechnungen dieses Kunden",
          onTrigger: (row) => {
            deleted.push(row.id);
          },
        },
      ],
    });
    expect(screen.queryAllByTestId(/^swipe-/)).toHaveLength(0);
    await longPress("row-l1-open");
    fireEvent.click(screen.getByTestId("selection-delete"));
    const [, message, buttons] = alert.mock.calls[0] ?? [];
    expect(message).toBe("Löscht auch alle Rechnungen dieses Kunden");
    await act(async () => {
      buttons?.find((button) => button.style === "destructive")?.onPress?.();
    });
    expect(deleted).toEqual(["l1"]);
    alert.mockRestore();
  });

  test("the real delete action is still swiped", () => {
    renderList({
      columns: LEASE_COLUMNS,
      rows: ROWS,
      rowActions: [
        { id: "revoke", label: "Widerrufen", style: "danger", onTrigger: () => {} },
        { id: "delete", label: "Löschen", style: "danger", onTrigger: () => {} },
      ],
    });
    expect(screen.getAllByTestId(/^swipe-/).map((node) => node.dataset["testid"])).toEqual([
      "swipe-delete",
      "swipe-delete",
    ]);
  });
});
