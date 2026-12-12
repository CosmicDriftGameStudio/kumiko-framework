import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { act, fireEvent } from "@testing-library/react";
import type { ContextType, ReactElement, ReactNode } from "react";
import type { DataTableProps } from "../../primitives.tsx";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { Alert, BackHandler, Platform } = await import("react-native");
const { NativeDataTable } = await import("../data-table.tsx");
const { NativeToastHost, toastClearanceOf, useNativeToast } = await import("../toast.tsx");
const { SystemControlsContext } = await import("../system-controls.ts");
const { ScreenHeaderContext } = await import("../screen-header.ts");
const { ScreenTitleContext } = await import("../screen-title-context.ts");
const { NativeButton } = await import("../button.tsx");
const { headerOptionsOf } = await import("../header-bridge.ts");
const { NativeFab } = await import("../fab.tsx");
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
  const delays: number[] = [];
  let next = 0;
  return {
    delays,
    schedule: (run: () => void, delayMs: number) => {
      delays.push(delayMs);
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

  test("a selected row that disappears leaves no row in selecting mode", async () => {
    const table = tableWith(() => {});
    const scheduler = manualScheduler();
    const tree = (rows: DataTableProps["rows"]): ReactElement => (
      <SystemControlsContext value={{ SwipeRow: StandInSwipeRow }}>
        <NativeToastHost schedule={scheduler.schedule}>
          <NativeDataTable {...table} rows={rows} />
        </NativeToastHost>
      </SystemControlsContext>
    );
    const view = render(tree(ROWS));
    await longPress("row-l1-open");
    view.rerender(tree(ROWS.slice(1)));
    expect(screen.queryByTestId("selection-bar")).toBeNull();
    expect(screen.queryByTestId("row-checked")).toBeNull();
    fireEvent.click(screen.getByTestId("row-l2-open"));
    expect(screen.queryByTestId("selection-count")).toBeNull();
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
    expect(screen.getByTestId("snackbar").textContent).toContain("“Anna Becker” deleted");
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

  test("the list shows its empty state once the last row is swiped away, and the row returns on undo", () => {
    const deleted: string[] = [];
    renderList(tableWith((id) => deleted.push(id), { rows: ROWS.slice(0, 1) }));
    expect(screen.queryByText("No entries.")).toBeNull();
    fireEvent.click(screen.getByTestId("swipe-delete"));
    expect(screen.queryByTestId("row-l1")).toBeNull();
    expect(screen.queryByText("No entries.")).not.toBeNull();
    fireEvent.click(screen.getByTestId("snackbar-action"));
    expect(screen.queryByTestId("row-l1")).not.toBeNull();
    expect(screen.queryByText("No entries.")).toBeNull();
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

type HeaderSpec = Parameters<NonNullable<ContextType<typeof ScreenHeaderContext>>["setSpec"]>[0];

function renderScreenList(table: DataTableProps, specs: HeaderSpec[]): void {
  render(
    <SystemControlsContext value={{ SwipeRow: StandInSwipeRow }}>
      <NativeToastHost schedule={manualScheduler().schedule}>
        <ScreenTitleContext value="Mieter">
          <ScreenHeaderContext
            value={{
              setSpec: (spec) => specs.push(spec),
              enableLargeTitle: () => {},
            }}
          >
            <NativeDataTable {...table} toolbarTitle="Mieter" />
          </ScreenHeaderContext>
        </ScreenTitleContext>
      </NativeToastHost>
    </SystemControlsContext>,
  );
}

describe("the selection in the navigation header on Android", () => {
  test("the header takes the count, delete and the end of the selection; no bar sits in the list", async () => {
    const specs: HeaderSpec[] = [];
    renderScreenList(
      tableWith(() => {}),
      specs,
    );
    expect(specs.at(-1)?.selection).toBeUndefined();
    await longPress("row-l1-open");
    const selection = specs.at(-1)?.selection;
    expect(selection?.title).toBe("1 selected");
    expect(selection?.deleteAction?.label).toBe("Delete");
    expect(screen.queryByTestId("selection-bar")).toBeNull();
    act(() => selection?.onEnd());
    expect(specs.at(-1)?.selection).toBeUndefined();
    expect(screen.queryByTestId("row-checked")).toBeNull();
  });

  test("the bar options put the cross at the left, the count as title and delete at the right", () => {
    const press = mock((_key: string) => {});
    const options = headerOptionsOf(
      {
        selection: {
          title: "2 ausgewählt",
          endLabel: "Auswahl beenden",
          onEnd: () => {},
          deleteAction: { label: "Löschen", onPress: () => {} },
          overflowLabel: "Mehr",
          overflow: [],
        },
      },
      { pressLatest: press, searchLatest: () => {}, closeLatest: () => {} },
    );
    const props = { canGoBack: true, tintColor: undefined };
    render(
      <>
        {options.headerLeft?.(props)}
        {typeof options.headerTitle === "function"
          ? options.headerTitle({ children: "", tintColor: undefined })
          : null}
        {options.headerRight?.(props)}
      </>,
    );
    expect(screen.getByTestId("selection-count").textContent).toBe("2 ausgewählt");
    fireEvent.click(screen.getByRole("button", { name: "Auswahl beenden" }));
    fireEvent.click(screen.getByRole("button", { name: "Löschen" }));
    expect(press.mock.calls.map((call) => call[0])).toEqual(["selection:end", "selection:delete"]);
  });
});

// Only the props matter: the list reads the system search field's spec from the element.
function StandInSearch(_props: {
  readonly kind: "text";
  readonly value: string;
  readonly onChange: (text: string) => void;
  readonly placeholder: string;
}): ReactNode {
  return null;
}

describe("the search in the header during a selection", () => {
  test("the selection's actions stand alone on the right; the search comes back after it", async () => {
    const specs: HeaderSpec[] = [];
    renderScreenList(
      tableWith(() => {}, {
        toolbarStart: (
          <StandInSearch kind="text" value="" onChange={() => {}} placeholder="Suchen…" />
        ),
      }),
      specs,
    );
    expect(specs.at(-1)?.search).toBeDefined();
    await longPress("row-l1-open");
    expect(specs.at(-1)?.search).toBeUndefined();
    expect(specs.at(-1)?.selection).toBeDefined();
    act(() => specs.at(-1)?.selection?.onEnd());
    expect(specs.at(-1)?.search).toBeDefined();
  });
});

function NotifyButton(): ReactNode {
  const notify = useNativeToast();
  return (
    <button
      type="button"
      data-testid="say"
      onClick={() => notify({ intent: "info", title: "Hinweis" })}
    >
      say
    </button>
  );
}

describe("the floating button next to a snackbar", () => {
  test("the clearance is the lane's offset, the measured toast height and an 8 point gap", () => {
    expect(toastClearanceOf(20, 48)).toBe(136);
  });

  test("it steps up while a toast is shown and drops back when it ends", () => {
    const scheduler = manualScheduler();
    render(
      <NativeToastHost schedule={scheduler.schedule}>
        <NotifyButton />
        <NativeFab label="Neu" targets={[{ key: "create", label: "Neu", onPress: () => {} }]} />
      </NativeToastHost>,
    );
    const bottomOfFab = (): string => screen.getByTestId("fab").style.bottom;
    expect(bottomOfFab()).toBe("32px");
    fireEvent.click(screen.getByTestId("say"));
    // No layout in the DOM, so the measured toast height is 0: 60 bar clearance + 8 gap.
    expect(bottomOfFab()).toBe("68px");
    scheduler.elapse();
    expect(bottomOfFab()).toBe("32px");
  });
});

describe("the floating create button on Android", () => {
  function createButton(onCreate: () => void): ReactNode {
    return (
      <NativeButton testId="render-list-create" onClick={onCreate}>
        Neu
      </NativeButton>
    );
  }

  test("a list with a create action opens it from the button; a selection hides the button", async () => {
    const onCreate = mock(() => {});
    const specs: HeaderSpec[] = [];
    renderScreenList(
      tableWith(() => {}, { toolbarEnd: createButton(onCreate) }),
      specs,
    );
    expect(screen.queryByTestId("fab")).not.toBeNull();
    await longPress("row-l1-open");
    expect(screen.queryByTestId("fab")).toBeNull();
    act(() => specs.at(-1)?.selection?.onEnd());
    await act(async () => {
      fireEvent.click(screen.getByTestId("fab"));
    });
    expect(onCreate).toHaveBeenCalledTimes(1);
  });

  test("a disabled create action greys the button out and does not open it", async () => {
    const onCreate = mock(() => {});
    renderScreenList(
      tableWith(() => {}, {
        toolbarEnd: (
          <NativeButton testId="render-list-create" disabled onClick={onCreate}>
            Neu
          </NativeButton>
        ),
      }),
      [],
    );
    const fab = screen.getByTestId("fab");
    expect(fab.getAttribute("aria-disabled")).toBe("true");
    await act(async () => {
      fireEvent.click(fab);
    });
    expect(onCreate).not.toHaveBeenCalled();
  });

  test("the sheet names the reason of a blocked target in its label", () => {
    render(
      <NativeFab
        label="New"
        targets={[
          {
            key: "a",
            label: "New rule",
            subtitle: "Mail · Limit reached",
            disabled: true,
            onPress: () => {},
          },
          { key: "b", label: "New note", onPress: () => {} },
        ]}
      />,
    );
    fireEvent.click(screen.getByTestId("fab"));
    expect(screen.getByTestId("fab-target-a").getAttribute("aria-label")).toBe(
      "New rule, Mail · Limit reached",
    );
  });

  test("a plus with one disabled target is greyed out and does not fire it", () => {
    const onPress = mock(() => {});
    render(
      <NativeFab
        label="New"
        targets={[{ key: "a", label: "New", subtitle: "Limit reached", disabled: true, onPress }]}
      />,
    );
    const fab = screen.getByTestId("fab");
    expect(fab.getAttribute("aria-disabled")).toBe("true");
    expect(fab.getAttribute("aria-label")).toBe("New, Limit reached");
    fireEvent.click(fab);
    expect(onPress).not.toHaveBeenCalled();
  });
});

function Both(): ReactNode {
  const notify = useNativeToast();
  return (
    <>
      <button
        type="button"
        data-testid="with-action"
        onClick={() =>
          notify({ intent: "info", title: "A", action: { label: "Undo", onPress: () => {} } })
        }
      >
        a
      </button>
      <button
        type="button"
        data-testid="without-action"
        onClick={() => notify({ intent: "info", title: "B" })}
      >
        b
      </button>
    </>
  );
}

describe("the snackbar's lifetime", () => {
  test("an action keeps the snackbar for 8 s, a plain notice for 4 s", () => {
    const scheduler = manualScheduler();
    render(
      <NativeToastHost schedule={scheduler.schedule}>
        <Both />
      </NativeToastHost>,
    );
    fireEvent.click(screen.getByTestId("with-action"));
    fireEvent.click(screen.getByTestId("without-action"));
    expect(scheduler.delays).toEqual([8000, 4000]);
  });
});
