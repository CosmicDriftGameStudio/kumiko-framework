import type { DashboardListPanel } from "@cosmicdrift/kumiko-framework/ui-types";
import { isFormatSpec, normalizeListColumn } from "@cosmicdrift/kumiko-framework/ui-types";
import { withUiLocale } from "../app/projection-detail-navigation.ts";
import { ISO_DATETIME_RE } from "../headless/cell-text.ts";
import { applyFormatSpec, type ListColumnViewModel } from "../headless/index.ts";
import { cellText, type Translate, timeText } from "./data-table-text.ts";

// Dashboard rows may carry i18n keys (quota labels, failure reasons); the text is translated when it has that shape.
const I18N_KEY_SHAPE = /^[a-z][\w-]*(?:[:.][\w-]+)+$/i;

type PanelColumn = ReturnType<typeof normalizeListColumn>;

export function panelColumnsOf(panel: Pick<DashboardListPanel, "columns">): readonly PanelColumn[] {
  return panel.columns.map((column) => normalizeListColumn(column));
}

function isTimestampValue(column: PanelColumn, raw: unknown): boolean {
  return column.display === "datetime" || (typeof raw === "string" && ISO_DATETIME_RE.test(raw));
}

function viewColumnOf(column: PanelColumn, raw: unknown, t: Translate): ListColumnViewModel {
  return {
    field: column.field,
    label: t(column.label ?? column.field),
    type: isTimestampValue(column, raw)
      ? "timestamp"
      : (column.valueType ?? (typeof raw === "number" ? "number" : "text")),
    sortable: false,
  };
}

/** The text of one cell, formatted like the web dashboard list (format spec, i18n key, timestamp). */
export function panelCellText(
  column: PanelColumn,
  values: Readonly<Record<string, unknown>>,
  locale: string,
  t: Translate,
): string {
  const raw = values[column.field];
  const { renderer } = column;
  if (isFormatSpec(renderer)) return applyFormatSpec(withUiLocale(renderer, locale), raw, t);
  const text = cellText({ id: "", values }, viewColumnOf(column, raw, t), locale, t);
  return I18N_KEY_SHAPE.test(text) ? t(text) : text;
}

/** The time a row shows on its right: today's clock time or a short date, only for timestamp cells. */
export function panelTimeText(
  column: PanelColumn,
  values: Readonly<Record<string, unknown>>,
  locale: string,
  t: Translate,
  nowMs: number,
): string | undefined {
  const raw = values[column.field];
  if (!isTimestampValue(column, raw)) return undefined;
  const text = timeText({ id: "", values }, viewColumnOf(column, raw, t), locale, t, nowMs);
  return text === "" ? undefined : text;
}

const nonEmptyString = (value: unknown): string | undefined =>
  typeof value === "string" && value !== "" ? value : undefined;

const isBadgeColumn = (column: PanelColumn): boolean => column.display === "badge";

const isActionColumn = (column: PanelColumn): boolean =>
  column.display === "button" || column.linkScreenField !== undefined;

/** How a native panel row splits its columns: one title, badges, tappable actions, muted lines. */
export type PanelRowLayout = {
  readonly title: PanelColumn | undefined;
  readonly badges: readonly PanelColumn[];
  readonly actions: readonly PanelColumn[];
  readonly lines: readonly PanelColumn[];
};

export function panelRowLayoutOf(columns: readonly PanelColumn[]): PanelRowLayout {
  const title =
    columns.find((column) => column.cardTitle === true) ??
    columns.find((column) => !isBadgeColumn(column) && !isActionColumn(column));
  const rest = columns.filter((column) => column !== title);
  return {
    title,
    badges: rest.filter(isBadgeColumn),
    actions: rest.filter((column) => !isBadgeColumn(column) && isActionColumn(column)),
    lines: rest.filter((column) => !isBadgeColumn(column) && !isActionColumn(column)),
  };
}

/** The row's title: a `cardTitle` column wins; otherwise, on a phone, `narrow.titleField` like the web card. */
export function panelTitleText(
  panel: Pick<DashboardListPanel, "narrow">,
  title: PanelColumn | undefined,
  values: Readonly<Record<string, unknown>>,
  locale: string,
  t: Translate,
  wide: boolean,
): string {
  const { narrow } = panel;
  if (
    !wide &&
    title?.cardTitle !== true &&
    narrow?.titleField !== undefined &&
    (narrow.layout ?? "cards") === "cards"
  ) {
    const override = nonEmptyString(values[narrow.titleField]);
    if (override !== undefined) return override;
  }
  return title === undefined ? "" : panelCellText(title, values, locale, t);
}

/** The muted detail line of a hint column; a phone prefers its shorter variant like the web card. */
export function panelDetailText(
  columns: readonly PanelColumn[],
  values: Readonly<Record<string, unknown>>,
  wide: boolean,
): string | undefined {
  for (const { hint } of columns) {
    if (hint === undefined) continue;
    const field = wide ? hint.detailField : (hint.narrowDetailField ?? hint.detailField);
    const text = field === undefined ? undefined : nonEmptyString(values[field]);
    if (text !== undefined) return text;
  }
  return undefined;
}
