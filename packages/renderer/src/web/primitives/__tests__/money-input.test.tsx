// money-input tests.
//
// Tier 1 — Pure logic (currencyDecimals, parseLocaleNumber): exported
//   pure functions that require no DOM.
// Tier 2 — Rendering (happy-dom + @testing-library): money-input is the
//   only non-Radix primitive and is fully testable because it has no
//   pointer-capture issues — format round-trip, +/- bump, and a11y.

import { describe, expect, mock, test } from "bun:test";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { currencyDecimals, formatMoney, MoneyInput, parseLocaleNumber } from "../money-input.tsx";

describe("formatMoney", () => {
  test("formats a normal amount with the currency symbol", () => {
    expect(formatMoney(199_99, "USD", { locale: "en-US" })).toBe("$199.99");
  });

  test("falls back to a plain decimal instead of throwing on an invalid currency", () => {
    for (const currency of ["", "EU", "€"]) {
      expect(formatMoney(100, currency, { locale: "en-US" })).toBe("1.00");
    }
  });
});

describe("currencyDecimals", () => {
  test.each<[string, number, readonly string[]]>([
    ["0-decimal currencies", 0, ["JPY", "KRW", "VND", "ISK"]],
    ["3-decimal currencies", 3, ["BHD", "JOD", "KWD", "OMR", "TND"]],
    ["Defaults for EUR/USD and unknown codes", 2, ["EUR", "USD", "CHF", "ZZZ"]],
  ])("%s → %i", (_name, decimals, codes) => {
    for (const code of codes) expect(currencyDecimals(code)).toBe(decimals);
  });
});

describe("parseLocaleNumber", () => {
  test.each<[string, string, string, number]>([
    ["en-US: Punkt = Decimal, Komma = Gruppierung", "1,234.56", "en-US", 1234.56],
    ["de-DE: Komma = Decimal, Punkt = Gruppierung", "1.234,56", "de-DE", 1234.56],
  ])("%s", (_name, input, locale, expected) => {
    expect(parseLocaleNumber(input, locale)).toBeCloseTo(expected, 5);
  });

  test("a leading minus is allowed", () => {
    expect(parseLocaleNumber("-123", "en-US")).toBe(-123);
  });

  test("Minus only at the very beginning, letters, empty string and bare separator → NaN", () => {
    for (const input of ["1-23", "abc", "", "."]) {
      expect(parseLocaleNumber(input, "en-US")).toBeNaN();
    }
  });

  test("surrounding whitespace is trimmed", () => {
    expect(parseLocaleNumber("  42  ", "en-US")).toBe(42);
  });
});

function inputEl(): HTMLInputElement {
  const el = screen.getByRole("textbox");
  if (!(el instanceof HTMLInputElement)) throw new Error("expected an <input> element");
  return el;
}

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

describe("MoneyInput — Render (Tier 2)", () => {
  test("displays the canonical cent value as formatted currency (unfocused)", () => {
    render(moneyInput());
    expect(inputEl().value).toBe("10,00");
    expect(symbolEl().textContent).toBe("€");
    expect(inputEl().getAttribute("aria-describedby")).toBe("amt-currency");
  });

  test("Focus switches to the raw decimal string without a currency symbol", () => {
    render(moneyInput());
    fireEvent.focus(inputEl());
    const value = inputEl().value;
    expect(value).toContain("10,00");
    expect(value).not.toContain("€");
  });

  test("Focus selects the entire draft (intentional select-all-on-focus) — otherwise a subsequently inserted value is appended instead of replacing it", () => {
    render(moneyInput());
    fireEvent.focus(inputEl());
    const input = inputEl();
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe(input.value.length);
  });

  test("Blur with a new value calls onChange with minor units (cents)", () => {
    const onChange = mock((_v: number | undefined) => {});
    render(moneyInput({ onChange }));
    fireEvent.focus(inputEl());
    fireEvent.change(inputEl(), { target: { value: "25,50" } });
    fireEvent.blur(inputEl());
    expect(onChange).toHaveBeenCalledWith(2550);
  });

  test("an invalid locale falls back to en-US formatting, with and without a value", () => {
    const { rerender } = render(moneyInput({ value: "", locale: "not_a_locale!" }));
    expect(inputEl().value).toBe("");
    expect(symbolEl().textContent).toBe("€");
    rerender(moneyInput({ value: 1234, locale: "not_a_locale!" }));
    expect(inputEl().value).toBe("12.34");
    expect(symbolEl().textContent).toBe("€");
  });

  test("a multi-character symbol takes its own space next to the input instead of overlapping it", () => {
    render(moneyInput({ value: 123456, currency: "CHF", locale: "de-CH" }));
    const symbol = symbolEl();
    expect(symbol.textContent).toBe("CHF");
    expect(symbol.className).not.toContain("absolute");
    expect(symbol.parentElement).toBe(inputEl().parentElement);
    // de-CH puts the symbol first, so the symbol precedes the input.
    expect(symbol.nextElementSibling).toBe(inputEl());
    expect(inputEl().value).toBe("1'234.56");
  });

  test("a suffix symbol follows the input", () => {
    render(moneyInput());
    expect(inputEl().nextElementSibling).toBe(symbolEl());
  });

  test("renders no step buttons", () => {
    render(moneyInput());
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  test("a11y: aria-required + aria-invalid spiegeln die Props", () => {
    render(moneyInput({ value: "", locale: undefined, required: true, hasError: true }));
    const input = inputEl();
    expect(input.getAttribute("aria-required")).toBe("true");
    expect(input.getAttribute("aria-invalid")).toBe("true");
  });
});
