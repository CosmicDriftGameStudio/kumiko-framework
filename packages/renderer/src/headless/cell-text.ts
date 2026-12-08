// Plain-text cell formatting shared by the web and native tables; no platform dependencies.

import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { rendererWarn } from "../dev-console.ts";
import { applyFormatSpec } from "./format/index.ts";
import { formatMoneyValue } from "./format/money.ts";

// Whitespace-only counts as empty here, unlike the stricter `isEmptyCellValue` of format/index.ts.
export function isEmptyCellValue(value: unknown): boolean {
  return (
    value === null || value === undefined || (typeof value === "string" && value.trim() === "")
  );
}

export const NUMERIC_COLUMN_TYPES: ReadonlySet<string> = new Set([
  "number",
  "decimal",
  "bigInt",
  "money",
]);

type MoneyCellValue = {
  amount: number;
  currency: string;
};

export function isMoneyValue(value: unknown): value is MoneyCellValue {
  const currency = propertyOf(value, "currency");
  return (
    typeof value === "object" &&
    value !== null &&
    typeof propertyOf(value, "amount") === "number" &&
    typeof currency === "string" &&
    /^[A-Za-z]{3}$/.test(currency)
  );
}

// Type-specific default cell renderers. The author can set an explicit
// renderer per column (FormatSpec or PlatformComponent); without an
// explicit renderer DataTableCell falls through to here.
//
//   - boolean -> check mark / empty
//   - timestamp/date -> locale-formatted (no raw ISO string)
//   - number/decimal/bigInt → locale-formatted via Intl.NumberFormat
//   - select/multiSelect → human-readable (kebab-case → Title Case), multiSelect values joined with ", "
//   - money → { amount, currency } formatted via Intl (not "[object Object]")
//   - text/else -> toString

export const ISO_DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})?$/;

// Deduplicated per column key only (not per screen): a once-per-field-name
// hint, so a second screen reusing the same field name stays silent.
const warnedTimestampColumns = new Set<string>();

// A raw ISO string in a "text" column means the author forgot `renderer:
// { format: "timestamp" }` — guessing a format here could be wrong, so we
// warn and leave the value as-is instead of auto-formatting.
function warnMissingTimestampFormat(columnKey: string | undefined): void {
  if (typeof process === "undefined" || process.env.NODE_ENV === "production") return;
  const key = columnKey ?? "<unknown column>";
  if (warnedTimestampColumns.has(key)) return;
  warnedTimestampColumns.add(key);
  rendererWarn(
    `[kumiko] column "${key}" renders a raw ISO timestamp as text — add renderer: { format: "timestamp" } to its column definition.`,
  );
}

export function defaultCellRender(
  value: unknown,
  type: string,
  optionLabels?: Readonly<Record<string, string>>,
  locale?: string,
  columnKey?: string,
  grouping = true,
): string {
  if (value === null || value === undefined || value === "") return "";
  if (type === "boolean") return value === true ? "✓" : "";
  if (type === "timestamp" || type === "date") {
    return applyFormatSpec({ format: type, locale }, value);
  }
  if (type === "number" || type === "decimal" || type === "bigInt") {
    return applyFormatSpec({ format: type, locale, grouping }, value);
  }
  if (type === "money") {
    if (!isMoneyValue(value)) return String(value);
    return formatMoneyValue(value, { locale });
  }
  if (type === "select" || type === "multiSelect") {
    const values = Array.isArray(value) ? value : [value];
    return values
      .map((v) => {
        const raw = String(v);
        // Translated label from the view-model builder (convention key
        // `<feature>:entity:<entity>:field:<field>:option:<value>`).
        // Fallback to humanizeSlug when no label is registered — same
        // behavior as before the optionLabels patch.
        const translated = optionLabels?.[raw];
        return translated !== undefined && translated !== raw ? translated : humanizeSlug(raw);
      })
      .join(", ");
  }
  if (type === "text" && typeof value === "string" && ISO_DATETIME_RE.test(value)) {
    warnMissingTimestampFormat(columnKey);
  }
  return typeof value === "string" ? value : String(value);
}

function humanizeSlug(slug: string): string {
  // "degraded-performance" → "Degraded performance". A dotted value such as
  // "mobile.de" is a domain, not a slug, and must stay as stored.
  if (slug.includes(".")) return slug;
  const spaced = slug.replace(/[-_]/g, " ");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}
