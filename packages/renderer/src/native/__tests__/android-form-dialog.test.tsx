import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useState } from "react";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

type OpenArgs = {
  readonly value: Date;
  readonly mode: "date" | "time";
  readonly onValueChange: (event: { type: string }, date: Date) => void;
};
const openPicker = mock((_args: OpenArgs) => {});
mock.module("@react-native-community/datetimepicker", () => ({
  default: () => null,
  DateTimePickerAndroid: { open: openPicker },
}));
mock.module("react-native-haptic-feedback", () => ({ default: { trigger: () => {} } }));
function PassThrough({ children }: { readonly children: ReactNode }): ReactNode {
  return children;
}
mock.module("react-native-gesture-handler", () => ({
  GestureHandlerRootView: PassThrough,
  GestureDetector: PassThrough,
  usePanGesture: () => ({}),
}));
mock.module("react-native-gesture-handler/ReanimatedSwipeable", () => ({ default: PassThrough }));

await import("../test-setup/react-native-web-alias.ts");
const { Platform } = await import("react-native");
const { NativeInput } = await import("../input.tsx");
const { NativeField } = await import("../field.tsx");
const { AndroidDialogHost } = await import("../android-dialog.tsx");
const { useDiscardQuestion } = await import("../discard-question.ts");
const { SystemControlsContext } = await import("../system-controls.ts");
const { androidSystemControls } = await import("../../native-android/android-system-controls.tsx");

const originalOs = Platform.OS;
function setPlatform(os: "android" | "ios"): void {
  Object.defineProperty(Platform, "OS", { value: os, configurable: true });
}

beforeEach(() => setPlatform("android"));
afterEach(() => {
  cleanup();
  openPicker.mockClear();
  setPlatform(originalOs as "android" | "ios");
});

describe("an Android outlined text field", () => {
  test("has the Material extra-small corner of 4dp", () => {
    render(
      <NativeField id="title" label="Titel">
        <NativeInput kind="text" id="title" name="title" value="" onChange={() => {}} />
      </NativeField>,
    );
    expect(getComputedStyle(screen.getByTestId("title-label-outline")).borderRadius).toBe("4px");
  });
});

function DiscardTrigger(): ReactNode {
  const ask = useDiscardQuestion();
  return (
    <button
      type="button"
      onClick={() =>
        ask(
          () => {},
          () => {},
        )
      }
    >
      ask
    </button>
  );
}

describe("the Android discard dialog", () => {
  test("says under its title that the changes will be lost, then offers the three buttons", async () => {
    render(
      <>
        <AndroidDialogHost />
        <DiscardTrigger />
      </>,
    );
    await userEvent.setup().click(screen.getByRole("button", { name: "ask" }));
    const surface = screen.getByTestId("android-dialog");
    const lines = Array.from(surface.children).map((child) => child.textContent);
    expect(lines.slice(0, 2)).toEqual(["Changes not saved", "Your changes will be lost."]);
    for (const name of ["Cancel", "Discard", "Save"]) {
      expect(screen.getByRole("button", { name }).textContent).toBe(name);
    }
  });

  test("a dialog without a body sets its buttons 24dp below the title", async () => {
    const { showAndroidDialog } = await import("../android-dialog.tsx");
    render(<AndroidDialogHost />);
    act(() => showAndroidDialog({ title: "Delete?", buttons: [{ text: "OK" }] }));
    const buttons = screen.getByRole("button", { name: "OK" }).parentElement;
    expect(getComputedStyle(buttons as HTMLElement).marginTop).toBe("24px");
  });
});

function TimestampHarness({ onChange }: { readonly onChange: (next: string) => void }): ReactNode {
  const [value, setValue] = useState("2026-06-08T10:00");
  return (
    <SystemControlsContext.Provider value={androidSystemControls}>
      <NativeField id="start" label="Start">
        <NativeInput
          kind="timestamp"
          id="start"
          name="start"
          value={value}
          wallClock
          onChange={(next) => {
            const emitted = next ?? "";
            setValue(emitted);
            onChange(emitted);
          }}
        />
      </NativeField>
    </SystemControlsContext.Provider>
  );
}

describe("an Android timestamp field", () => {
  test("opens the time dialog right after the date, keeps the date when the time is cancelled and takes both when confirmed", async () => {
    const emitted: string[] = [];
    render(<TimestampHarness onChange={(next) => emitted.push(next)} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Start" }));
    expect(openPicker.mock.calls.map((call) => call[0].mode)).toEqual(["date"]);

    act(() => openPicker.mock.calls[0]?.[0].onValueChange({ type: "set" }, new Date(2026, 5, 12)));
    expect(openPicker.mock.calls.map((call) => call[0].mode)).toEqual(["date", "time"]);
    expect(emitted).toEqual(["2026-06-12T10:00"]);

    act(() =>
      openPicker.mock.calls[1]?.[0].onValueChange({ type: "set" }, new Date(2026, 5, 8, 16, 45)),
    );
    expect(emitted.at(-1)).toBe("2026-06-12T16:45");
  });
});
