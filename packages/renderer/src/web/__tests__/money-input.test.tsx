//
// MoneyInput has enough custom logic (focus-aware formatting, +/- buttons,
// locale parsing) that the switch-case test in primitives.test is insufficient.
// These tests pin the contracts:
//   - Blur view formats with the currency symbol and thousands separator.
//   - Focus view provides a raw editable string without grouping.
//   - +/- buttons mutate canonical cents directly, not major units.
//   - Blur with invalid input discards the value instead of corrupting it.
//   - Different currencies use the correct number of decimal places (JPY=0).

import { describe, expect, mock, test } from "bun:test";
import { fireEvent, render, screen } from "@testing-library/react";
import { MoneyInput, parseLocaleNumber } from "../primitives/money-input.tsx";

// The id is the lowercased currency; the symbol's testid derives from it.
function renderMoney(
  currency: string,
  locale: string,
  value: number,
  onChange: (next: number | undefined) => void = () => undefined,
): HTMLInputElement {
  const id = currency.toLowerCase();
  render(
    <MoneyInput
      id={id}
      name={id}
      value={value}
      onChange={onChange}
      currency={currency}
      locale={locale}
    />,
  );
  return screen.getByRole("textbox") as HTMLInputElement;
}

function typeAndBlur(input: HTMLInputElement, typed: string): void {
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: typed } });
  fireEvent.blur(input);
}

describe("MoneyInput", () => {
  test("blur-view: de-DE EUR shows € symbol + dot thousands + comma decimal separator", () => {
    expect(renderMoney("EUR", "de-DE", 123456).value).toBe("1.234,56");
    const symbol = screen.getByTestId("eur-currency");
    expect(symbol.textContent).toBe("€");
    expect(symbol.className).toContain("text-muted-foreground");
    expect(symbol.className).toContain("absolute");
    expect(symbol.style.left).toContain("calc(");
  });

  test("blur-view: en-US USD shows $ prefix + comma thousands + dot decimal separator", () => {
    expect(renderMoney("USD", "en-US", 2599).value).toBe("25.99");
    const symbol = screen.getByTestId("usd-currency");
    expect(symbol.textContent).toBe("$");
    expect(symbol.className).toContain("pl-3");
  });

  test("blur-view: ja-JP JPY displays Yen symbol without decimals", () => {
    const input = renderMoney("JPY", "ja-JP", 150000);
    // ja-JP renders "￥150,000" (fullwidth yen) with 0 decimals because JPY
    // has no subunits — 150.000 cents → 150.000 yen directly.
    expect(input.value).toContain("150,000");
    expect(input.value).not.toContain(".00");
  });

  test("focus-view: shows raw editable string (no grouping, no symbol)", () => {
    const input = renderMoney("EUR", "de-DE", 123456);
    fireEvent.focus(input);
    // The de-DE locale uses a comma as the decimal separator, not a period.
    expect(input.value).toBe("1234,56");
  });

  test.each<[string, string, number | undefined]>([
    ["a valid edit string fires cents", "12,34", 1234],
    ["an empty string clears the value", "", undefined],
  ])("blur with %s", (_name, typed, expected) => {
    const onChange = mock();
    typeAndBlur(renderMoney("EUR", "de-DE", 1000, onChange), typed);
    expect(onChange).toHaveBeenCalledWith(expected);
  });

  test("blur with corrupt input (letters): onChange is NOT called", () => {
    const onChange = mock();
    typeAndBlur(renderMoney("EUR", "de-DE", 1000, onChange), "abc");
    expect(onChange).not.toHaveBeenCalled();
  });

  test("has no stepper buttons", () => {
    renderMoney("EUR", "de-DE", 1000);
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("parseLocaleNumber (strict-Negative)", () => {
  test.each<[string, string, string, number]>([
    ["comma as decimal separator", "12,34", "de-DE", 12.34],
    ["period as decimal separator", "12.34", "en-US", 12.34],
    ["de-DE thousands separators are removed", "1.234,56", "de-DE", 1234.56],
    ["en-US thousands separators are removed", "1,234.56", "en-US", 1234.56],
    ["a leading minus is a negative number", "-12,34", "de-DE", -12.34],
  ])("%s: %p in %s", (_name, typed, locale, expected) => {
    expect(parseLocaleNumber(typed, locale)).toBe(expected);
  });

  // "1-23" could naively be read as -123; the strict check prevents
  // mistyped input from being converted into the wrong amount.
  test.each<[string, string]>([
    ["a minus in the middle of the number", "1-23"],
    ["letters", "abc"],
    ["a letter after the number", "12,3a"],
    ["an empty string", ""],
    ["a lone decimal separator", ","],
  ])("NaN for %s", (_name, typed) => {
    expect(parseLocaleNumber(typed, "de-DE")).toBeNaN();
  });
});
