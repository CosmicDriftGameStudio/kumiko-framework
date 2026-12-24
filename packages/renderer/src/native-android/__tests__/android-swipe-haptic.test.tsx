import { afterEach, describe, expect, mock, test } from "bun:test";
import { act, cleanup, render } from "@testing-library/react";
import { isValidElement, type ReactNode } from "react";

const trigger = mock((_type: string) => {});
mock.module("react-native-haptic-feedback", () => ({ default: { trigger } }));
mock.module("@react-native-community/datetimepicker", () => ({
  default: () => null,
  DateTimePickerAndroid: { open: () => {} },
}));
mock.module("react-native-gesture-handler", () => ({
  GestureHandlerRootView: ({ children }: { readonly children: ReactNode }) => children,
  GestureDetector: ({ children }: { readonly children: ReactNode }) => children,
  usePanGesture: () => ({}),
}));

type SwipeableProps = {
  readonly renderRightActions: (progress: undefined, translation: { value: number }) => ReactNode;
};
let swipeable: SwipeableProps | undefined;
mock.module("react-native-gesture-handler/ReanimatedSwipeable", () => ({
  default: (props: SwipeableProps) => {
    swipeable = props;
    return null;
  },
}));

await import("../../native/test-setup/react-native-web-alias.ts");
const { runReactions } = await import("../../native/test-setup/reanimated-mock.tsx");
const { androidSystemControls } = await import("../android-system-controls.tsx");

afterEach(() => {
  cleanup();
  swipeable = undefined;
  trigger.mockClear();
});

describe("the Android swipe row", () => {
  test("gives one impact when the drag passes the trigger distance, and again after going back under", () => {
    const { SwipeRow } = androidSystemControls;
    if (SwipeRow === undefined) throw new Error("no swipe row");
    render(
      <SwipeRow
        fill={{ rest: "#fff", swiped: "#eee" }}
        actions={[{ id: "d", label: "Delete", fill: "#c00", text: "#fff", run: () => {} }]}
      >
        <span>row</span>
      </SwipeRow>,
    );
    const translation = { value: 0 };
    const actions = swipeable?.renderRightActions(undefined, translation);
    if (!isValidElement(actions)) throw new Error("no actions element");
    render(actions);
    const dragTo = (value: number): void => {
      translation.value = value;
      act(() => runReactions());
    };
    dragTo(-30);
    dragTo(-95);
    expect(trigger).not.toHaveBeenCalled();
    dragTo(-96);
    dragTo(-110);
    expect(trigger).toHaveBeenCalledTimes(1);
    expect(trigger).toHaveBeenCalledWith("impactMedium");
    dragTo(-40);
    dragTo(-100);
    expect(trigger).toHaveBeenCalledTimes(2);
  });
});
