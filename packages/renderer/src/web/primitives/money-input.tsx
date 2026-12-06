// MoneyInput uses locale-aware formatting while preserving minor units (cents) as the canonical value.
// On focus, it shows a raw editable decimal string; on blur, Intl.NumberFormat with
// `style: "currency"` supplies the currency symbol (€/$/¥), grouping separators, and
// correct decimal places in one call.
//
// `type=number` cannot accept formatted strings such as ("1.234,56 €") or locale-specific
// decimal separators such as commas. `inputMode="decimal"` still provides a mobile numeric
// keypad.

import { type ReactNode, useLayoutEffect, useMemo, useRef, useState } from "react";
import { parseLocaleNumber } from "../../headless/format/locale-number.ts";
import { majorToMinor, minorToMajor } from "../../headless/format/money.ts";
import { resolveSafeLocale } from "../../headless/format/safe-locale.ts";
import {
  currencyDecimals,
  type FormatMoneyOptions,
  formatMoney as formatMoneyForLocale,
} from "../../headless/index.ts";
import { cn } from "../lib/cn.ts";
import { inlineSuffixStyle } from "./inline-suffix.ts";

// Re-exported for backward compat — callers used to import this from here
// before it moved to headless (shared with RenderField).
export { currencyDecimals, parseLocaleNumber };

export type MoneyInputProps = {
  readonly id: string;
  readonly name: string;
  readonly value: number | "";
  readonly onChange: (v: number | undefined) => void;
  readonly currency: string;
  readonly locale?: string;
  readonly disabled?: boolean;
  readonly required?: boolean;
  readonly hasError?: boolean;
  readonly ariaLabel?: string;
};

// The border and focus ring live on the wrapper so the currency symbol can be
// a flex sibling of the input: a symbol of any width ("€", "CHF", "R$") takes
// its own space instead of overlapping the digits.
const wrapperClass =
  "flex min-h-[38px] w-full items-center rounded-[7px] border-[1.5px] border-input bg-transparent text-sm shadow-sm " +
  "transition-colors focus-within:ring-1 focus-within:ring-ring";

const inputClass =
  "h-full min-w-0 flex-1 bg-transparent px-3 placeholder:text-muted-foreground " +
  "focus-visible:outline-none disabled:cursor-not-allowed text-left tabular-nums";

export function MoneyInput({
  id,
  name,
  value,
  onChange,
  currency,
  locale,
  disabled,
  required,
  hasError,
  ariaLabel,
}: MoneyInputProps): ReactNode {
  const decimals = currencyDecimals(currency);
  const resolvedLocale = resolveSafeLocale(locale);
  const [focused, setFocused] = useState(false);
  // Keeps edits raw while focused; otherwise each keystroke would round-trip through
  // Math.round and formatting, causing the cursor to jump.
  const [draft, setDraft] = useState<string>("");
  const inputRef = useRef<HTMLInputElement>(null);

  const major = value === "" ? null : minorToMajor(value, currency);
  const { symbol, symbolPosition, formatNumber } = useMemo(
    () => moneyFormatParts(currency, resolvedLocale),
    [currency, resolvedLocale],
  );
  const formatted = value === "" ? "" : formatNumber(minorToMajor(value, currency));

  const toEditable = (m: number | null): string =>
    m === null
      ? ""
      : m.toLocaleString(resolvedLocale, {
          minimumFractionDigits: decimals,
          maximumFractionDigits: decimals,
          useGrouping: false,
        });

  const handleFocus = (): void => {
    setDraft(toEditable(major));
    setFocused(true);
  };

  // Select-all-on-focus: deliberate, not just a Playwright accommodation.
  // Focus always swaps the displayed value from the formatted string
  // ("1.234,56 €") to the raw editable one ("1234,56"). Measured in a real
  // browser: on this kind of value swap, the browser collapses the cursor
  // to the *end* of the new value rather than preserving position — so
  // without an explicit re-select, typing right after focus appends
  // instead of replacing. That's what silently corrupted values set via
  // Playwright's `.fill()`. It also matches standard
  // money-input UX (immediate overtype on click), and sidesteps mapping a
  // click position from the formatted view to the editable one, which has
  // no well-defined equivalent once separators and the currency symbol
  // are stripped.
  useLayoutEffect(() => {
    if (focused) inputRef.current?.select();
  }, [focused]);

  const handleBlur = (): void => {
    setFocused(false);
    if (draft.trim() === "") {
      onChange(undefined);
      return;
    }
    const parsed = parseLocaleNumber(draft, resolvedLocale);
    if (Number.isNaN(parsed)) return;
    onChange(majorToMinor(parsed, currency));
  };

  const shownText = focused ? draft : formatted;
  const symbolEl =
    symbol !== "" ? (
      <span
        id={`${id}-currency`}
        data-testid={`${id}-currency`}
        {...(symbolPosition === "suffix" && { style: inlineSuffixStyle(shownText) })}
        className={cn(
          "select-none text-muted-foreground",
          symbolPosition === "prefix"
            ? "shrink-0 pl-3"
            : "pointer-events-none absolute top-1/2 -translate-y-1/2",
        )}
      >
        {symbol}
      </span>
    ) : null;

  return (
    <div
      className={cn(
        wrapperClass,
        "relative",
        hasError === true && "border-destructive focus-within:ring-destructive",
        disabled === true && "cursor-not-allowed opacity-50",
      )}
    >
      {symbolPosition === "prefix" && symbolEl}
      <input
        ref={inputRef}
        id={id}
        name={name}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        disabled={disabled}
        aria-required={required}
        aria-invalid={hasError === true ? true : undefined}
        aria-label={ariaLabel}
        aria-describedby={symbol !== "" ? `${id}-currency` : undefined}
        value={shownText}
        onFocus={handleFocus}
        onBlur={handleBlur}
        onChange={(e) => setDraft(e.target.value)}
        className={cn(inputClass, symbolPosition === "prefix" ? "pl-2" : "pr-8")}
      />
      {symbolPosition === "suffix" && symbolEl}
    </div>
  );
}

// Shared with defaultCellRender (index.tsx) so both formatting paths stay
// identical. Resolves the browser locale here; headless stays navigator-free.
export function formatMoney(
  amountMinor: number,
  currency: string,
  options?: FormatMoneyOptions,
): string {
  return formatMoneyForLocale(amountMinor, currency, {
    ...options,
    locale: resolveSafeLocale(options?.locale),
  });
}

// The currency symbol is rendered as a separate adornment, so the field
// value shows only the grouped number. Position follows the locale's pattern.
function moneyFormatParts(
  currency: string,
  locale: string,
): {
  readonly symbol: string;
  readonly symbolPosition: "prefix" | "suffix";
  readonly formatNumber: (major: number) => string;
} {
  if (!/^[A-Za-z]{3}$/.test(currency)) {
    return { symbol: "", symbolPosition: "suffix", formatNumber: String };
  }
  const decimals = currencyDecimals(currency);
  try {
    const formatter = new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
    const sample = formatter.formatToParts(1);
    const symbolIndex = sample.findIndex((p) => p.type === "currency");
    const integerIndex = sample.findIndex((p) => p.type === "integer");
    return {
      symbol: sample[symbolIndex]?.value ?? currency,
      symbolPosition: symbolIndex !== -1 && symbolIndex < integerIndex ? "prefix" : "suffix",
      formatNumber: (major) =>
        formatter
          .formatToParts(major)
          .filter((p) => p.type !== "currency")
          .map((p) => p.value)
          .join("")
          .trim(),
    };
  } catch {
    // An invalid locale tag makes Intl throw a RangeError; without an
    // ErrorBoundary that would take down the page over a display adornment.
    return { symbol: "", symbolPosition: "suffix", formatNumber: String };
  }
}
