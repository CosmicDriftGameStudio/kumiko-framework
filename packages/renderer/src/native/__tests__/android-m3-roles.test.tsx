import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useState } from "react";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { Platform } = await import("react-native");
const { NativeFab } = await import("../fab.tsx");
const { NativeDataTable } = await import("../data-table.tsx");
const { NativeInput } = await import("../input.tsx");
const { NativeField } = await import("../field.tsx");
const { SystemControlsContext } = await import("../system-controls.ts");
const { AndroidSwitch } = await import("../../native-android/android-switch.tsx");
const { COLORS } = await import("../palette.ts");
const { LEASE_COLUMNS, LEASE_ROWS } = await import("../test-setup/lease-fixture.ts");
const { longPress, restoreWindowSizeAfterEach, setWindowSize } = await import(
  "./native-test-utils.tsx"
);
restoreWindowSizeAfterEach();

afterEach(cleanup);

const originalOs = Platform.OS;
function setPlatform(os: "android" | "ios"): void {
  Object.defineProperty(Platform, "OS", { value: os, configurable: true });
}
afterEach(() => setPlatform(originalOs as "android" | "ios"));

function rgb(hex: string): string {
  const [red, green, blue] = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
  return `rgba(${red}, ${green}, ${blue}, 1.00)`;
}

function backgroundOf(testId: string): string {
  return getComputedStyle(screen.getByTestId(testId)).backgroundColor;
}

describe("the floating action button", () => {
  const targets = [{ key: "create", label: "Neu", onPress: () => {} }];

  test("on Android it has the same fill as every main button", () => {
    setPlatform("android");
    render(<NativeFab label="Neu" targets={targets} />);
    expect(backgroundOf("fab")).toBe(rgb(COLORS.primary));
  });

  test("on iOS it keeps the primary colour", () => {
    setPlatform("ios");
    render(<NativeFab label="Neu" targets={targets} />);
    expect(backgroundOf("fab")).toBe(rgb(COLORS.primary));
  });

  test("a long label stays inside the window", () => {
    setPlatform("android");
    setWindowSize(360);
    render(<NativeFab label="Neu" targets={targets} />);
    expect(getComputedStyle(screen.getByTestId("fab")).maxWidth).toBe("328px");
  });

  test("a blocked action shows its name and keeps the reason for screen readers", () => {
    setPlatform("android");
    const blocked = [{ key: "create", label: "Neu", disabled: true, onPress: () => {} }];
    render(<NativeFab label="Neu, Limit erreicht" targets={blocked} />);
    expect(screen.getByTestId("fab").textContent).not.toContain("Limit erreicht");
    expect(screen.getByTestId("fab").getAttribute("aria-label")).toBe("Neu, Limit erreicht");
  });
});

describe("the selected row on Android", () => {
  beforeEach(() => setPlatform("android"));

  test("a long press marks the row as secondary container and its avatar circle in the contrasting on-container colour", () => {
    render(
      <NativeDataTable
        columns={LEASE_COLUMNS}
        rows={LEASE_ROWS.slice(0, 2)}
        rowActions={[{ id: "print", label: "Drucken", onTrigger: () => {} }]}
      />,
    );
    longPress("row-l1-open");
    expect(backgroundOf("row-checked")).toBe(rgb(COLORS.onSecondaryContainer));
    expect(backgroundOf("row-l1")).toBe(rgb(COLORS.secondaryContainer));
  });
});

function SwitchHarness({
  onChange,
  disabled,
}: {
  readonly onChange: (next: boolean) => void;
  readonly disabled?: boolean;
}): ReactNode {
  const [on, setOn] = useState(false);
  return (
    <SystemControlsContext value={{ Switch: AndroidSwitch }}>
      <NativeField id="wifi" label="WLAN">
        <NativeInput
          kind="boolean"
          id="wifi"
          name="wifi"
          value={on}
          disabled={disabled}
          onChange={(next) => {
            setOn(next);
            onChange(next);
          }}
        />
      </NativeField>
    </SystemControlsContext>
  );
}

describe("the Material 3 switch on Android", () => {
  beforeEach(() => setPlatform("android"));

  test("off it is an outlined track with a small outline-coloured thumb", () => {
    render(<SwitchHarness onChange={() => {}} />);
    const control = screen.getByRole("switch", { name: "WLAN" });
    expect(control.getAttribute("aria-checked")).toBe("false");
    const track = getComputedStyle(screen.getByTestId("wifi-track"));
    expect(track.backgroundColor).toBe(rgb(COLORS.surfaceContainerHighest));
    expect(track.borderTopColor).toBe(rgb(COLORS.outline));
    expect(track.width).toBe("52px");
    expect(track.height).toBe("32px");
    const thumb = getComputedStyle(screen.getByTestId("wifi-thumb"));
    expect(thumb.width).toBe("16px");
    expect(thumb.backgroundColor).toBe(rgb(COLORS.outline));
  });

  test("a tap turns it on: primary track, larger on-primary thumb", async () => {
    const onChange = mock((_next: boolean) => {});
    render(<SwitchHarness onChange={onChange} />);
    await userEvent.setup().click(screen.getByRole("switch", { name: "WLAN" }));
    expect(onChange).toHaveBeenCalledWith(true);
    expect(screen.getByRole("switch", { name: "WLAN" }).getAttribute("aria-checked")).toBe("true");
    expect(getComputedStyle(screen.getByTestId("wifi-track")).backgroundColor).toBe(
      rgb(COLORS.primary),
    );
    const thumb = getComputedStyle(screen.getByTestId("wifi-thumb"));
    expect(thumb.width).toBe("24px");
    expect(thumb.backgroundColor).toBe(rgb(COLORS.primaryForeground));
  });

  test("the keyboard reaches it and Enter toggles it", async () => {
    const onChange = mock((_next: boolean) => {});
    const user = userEvent.setup();
    render(<SwitchHarness onChange={onChange} />);
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("switch", { name: "WLAN" }));
    await user.keyboard("{Enter}");
    expect(onChange).toHaveBeenCalledWith(true);
  });

  test("disabled it ignores taps and is dimmed to 38 percent", async () => {
    const onChange = mock((_next: boolean) => {});
    render(<SwitchHarness onChange={onChange} disabled />);
    fireEvent.click(screen.getByRole("switch", { name: "WLAN" }));
    expect(onChange).not.toHaveBeenCalled();
    expect(getComputedStyle(screen.getByTestId("wifi-track")).opacity).toBe("0.38");
    expect(screen.getByRole("switch", { name: "WLAN" }).getAttribute("aria-disabled")).toBe("true");
  });
});
