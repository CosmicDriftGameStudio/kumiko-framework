import type { EmbeddedListColumn, EmbeddedListTotal } from "./embedded-list-types.ts";
import { fileIdsOf } from "./file-ids-of.ts";
import { applyFormatSpec } from "./headless/format/index.ts";
import { formatLocaleNumber } from "./headless/format/locale-number.ts";
import { formatMoney } from "./headless/format/money.ts";
import { resolveSafeLocale } from "./headless/format/safe-locale.ts";

function formatCellMoney(amountMinor: number, currency: string, locale: string): string {
  return formatMoney(amountMinor, currency, { locale: resolveSafeLocale(locale) });
}

function numericText(
  type: "number" | "decimal" | "money",
  value: unknown,
  currency: string,
  locale: string,
): string {
  if (typeof value !== "number") return String(value);
  return type === "money"
    ? formatCellMoney(value, currency, locale)
    : formatLocaleNumber(value, locale, { grouping: true });
}

function choiceText(column: EmbeddedListColumn, value: unknown): string {
  if (typeof value !== "string") return String(value);
  if (column.type === "select") return column.optionLabels?.[value] ?? value;
  return column.referenceOptions?.find((o) => o.value === value)?.label ?? value;
}

function plainCellText(
  type: "text" | "boolean" | "date" | "timestamp" | "images" | "files",
  value: unknown,
  locale: string,
): string {
  switch (type) {
    case "boolean":
      return value === true ? "✓" : "";
    case "date":
    case "timestamp":
      return applyFormatSpec({ format: type, locale }, value);
    case "text":
      return String(value);
    case "images":
    case "files":
      return String(fileIdsOf(value).length);
    default: {
      const exhaustiveCheck: never = type;
      return exhaustiveCheck;
    }
  }
}

export function readOnlyCellText(
  column: EmbeddedListColumn,
  value: unknown,
  currency: string,
  locale: string,
): string {
  if (value === null || value === undefined || value === "") return "";
  switch (column.type) {
    case "number":
    case "decimal":
    case "money":
      return numericText(column.type, value, currency, locale);
    case "select":
    case "reference":
      return choiceText(column, value);
    default:
      return plainCellText(column.type, value, locale);
  }
}

export function formatTotalValue(
  total: EmbeddedListTotal,
  columns: readonly EmbeddedListColumn[],
  currency: string,
  locale: string,
): string {
  const isMoney = total.money ?? columns.find((c) => c.field === total.field)?.type === "money";
  if (isMoney) return formatCellMoney(total.value, currency, locale);
  return formatLocaleNumber(total.value, locale, { grouping: true });
}
