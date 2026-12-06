import { afterEach, describe, expect, mock, test } from "bun:test";
import { act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement, ReactNode } from "react";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";
import type {
  NativeSystemControls,
  SystemMenuAction,
  SystemSwipeAction,
} from "../system-controls.ts";

await import("../test-setup/react-native-web-alias.ts");
const { NativeDataTable } = await import("../data-table.tsx");
const { NativeField } = await import("../field.tsx");
const { NativeInput } = await import("../input.tsx");
const { NativeToastHost, useNativeToast } = await import("../toast.tsx");
const { SystemControlsContext } = await import("../system-controls.ts");
const { COLORS } = await import("../palette.ts");
const { LEASE_COLUMNS, LEASE_ROWS } = await import("../test-setup/lease-fixture.ts");

afterEach(cleanup);

const noop = (): void => {};
const menus: SystemMenuAction[][] = [];
const swipes: SystemSwipeAction[][] = [];

function StandInMenu({
  actions,
  onPick,
  children,
}: {
  readonly actions: readonly SystemMenuAction[];
  readonly onPick: (id: string) => void;
  readonly children: ReactNode;
}): ReactNode {
  menus.push([...actions]);
  return (
    <button type="button" data-testid="menu" onClick={() => onPick("b")}>
      {children}
    </button>
  );
}

function StandInSwipeRow({
  actions,
  children,
}: {
  readonly actions: readonly SystemSwipeAction[];
  readonly children: ReactNode;
}): ReactNode {
  swipes.push([...actions]);
  return children;
}

function StandInSymbol({ name }: { readonly name: string }): ReactNode {
  return <span data-testid="symbol">{name}</span>;
}

const hapticCalls: string[] = [];
const standInHaptic = (kind: string): void => {
  hapticCalls.push(kind);
};

function ToastButtons(): ReactNode {
  const notify = useNativeToast();
  return (
    <>
      <button
        type="button"
        data-testid="ok"
        onClick={() => notify({ intent: "success", title: "Ok" })}
      />
      <button
        type="button"
        data-testid="bad"
        onClick={() => notify({ intent: "error", title: "Bad" })}
      />
    </>
  );
}

function withControls(controls: NativeSystemControls, children: ReactNode): ReactElement {
  return <SystemControlsContext value={controls}>{children}</SystemControlsContext>;
}

describe("system controls", () => {
  test("a select hands its options to the system menu and reports the pick", async () => {
    menus.length = 0;
    const onChange = mock((_value: string) => {});
    render(
      withControls(
        { Menu: StandInMenu },
        <NativeField id="s" label="Status">
          <NativeInput
            kind="select"
            id="s"
            name="s"
            value="a"
            options={[
              { value: "a", label: "Alpha" },
              { value: "b", label: "Beta" },
            ]}
            onChange={onChange}
          />
        </NativeField>,
      ),
    );
    expect(menus[0]?.map((action) => [action.id, action.checked])).toEqual([
      ["a", true],
      ["b", false],
    ]);
    await userEvent.setup().click(screen.getByTestId("menu"));
    expect(onChange).toHaveBeenCalledWith("b");
  });

  test("a row with actions is wrapped in the swipe row with those actions", () => {
    swipes.length = 0;
    render(
      withControls(
        { SwipeRow: StandInSwipeRow },
        <NativeDataTable
          columns={LEASE_COLUMNS}
          rows={LEASE_ROWS.slice(0, 1)}
          rowActions={[
            { id: "print", label: "Drucken", onTrigger: noop },
            { id: "delete", label: "Löschen", style: "danger", onTrigger: noop },
          ]}
        />,
      ),
    );
    expect(swipes[0]?.map((action) => [action.id, action.color])).toEqual([
      ["print", COLORS.primary],
      ["delete", COLORS.destructive],
    ]);
  });

  test("the symbol entry draws the chevron, without it the text glyph stays", () => {
    const table = (
      <NativeDataTable columns={LEASE_COLUMNS} rows={LEASE_ROWS.slice(0, 1)} onRowClick={noop} />
    );
    const plain = render(table);
    expect(plain.container.textContent).toContain("›");
    plain.unmount();
    render(withControls({ Symbol: StandInSymbol }, table));
    expect(screen.getByTestId("symbol").textContent).toBe("chevron-right");
  });

  test("a success toast gives the haptic feedback, an error does not", () => {
    hapticCalls.length = 0;
    render(
      withControls(
        { haptic: standInHaptic },
        <NativeToastHost>
          <ToastButtons />
        </NativeToastHost>,
      ),
    );
    act(() => screen.getByTestId("bad").click());
    expect(hapticCalls).toEqual([]);
    act(() => screen.getByTestId("ok").click());
    expect(hapticCalls).toEqual(["success"]);
  });

  test("a locked line reads as one 'Name: value' sentence", () => {
    render(
      <NativeField id="t" label="Titel" required>
        <NativeInput kind="text" id="t" name="t" value="Sluggish" onChange={noop} disabled />
      </NativeField>,
    );
    screen.getByText("Titel: Sluggish");
    expect(screen.queryByText("*")).toBeNull();
  });
});
