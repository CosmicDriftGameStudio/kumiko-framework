import { afterEach, describe, expect, mock, test } from "bun:test";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";

const trigger = mock((_type: string) => {});
mock.module("react-native-haptic-feedback", () => ({ default: { trigger } }));
function MockMenuView({
  actions,
  onPressAction,
  children,
}: {
  readonly actions: readonly { id: string; title: string; state: string }[];
  readonly onPressAction: (event: { nativeEvent: { event: string } }) => void;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <div data-testid="menu" data-actions={JSON.stringify(actions)}>
      <button
        type="button"
        data-testid="pick"
        onClick={() => onPressAction({ nativeEvent: { event: "b" } })}
      />
      {children}
    </div>
  );
}
mock.module("@react-native-menu/menu", () => ({ MenuView: MockMenuView }));
function PassThrough({ children }: { readonly children: ReactNode }): ReactNode {
  return children;
}
mock.module("react-native-gesture-handler", () => ({ GestureHandlerRootView: PassThrough }));
mock.module("react-native-gesture-handler/ReanimatedSwipeable", () => ({ default: PassThrough }));

await import("../../native/test-setup/react-native-web-alias.ts");
const { iosSystemControls, IOS_SYMBOL_NAMES } = await import("../ios-system-controls.tsx");

afterEach(cleanup);

describe("iosSystemControls", () => {
  test("the menu maps actions to system menu entries and reports the picked id", () => {
    const { Menu } = iosSystemControls;
    const onPick = mock((_id: string) => {});
    if (Menu === undefined) throw new Error("no menu");
    render(
      <Menu
        actions={[
          { id: "a", title: "Alpha", checked: true },
          { id: "b", title: "Beta", destructive: true },
        ]}
        onPick={onPick}
      >
        <span />
      </Menu>,
    );
    const actions = JSON.parse(screen.getByTestId("menu").getAttribute("data-actions") ?? "[]");
    expect(actions.map((a: { id: string; state: string }) => [a.id, a.state])).toEqual([
      ["a", "on"],
      ["b", "off"],
    ]);
    screen.getByTestId("pick").click();
    expect(onPick).toHaveBeenCalledWith("b");
  });

  test("haptic kinds map to the system feedback", () => {
    iosSystemControls.haptic?.("success");
    iosSystemControls.haptic?.("impact");
    expect(trigger.mock.calls.map((call) => call[0])).toEqual([
      "notificationSuccess",
      "impactMedium",
    ]);
  });

  test("lists every symbol the core asks for, and brings no symbol itself", () => {
    expect(IOS_SYMBOL_NAMES).toEqual(["chevron.right", "chevron.up.chevron.down", "checkmark"]);
    expect(iosSystemControls.Symbol).toBeUndefined();
  });
});
