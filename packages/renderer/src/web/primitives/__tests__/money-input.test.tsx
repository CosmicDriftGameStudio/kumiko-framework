import { describe, expect, mock, test } from "bun:test";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { currencyDecimals, formatMoney, MoneyInput, parseLocaleNumber } from "../money-input.tsx";

describe("formatMoney", () => {
  test("formats a normal amount with the currency symbol", () => {
    expect(formatMoney(199_99, "USD", { locale: "en-US" })).toBe("$199.99");
  });

  test.each(["", "EU", "€"])("falls back to a plain decimal for currency '%s'", (currency) => {
    expect(formatMoney(100, currency, { locale: "en-US" })).toBe("1.00");
  });
});

test.each([
  ...["JPY", "KRW", "VND", "ISK"].map((code) => ({ code, decimals: 0 })),
  ...["BHD", "JOD", "KWD", "OMR", "TND"].map((code) => ({ code, decimals: 3 })),
  ...["EUR", "USD", "CHF", "ZZZ"].map((code) => ({ code, decimals: 2 })),
])("currencyDecimals: $code has $decimals", ({ code, decimals }) => {
  expect(currencyDecimals(code)).toBe(decimals);
});

describe("parseLocaleNumber", () => {
  test.each<[string, string, number]>([
    ["en-US", "1,234.56", 1234.56],
    ["de-DE", "1.234,56", 1234.56],
    ["en-US", "-123", -123],
    ["en-US", "  42  ", 42],
  ])("%s: '%s' → %d", (locale, input, expected) => {
    expect(parseLocaleNumber(input, locale)).toBe(expected);
  });

  test.each(["1-23", "abc", "", "."])("'%s' is not a number", (input) => {
    expect(parseLocaleNumber(input, "en-US")).toBeNaN();
  });
});

const inputEl = () => screen.getByRole<HTMLInputElement>("textbox");
const symbolEl = () => screen.getByTestId("amt-currency");

function moneyInput(props: Partial<ComponentProps<typeof MoneyInput>> = {}) {
  return (
    <MoneyInput
      id="amt"
      name="amt"
      value={1000}
      onChange={() => {}}
      currency="EUR"
      locale="de-DE"
      {...props}
    />
  );
}

describe("MoneyInput", () => {
  test("shows minor units as a formatted amount with the symbol after the input", () => {
    render(moneyInput());
    expect(inputEl().value).toBe("10,00");
    expect(symbolEl().textContent).toBe("€");
    expect(inputEl().getAttribute("aria-describedby")).toBe("amt-currency");
    expect(inputEl().nextElementSibling).toBe(symbolEl());
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  test("focus shows the raw decimal without symbol and selects all of it", () => {
    render(moneyInput());
    fireEvent.focus(inputEl());
    const input = inputEl();
    expect(input.value).toContain("10,00");
    expect(input.value).not.toContain("€");
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe(input.value.length);
  });

  test.each<[string, string, string, number]>([
    ["a German amount", "de-DE", "25,50", 2550],
    ["an amount under an invalid locale tag", "not_a_locale", "12.34", 1234],
  ])("%s is reported in minor units on blur", (_name, locale, typed, minorUnits) => {
    const onChange = mock((_v: number | undefined) => {});
    render(moneyInput({ onChange, locale }));
    fireEvent.focus(inputEl());
    fireEvent.change(inputEl(), { target: { value: typed } });
    fireEvent.blur(inputEl());
    expect(onChange).toHaveBeenCalledWith(minorUnits);
  });

  test("an invalid locale falls back to en-US formatting, with and without a value", () => {
    const { rerender } = render(moneyInput({ value: "", locale: "not_a_locale!" }));
    expect(inputEl().value).toBe("");
    expect(symbolEl().textContent).toBe("€");
    rerender(moneyInput({ value: 1234, locale: "not_a_locale!" }));
    expect(inputEl().value).toBe("12.34");
    expect(symbolEl().textContent).toBe("€");
  });

  test("a multi-character symbol sits beside the input instead of overlapping it", () => {
    render(moneyInput({ value: 123456, currency: "CHF", locale: "de-CH" }));
    const symbol = symbolEl();
    expect(symbol.textContent).toBe("CHF");
    expect(symbol.className).not.toContain("absolute");
    expect(symbol.parentElement).toBe(inputEl().parentElement);
    // de-CH puts the symbol first, so the symbol precedes the input.
    expect(symbol.nextElementSibling).toBe(inputEl());
    expect(inputEl().value).toBe("1'234.56");
  });

  test("required and hasError are announced", () => {
    render(moneyInput({ value: "", locale: undefined, required: true, hasError: true }));
    expect(inputEl().getAttribute("aria-required")).toBe("true");
    expect(inputEl().getAttribute("aria-invalid")).toBe("true");
  });
});
