import { describe, expect, mock, test } from "bun:test";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { NumberInput } from "../number-input.tsx";

const onChange = mock((_value: number | undefined) => undefined);

function mountNumber(props: Partial<ComponentProps<typeof NumberInput>> = {}): HTMLInputElement {
  onChange.mockClear();
  render(
    <NumberInput id="n" name="n" value={28000} onChange={onChange} locale="de-DE" {...props} />,
  );
  return screen.getByRole<HTMLInputElement>("textbox");
}

function type(input: HTMLInputElement, value: string): void {
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value } });
}

describe("display", () => {
  test.each<[string, number, string, string]>([
    ["a whole number", 28000, "28.000", "28000"],
    ["a fraction", 1234.5, "1.234,5", "1234,5"],
  ])("%s is grouped while blurred and raw while focused", (_name, value, grouped, raw) => {
    const input = mountNumber({ value });
    expect(input.value).toBe(grouped);
    fireEvent.focus(input);
    expect(input.value).toBe(raw);
    fireEvent.blur(input);
    expect(input.value).toBe(grouped);
    expect(onChange).not.toHaveBeenCalled();
  });

  test("grouping=false keeps a year without a thousands separator", () => {
    expect(mountNumber({ value: 2021, grouping: false }).value).toBe("2021");
  });
});

describe("replacing a prefilled number", () => {
  test("focus selects the whole raw value", () => {
    const input = mountNumber({ value: 10000 });
    fireEvent.focus(input);
    expect(input.value).toBe("10000");
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe(input.value.length);
  });

  test("tabbing in and typing replaces it", async () => {
    mountNumber({ value: 10000 });
    const user = userEvent.setup();
    await user.tab();
    await user.keyboard("100");
    expect(onChange).toHaveBeenLastCalledWith(100);
  });

  test("clicking in, select-all and typing replaces it", async () => {
    const input = mountNumber({ value: 10000 });
    const user = userEvent.setup();
    await user.click(input);
    await user.keyboard("{Control>}a{/Control}100");
    expect(onChange).toHaveBeenLastCalledWith(100);
  });
});

describe("parsing", () => {
  test.each<[string, string, number | undefined]>([
    ["de-DE", "1.5", undefined],
    ["de-DE", "12.34", undefined],
    ["de-DE", "1.234", 1234],
    ["de-DE", "1.234,5", 1234.5],
    ["de-DE", "1,5", 1.5],
    ["de-DE", "28500", 28500],
    ["en-US", "1,234.5", 1234.5],
    ["en-US", "1,5", undefined],
  ])("%s: %s → %p (misplaced group separators are rejected)", (locale, typed, expected) => {
    const input = mountNumber({ value: "", locale });
    type(input, typed);
    expect(onChange).toHaveBeenLastCalledWith(expected);
    expect(input.value).toBe(typed);
  });

  test("garbage and an emptied field emit undefined, never a parseable prefix", () => {
    const input = mountNumber();
    type(input, "12abc");
    expect(onChange).toHaveBeenLastCalledWith(undefined);
    type(input, "");
    expect(onChange).toHaveBeenLastCalledWith(undefined);
  });

  test("integer mode rejects a fraction and does not keep the earlier prefix", () => {
    const input = mountNumber({ value: "", integer: true });
    expect(input.inputMode).toBe("numeric");
    type(input, "12");
    type(input, "12,");
    type(input, "12,5");
    expect(onChange.mock.calls.map(([value]) => value)).toStrictEqual([12, 12, undefined]);
  });

  test("an invalid locale tag does not throw and falls back to en-US", () => {
    const input = mountNumber({ locale: "not_a_locale", value: 1234.5 });
    expect(input.value).toBe("1,234.5");
    type(input, "2,000.25");
    expect(onChange).toHaveBeenLastCalledWith(2000.25);
  });
});
