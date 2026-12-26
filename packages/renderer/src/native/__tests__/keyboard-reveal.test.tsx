import { afterEach, describe, expect, mock, test } from "bun:test";
import type { ReactNode } from "react";
import type { HostInstance, KeyboardMetrics, ScrollViewInstance } from "react-native";
import { cleanup, render } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { Dimensions, Keyboard, Platform } = await import("react-native");
const { FieldScrollContext, useKeyboardReveal } = await import("../keyboard-reveal.ts");

// react-native-web has no Keyboard.metrics.
function keyboardMetrics(value: KeyboardMetrics | undefined): void {
  Object.defineProperty(Keyboard, "metrics", { value: () => value, configurable: true });
}

const originalOs = Platform.OS;
afterEach(() => {
  cleanup();
  keyboardMetrics(undefined);
  Platform.OS = originalOs;
});

const boxOf = (top: number, bottom: number): HostInstance =>
  ({ getBoundingClientRect: () => ({ top, bottom }) }) as unknown as HostInstance;

type Handlers = ReturnType<typeof useKeyboardReveal>;

function Field({
  box,
  multiline,
  onHandlers,
}: {
  readonly box: HostInstance;
  readonly multiline: boolean;
  readonly onHandlers: (handlers: Handlers) => void;
}): ReactNode {
  onHandlers(useKeyboardReveal({ current: box }, multiline));
  return null;
}

/** A sheet 58 below the window's top, scrolled by 40, with the keyboard covering the last 300. */
function focusField(fieldBottom: number, options: { os?: "ios" | "android"; multiline?: boolean }) {
  Platform.OS = options.os ?? "ios";
  const windowHeight = Dimensions.get("window").height;
  const keyboardTop = windowHeight - 300;
  keyboardMetrics({ screenX: 0, screenY: keyboardTop, width: 400, height: 300 });
  const scrollTo = mock((_target: { readonly y: number; readonly animated: boolean }) => {});
  const scroll = {
    scrollTo,
    getNativeScrollRef: () => boxOf(0, windowHeight - 58),
    getInnerViewRef: () => boxOf(-40, 2000),
  } as unknown as ScrollViewInstance;
  let handlers: Handlers;
  render(
    <FieldScrollContext
      value={{ scroll: { current: scroll }, page: { current: boxOf(0, windowHeight - 58) } }}
    >
      <Field
        box={boxOf(0, keyboardTop - 58 + fieldBottom)}
        multiline={options.multiline ?? true}
        onHandlers={(given) => {
          handlers = given;
        }}
      />
    </FieldScrollContext>,
  );
  handlers?.onFocus();
  return { scrollTo, handlers };
}

describe("a text area above the iPhone keyboard", () => {
  test("a field reaching 30 under the keyboard in a sheet is scrolled free with a gap", () => {
    const { scrollTo } = focusField(30, {});
    expect(scrollTo.mock.calls).toEqual([[{ y: 40 + 30 + 12, animated: true }]]);
  });

  test("a field that is already free does not move, also while it grows", () => {
    const { scrollTo, handlers } = focusField(-20, {});
    handlers?.onContentSizeChange();
    expect(scrollTo).not.toHaveBeenCalled();
  });

  test("Android and one-line fields are left to the system", () => {
    expect(focusField(30, { os: "android" }).handlers).toBeUndefined();
    expect(focusField(30, { multiline: false }).handlers).toBeUndefined();
  });
});
