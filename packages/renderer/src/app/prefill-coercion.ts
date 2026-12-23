import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { isPlainObject, propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { rendererWarn } from "../dev-console.ts";

function multiSelectOptionValues(shape: {
  readonly options?: readonly (string | { readonly value: string })[];
}): ReadonlySet<string> | undefined {
  if (shape.options === undefined || shape.options.length === 0) return undefined;
  return new Set(shape.options.map((o) => (typeof o === "string" ? o : o.value)));
}

type MoneyValue = { readonly amount: number; readonly currency: string };

// The currency now comes from a user-controlled URL param and reaches
// `Intl.NumberFormat`, which throws a RangeError on a malformed code — reject
// it here instead of crashing the form render.
const CURRENCY_CODE_PATTERN = /^[A-Za-z]{3}$/;

export function isMoneyValue(value: unknown): value is MoneyValue {
  if (typeof value !== "object" || value === null) return false;
  const amount = propertyOf(value, "amount");
  const currency = propertyOf(value, "currency");
  return (
    typeof amount === "number" &&
    Number.isFinite(amount) &&
    typeof currency === "string" &&
    CURRENCY_CODE_PATTERN.test(currency)
  );
}

export const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function parseJsonOrRaw(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

function warnPrefillParam(message: string): void {
  rendererWarn(`[kumiko] ${message}`);
}

// An actionForm has no entity and thus no defaultCurrency, so a bare-number
// prefill would stay a number the handler's zod schema rejects.
function coerceMoneyValue(
  raw: string,
  fieldName: string,
  defaultCurrency: string | undefined,
): MoneyValue | number | undefined {
  const value = parseJsonOrRaw(raw);
  if (value === null) return undefined;
  if (isMoneyValue(value)) return { amount: value.amount, currency: value.currency.toUpperCase() };
  if (typeof value === "object") {
    warnPrefillParam(
      `money field "${fieldName}" got an object without a usable {amount, currency} shape — the prefill is ignored.`,
    );
    return undefined;
  }
  if (typeof value === "string" && value.trim() === "") return undefined;
  const amount = Number(typeof value === "number" ? value : raw);
  if (!Number.isFinite(amount)) return undefined;
  if (defaultCurrency !== undefined) return { amount, currency: defaultCurrency };
  warnPrefillParam(
    `money field "${fieldName}" was prefilled with a bare number and no currency is available — pass {"amount":<number>,"currency":"<ISO code>"} as the param value, otherwise the handler's schema rejects the submit.`,
  );
  return amount;
}

type EmbeddedCellShape = {
  readonly type?: string;
  readonly options?: readonly string[];
  readonly scale?: number;
};

// Mirrors isRepresentableAtScale in the framework's schema-builder, which the
// renderer cannot import (server engine). Keep the tolerance identical so a
// prefilled cell never passes here and fails the handler's schema.
function isRepresentableAtScale(value: number, scale: number): boolean {
  const scaled = value * 10 ** scale;
  const tolerance = Math.abs(scaled) * 8 * Number.EPSILON + Number.EPSILON;
  return Math.abs(scaled - Math.round(scaled)) <= tolerance;
}

// Server schema (`z.iso.datetime()`) accepts only a `Z` suffix, while
// Temporal.Instant.from also takes numeric offsets.
function isUtcIsoInstant(value: string): boolean {
  if (!value.endsWith("Z")) return false;
  try {
    Temporal.Instant.from(value);
    return true;
  } catch {
    return false;
  }
}

const EMBEDDED_LIST_PREFILL_ROW_LIMIT = 500;

// The server schema (`z.string().date()`) rejects calendar-invalid days like 2020-02-31.
function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE_PATTERN.test(value)) return false;
  try {
    Temporal.PlainDate.from(value, { overflow: "reject" });
    return true;
  } catch {
    return false;
  }
}

function isStorableDecimal(value: number, scale: number | undefined): boolean {
  if (!Number.isFinite(value)) return false;
  if (scale === undefined) return true;
  return (
    isRepresentableAtScale(value, scale) && Math.abs(value) <= Number.MAX_SAFE_INTEGER / 10 ** scale
  );
}

function coerceEmbeddedCell(value: unknown, cell: EmbeddedCellShape): unknown {
  switch (cell.type) {
    case "number":
      return typeof value === "number" && Number.isFinite(value) ? value : undefined;
    case "decimal":
      return typeof value === "number" && isStorableDecimal(value, cell.scale) ? value : undefined;
    case "date":
      return typeof value === "string" && isValidIsoDate(value) ? value : undefined;
    case "timestamp":
      return typeof value === "string" && isUtcIsoInstant(value) ? value : undefined;
    case "money":
      // Row cells are signed minor units; the currency lives on the head, so a
      // top-level `{amount, currency}` in major units would land 100x off.
      return typeof value === "number" && Number.isSafeInteger(value) ? value : undefined;
    case "boolean":
      return typeof value === "boolean" ? value : undefined;
    case "select":
      return typeof value === "string" && (cell.options ?? []).includes(value) ? value : undefined;
    default:
      return typeof value === "string" ? value : undefined;
  }
}

// A partially coerced list is the hazard the prefill exists to avoid: the
// handler replaces the list whole, so half a list overwrites the rest.
function coerceEmbeddedListRows(
  raw: string,
  fieldName: string,
  schema: Readonly<Record<string, EmbeddedCellShape>>,
  maxItems?: number,
): readonly Readonly<Record<string, unknown>>[] | undefined {
  const ignored = (problem: string): undefined => {
    warnPrefillParam(
      `embedded-list field "${fieldName}" was prefilled with ${problem} — the prefill is ignored.`,
    );
    return undefined;
  };
  const parsed = parseJsonOrRaw(raw);
  if (!Array.isArray(parsed)) return ignored("something that is not a JSON array");
  if (parsed.length > (maxItems ?? EMBEDDED_LIST_PREFILL_ROW_LIMIT)) {
    return ignored(`${parsed.length} rows, more than it accepts`);
  }
  const rows: Readonly<Record<string, unknown>>[] = [];
  for (const candidate of parsed) {
    if (!isPlainObject(candidate)) return ignored("a row that is not an object");
    const cellEntries: [string, unknown][] = [];
    for (const [cellName, cell] of Object.entries(schema)) {
      const cellValue = propertyOf(candidate, cellName);
      if (cellValue === undefined || cellValue === null) continue;
      const coerced = coerceEmbeddedCell(cellValue, cell);
      if (coerced === undefined) {
        return ignored(`a cell "${cellName}" the sub-schema rejects`);
      }
      cellEntries.push([cellName, coerced]);
    }
    rows.push(Object.fromEntries(cellEntries));
  }
  return rows;
}

export type PrefillFieldShape = {
  readonly type?: string;
  readonly sensitive?: boolean;
  readonly format?: string;
  readonly options?: readonly (string | { readonly value: string })[];
  readonly multiple?: boolean;
  readonly schema?: Readonly<Record<string, EmbeddedCellShape>>;
  readonly maxItems?: number;
};

// Row-action navigate stringifies arrays via String(arr) → "a,b" (or JSON when the navigate helper
// JSON.stringifies); a single value is a one-element list. JSON first, then comma-split.
function parseListPrefill(raw: string): string[] {
  const splitComma = (): string[] =>
    raw === ""
      ? []
      : raw
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.map((v) => String(v));
    if (typeof parsed === "string") return [parsed];
    return splitComma();
  } catch {
    return splitComma();
  }
}

export function coercePrefillString(
  raw: string,
  {
    name,
    shape,
    fallback,
    currency,
  }: {
    readonly name: string;
    readonly shape: PrefillFieldShape;
    readonly fallback: unknown;
    readonly currency: string | undefined;
  },
): unknown {
  switch (shape.type) {
    case "number": {
      const parsed = raw.trim() === "" ? Number.NaN : Number(raw);
      return Number.isFinite(parsed) ? parsed : fallback;
    }
    case "money": {
      const coerced = coerceMoneyValue(raw, name, currency);
      return coerced === undefined ? fallback : coerced;
    }
    case "boolean":
      return raw === "true";
    case "reference":
      return shape.multiple === true ? parseListPrefill(raw) : raw;
    case "multiSelect": {
      const values = parseListPrefill(raw);
      const optionValues = multiSelectOptionValues(shape);
      return optionValues !== undefined ? values.filter((v) => optionValues.has(v)) : values;
    }
    case "embedded":
      if (shape.multiple !== true) return raw;
      return coerceEmbeddedListRows(raw, name, shape.schema ?? {}, shape.maxItems) ?? fallback;
    default:
      return raw;
  }
}
