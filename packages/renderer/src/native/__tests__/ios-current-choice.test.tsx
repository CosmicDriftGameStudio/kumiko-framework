import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Platform } from "react-native";
import { MultiSelectCount } from "../../components/multi-select-count.tsx";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";
import { NativeField } from "../field.tsx";
import { Row } from "../home-parts.tsx";
import { SystemControlsContext } from "../system-controls.ts";

const originalOs = Platform.OS;
beforeEach(() => {
  Object.defineProperty(Platform, "OS", { value: "ios", configurable: true });
});
afterEach(() => {
  cleanup();
  Object.defineProperty(Platform, "OS", { value: originalOs, configurable: true });
});

const SymbolName = ({ name }: { readonly name: string }) => <span data-testid={`symbol-${name}`} />;

describe("iOS rows", () => {
  test("the current choice carries a check mark, the others do not", () => {
    render(
      <SystemControlsContext value={{ Symbol: SymbolName }}>
        <Row testID="a" label="Office" selected ruled={false} chevron={false} onPress={() => {}} />
        <Row testID="b" label="Driver" selected={false} ruled chevron={false} onPress={() => {}} />
      </SystemControlsContext>,
    );
    expect(screen.getByTestId("a").querySelector("[data-testid=symbol-check]")).not.toBeNull();
    expect(screen.getByTestId("b").querySelector("[data-testid=symbol-check]")).toBeNull();
    expect(screen.getByTestId("a").getAttribute("aria-selected")).toBe("true");
  });

  test("a counted choice shows its number beside the name in value size, not as small print", () => {
    render(
      <NativeField id="tasks" label="Tasks">
        <MultiSelectCount id="tasks" value={["1", "2"]} />
      </NativeField>,
    );
    const value = screen.getByTestId("tasks-count");
    expect(value.textContent).toContain("2");
    expect(Number.parseFloat(getComputedStyle(value).fontSize)).toBeGreaterThanOrEqual(16);
  });
});
