import { describe, expect, mock, test } from "bun:test";
import { act, fireEvent, screen } from "../../web/__tests__/test-utils.tsx";
import { renderNative, StandInMenu, StandInSwipeRow } from "./native-test-utils.tsx";

const { NativeDataTable } = await import("../data-table.tsx");
const { NativeField } = await import("../field.tsx");
const { NativeInput } = await import("../input.tsx");
const { NativeToastHost, useNativeToast } = await import("../toast.tsx");
const { COLORS } = await import("../palette.ts");
const { LEASE_COLUMNS, LEASE_ROWS } = await import("../test-setup/lease-fixture.ts");

const noop = (): void => {};
const oneRow = { columns: LEASE_COLUMNS, rows: LEASE_ROWS.slice(0, 1) };

function StandInSymbol({ name }: { readonly name: string }) {
  return <span data-testid="symbol">{name}</span>;
}

function ToastButtons() {
  const notify = useNativeToast();
  return (["success", "error"] as const).map((intent) => (
    <button
      key={intent}
      type="button"
      data-testid={intent}
      onClick={() => notify({ intent, title: intent })}
    />
  ));
}

describe("system controls", () => {
  test("a select hands its options to the system menu and reports the pick", () => {
    const menu = mock(StandInMenu);
    const onChange = mock((_value: string) => {});
    const options = [
      { value: "a", label: "Alpha" },
      { value: "b", label: "Beta" },
    ];
    renderNative(
      <NativeField id="s" label="Status">
        <NativeInput
          kind="select"
          id="s"
          name="s"
          value="a"
          options={options}
          onChange={onChange}
        />
      </NativeField>,
      { controls: { Menu: menu } },
    );
    expect(menu.mock.calls[0]?.[0].actions.map(({ id, checked }) => [id, checked])).toEqual([
      ["a", true],
      ["b", false],
    ]);
    fireEvent.click(screen.getByTestId("menu-b"));
    expect(onChange).toHaveBeenCalledWith("b");
  });

  test("a row with actions is wrapped in the swipe row with those actions", () => {
    const swipeRow = mock(StandInSwipeRow);
    const rowActions = [
      { id: "print", label: "Drucken", onTrigger: noop },
      { id: "delete", label: "Löschen", style: "danger", onTrigger: noop },
    ] as const;
    renderNative(<NativeDataTable {...oneRow} rowActions={rowActions} />, {
      controls: { SwipeRow: swipeRow },
    });
    expect(swipeRow.mock.calls[0]?.[0].actions.map(({ id, fill }) => [id, fill])).toEqual([
      ["print", COLORS.primary],
      ["delete", COLORS.destructive],
    ]);
  });

  test("the symbol entry draws the chevron, without it the text glyph stays", () => {
    const table = <NativeDataTable {...oneRow} onRowClick={noop} />;
    const plain = renderNative(table);
    expect(plain.container.textContent).toContain("›");
    plain.unmount();
    renderNative(table, { controls: { Symbol: StandInSymbol } });
    expect(screen.getByTestId("symbol").textContent).toBe("chevron-right");
  });

  test("a success toast gives the haptic feedback, an error does not", () => {
    const haptic = mock((_kind: string) => {});
    const toasts = (
      <NativeToastHost>
        <ToastButtons />
      </NativeToastHost>
    );
    renderNative(toasts, { controls: { haptic } });
    act(() => screen.getByTestId("error").click());
    expect(haptic).not.toHaveBeenCalled();
    act(() => screen.getByTestId("success").click());
    expect(haptic.mock.calls).toEqual([["success"]]);
  });

  test("a locked line reads as one 'Name: value' sentence", () => {
    renderNative(
      <NativeField id="t" label="Titel" required>
        <NativeInput kind="text" id="t" name="t" value="Sluggish" onChange={noop} disabled />
      </NativeField>,
    );
    screen.getByText("Titel: Sluggish");
    expect(screen.queryByText("*")).toBeNull();
  });
});
