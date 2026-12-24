import { afterEach, describe, expect, mock, test } from "bun:test";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";

const trigger = mock((_type: string) => {});
mock.module("react-native-haptic-feedback", () => ({ default: { trigger } }));

type OpenArgs = {
  readonly value: Date;
  readonly mode: string;
  readonly design?: string;
  readonly is24Hour?: boolean;
  readonly minimumDate?: Date;
  readonly onValueChange: (event: { type: string }, date: Date) => void;
};
const open = mock((_args: OpenArgs) => {});
mock.module("@react-native-community/datetimepicker", () => ({
  default: () => null,
  DateTimePickerAndroid: { open },
}));
function PassThrough({ children }: { readonly children: ReactNode }): ReactNode {
  return children;
}
mock.module("react-native-gesture-handler", () => ({
  GestureHandlerRootView: PassThrough,
  GestureDetector: PassThrough,
  usePanGesture: () => ({}),
}));
mock.module("react-native-gesture-handler/ReanimatedSwipeable", () => ({ default: PassThrough }));

await import("../../native/test-setup/react-native-web-alias.ts");
const { androidSystemControls } = await import("../android-system-controls.tsx");
const { materialSymbolFor } = await import("../symbols.ts");
const { SYMBOL_KEYS } = await import("../../native-ios/symbols.ts");

afterEach(() => {
  cleanup();
  open.mockClear();
  trigger.mockClear();
});

describe("androidSystemControls DateTimePicker", () => {
  const { DateTimePicker } = androidSystemControls;
  if (DateTimePicker === undefined) throw new Error("no date time picker");
  const value = Temporal.PlainDateTime.from("2026-06-08T14:05");

  test("the field shows the value and a tap opens the plain system dialog, with no Material design that needs an app theme", async () => {
    render(
      <DateTimePicker
        value={value}
        mode="date"
        locale="de"
        accessibilityLabel="Fällig"
        onChange={() => {}}
      />,
    );
    expect(screen.getByRole("button", { name: "Fällig" }).textContent).toBe("08.06.2026");
    await userEvent.setup().click(screen.getByRole("button", { name: "Fällig" }));
    const args = open.mock.calls[0]?.[0];
    expect(args?.mode).toBe("date");
    expect(args?.design).toBeUndefined();
    expect(args?.value.getTime()).toBe(new Date(2026, 5, 8, 14, 5).getTime());
  });

  test("a time field shows hours and minutes and the picked time reaches onChange in local parts", async () => {
    const onChange = mock((_next: Temporal.PlainDateTime) => {});
    render(
      <DateTimePicker value={value} mode="time" accessibilityLabel="Uhrzeit" onChange={onChange} />,
    );
    expect(screen.getByRole("button", { name: "Uhrzeit" }).textContent).toBe("2:05 PM");
    await userEvent.setup().click(screen.getByRole("button", { name: "Uhrzeit" }));
    open.mock.calls[0]?.[0].onValueChange({ type: "set" }, new Date(2026, 5, 8, 9, 30));
    expect(onChange.mock.calls[0]?.[0].toString()).toBe("2026-06-08T09:30:00");
  });

  test("the time follows the locale's clock, in the field and in the dialog", async () => {
    const morning = Temporal.PlainDateTime.from("2026-12-09T06:29");
    for (const [locale, shown, is24Hour] of [
      ["en-US", "6:29 AM", false],
      ["de", "06:29", true],
    ] as const) {
      render(
        <DateTimePicker
          value={morning}
          mode="time"
          locale={locale}
          accessibilityLabel="Uhrzeit"
          onChange={() => {}}
        />,
      );
      const field = screen.getByRole("button", { name: "Uhrzeit" });
      expect(field.textContent?.replace(/\s/g, " ")).toBe(shown);
      await userEvent.setup().click(field);
      expect(open.mock.calls.at(-1)?.[0].is24Hour).toBe(is24Hour);
      cleanup();
    }
  });

  test("a disabled field does not open the dialog", async () => {
    render(
      <DateTimePicker
        value={value}
        mode="date"
        disabled
        accessibilityLabel="Fällig"
        onChange={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Fällig" }));
    expect(open).not.toHaveBeenCalled();
  });
});

describe("androidSystemControls", () => {
  test("haptics map to the system feedback types", () => {
    androidSystemControls.haptic?.("success");
    androidSystemControls.haptic?.("impact");
    expect(trigger.mock.calls.map((call) => call[0])).toEqual([
      "notificationSuccess",
      "impactMedium",
    ]);
  });

  test("it brings a swipe row but no iOS menu or split", () => {
    expect(androidSystemControls.Menu).toBeUndefined();
    expect(androidSystemControls.SwipeRow).toBeDefined();
    expect(androidSystemControls.Split).toBeUndefined();
    expect(androidSystemControls.Symbol).toBeUndefined();
  });
});

describe("materialSymbolFor", () => {
  test("every key the iPhone binding draws has a Material name", () => {
    expect(SYMBOL_KEYS.filter((key) => materialSymbolFor(key) === undefined)).toEqual([]);
  });

  test("names are Material Symbols snake case; unknown keys draw nothing", () => {
    expect(materialSymbolFor("pencil")).toBe("edit");
    expect(materialSymbolFor("x")).toBe("close");
    expect(SYMBOL_KEYS.filter((key) => !/^[a-z0-9_]+$/.test(materialSymbolFor(key) ?? ""))).toEqual(
      [],
    );
    expect(materialSymbolFor("no-such-icon")).toBeUndefined();
    expect(materialSymbolFor("constructor")).toBeUndefined();
  });
});
