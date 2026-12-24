import { afterEach, describe, expect, mock, test } from "bun:test";
import { act, cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";

const trigger = mock((_type: string) => {});
mock.module("react-native-haptic-feedback", () => ({ default: { trigger } }));
mock.module("react-native-screens", () => ({ FullWindowOverlay: () => null }));
mock.module("@react-native-menu/menu", () => ({ MenuView: () => null }));
// Test files can share a process: the Android control tests then load this mock too.
mock.module("@react-native-community/datetimepicker", () => ({
  default: () => null,
  DateTimePickerAndroid: { open: () => {} },
}));
mock.module("@react-native-segmented-control/segmented-control", () => ({ default: () => null }));
mock.module("react-native-gesture-handler", () => ({
  GestureHandlerRootView: ({ children }: { readonly children: ReactNode }) => children,
  GestureDetector: ({ children }: { readonly children: ReactNode }) => children,
  usePanGesture: () => ({}),
}));
mock.module("react-native-gesture-handler/ReanimatedSwipeable", () => ({
  default: ({ children }: { readonly children: ReactNode }) => children,
}));

await import("../../native/test-setup/react-native-web-alias.ts");
const { runReactions } = await import("../../native/test-setup/reanimated-mock.tsx");
const { IosSwipeActions, assistiveVisibilityProps, fullSwipeArmThreshold } = await import(
  "../ios-system-controls.tsx"
);

afterEach(() => {
  cleanup();
  trigger.mockClear();
});

describe("assistiveVisibilityProps", () => {
  test("hides the actions of a closed row from VoiceOver and TalkBack", () => {
    expect(assistiveVisibilityProps(false)).toEqual({
      "aria-hidden": true,
      accessibilityElementsHidden: true,
      importantForAccessibility: "no-hide-descendants",
    });
  });

  test("shows them once the row is open", () => {
    expect(assistiveVisibilityProps(true)).toEqual({
      "aria-hidden": false,
      accessibilityElementsHidden: false,
      importantForAccessibility: "auto",
    });
  });
});

const ARM_AT = 180;
const actions = [
  { id: "archive", label: "Archive", fill: "#06c", text: "#fff", run: () => {} },
  { id: "delete", label: "Delete", fill: "#c00", text: "#fff", run: () => {} },
];

function mountActions(translation: { value: number }, armedRef: { current: boolean }): void {
  render(
    <IosSwipeActions
      actions={actions}
      translation={translation}
      swiped={false}
      armAt={ARM_AT}
      armedRef={armedRef}
      close={() => {}}
    />,
  );
}

function drag(translation: { value: number }, value: number): void {
  translation.value = value;
  act(() => runReactions());
}

describe("the iOS full swipe", () => {
  test("past 60 % of the row the outermost action fills the row, with one impact", () => {
    const translation = { value: 0 };
    const armedRef = { current: false };
    mountActions(translation, armedRef);
    drag(translation, -100);
    expect(armedRef.current).toBe(false);
    expect(screen.queryByTestId("swipe-full-fill")).toBeNull();
    expect(trigger).not.toHaveBeenCalled();
    drag(translation, -200);
    drag(translation, -250);
    expect(armedRef.current).toBe(true);
    expect(screen.getByTestId("swipe-full-fill").textContent).toBe("Archive");
    expect(trigger).toHaveBeenCalledTimes(1);
    expect(trigger).toHaveBeenCalledWith("impactMedium");
  });

  test("going back under the threshold disarms and arms again with a new impact", () => {
    const translation = { value: 0 };
    const armedRef = { current: false };
    mountActions(translation, armedRef);
    drag(translation, -200);
    drag(translation, -120);
    expect(armedRef.current).toBe(false);
    expect(screen.queryByTestId("swipe-full-fill")).toBeNull();
    drag(translation, -190);
    expect(armedRef.current).toBe(true);
    expect(trigger).toHaveBeenCalledTimes(2);
  });
});

describe("fullSwipeArmThreshold", () => {
  test("arms at 60 % of the row while the finger is down", () => {
    expect(fullSwipeArmThreshold(400, 100, true, true)).toBe(240);
  });

  test("keeps clear of a wide open state: 280 open on 400 arms at 328, not 240", () => {
    expect(fullSwipeArmThreshold(400, 280, true, true)).toBe(328);
  });

  test("never arms during the release spring, even when the open width exceeds 60 %", () => {
    expect(fullSwipeArmThreshold(400, 280, false, true)).toBeUndefined();
  });

  test("never arms without an action or a measured row", () => {
    expect(fullSwipeArmThreshold(400, 280, true, false)).toBeUndefined();
    expect(fullSwipeArmThreshold(0, 280, true, true)).toBeUndefined();
  });
});
