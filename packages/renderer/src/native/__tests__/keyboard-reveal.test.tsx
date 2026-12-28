import { afterEach, describe, expect, mock, test } from "bun:test";
import type { ReactNode } from "react";
import type {
  HostInstance,
  KeyboardMetrics,
  ScrollViewInstance,
  TextInputInstance,
} from "react-native";
import { cleanup, render } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { Keyboard, Platform } = await import("react-native");
const { restoreWindowSizeAfterEach, setWindowSize } = await import("./native-test-utils.tsx");
const { FieldScrollContext, useKeyboardReveal } = await import("../keyboard-reveal.ts");

// react-native-web has no Keyboard.metrics.
function keyboardMetrics(value: KeyboardMetrics | undefined): void {
  Object.defineProperty(Keyboard, "metrics", { value: () => value, configurable: true });
}

const windowHeight = 956;
restoreWindowSizeAfterEach();

const originalOs = Platform.OS;
afterEach(() => {
  cleanup();
  keyboardMetrics(undefined);
  Platform.OS = originalOs;
});

type Box = { top: number; bottom: number };

const boxOf = (box: Box): HostInstance =>
  ({
    getBoundingClientRect: () => ({ ...box, height: box.bottom - box.top }),
  }) as unknown as HostInstance;

type Handlers = ReturnType<typeof useKeyboardReveal>;

function Field({
  field,
  multiline,
  onHandlers,
}: {
  readonly field: TextInputInstance;
  readonly multiline: boolean;
  readonly onHandlers: (handlers: Handlers) => void;
}): ReactNode {
  onHandlers(useKeyboardReveal({ current: field }, multiline));
  return null;
}

/** A sheet 58 below the window's top, scrolled by 40, with the keyboard covering the last 300. */
function focusField(
  fieldBottom: number,
  options: {
    os?: "ios" | "android";
    multiline?: boolean;
    height?: number;
    focused?: boolean;
    /** Height of content docked between the form and the keyboard. */
    dock?: number;
  } = {},
) {
  Platform.OS = options.os ?? "ios";
  setWindowSize(440, windowHeight);
  const keyboardTop = windowHeight - 300;
  keyboardMetrics({ screenX: 0, screenY: keyboardTop, width: 400, height: 300 });
  const scrollTo = mock((_target: { readonly y: number; readonly animated: boolean }) => {});
  const sheet = boxOf({ top: 0, bottom: windowHeight - 58 });
  const scroll = {
    scrollTo,
    getNativeScrollRef: () =>
      options.dock === undefined
        ? sheet
        : boxOf({ top: 0, bottom: keyboardTop - 58 - options.dock }),
    getInnerViewRef: () => boxOf({ top: -40, bottom: 2000 }),
  } as unknown as ScrollViewInstance;
  const bottom = keyboardTop - 58 + fieldBottom;
  const box: Box = { top: bottom - (options.height ?? 100), bottom };
  const field = {
    getBoundingClientRect: () => ({ ...box, height: box.bottom - box.top }),
    isFocused: () => options.focused ?? true,
  } as unknown as TextInputInstance;
  let handlers: Handlers;
  render(
    <FieldScrollContext value={{ scroll: { current: scroll }, page: { current: sheet } }}>
      <Field
        field={field}
        multiline={options.multiline ?? true}
        onHandlers={(given) => {
          handlers = given;
        }}
      />
    </FieldScrollContext>,
  );
  handlers?.onFocus();
  const growBy = (line: number): void => {
    box.bottom += line;
    handlers?.onContentSizeChange();
  };
  return { scrollTo, handlers, growBy };
}

describe("a text area above the iPhone keyboard", () => {
  test("a field reaching 30 under the keyboard in a sheet is scrolled free with a gap", () => {
    const { scrollTo } = focusField(30);
    expect(scrollTo.mock.calls).toEqual([[{ y: 40 + 30 + 12, animated: true }]]);
  });

  test("a field that is already free does not move until a new line reaches the keyboard", () => {
    const { scrollTo, growBy } = focusField(-40);
    growBy(20);
    expect(scrollTo).not.toHaveBeenCalled();
    growBy(20);
    expect(scrollTo.mock.calls).toEqual([[{ y: 40 + 12, animated: true }]]);
  });

  test("a field taller than the free space keeps its place on focus and follows each new line", () => {
    const { scrollTo, growBy } = focusField(400, { height: 2000 });
    expect(scrollTo).not.toHaveBeenCalled();
    growBy(20);
    expect(scrollTo.mock.calls).toEqual([[{ y: 40 + 20, animated: false }]]);
  });

  test("content docked above the keyboard counts as covered too", () => {
    const { scrollTo } = focusField(-40, { dock: 100 });
    expect(scrollTo.mock.calls).toEqual([[{ y: 40 - 40 + 100 + 12, animated: true }]]);
  });

  test("a field that lost the focus no longer moves the page", () => {
    const { scrollTo, growBy } = focusField(30, { focused: false });
    growBy(20);
    expect(scrollTo).not.toHaveBeenCalled();
  });

  test("Android and one-line fields are left to the system", () => {
    expect(focusField(30, { os: "android" }).handlers).toBeUndefined();
    expect(focusField(30, { multiline: false }).handlers).toBeUndefined();
  });
});
