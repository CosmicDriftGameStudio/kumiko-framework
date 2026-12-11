import { afterEach, describe, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { NativeRangeInput } = await import("../month-range-input.tsx");

afterEach(cleanup);

function pressIncrease(step: number, value: number): number {
  const onChange = mock((_next: number) => {});
  render(
    <NativeRangeInput
      kind="range"
      id="r"
      name="r"
      value={value}
      min={0}
      max={1}
      step={step}
      onChange={onChange}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Increase" }));
  const next = onChange.mock.calls[0]?.[0];
  if (next === undefined) throw new Error("onChange was not called");
  return next;
}

describe("NativeRangeInput stepper", () => {
  test("a fractional step keeps its decimals", () => {
    expect(pressIncrease(0.25, 0.5)).toBe(0.75);
  });

  test("a step JavaScript prints in exponent form still moves the value", () => {
    expect(pressIncrease(1e-7, 0.5)).toBe(0.5000001);
  });
});
