import { cardColumnRoles, type SelectOptionTone } from "@cosmicdrift/kumiko-framework/ui-types";
import { PII_ERASED_SENTINEL } from "@cosmicdrift/kumiko-types/kms-adapter-types";
import { isPlainObject, propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { defaultCellRender, ISO_DATETIME_RE, isEmptyCellValue } from "../headless/cell-text.ts";
import { applyFormatSpec } from "../headless/format/index.ts";
import { cachedDateTimeFormat } from "../headless/format/number-format-cache.ts";
import type { ListColumnViewModel, ListRowViewModel } from "../headless/index.ts";
import { deriveNativeFileDisplay } from "../headless/view-model/list-file-display.ts";
import type { ListColumnFileDisplay } from "../headless/view-model/types.ts";
import type { useTranslation } from "../i18n.tsx";
import { enumOptionTones, statusToneForOption, statusToneForOptionTone } from "../status-tone.ts";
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

function isSelectColumn(col: ListColumnViewModel): boolean {
  return col.type === "select" || col.type === "multiSelect";
}

function isIsoTimestampText(value: unknown, col: ListColumnViewModel): value is string {
  // A shape-valid but impossible date ("2024-13-45T99:99:99") stays plain text; formatting NaN would throw.
  return (
    col.type === "text" &&
    typeof value === "string" &&
    ISO_DATETIME_RE.test(value) &&
    Number.isFinite(Date.parse(value))
  );
}

function listCellText(values: readonly unknown[], col: ListColumnViewModel): string {
  return values.map((item) => col.optionLabels?.[String(item)] ?? String(item)).join(", ");
}

type TextFormatSpec = { readonly format: string } & Readonly<Record<string, unknown>>;

const I18N_TEXT_FORMATS: ReadonlySet<string> = new Set(["enumOption", "i18nText"]);

// A column drawn by a React cell on the web names its native text in the `native` branch of its renderer.
function i18nTextSpecOf(col: ListColumnViewModel): TextFormatSpec | undefined {
  for (const candidate of [propertyOf(col.renderer, "native"), col.renderer]) {
    const format = propertyOf(candidate, "format");
    if (isPlainObject(candidate) && typeof format === "string" && I18N_TEXT_FORMATS.has(format)) {
      return { ...candidate, format };
    }
  }
  return undefined;
}

// An untranslated key comes back as itself; the spec can name a row field to show instead.
function i18nFallbackOf(row: ListRowViewModel, spec: TextFormatSpec): string | undefined {
  const fallbackField = spec["fallbackField"];
  const fallback = typeof fallbackField === "string" ? row.values[fallbackField] : undefined;
  return typeof fallback === "string" && fallback !== "" ? fallback : undefined;
}

function i18nCellText(
  row: ListRowViewModel,
  col: ListColumnViewModel,
  spec: TextFormatSpec,
  t: Translate,
): string {
  const declaredField = spec["field"];
  const shown = row.values[typeof declaredField === "string" ? declaredField : col.field];
  if (isEmptyCellValue(shown)) return "";
  const text = applyFormatSpec(spec, shown, t);
  return text === shown ? (i18nFallbackOf(row, spec) ?? text) : text;
}

const VALUE_TEXT_FORMATS: ReadonlySet<string> = new Set([
  "money",
  "currency",
  "number",
  "decimal",
  "bigInt",
  "unit",
  "date",
  "timestamp",
  "month",
  "relativeTime",
  "phone",
]);

// The formats whose web cell is plain text; the UI locale fills in where the spec names none.
function valueTextSpecOf(
  col: ListColumnViewModel,
  locale: string | undefined,
): TextFormatSpec | undefined {
  for (const candidate of [propertyOf(col.renderer, "native"), col.renderer]) {
    const format = propertyOf(candidate, "format");
    if (isPlainObject(candidate) && typeof format === "string" && VALUE_TEXT_FORMATS.has(format)) {
      const declaredLocale = propertyOf(candidate, "locale");
      return {
        ...candidate,
        format,
        locale: typeof declaredLocale === "string" ? declaredLocale : locale,
      };
    }
  }
  return undefined;
}

/** The view model's file display, else the `native` branch of the renderer, which the web derivation leaves to its React cell. */
export function fileDisplayOf(col: ListColumnViewModel): ListColumnFileDisplay | undefined {
  return col.fileDisplay ?? deriveNativeFileDisplay(col.renderer);
}

export function cellText(
  row: ListRowViewModel,
  col: ListColumnViewModel,
  locale: string | undefined,
  t: Translate,
): string {
  const spec = i18nTextSpecOf(col);
  if (spec !== undefined) return i18nCellText(row, col, spec, t);
  const value = row.values[col.field];
  if (typeof value === "boolean") return booleanCellText(value, col, t);
  if (isEmptyCellValue(value)) return "";
  if (value === PII_ERASED_SENTINEL) return t("kumiko.pii.erased");
  // A file id is no text: the detail page draws the file itself.
  if (fileDisplayOf(col) !== undefined) return "";
  // The shared list path hands reference columns a lookup closure that turns ids into labels.
  if (typeof col.renderer === "function") return col.renderer(value, row.values);
  const valueSpec = valueTextSpecOf(col, locale);
  if (valueSpec !== undefined) return applyFormatSpec(valueSpec, value, t);
  if (isUndrawableCell(row, col)) return "";
  if (Array.isArray(value) && !isSelectColumn(col)) return listCellText(value, col);
  // Projection lists type every column "text", so an ISO string is told by its shape.
  if (isIsoTimestampText(value, col)) return shortTimestamp(Date.parse(value), locale, Date.now());
  // Column renderers (format specs, components, links, badges, files, hints) fall back to the type default
  return defaultCellRender(value, col.type, col.optionLabels, locale, col.field);
}

/** A structured value with no format to turn it into text; its web cell is a component the app cannot draw. */
export function isUndrawableCell(row: ListRowViewModel, col: ListColumnViewModel): boolean {
  if (col.type === "money" || fileDisplayOf(col) !== undefined || isSelectColumn(col)) {
    return false;
  }
  if (typeof col.renderer === "function") return false;
  if (i18nTextSpecOf(col) !== undefined || valueTextSpecOf(col, undefined) !== undefined)
    return false;
  const value = row.values[col.field];
  return (
    isPlainObject(value) || (Array.isArray(value) && value.some((item) => isPlainObject(item)))
  );
}

/** The name of a row as its list shows it: the card title column, else the first column. */
export function rowTitleText(
  columns: readonly ListColumnViewModel[],
  row: ListRowViewModel,
  locale: string | undefined,
  t: Translate,
): string {
  const titleColumn = cardColumnRoles(columns).title ?? columns[0];
  return titleColumn === undefined ? "" : cellText(row, titleColumn, locale, t);
}

function timestampMsOf(row: ListRowViewModel, col: ListColumnViewModel): number {
  const value = row.values[col.field];
  const isTimestamp = col.type === "timestamp" || isIsoTimestampText(value, col);
  return isTimestamp && typeof value === "string" ? Date.parse(value) : Number.NaN;
}

function isSameLocalDay(atMs: number, nowMs: number, locale: string | undefined): boolean {
  const shortDate = cachedDateTimeFormat(locale, { dateStyle: "short" });
  return shortDate.format(atMs) === shortDate.format(nowMs);
}

function clockTime(atMs: number, locale: string | undefined): string {
  return cachedDateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(atMs);
}

function shortTimestamp(atMs: number, locale: string | undefined, nowMs: number): string {
  return isSameLocalDay(atMs, nowMs, locale)
    ? clockTime(atMs, locale)
    : cachedDateTimeFormat(locale, { dateStyle: "short" }).format(atMs);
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
  return shortTimestamp(atMs, locale, nowMs);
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
  if (Number.isNaN(atMs)) return cellText(row, col, locale, t);
  if (!isSameLocalDay(atMs, nowMs, locale)) {
    // In a wrapping line a date stays in one piece.
    return cellText(row, col, locale, t).replaceAll(" ", "\u00a0");
  }
  return `${t("kumiko.timeline.today")}, ${clockTime(atMs, locale)}`;
}

function rendererTones(col: ListColumnViewModel): ReturnType<typeof enumOptionTones> {
  return isPlainObject(col.renderer) ? enumOptionTones(col.renderer) : undefined;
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
  return typeof value === "string"
    ? statusToneForOption(value, col.optionTones ?? rendererTones(col))
    : undefined;
}

/** The tile tone of a row: the first status or badge column that has a tone, else the row's own tone. */
export function rowStatusTone(
  columns: readonly ListColumnViewModel[],
  row: ListRowViewModel,
  status: ListColumnViewModel | undefined,
  rowTone: ((row: ListRowViewModel) => SelectOptionTone | undefined) | undefined,
): NativeToneName | undefined {
  const toneColumns = columns.filter(
    (col) =>
      col !== status &&
      (col.type === "select" ||
        col.badgeToneField !== undefined ||
        rendererTones(col) !== undefined),
  );
  for (const col of [status, ...toneColumns]) {
    const tone = statusToneOf(row, col);
    if (tone !== undefined) return tone;
  }
  const declared = rowTone?.(row);
  return declared === undefined ? undefined : statusToneForOptionTone(declared);
}
