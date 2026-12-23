import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { MultiSelectCount } from "../../components/multi-select-count.tsx";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { Platform } = await import("react-native");
const { NativeField } = await import("../field.tsx");
const { Row } = await import("../home-parts.tsx");
const { NativeMetric } = await import("../metric.tsx");
const { NativeMetricBand } = await import("../metric-band.tsx");
const { SystemControlsContext } = await import("../system-controls.ts");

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

  test("figures inside a form are rows with the value in row size, dashboard tiles stay tiles", () => {
    const sizeOf = (id: string): number =>
      Number.parseFloat(getComputedStyle(screen.getByTestId(`${id}-value`)).fontSize);
    render(
      <>
        <NativeMetricBand tiles flush>
          <NativeMetric tile testId="form" label="Affected tasks" value="2" />
        </NativeMetricBand>
        <NativeMetricBand tiles>
          <NativeMetric tile testId="dashboard" label="Affected tasks" value="2" />
        </NativeMetricBand>
      </>,
    );
    expect(screen.getByTestId("form").getAttribute("aria-label")).toBe("Affected tasks: 2");
    expect(sizeOf("form")).toBeLessThan(sizeOf("dashboard"));
  });
});
