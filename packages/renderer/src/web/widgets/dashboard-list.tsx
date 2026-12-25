import type {
  DashboardListRowToneMarker,
  SelectOptionTone,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { ArrowUpRight, ChevronRight, Phone, Sparkles } from "lucide-react";
import type { MouseEvent, ReactNode } from "react";
import type { DueLabel } from "../../headless/format/day-label.ts";
import { telHref } from "../../headless/format/phone.ts";
import {
  type CellLink,
  EMPTY_VALUE_PLACEHOLDER,
  type ListColumnHintViewModel,
  type ListRowViewModel,
  type RuntimeCellLink,
} from "../../headless/index.ts";
import type { DataTableRowAction } from "../../index.ts";
import { isSelectOptionTone } from "../../status-tone.ts";
import { cn } from "../lib/cn.ts";
import { HintCell } from "../primitives/data-table/hint-cell.tsx";
import {
  BadgeDetailLine,
  CellIcon,
  CellTextLink,
  LINK_BUTTON_CLASS,
  LINK_BUTTON_PRIMARY_CLASS,
  LIST_BADGE_TONE,
} from "../primitives/data-table-cell.tsx";
import { HintReasonRowScope, hintReasonOf } from "../primitives/hint-reason-row.tsx";
import { RowActionsCell } from "../primitives/row-actions.tsx";
import { rowToneClass, toneDotClass } from "../primitives/row-tone-classes.ts";
import { useIsBelowSmViewport } from "../primitives/use-narrow-viewport.ts";
import { StatusBadge } from "./status-badge.tsx";

export type DashboardListColumn = {
  readonly field: string;
  /** Translated by the caller. */
  readonly label: string;
  readonly display?: "bar" | "badge" | "datetime" | "button" | "due";
  /** `display: "due"` only: the due text and tone of a cell value. */
  readonly due?: (value: unknown) => DueLabel | undefined;
  /** A phone number: bold and tappable. */
  readonly phone?: true;
  /** A day or point in time. */
  readonly date?: true;
  /** `display: "button"` only: filled primary instead of outline. */
  readonly buttonVariant?: "primary";
  readonly badgeToneField?: string;
  readonly badgeDot?: false;
  readonly badgeIcon?: "sparkles";
  /** Row field with a muted second line under the badge; only with `display: "badge"`. */
  readonly badgeDetailField?: string;
  /** Row field with a `NavIconKey` drawn left of the cell value. */
  readonly iconField?: string;
  /** Row field naming the icon tone (a `ListBadgeTone`). */
  readonly iconToneField?: string;
  /** `false` leaves an empty cell blank instead of drawing the placeholder. */
  readonly emptyPlaceholder?: string | false;
  /** Resolves the raw cell value to display text, e.g. a reference id to its label. */
  readonly renderValue?: (value: unknown, row: Readonly<Record<string, unknown>>) => string;
  /** Links the rendered text to its target, e.g. a reference cell to the record's detail. */
  readonly linkFor?: RuntimeCellLink;
  /** "To do" cell; owns the rendering, `toneField` already defaulted by the caller. */
  readonly hint?: ListColumnHintViewModel;
  /** `showOnNarrowOnly`: drawn in the phone cards only, never as a table column. */
  readonly narrowOnly?: true;
  /** Number, money or unit column: header and cells right-aligned. */
  readonly numeric?: true;
  /** `hideOnNarrow`: a table column that the phone cards leave out. */
  readonly hiddenInCards?: true;
  /** `ellipsis`: short text such as a date that stays on one line. */
  readonly singleLine?: true;
};

export type DashboardListRow = Readonly<Record<string, unknown>>;
type Row = DashboardListRow;

function fractionOf(raw: unknown): number {
  return typeof raw === "number" && Number.isFinite(raw) ? Math.max(0, Math.min(1, raw)) : 0;
}

// Rows may carry i18n keys (quota labels, failure reasons); translate falls back to the key itself.
const I18N_KEY_SHAPE = /^[a-z][\w-]*(?:[:.][\w-]+)+$/i;

function translateIfKey(text: string, translate: (key: string) => string): string {
  return I18N_KEY_SHAPE.test(text) ? translate(text) : text;
}

function timestampMsOf(raw: unknown): number {
  return typeof raw === "number" ? raw : typeof raw === "string" ? Date.parse(raw) : Number.NaN;
}

/** Plain-text form of a cell value, for places that cannot render the cell itself (phone line). */
export function dashboardListCellText(
  column: Pick<DashboardListColumn, "display" | "renderValue" | "due">,
  row: Row,
  field: string,
  formats: {
    readonly formatPercent: (fraction: number) => string;
    readonly formatNumber: (value: number) => string;
    readonly formatDateTime: (atMs: number) => string;
  },
  translate: (key: string) => string,
): string | undefined {
  const raw = row[field];
  if (column.display === "due") return column.due?.(raw)?.text;
  if (column.display === "bar") return formats.formatPercent(fractionOf(raw));
  if (column.display === "datetime") {
    const atMs = timestampMsOf(raw);
    return Number.isFinite(atMs) ? formats.formatDateTime(atMs) : undefined;
  }
  if (column.renderValue === undefined) {
    if (typeof raw === "number") return formats.formatNumber(raw);
    return typeof raw === "string" && raw !== "" ? translateIfKey(raw, translate) : undefined;
  }
  // A renderValue sees empty values too: a format spec's emptyLabel shows in the line like in the table.
  const text = column.renderValue(raw, row);
  return text === "" ? undefined : translateIfKey(text, translate);
}

function isBlankCellValue(raw: unknown): boolean {
  return raw === undefined || raw === null || raw === "";
}

function BarCell({
  column,
  fraction,
  formatPercent,
}: {
  readonly column: DashboardListColumn;
  readonly fraction: number;
  readonly formatPercent: (fraction: number) => string;
}): ReactNode {
  return (
    <div className="flex items-center gap-2">
      <div
        role="progressbar"
        aria-valuenow={Math.round(fraction * 100)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={column.label}
        className="h-1 min-w-16 flex-1 overflow-hidden rounded-full bg-border"
      >
        <div
          className="h-full rounded-full bg-status-active"
          style={{ width: `${fraction * 100}%` }}
        />
      </div>
      <span className="w-10 shrink-0 text-right tabular-nums text-muted-foreground">
        {formatPercent(fraction)}
      </span>
    </div>
  );
}

function badgeCell(column: DashboardListColumn, row: Row, raw: unknown, empty: string): ReactNode {
  if (isBlankCellValue(raw)) return empty;
  const toneKey = column.badgeToneField !== undefined ? row[column.badgeToneField] : undefined;
  const isAi = column.badgeIcon === "sparkles";
  const tone = isAi
    ? "accent"
    : ((typeof toneKey === "string" ? LIST_BADGE_TONE[toneKey] : undefined) ?? "muted");
  return (
    <StatusBadge tone={tone} dot={!isAi && column.badgeDot !== false}>
      {isAi && <Sparkles className="size-3" aria-hidden="true" />}
      {String(raw)}
    </StatusBadge>
  );
}

function linkedContent(link: CellLink | undefined, content: ReactNode): ReactNode {
  return link === undefined ? content : <CellTextLink link={link}>{content}</CellTextLink>;
}

function buttonCell({ column, row, translate }: DashboardListCellProps, empty: string): ReactNode {
  const raw = row[column.field];
  const link = column.linkFor?.(raw, row);
  if (isBlankCellValue(raw)) return empty;
  const label = translateIfKey(column.renderValue?.(raw, row) ?? String(raw), translate);
  return link === undefined ? (
    label
  ) : (
    <CellTextLink
      link={link}
      className={column.buttonVariant === "primary" ? LINK_BUTTON_PRIMARY_CLASS : LINK_BUTTON_CLASS}
    >
      {label}
    </CellTextLink>
  );
}

export function DashboardListCell(props: DashboardListCellProps): ReactNode {
  const { column, row } = props;
  const icon =
    column.iconField === undefined ? undefined : (
      <CellIcon row={row} iconField={column.iconField} iconToneField={column.iconToneField} />
    );
  if (column.hint !== undefined) {
    const leading =
      icon === undefined ? (
        props.leading
      ) : (
        <>
          {icon}
          {props.leading}
        </>
      );
    return dashboardListCellContent({ ...props, leading });
  }
  let content = dashboardListCellContent(props);
  if (
    column.display === "badge" &&
    column.badgeDetailField !== undefined &&
    !isBlankCellValue(row[column.field])
  ) {
    content = (
      <span className="inline-flex flex-col items-start gap-0.5">
        {content}
        <BadgeDetailLine row={row} badgeDetailField={column.badgeDetailField} />
      </span>
    );
  }
  if (icon === undefined) return content;
  return (
    <span className="inline-flex items-center gap-2">
      {icon}
      {content}
    </span>
  );
}

type DashboardListCellProps = {
  /** Only a `hint` column takes it: it stands on the sentence's line, in front of it. */
  readonly leading?: ReactNode;
  readonly column: DashboardListColumn;
  readonly row: Row;
  readonly formatPercent: (fraction: number) => string;
  readonly formatNumber: (value: number) => string;
  readonly formatDateTime: (atMs: number) => string;
  readonly translate: (key: string) => string;
};

function dashboardListCellContent(props: DashboardListCellProps): ReactNode {
  const { column, row, formatPercent, formatDateTime, leading } = props;
  const raw = row[column.field];
  const empty =
    column.emptyPlaceholder === false ? "" : (column.emptyPlaceholder ?? EMPTY_VALUE_PLACEHOLDER);
  if (column.hint !== undefined) {
    return <HintCell value={raw} row={row} hint={column.hint} leading={leading} />;
  }
  if (column.display === "bar") {
    return <BarCell column={column} fraction={fractionOf(raw)} formatPercent={formatPercent} />;
  }
  if (column.display === "badge") return badgeCell(column, row, raw, empty);
  if (column.display === "datetime") {
    const atMs = timestampMsOf(raw);
    if (!Number.isFinite(atMs)) return empty;
    return <span className="font-mono text-[12.5px] tabular-nums">{formatDateTime(atMs)}</span>;
  }
  if (column.display === "button") return buttonCell(props, empty);
  if (column.display === "due") return dueCell(column.due?.(raw), empty);
  if (column.phone === true) return phoneCell(props, empty);
  return valueCell(props, empty);
}

function dueCell(label: DueLabel | undefined, empty: string): ReactNode {
  if (label === undefined) return empty;
  return label.tone === undefined ? (
    <span className="text-muted-foreground">{label.text}</span>
  ) : (
    <StatusBadge tone={label.tone} dot={false}>
      {label.text}
    </StatusBadge>
  );
}

function phoneCell({ column, row }: DashboardListCellProps, empty: string): ReactNode {
  const raw = row[column.field];
  if (isBlankCellValue(raw)) return empty;
  const text = String(raw);
  const href = telHref(text);
  return href === undefined ? (
    text
  ) : (
    <a href={href} className="whitespace-nowrap font-semibold text-primary hover:underline">
      {text}
    </a>
  );
}

function valueCell(
  { column, row, formatNumber, translate }: DashboardListCellProps,
  empty: string,
): ReactNode {
  const raw = row[column.field];
  if (column.renderValue !== undefined) {
    const text = column.renderValue(raw, row);
    return text === "" ? empty : linkedContent(column.linkFor?.(raw, row), text);
  }
  const link = column.linkFor?.(raw, row);
  if (typeof raw === "number") {
    return linkedContent(link, <span className="tabular-nums">{formatNumber(raw)}</span>);
  }
  return isBlankCellValue(raw)
    ? empty
    : linkedContent(link, translateIfKey(String(raw), translate));
}

export function listRowOf(row: Row): ListRowViewModel {
  return { id: typeof row["id"] === "string" ? row["id"] : "", values: row };
}

export function rowToneOf(
  row: Row,
  rowToneField: string | undefined,
): SelectOptionTone | undefined {
  const value = rowToneField === undefined ? undefined : row[rowToneField];
  return isSelectOptionTone(value) ? value : undefined;
}

function RowLinkIcon({
  link,
  icon,
  label,
}: {
  readonly label: string;
  readonly link: CellLink | undefined;
  readonly icon: "arrow" | "chevron";
}): ReactNode {
  if (link === undefined) return null;
  const Glyph = icon === "chevron" ? ChevronRight : ArrowUpRight;
  return (
    <CellTextLink link={link} className="inline-flex text-muted-foreground hover:text-foreground">
      <Glyph className="size-4" aria-hidden="true" />
      <span className="sr-only">{label}</span>
    </CellTextLink>
  );
}

const INTERACTIVE_DESCENDANT_SELECTOR = "a, button";

function pressRowLink(event: MouseEvent<HTMLElement>, link: CellLink | undefined): void {
  if (link === undefined) return;
  if (event.target instanceof Element && event.target.closest(INTERACTIVE_DESCENDANT_SELECTOR)) {
    return;
  }
  link.onPress();
}

function ToneDot({ tone }: { readonly tone: SelectOptionTone }): ReactNode {
  return (
    <span
      aria-hidden="true"
      data-testid="dashboard-list-tone-dot"
      className={cn("inline-block size-2 shrink-0 rounded-full", toneDotClass(tone))}
    />
  );
}

// Badges in front of the "to do" column belong to its line: they sit inline before the sentence.
function leadingBadgeColumnsOf(
  columns: readonly DashboardListColumn[],
): readonly DashboardListColumn[] {
  const hintIndex = columns.findIndex((column) => column.hint !== undefined);
  return columns.slice(0, Math.max(hintIndex, 0)).filter((column) => column.display === "badge");
}

/** Compact table for dashboard lists with optional bar/badge columns. Badge columns in front of a
 *  `hint` column join the hint's first line; rows with a tone get 12px of padding above and below. */
export function DashboardListTable({
  columns: allColumns,
  rows,
  formatPercent,
  formatNumber,
  formatDateTime,
  translate,
  testId,
  rowToneField,
  rowToneMarker = "bar",
  showHeader = true,
  rowLink,
  rowActions,
  aligned = false,
}: {
  readonly columns: readonly DashboardListColumn[];
  readonly rows: readonly Row[];
  readonly formatPercent: (fraction: number) => string;
  readonly formatNumber: (value: number) => string;
  readonly formatDateTime: (atMs: number) => string;
  readonly translate: (key: string) => string;
  readonly testId?: string;
  /** Row field holding a SelectOptionTone; tints the row. */
  readonly rowToneField?: string;
  /** "bar" (default): stripe at the row's left edge; "dot": small dot in front of the first cell. */
  readonly rowToneMarker?: DashboardListRowToneMarker;
  /** `false` hides the column header row from sight; screen readers still get the column names. */
  readonly showHeader?: boolean;
  /** Row is a link: `linkFor` resolves the target per row, the icon sits in an extra last cell. */
  readonly rowLink?: {
    readonly linkFor: (row: Row) => CellLink | undefined;
    readonly icon: "arrow" | "chevron";
  };
  /** Buttons at the end of each row. */
  readonly rowActions?: readonly DataTableRowAction[];
  /** Column widths by position, so lists stacked on one page line up whatever their columns hold. */
  readonly aligned?: boolean;
}): ReactNode {
  const visibleColumns = allColumns.filter((column) => column.narrowOnly !== true);
  const leadingBadgeColumns = leadingBadgeColumnsOf(visibleColumns);
  const inlineDueColumns = inlineDueColumnsOf(visibleColumns);
  const columns = visibleColumns.filter(
    (column) =>
      !leadingBadgeColumns.includes(column) && ![...inlineDueColumns.values()].includes(column),
  );
  const cellKeys = [
    ...columns.map((column) => column.field),
    ...(rowActions !== undefined ? ["row-actions"] : []),
  ];
  const cellCount = cellKeys.length;
  const fixed = aligned && (cellCount === 3 || cellCount === 4);
  const cellProps = { formatPercent, formatNumber, formatDateTime, translate };
  const lastColumn = columns.at(-1);
  const isEndAligned = (column: DashboardListColumn): boolean =>
    isRightAligned(column) || (column.date === true && column === lastColumn);
  // Without a header row nothing labels the columns, so a phone draws each row as its own block.
  const belowSm = useIsBelowSmViewport();
  const asPhoneList = !showHeader && belowSm;
  const tableRows = rows.map((row, index) => (
    <DashboardListTableRow
      key={typeof row["id"] === "string" ? row["id"] : index}
      row={row}
      columns={columns}
      leadingBadgeColumns={leadingBadgeColumns}
      cellProps={cellProps}
      rowToneField={rowToneField}
      rowToneMarker={rowToneMarker}
      showHeader={showHeader}
      rowLink={rowLink}
      rowActions={rowActions}
      inlineDueColumns={inlineDueColumns}
      isEndAligned={isEndAligned}
      phoneColumns={asPhoneList ? visibleColumns : undefined}
    />
  ));
  if (asPhoneList) {
    return <ul className="text-sm">{tableRows}</ul>;
  }
  return (
    // `relative` keeps the absolutely placed sr-only link labels inside the scrollport.
    <div className="relative overflow-x-auto">
      <table data-testid={testId} className={cn("w-full text-sm", fixed && "md:table-fixed")}>
        {fixed && (
          <colgroup>
            {cellKeys.map((key, position) => (
              <col key={key} className={alignedWidthClass(position, cellCount)} />
            ))}
            {rowLink !== undefined && <col className="w-8" />}
          </colgroup>
        )}
        <thead className={cn(!showHeader && "sr-only")}>
          <tr className="h-9 border-b border-border-row text-left text-xs text-muted-foreground">
            {columns.map((column) => (
              <th
                key={column.field}
                scope="col"
                className={cn(
                  "px-4 font-medium first:pl-0 last:pr-0",
                  isEndAligned(column) && "text-right",
                )}
              >
                {column.label}
              </th>
            ))}
            {rowActions !== undefined && (
              <th scope="col" className="px-4 last:pr-0">
                <span className="sr-only">{translate("kumiko.list.actions")}</span>
              </th>
            )}
            {rowLink !== undefined && <th scope="col" className="w-8" />}
          </tr>
        </thead>
        <tbody>{tableRows}</tbody>
      </table>
    </div>
  );
}

// A due label sits beside the text of the column in front of it, not in a column of its own.
function inlineDueColumnsOf(
  columns: readonly DashboardListColumn[],
): ReadonlyMap<string, DashboardListColumn> {
  const byHost = new Map<string, DashboardListColumn>();
  columns.forEach((column, index) => {
    const host = columns[index - 1];
    if (column.display !== "due" || host === undefined || host.display === "due") return;
    byHost.set(host.field, column);
  });
  return byHost;
}

function alignedWidthClass(position: number, count: number): string | undefined {
  if (position === 0) return "md:w-[28%]";
  if (position === count - 1) return "md:w-44";
  return position === count - 2 && count === 4 ? "md:w-40" : undefined;
}

function isRightAligned(column: DashboardListColumn): boolean {
  return column.display === "button" || column.numeric === true;
}

function DashboardListTableRow({
  row,
  columns,
  leadingBadgeColumns,
  cellProps,
  rowToneField,
  rowToneMarker,
  showHeader,
  rowLink,
  rowActions,
  inlineDueColumns,
  isEndAligned,
  phoneColumns,
}: Pick<
  Parameters<typeof DashboardListTable>[0],
  "columns" | "rowToneField" | "rowToneMarker" | "showHeader" | "rowLink" | "rowActions"
> & {
  readonly inlineDueColumns: ReadonlyMap<string, DashboardListColumn>;
  readonly isEndAligned: (column: DashboardListColumn) => boolean;
  /** Set on a phone: the row is a list item drawing these columns as lines. */
  readonly phoneColumns: readonly DashboardListColumn[] | undefined;
  readonly row: Row;
  readonly leadingBadgeColumns: readonly DashboardListColumn[];
  readonly cellProps: Pick<
    DashboardListCellProps,
    "formatPercent" | "formatNumber" | "formatDateTime" | "translate"
  >;
}): ReactNode {
  const rowTarget = rowLink?.linkFor(row);
  const tone = rowToneOf(row, rowToneField);
  const dot = rowToneMarker === "dot" && tone !== undefined ? <ToneDot tone={tone} /> : null;
  const hintColumn = columns.find((column) => column.hint !== undefined);
  const deadlineField = hintColumn?.hint?.narrowDetailField;
  const padded = rowToneField !== undefined || leadingBadgeColumns.length > 0;

  const leadingFor = (column: DashboardListColumn, columnIndex: number): ReactNode => {
    const badges = column === hintColumn ? leadingBadgeColumns : [];
    const front = columnIndex === 0 ? dot : null;
    if (front === null && badges.length === 0) return undefined;
    return (
      <>
        {front}
        {badges.map((badge) => (
          <DashboardListCell key={badge.field} column={badge} row={row} {...cellProps} />
        ))}
      </>
    );
  };

  const renderCell = (column: DashboardListColumn, columnIndex: number): ReactNode => {
    const leading = leadingFor(column, columnIndex);
    let cell = (
      <DashboardListCell
        column={column}
        row={row}
        {...cellProps}
        {...(column.hint !== undefined && { leading })}
      />
    );
    if (tone === "warn" && column.field === deadlineField) {
      cell = <span className="font-medium text-status-warn">{cell}</span>;
    }
    const due = inlineDueColumns.get(column.field);
    if (due !== undefined && due.due?.(row[due.field]) !== undefined) {
      cell = (
        <span className="flex flex-wrap items-center gap-2">
          {cell}
          <DashboardListCell column={due} row={row} {...cellProps} />
        </span>
      );
    }
    // A hint cell takes the dot as part of `leading`.
    const dotBesideCell = column.hint === undefined && dot !== null && columnIndex === 0;
    return (
      <td
        key={column.field}
        className={cn(
          "px-4 first:pl-0 last:pr-0",
          isEndAligned(column) && "text-right",
          column.numeric === true && "tabular-nums",
          // Free text keeps wrapping; a one-third panel would otherwise cut its headline.
          (column.numeric === true || column.singleLine === true) && "whitespace-nowrap",
          !showHeader && columnIndex === 0 && column.hint === undefined && "font-semibold",
        )}
      >
        {dotBesideCell ? (
          <span className="flex items-center gap-2">
            {dot}
            {cell}
          </span>
        ) : (
          cell
        )}
      </td>
    );
  };

  const reasonHint = columns.find(
    (column) => column.hint !== undefined && hintReasonOf(column.hint, row) !== undefined,
  )?.hint;

  return (
    <HintReasonRowScope
      hint={reasonHint}
      row={row}
      renderBoxRow={(box) =>
        phoneColumns !== undefined ? (
          <li data-reason-row="true" className="border-b border-border-row pb-3 last:border-b-0">
            {box}
          </li>
        ) : (
          <tr data-reason-row="true" className="border-b border-border-row last:border-b-0">
            <td
              colSpan={
                columns.length +
                (rowLink !== undefined ? 1 : 0) +
                (rowActions !== undefined ? 1 : 0)
              }
              className="pb-3"
            >
              {box}
            </td>
          </tr>
        )
      }
    >
      {phoneColumns !== undefined ? (
        <DashboardListPhoneRow
          row={row}
          columns={phoneColumns}
          leadingFor={leadingFor}
          leadingBadgeColumns={leadingBadgeColumns}
          cellProps={cellProps}
          deadlineField={tone === "warn" ? deadlineField : undefined}
          toneClass={rowToneMarker === "bar" ? rowToneClass(tone) : undefined}
          rowTarget={rowTarget}
          rowLink={rowLink}
          rowActions={rowActions}
        />
      ) : (
        <tr
          {...(rowTarget !== undefined && {
            onClick: (event: MouseEvent<HTMLElement>) => pressRowLink(event, rowTarget),
          })}
          className={cn(
            "h-10 border-b border-border-row last:border-b-0 [&:has(+[data-reason-row])]:border-b-0",
            rowTarget !== undefined && "cursor-pointer",
            // Rows without a header row carry two lines and need the air around them.
            (padded || !showHeader) && "sm:[&>td]:py-3",
            rowToneMarker === "bar" && rowToneClass(tone),
            // Keeps the text off the tone stripe.
            rowToneMarker === "bar" && rowToneClass(tone) !== "" && "[&>td:first-child]:pl-3",
          )}
        >
          {columns.map((column, columnIndex) => renderCell(column, columnIndex))}
          {rowActions !== undefined && (
            <td className="px-4 text-right last:pr-0">
              <RowActionsCell row={listRowOf(row)} actions={rowActions} small />
            </td>
          )}
          {rowLink !== undefined && (
            <td className="w-8 px-2 text-right">
              <RowLinkIcon
                link={rowTarget}
                icon={rowLink.icon}
                label={cellProps.translate("kumiko.dashboard.list.open-row")}
              />
            </td>
          )}
        </tr>
      )}
    </HintReasonRowScope>
  );
}

// Line 1 name and date, then one line per column, then contact and number; the call button at the right.
function DashboardListPhoneRow({
  row,
  columns: allColumns,
  leadingFor,
  leadingBadgeColumns,
  cellProps,
  deadlineField,
  toneClass,
  rowTarget,
  rowLink,
  rowActions,
}: {
  readonly row: Row;
  readonly columns: readonly DashboardListColumn[];
  readonly leadingFor: (column: DashboardListColumn, columnIndex: number) => ReactNode;
  readonly leadingBadgeColumns: readonly DashboardListColumn[];
  readonly cellProps: Parameters<typeof DashboardListTableRow>[0]["cellProps"];
  readonly deadlineField: string | undefined;
  readonly toneClass: string | undefined;
  readonly rowTarget: CellLink | undefined;
  readonly rowLink: Parameters<typeof DashboardListTable>[0]["rowLink"];
  readonly rowActions: readonly DataTableRowAction[] | undefined;
}): ReactNode {
  const columns = allColumns.filter((column) => !leadingBadgeColumns.includes(column));
  const [title, ...rest] = columns;
  if (title === undefined) return null;
  const aside = rest.find(
    (column) =>
      (column.display === "due" && column.due?.(row[column.field]) !== undefined) ||
      (column.date === true && !isBlankCellValue(row[column.field])),
  );
  const phone = rest.find(
    (column) => column.phone === true && !isBlankCellValue(row[column.field]),
  );
  const number = phone === undefined ? undefined : String(row[phone.field]);
  const href = number === undefined ? undefined : telHref(number);
  const lines = rest.filter(
    (column) =>
      column !== aside &&
      column !== phone &&
      (column.hint !== undefined ||
        (column.display === "due"
          ? column.due?.(row[column.field]) !== undefined
          : !isBlankCellValue(row[column.field]))),
  );
  // The hint's second line (the contact) moves down to the number.
  let titleColumn = title;
  let contact: string | undefined;
  if (title.hint !== undefined) {
    const { detailField, ...hint } = title.hint;
    titleColumn = { ...title, hint };
    const raw = detailField === undefined ? undefined : row[detailField];
    contact = typeof raw === "string" && raw !== "" ? raw : undefined;
  }
  const contactLine = [contact, number].filter((part) => part !== undefined).join(", ");
  const cell = (column: DashboardListColumn, leading?: ReactNode): ReactNode => (
    <DashboardListCell
      column={column}
      row={row}
      {...cellProps}
      {...(leading !== undefined && { leading })}
    />
  );
  const titleLeading = leadingFor(title, 0);
  return (
    <li
      {...(rowTarget !== undefined && {
        onClick: (event: MouseEvent<HTMLElement>) => pressRowLink(event, rowTarget),
      })}
      className={cn(
        "relative flex items-center gap-3 border-b border-border-row py-3 last:border-b-0 [&:has(+[data-reason-row])]:border-b-0",
        rowTarget !== undefined && "cursor-pointer",
        toneClass,
      )}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          {title.hint === undefined && titleLeading}
          <span className="min-w-0 font-semibold">
            {cell(titleColumn, title.hint === undefined ? undefined : titleLeading)}
          </span>
          {aside !== undefined && (
            <span className="text-muted-foreground">
              <span className="sr-only">{aside.label}: </span>
              {cell(aside)}
            </span>
          )}
        </div>
        {lines.map((column) => (
          <div
            key={column.field}
            className={cn(column.field === deadlineField && "font-medium text-status-warn")}
          >
            <span className="sr-only">{column.label}: </span>
            {cell(column)}
          </div>
        ))}
        {contactLine !== "" && <div className="text-muted-foreground">{contactLine}</div>}
        {rowActions !== undefined && (
          <div className="[&_button:first-child]:px-0">
            {/* Without their `display` the first action reads as a text link, the rest sit in its menu. */}
            <RowActionsCell
              row={listRowOf(row)}
              actions={rowActions.map(({ display: _display, ...action }) => action)}
              small
            />
          </div>
        )}
      </div>
      {href !== undefined && (
        <a
          href={href}
          aria-label={`${phone?.label}: ${number}`}
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-full border border-input text-primary hover:bg-accent"
        >
          <Phone className="size-5" aria-hidden="true" />
        </a>
      )}
      {rowLink !== undefined && (
        <span className="sr-only">
          <RowLinkIcon
            link={rowTarget}
            icon={rowLink.icon}
            label={cellProps.translate("kumiko.dashboard.list.open-row")}
          />
        </span>
      )}
    </li>
  );
}
