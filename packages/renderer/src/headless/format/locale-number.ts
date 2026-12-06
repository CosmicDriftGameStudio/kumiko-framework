// Shared locale handling for the text-based numeric inputs (MoneyInput,
// NumberInput).
import { resolveSafeLocale } from "./safe-locale.ts";

// 20 is the Intl maximum: the display must never round a stored value.
const MAX_FRACTION_DIGITS = 20;

export function formatLocaleNumber(
  value: number,
  locale: string,
  options: { readonly grouping: boolean },
): string {
  return new Intl.NumberFormat(resolveSafeLocale(locale), {
    maximumFractionDigits: MAX_FRACTION_DIGITS,
    useGrouping: options.grouping,
  }).format(value);
}

// Separators come from Intl for the locale. A minus is only accepted at the
// very start: "1-23" is invalid rather than -123, so a typo never turns into
// a wrong amount. Anything besides digits and separators yields NaN so callers
// drop the input instead of storing a corrupted number.
export function parseLocaleNumber(raw: string, locale: string): number {
  const { groupSep, decimalSep } = localeSeparators(locale);
  const trimmed = raw.trim();
  const negative = trimmed.startsWith("-");
  const body = negative ? trimmed.slice(1) : trimmed;
  const [integerPart = "", fractionPart, ...extra] = body.split(decimalSep);
  if (extra.length > 0) return Number.NaN;
  if (!isValidIntegerPart(integerPart, fractionPart, groupSep)) return Number.NaN;
  if (fractionPart !== undefined && !/^\d*$/.test(fractionPart)) return Number.NaN;
  const digits = integerPart.replace(/\D/g, "");
  const n = Number(`${digits === "" ? "0" : digits}${fractionPart ? `.${fractionPart}` : ""}`);
  return negative ? -n : n;
}

const DEFAULT_GROUP_SEP = ",";
const DEFAULT_DECIMAL_SEP = ".";
const isDigit = (char: string): boolean => /\p{Nd}/u.test(char);

// Seven digits, because locales like es and pl group only from five digits on; a four-digit
// sample has no group sign there and the default would collide with their decimal comma.
const SEPARATOR_SAMPLE = 1234567.5;

function groupSepBeside(decimalSep: string, found: string | undefined): string {
  if (found !== undefined && found !== decimalSep) return found;
  return decimalSep === DEFAULT_GROUP_SEP ? DEFAULT_DECIMAL_SEP : DEFAULT_GROUP_SEP;
}

// Reads the separators off a formatted number with one fraction digit: the decimal sign sits
// before the last digit, the group sign is the first non-digit before it.
export function separatorsFromSample(sample: string): { groupSep: string; decimalSep: string } {
  const chars = Array.from(sample);
  let lastDigit = chars.length - 1;
  while (lastDigit >= 0 && !isDigit(chars[lastDigit] ?? "")) lastDigit--;
  const decimal = chars[lastDigit - 1];
  if (decimal === undefined || isDigit(decimal)) {
    return { groupSep: DEFAULT_GROUP_SEP, decimalSep: DEFAULT_DECIMAL_SEP };
  }
  const group = chars.slice(0, lastDigit - 1).find((char) => !isDigit(char));
  return { groupSep: groupSepBeside(decimal, group), decimalSep: decimal };
}

export function localeSeparators(locale: string): { groupSep: string; decimalSep: string } {
  const format = new Intl.NumberFormat(resolveSafeLocale(locale));
  // Hermes on iOS has no formatToParts.
  const formatToParts: unknown = format.formatToParts;
  if (typeof formatToParts !== "function") {
    return separatorsFromSample(format.format(SEPARATOR_SAMPLE));
  }
  const parts = format.formatToParts(SEPARATOR_SAMPLE);
  const decimalSep = parts.find((p) => p.type === "decimal")?.value ?? DEFAULT_DECIMAL_SEP;
  return {
    groupSep: groupSepBeside(decimalSep, parts.find((p) => p.type === "group")?.value),
    decimalSep,
  };
}

// Group separators only count in valid positions: "1.5" in de is rejected
// instead of silently becoming 15. An empty integer part (",5") stays valid
// when a fraction follows.
function isValidIntegerPart(
  integerPart: string,
  fractionPart: string | undefined,
  groupSep: string,
): boolean {
  if (integerPart === "") return fractionPart !== undefined && fractionPart !== "";
  const groupClass = /\s/.test(groupSep) ? "[\\s\\u00a0\\u202f]" : escapeRegExp(groupSep);
  return new RegExp(`^(?:\\d+|\\d{1,3}(?:${groupClass}\\d{3})+)$`).test(integerPart);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
