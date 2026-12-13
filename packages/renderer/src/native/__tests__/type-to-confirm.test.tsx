import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { act, fireEvent } from "@testing-library/react";
import type { ReactNode } from "react";
import type { DataTableProps } from "../../primitives.tsx";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { Alert, Platform } = await import("react-native");
const { showNativeConfirm } = await import("../confirm.ts");
const { AndroidDialogHost } = await import("../android-dialog.tsx");
const { NativeDataTable } = await import("../data-table.tsx");
const { NativeToastHost } = await import("../toast.tsx");
const { SystemControlsContext } = await import("../system-controls.ts");
const { useListSelection } = await import("../row-selection.ts");
const { RowDetailView } = await import("../row-detail.tsx");
const { LEASE_COLUMNS, LEASE_ROWS } = await import("../test-setup/lease-fixture.ts");

type PromptButton = { readonly text?: string; readonly onPress?: (typed?: string) => void };

const prompt = mock((..._args: unknown[]) => {});
const originalOs = Platform.OS;
const originalPrompt: unknown = Reflect.get(Alert, "prompt");

function setOs(os: "ios" | "android"): void {
  Object.defineProperty(Platform, "OS", { value: os, configurable: true });
}

beforeEach(() => {
  prompt.mockClear();
  Object.defineProperty(Alert, "prompt", { value: prompt, configurable: true, writable: true });
});
afterEach(() => {
  cleanup();
  Object.defineProperty(Platform, "OS", { value: originalOs, configurable: true });
  Object.defineProperty(Alert, "prompt", {
    value: originalPrompt,
    configurable: true,
    writable: true,
  });
});

function promptButtons(call: number): readonly PromptButton[] {
  const buttons: unknown = prompt.mock.calls[call]?.[2];
  return Array.isArray(buttons) ? buttons : [];
}

function promptConfirm(call: number): PromptButton {
  const confirm = promptButtons(call)[1];
  if (confirm === undefined) throw new Error("the prompt has no confirm button");
  return confirm;
}

function promptMessage(call: number): string {
  const message = prompt.mock.calls[call]?.[1];
  return typeof message === "string" ? message : "";
}

const t = (key: string, vars?: Readonly<Record<string, unknown>>): string =>
  vars === undefined ? key : `${key}:${JSON.stringify(vars)}`;

function confirmSpec(onConfirm: () => void, typeToConfirm: string | undefined, extra = {}) {
  return {
    title: "Projekt löschen?",
    message: "Endgültig.",
    confirmLabel: "Löschen",
    destructive: true,
    typeToConfirm,
    onConfirm,
    ...extra,
  };
}

describe("showNativeConfirm on iOS with a word", () => {
  beforeEach(() => setOs("ios"));

  test("asks with a text field and names the word under the action's text", () => {
    showNativeConfirm(
      confirmSpec(() => {}, "löschen"),
      t,
    );
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(prompt.mock.calls[0]?.[0]).toBe("Projekt löschen?");
    expect(prompt.mock.calls[0]?.[3]).toBe("plain-text");
    expect(promptMessage(0)).toBe('Endgültig.\n\nkumiko.dialog.typeToConfirm:{"value":"löschen"}');
  });

  test("a wrong word runs nothing and asks again with the typed text kept and a hint", () => {
    const onConfirm = mock(() => {});
    showNativeConfirm(confirmSpec(onConfirm, "löschen"), t);
    promptConfirm(0).onPress?.("lösch");
    expect(onConfirm).not.toHaveBeenCalled();
    expect(prompt).toHaveBeenCalledTimes(2);
    expect(prompt.mock.calls[1]?.[4]).toBe("lösch");
    expect(promptMessage(1)).toContain("kumiko.dialog.typeToConfirm.mismatch");
  });

  test("the right word runs exactly once, also capitalised and with spaces around", () => {
    const onConfirm = mock(() => {});
    showNativeConfirm(confirmSpec(onConfirm, "löschen"), t);
    promptConfirm(0).onPress?.(" Löschen ");
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(prompt).toHaveBeenCalledTimes(1);
  });

  test("an empty expected word never confirms", () => {
    const onConfirm = mock(() => {});
    showNativeConfirm(confirmSpec(onConfirm, ""), t);
    promptConfirm(0).onPress?.("");
    promptConfirm(1).onPress?.("   ");
    expect(onConfirm).not.toHaveBeenCalled();
  });

  test("cancel runs nothing and reports the cancel", () => {
    const onConfirm = mock(() => {});
    const onCancel = mock(() => {});
    showNativeConfirm(confirmSpec(onConfirm, "löschen", { onCancel }), t);
    promptButtons(0)[0]?.onPress?.();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});

describe("showNativeConfirm on Android with a word", () => {
  beforeEach(() => setOs("android"));

  function renderHost(): void {
    render(<AndroidDialogHost />);
  }

  test("the confirm button is locked until the word matches exactly", () => {
    renderHost();
    const onConfirm = mock(() => {});
    act(() => showNativeConfirm(confirmSpec(onConfirm, "löschen"), t));
    const confirm = screen.getByRole("button", { name: "Löschen" });
    expect(confirm.getAttribute("aria-disabled")).toBe("true");
    const field = screen.getByTestId("android-dialog-input");
    fireEvent.change(field, { target: { value: "Löschen" } });
    expect(screen.getByRole("button", { name: "Löschen" }).getAttribute("aria-disabled")).toBe(
      "true",
    );
    fireEvent.click(screen.getByRole("button", { name: "Löschen" }));
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: "löschen" } });
    expect(screen.getByRole("button", { name: "Löschen" }).getAttribute("aria-disabled")).not.toBe(
      "true",
    );
    fireEvent.click(screen.getByRole("button", { name: "Löschen" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  test("an empty expected word never unlocks", () => {
    renderHost();
    act(() =>
      showNativeConfirm(
        confirmSpec(() => {}, ""),
        t,
      ),
    );
    expect(screen.getByRole("button", { name: "Löschen" }).getAttribute("aria-disabled")).toBe(
      "true",
    );
  });

  test("reopening starts with an empty field", () => {
    renderHost();
    act(() =>
      showNativeConfirm(
        confirmSpec(() => {}, "löschen"),
        t,
      ),
    );
    fireEvent.change(screen.getByTestId("android-dialog-input"), { target: { value: "lösch" } });
    fireEvent.click(screen.getByRole("button", { name: "kumiko.dialog.cancel" }));
    act(() =>
      showNativeConfirm(
        confirmSpec(() => {}, "löschen"),
        t,
      ),
    );
    const field = screen.getByTestId("android-dialog-input");
    expect(field instanceof HTMLInputElement ? field.value : undefined).toBe("");
  });

  test("without a host the action cannot run: only the way out is offered", () => {
    const alert = mock((..._args: unknown[]) => {});
    const originalAlert = Alert.alert;
    Alert.alert = alert;
    try {
      const onConfirm = mock(() => {});
      showNativeConfirm(confirmSpec(onConfirm, "löschen"), t);
      const buttons: unknown = alert.mock.calls[0]?.[2];
      expect(Array.isArray(buttons) ? buttons.map((button) => button.text) : []).toEqual([
        "kumiko.dialog.cancel",
      ]);
      expect(onConfirm).not.toHaveBeenCalled();
    } finally {
      Alert.alert = originalAlert;
    }
  });
});

const ROWS = LEASE_ROWS.slice(0, 2);

function wipeTable(onWipe: (id: string) => void, extra: Partial<DataTableProps> = {}) {
  return {
    columns: LEASE_COLUMNS,
    rows: ROWS,
    rowActions: [
      {
        id: "delete",
        label: "Löschen",
        style: "danger" as const,
        typeToConfirm: () => "löschen",
        onTrigger: (row: { readonly id: string }) => onWipe(row.id),
      },
    ],
    ...extra,
  } satisfies DataTableProps;
}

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

describe("swiping a row whose action needs a word", () => {
  test("iOS asks for the word, also on a full swipe, and does not run the action", () => {
    setOs("ios");
    const wiped: string[] = [];
    render(
      <SystemControlsContext value={{ SwipeRow: StandInSwipeRow }}>
        <NativeToastHost>
          <NativeDataTable {...wipeTable((id) => wiped.push(id))} />
        </NativeToastHost>
      </SystemControlsContext>,
    );
    fireEvent.click(screen.getAllByTestId("swipe-delete")[0] as HTMLElement);
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(wiped).toEqual([]);
    promptConfirm(0).onPress?.("löschen");
    expect(wiped).toEqual(["l1"]);
  });

  test("Android offers no swipe that would delete behind an undo", () => {
    setOs("android");
    render(
      <SystemControlsContext value={{ SwipeRow: StandInSwipeRow }}>
        <NativeToastHost>
          <NativeDataTable {...wipeTable(() => {})} />
        </NativeToastHost>
      </SystemControlsContext>,
    );
    expect(screen.queryByTestId("swipe-delete")).toBeNull();
  });
});

describe("a row's detail page with a word action", () => {
  test("the action is offered and runs only after the right word", () => {
    setOs("ios");
    const onTrigger = mock(() => {});
    render(
      <NativeToastHost>
        <RowDetailView
          detail={{
            title: "Public API",
            row: { id: "m1", values: {} },
            entries: [],
            actions: [
              {
                id: "wipe",
                label: "Löschen",
                style: "danger",
                typeToConfirm: () => "löschen",
                onTrigger,
              },
            ],
          }}
          onActionDone={() => {}}
        />
      </NativeToastHost>,
    );
    fireEvent.click(screen.getByTestId("row-detail-action-wipe"));
    expect(onTrigger).not.toHaveBeenCalled();
    promptConfirm(0).onPress?.("nein");
    expect(onTrigger).not.toHaveBeenCalled();
    promptConfirm(1).onPress?.("löschen");
    expect(onTrigger).toHaveBeenCalledTimes(1);
  });
});

function bulkProps(onRun: () => void): DataTableProps {
  return {
    columns: LEASE_COLUMNS,
    rows: ROWS,
    rowActions: [{ id: "print", label: "Drucken", onTrigger: () => {} }],
    bulk: {
      reload: async () => {},
      actions: [
        {
          id: "wipe",
          label: "Endgültig löschen",
          style: "danger",
          typeToConfirm: "löschen",
          appliesTo: () => true,
          writeRow: async () => {
            onRun();
            return { kind: "succeeded" };
          },
        },
      ],
    },
  };
}

type Selection = ReturnType<typeof useListSelection>;

function SelectionProbe({
  table,
  out,
}: {
  readonly table: DataTableProps;
  readonly out: { current: Selection | undefined };
}): ReactNode {
  out.current = useListSelection(table);
  return null;
}

describe("a bulk action with a word", () => {
  test("iOS toolbar offers it and runs it only after the right word", async () => {
    setOs("ios");
    const onRun = mock(() => {});
    const out: { current: Selection | undefined } = { current: undefined };
    render(
      <NativeToastHost>
        <SelectionProbe table={bulkProps(onRun)} out={out} />
      </NativeToastHost>,
    );
    act(() => out.current?.start?.());
    act(() => out.current?.selection?.toggle("l1"));
    const wipe = out.current?.bar?.toolbar.find((action) => action.id === "wipe");
    if (wipe === undefined) throw new Error("the toolbar does not offer the action");
    act(() => wipe.onPress());
    expect(onRun).not.toHaveBeenCalled();
    act(() => promptConfirm(0).onPress?.("falsch"));
    expect(onRun).not.toHaveBeenCalled();
    await act(async () => promptConfirm(1).onPress?.("löschen"));
    expect(onRun).toHaveBeenCalledTimes(1);
  });

  test("Android overflow offers it and asks in the dialog with a text field", async () => {
    setOs("android");
    const onRun = mock(() => {});
    const out: { current: Selection | undefined } = { current: undefined };
    render(
      <NativeToastHost>
        <SelectionProbe table={bulkProps(onRun)} out={out} />
        <AndroidDialogHost />
      </NativeToastHost>,
    );
    act(() => out.current?.selection?.toggle("l1"));
    const item = out.current?.bar?.overflow.find((entry) => entry.id === "wipe");
    if (item === undefined) throw new Error("the overflow does not offer the action");
    act(() => item.onSelect());
    expect(onRun).not.toHaveBeenCalled();
    fireEvent.change(screen.getByTestId("android-dialog-input"), { target: { value: "löschen" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Endgültig löschen" }));
    });
    expect(onRun).toHaveBeenCalledTimes(1);
  });
});

describe("a list whose rows and whose selection both have a delete", () => {
  const withBothDeletes = (onRow: () => void, onBulk: () => void): DataTableProps => {
    const table = bulkProps(onBulk);
    return {
      ...table,
      rowActions: [{ id: "delete", label: "Löschen", style: "danger", onTrigger: onRow }],
      ...(table.bulk !== undefined && {
        bulk: {
          ...table.bulk,
          actions: table.bulk.actions.map((action) => ({ ...action, id: "delete" })),
        },
      }),
    };
  };

  test("iOS offers one delete, the one of the selection", async () => {
    setOs("ios");
    const onRow = mock(() => {});
    const onBulk = mock(() => {});
    const out: { current: Selection | undefined } = { current: undefined };
    render(
      <NativeToastHost>
        <SelectionProbe table={withBothDeletes(onRow, onBulk)} out={out} />
      </NativeToastHost>,
    );
    act(() => out.current?.start?.());
    act(() => out.current?.selection?.toggle("l1"));
    const toolbar = out.current?.bar?.toolbar ?? [];
    expect(toolbar.map((action) => action.id)).toEqual(["delete"]);
    act(() => toolbar[0]?.onPress());
    await act(async () => promptConfirm(0).onPress?.("löschen"));
    expect(onBulk).toHaveBeenCalledTimes(1);
    expect(onRow).not.toHaveBeenCalled();
  });

  test("Android puts it on the bin of the bar and not into the overflow as well", () => {
    setOs("android");
    const out: { current: Selection | undefined } = { current: undefined };
    render(
      <NativeToastHost>
        <SelectionProbe
          table={withBothDeletes(
            () => {},
            () => {},
          )}
          out={out}
        />
      </NativeToastHost>,
    );
    act(() => out.current?.selection?.toggle("l1"));
    expect(out.current?.bar?.onDelete).toBeDefined();
    expect(out.current?.bar?.overflow).toEqual([]);
  });
});
