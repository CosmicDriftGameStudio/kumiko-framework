import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { act, fireEvent } from "@testing-library/react";
import type { ReactNode } from "react";
import type { DataTableProps } from "../../primitives.tsx";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { Alert, BackHandler, Platform } = await import("react-native");
const { NativeDataTable } = await import("../data-table.tsx");
const { NativeToastHost, useNativeToast } = await import("../toast.tsx");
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

function manualScheduler() {
  const timers = new Map<number, () => void>();
  let next = 0;
  return {
    schedule: (run: () => void) => {
      next += 1;
      const id = next;
      timers.set(id, run);
      return () => {
        timers.delete(id);
      };
    },
    elapse: () => {
      const due = [...timers.values()];
      timers.clear();
      act(() => {
        for (const run of due) run();
      });
    },
  };
}

type SwipeProps = {
  readonly actions: readonly { readonly id: string; readonly run: () => void }[];
  readonly children: ReactNode;
};

// Stands in for the gesture: a button that runs what a full swipe would run.
function StandInSwipeRow({ actions, children }: SwipeProps): ReactNode {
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

function renderList(
  table: DataTableProps,
  scheduler = manualScheduler(),
): ReturnType<typeof manualScheduler> {
  render(
    <SystemControlsContext value={{ SwipeRow: StandInSwipeRow }}>
      <NativeToastHost schedule={scheduler.schedule}>
        <NativeDataTable {...table} />
      </NativeToastHost>
    </SystemControlsContext>,
  );
  return scheduler;
}

// Pressable's own hold delay is 500 ms; bun's fake timers leak into later files, so the hold is waited out.
const PRESS_HOLD_MS = 550;

async function longPress(testId: string): Promise<void> {
  const target = screen.getByTestId(testId);
  fireEvent.mouseDown(target);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, PRESS_HOLD_MS));
  });
  fireEvent.mouseUp(target);
}

const ROWS = LEASE_ROWS.slice(0, 3);

function tableWith(
  onDelete: (id: string) => void,
  extra: Partial<DataTableProps> = {},
): DataTableProps {
  return {
    columns: LEASE_COLUMNS,
    rows: ROWS,
    rowActions: [
      { id: "print", label: "Drucken", onTrigger: () => {} },
      { id: "delete", label: "Löschen", style: "danger", onTrigger: (row) => onDelete(row.id) },
    ],
    ...extra,
  };
}

describe("multi-select by long press on Android", () => {
  test("a long press starts the selection, the bar counts, X ends it", async () => {
    renderList(tableWith(() => {}));
    expect(screen.queryByTestId("selection-bar")).toBeNull();
    await longPress("row-l1-open");
    expect(screen.getByTestId("selection-count").textContent).toBe("1 selected");
    expect(screen.getAllByTestId("row-checked")).toHaveLength(1);
    fireEvent.click(screen.getByTestId("row-l2-open"));
    expect(screen.getByTestId("selection-count").textContent).toBe("2 selected");
    fireEvent.click(screen.getByTestId("selection-end"));
    expect(screen.queryByTestId("selection-bar")).toBeNull();
    expect(screen.queryByTestId("row-checked")).toBeNull();
  });

  test("hardware back ends the selection first", async () => {
    let onBack: ((event: never) => boolean | null | undefined) | undefined;
    const subscription = spyOn(BackHandler, "addEventListener").mockImplementation(
      (_event, handler) => {
        onBack = handler;
        return { remove: () => {} };
      },
    );
    renderList(tableWith(() => {}));
    await longPress("row-l1-open");
    act(() => {
      expect(onBack?.(undefined as never)).toBe(true);
    });
    expect(screen.queryByTestId("selection-bar")).toBeNull();
    subscription.mockRestore();
  });

  test("deleting asks once in the plural, then deletes every selected row", async () => {
    const deleted: string[] = [];
    const alert = spyOn(Alert, "alert").mockImplementation(() => {});
    renderList(tableWith((id) => deleted.push(id)));
    await longPress("row-l1-open");
    fireEvent.click(screen.getByTestId("row-l3-open"));
    fireEvent.click(screen.getByTestId("selection-delete"));
    expect(deleted).toEqual([]);
    expect(alert).toHaveBeenCalledTimes(1);
    const [title, , buttons] = alert.mock.calls[0] ?? [];
    expect(title).toBe("Delete 2 entries?");
    const confirm = buttons?.find((button) => button.style === "destructive");
    await act(async () => {
      confirm?.onPress?.();
    });
    expect(deleted).toEqual(["l1", "l3"]);
    expect(screen.queryByTestId("selection-bar")).toBeNull();
    alert.mockRestore();
  });

  test("without a delete action on every selected row there is no delete button", async () => {
    renderList({
      columns: LEASE_COLUMNS,
      rows: ROWS,
      rowActions: [{ id: "print", label: "Drucken", onTrigger: () => {} }],
    });
    await longPress("row-l1-open");
    expect(screen.getByTestId("selection-count").textContent).toBe("1 selected");
    expect(screen.queryByTestId("selection-delete")).toBeNull();
    expect(screen.queryByTestId("selection-more")).toBeNull();
  });

  test("bulk actions that apply to every selected row sit in the overflow menu", async () => {
    const opened: string[][] = [];
    renderList(
      tableWith(() => {}, {
        bulk: {
          reload: async () => {},
          actions: [
            {
              id: "export",
              label: "Exportieren",
              openForm: (rows) => {
                opened.push(rows.map((row) => row.id));
              },
            },
          ],
        },
      }),
    );
    await longPress("row-l1-open");
    fireEvent.click(screen.getByTestId("selection-more"));
    await act(async () => {
      fireEvent.click(screen.getByText("Exportieren"));
    });
    expect(opened).toEqual([["l1"]]);
  });
});

describe("swipe to delete on Android", () => {
  test("only the delete action is offered; the row leaves and the delete waits for the snackbar", () => {
    const deleted: string[] = [];
    const scheduler = renderList(tableWith((id) => deleted.push(id)));
    expect(screen.getAllByTestId(/^swipe-/).map((node) => node.dataset["testid"])).toEqual([
      "swipe-delete",
      "swipe-delete",
      "swipe-delete",
    ]);
    fireEvent.click(screen.getAllByTestId("swipe-delete")[0] as HTMLElement);
    expect(screen.queryByTestId("row-l1")).toBeNull();
    expect(screen.getByTestId("snackbar").textContent).toContain("Deleted");
    expect(deleted).toEqual([]);
    scheduler.elapse();
    expect(deleted).toEqual(["l1"]);
  });

  test("undo brings the row back and the delete never runs", () => {
    const deleted: string[] = [];
    const scheduler = renderList(tableWith((id) => deleted.push(id)));
    fireEvent.click(screen.getAllByTestId("swipe-delete")[0] as HTMLElement);
    fireEvent.click(screen.getByTestId("snackbar-action"));
    expect(screen.queryByTestId("row-l1")).not.toBeNull();
    expect(screen.queryByTestId("snackbar")).toBeNull();
    scheduler.elapse();
    expect(deleted).toEqual([]);
  });

  test("a second swipe commits the first delete at once", () => {
    const deleted: string[] = [];
    renderList(tableWith((id) => deleted.push(id)));
    fireEvent.click(screen.getAllByTestId("swipe-delete")[0] as HTMLElement);
    fireEvent.click(screen.getAllByTestId("swipe-delete")[0] as HTMLElement);
    expect(deleted).toEqual(["l1"]);
  });
});

function SnackbarTrigger({ onAction }: { readonly onAction: () => void }): ReactNode {
  const notify = useNativeToast();
  return (
    <button
      type="button"
      data-testid="notify"
      onClick={() =>
        notify({
          intent: "info",
          title: "Gelöscht",
          action: { label: "Rückgängig", onPress: onAction },
        })
      }
    >
      notify
    </button>
  );
}

function PlainTrigger(): ReactNode {
  const notify = useNativeToast();
  return (
    <button
      type="button"
      data-testid="plain"
      onClick={() => notify({ intent: "info", title: "Hinweis" })}
    >
      plain
    </button>
  );
}

describe("snackbar on Android", () => {
  test("a toast with an action calls it and goes away", () => {
    const onAction = mock(() => {});
    const scheduler = manualScheduler();
    render(
      <NativeToastHost schedule={scheduler.schedule}>
        <SnackbarTrigger onAction={onAction} />
      </NativeToastHost>,
    );
    fireEvent.click(screen.getByTestId("notify"));
    expect(screen.getByTestId("snackbar").textContent).toContain("Gelöscht");
    fireEvent.click(screen.getByTestId("snackbar-action"));
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("snackbar")).toBeNull();
  });

  test("a toast without an action stays a capsule", () => {
    render(
      <NativeToastHost schedule={manualScheduler().schedule}>
        <PlainTrigger />
      </NativeToastHost>,
    );
    fireEvent.click(screen.getByTestId("plain"));
    expect(screen.getByTestId("toast").textContent).toContain("Hinweis");
    expect(screen.queryByTestId("snackbar")).toBeNull();
  });
});
