import type { SelectOptionTone } from "@cosmicdrift/kumiko-framework/ui-types";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { defaultCellRender, isEmptyCellValue } from "../headless/cell-text.ts";
import { applyFormatSpec } from "../headless/format/index.ts";
import type { ListColumnViewModel, ListRowViewModel } from "../headless/index.ts";
import type { useTranslation } from "../i18n.tsx";
import { statusToneForOption, statusToneForOptionTone } from "../status-tone.ts";
import { type NativeToneName, toneNameOf } from "./tone-colors.ts";

export type Translate = ReturnType<typeof useTranslation>;

// Projection lists type every column "text", so the boolean value itself decides. Same labels as web's boolean format spec.
function booleanCellText(value: boolean, col: ListColumnViewModel, t: Translate): string {
  const renderer = col.renderer;
  if (propertyOf(renderer, "format") === "boolean") {
    return applyFormatSpec(
      {
        format: "boolean",
        trueLabel: propertyOf(renderer, "trueLabel"),
        falseLabel: propertyOf(renderer, "falseLabel"),
      },
      value,
      t,
    );
  }
  // A row has no column header, so a bare yes or no would not say what it answers.
  return `${col.label}: ${t(value ? "kumiko.boolean.yes" : "kumiko.boolean.no")}`;
}

export function isBareBoolean(row: ListRowViewModel, col: ListColumnViewModel): boolean {
  return (
    typeof row.values[col.field] === "boolean" && propertyOf(col.renderer, "format") !== "boolean"
  );
}

export function cellText(
  row: ListRowViewModel,
  col: ListColumnViewModel,
  locale: string | undefined,
  t: Translate,
): string {
  const value = row.values[col.field];
  if (typeof value === "boolean") return booleanCellText(value, col, t);
  if (isEmptyCellValue(value)) return "";
  // Column renderers (format specs, components, links, badges, files, hints) fall back to the type default
  return defaultCellRender(value, col.type, col.optionLabels, locale, col.field);
}

function timestampMsOf(row: ListRowViewModel, col: ListColumnViewModel): number {
  const value = row.values[col.field];
  return col.type === "timestamp" && typeof value === "string" ? Date.parse(value) : Number.NaN;
}

function isSameLocalDay(atMs: number, nowMs: number, locale: string | undefined): boolean {
  const shortDate = new Intl.DateTimeFormat(locale, { dateStyle: "short" });
  return shortDate.format(atMs) === shortDate.format(nowMs);
}

function clockTime(atMs: number, locale: string | undefined): string {
  return new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(atMs);
}

/** Today's timestamp shows its clock time, any other one a short date; non-timestamps keep the cell text. */
export function timeText(
  row: ListRowViewModel,
  col: ListColumnViewModel,
  locale: string | undefined,
  t: Translate,
  nowMs: number,
): string {
  const atMs = timestampMsOf(row, col);
  if (Number.isNaN(atMs)) return cellText(row, col, locale, t);
  return isSameLocalDay(atMs, nowMs, locale)
    ? clockTime(atMs, locale)
    : new Intl.DateTimeFormat(locale, { dateStyle: "short" }).format(atMs);
}

/** A timestamp from today reads "Today, 10:58"; anything else keeps the cell text. */
export function detailText(
  row: ListRowViewModel,
  col: ListColumnViewModel,
  locale: string | undefined,
  t: Translate,
  nowMs: number,
): string {
  const atMs = timestampMsOf(row, col);
  if (Number.isNaN(atMs) || !isSameLocalDay(atMs, nowMs, locale)) {
    return cellText(row, col, locale, t);
  }
  return `${t("kumiko.timeline.today")}, ${clockTime(atMs, locale)}`;
}

/** The tone of the status value of a row: the tone column's word, else the option tone or value heuristic. */
export function statusToneOf(
  row: ListRowViewModel,
  col: ListColumnViewModel | undefined,
): NativeToneName | undefined {
  if (col === undefined) return undefined;
  if (col.badgeToneField !== undefined) {
    const word = row.values[col.badgeToneField];
    return typeof word === "string" ? toneNameOf(word) : undefined;
  }
  const value = row.values[col.field];
  return typeof value === "string" ? statusToneForOption(value, col.optionTones) : undefined;
}

/** The tile tone of a row: the first status or badge column that has a tone, else the row's own tone. */
export function rowStatusTone(
  columns: readonly ListColumnViewModel[],
  row: ListRowViewModel,
  status: ListColumnViewModel | undefined,
  rowTone: ((row: ListRowViewModel) => SelectOptionTone | undefined) | undefined,
): NativeToneName | undefined {
  const toneColumns = columns.filter(
    (col) => col !== status && (col.type === "select" || col.badgeToneField !== undefined),
  );
  for (const col of [status, ...toneColumns]) {
    const tone = statusToneOf(row, col);
    if (tone !== undefined) return tone;
  }
  const declared = rowTone?.(row);
  return declared === undefined ? undefined : statusToneForOptionTone(declared);
}
