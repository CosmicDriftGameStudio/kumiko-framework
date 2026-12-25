import type {
  DashboardListRowToneMarker,
  SelectOptionTone,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { ArrowUpRight, ChevronRight, Sparkles } from "lucide-react";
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
import { CallButton } from "../primitives/call-button.tsx";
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
import { cardToneClass, rowToneClass, toneDotClass } from "../primitives/row-tone-classes.ts";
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
  // Menus and dialogs are portals: React bubbles their clicks to the row although the DOM does not.
  if (event.target instanceof Node && !event.currentTarget.contains(event.target)) return;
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

// Which column plays which part, decided once for the table row and the phone block.
type ListArrangement = {
  /** Badge columns in front of the "to do" column; they join its first line. */
  readonly badges: readonly DashboardListColumn[];
  /** All other columns, in declared order. */
  readonly columns: readonly DashboardListColumn[];
  /** `columns` without the due labels, which stand beside their host's text. */
  readonly cells: readonly DashboardListColumn[];
  readonly dueBeside: ReadonlyMap<string, DashboardListColumn>;
  readonly hint: DashboardListColumn | undefined;
};

function arrangeColumns(allColumns: readonly DashboardListColumn[]): ListArrangement {
  const visible = allColumns.filter((column) => column.narrowOnly !== true);
  const hintIndex = visible.findIndex((column) => column.hint !== undefined);
  const badges = visible
    .slice(0, Math.max(hintIndex, 0))
    .filter((column) => column.display === "badge");
  const columns = visible.filter((column) => !badges.includes(column));
  const dueBeside = new Map<string, DashboardListColumn>();
  columns.forEach((column, index) => {
    const host = columns[index - 1];
    if (column.display !== "due" || host === undefined || host.display === "due") return;
    dueBeside.set(host.field, column);
  });
  const joined = new Set(dueBeside.values());
  const cells = columns.filter((column) => !joined.has(column));
  return { badges, columns, cells, dueBeside, hint: visible[hintIndex] };
}

function hasContent(column: DashboardListColumn, row: Row): boolean {
  return column.display === "due"
    ? column.due?.(row[column.field]) !== undefined
    : !isBlankCellValue(row[column.field]);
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
  const arrangement = arrangeColumns(allColumns);
  const columns = arrangement.cells;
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
      arrangement={arrangement}
      cellProps={cellProps}
      rowToneField={rowToneField}
      rowToneMarker={rowToneMarker}
      showHeader={showHeader}
      rowLink={rowLink}
      rowActions={rowActions}
      isEndAligned={isEndAligned}
      asPhoneList={asPhoneList}
    />
  ));
  const hook = { "data-testid": testId };
  if (asPhoneList) {
    return (
      <ul {...hook} className="text-sm">
        {tableRows}
      </ul>
    );
  }
  return (
    // `relative` keeps the absolutely placed sr-only link labels inside the scrollport.
    <div className="relative overflow-x-auto">
      <table {...hook} className={cn("w-full text-sm", fixed && "md:table-fixed")}>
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

function alignedWidthClass(position: number, count: number): string | undefined {
  if (position === 0) return "md:w-[28%]";
  if (position === count - 1) return "md:w-44";
  return position === count - 2 && count === 4 ? "md:w-40" : undefined;
}

function isRightAligned(column: DashboardListColumn): boolean {
  return column.display === "button" || column.numeric === true;
}

type DrawCell = (column: DashboardListColumn, isFirst?: boolean) => ReactNode;

function DashboardListTableRow({
  row,
  arrangement,
  cellProps,
  rowToneField,
  rowToneMarker,
  showHeader,
  rowLink,
  rowActions,
  isEndAligned,
  asPhoneList,
}: Pick<
  Parameters<typeof DashboardListTable>[0],
  "rowToneField" | "rowToneMarker" | "showHeader" | "rowLink" | "rowActions"
> & {
  readonly arrangement: ListArrangement;
  readonly isEndAligned: (column: DashboardListColumn) => boolean;
  /** Set on a phone: the row is a list item drawing the columns as lines. */
  readonly asPhoneList: boolean;
  readonly row: Row;
  readonly cellProps: Pick<
    DashboardListCellProps,
    "formatPercent" | "formatNumber" | "formatDateTime" | "translate"
  >;
}): ReactNode {
  const { badges, cells, dueBeside, hint } = arrangement;
  const rowTarget = rowLink?.linkFor(row);
  const tone = rowToneOf(row, rowToneField);
  const dot = rowToneMarker === "dot" && tone !== undefined ? <ToneDot tone={tone} /> : null;
  const deadlineField = tone === "warn" ? hint?.hint?.narrowDetailField : undefined;
  const press =
    rowTarget === undefined
      ? {}
      : { onClick: (event: MouseEvent<HTMLElement>) => pressRowLink(event, rowTarget) };

  // Only a hint cell takes the dot and the badges into its own line.
  const draw: DrawCell = (column, isFirst = false) => {
    const front = isFirst ? dot : null;
    const joined = column.field === hint?.field ? badges : [];
    const leading =
      front === null && joined.length === 0 ? undefined : (
        <>
          {front}
          {joined.map((badge) => (
            <DashboardListCell key={badge.field} column={badge} row={row} {...cellProps} />
          ))}
        </>
      );
    const cell = (
      <DashboardListCell
        column={column}
        row={row}
        {...cellProps}
        {...(column.hint !== undefined && { leading })}
      />
    );
    return column.field === deadlineField ? (
      <span className="font-medium text-status-warn">{cell}</span>
    ) : (
      cell
    );
  };

  const renderCell = (column: DashboardListColumn, columnIndex: number): ReactNode => {
    const isFirst = columnIndex === 0;
    let cell = draw(column, isFirst);
    const due = dueBeside.get(column.field);
    if (due !== undefined && hasContent(due, row)) {
      cell = (
        <span className="flex flex-wrap items-center gap-2">
          {cell}
          {draw(due)}
        </span>
      );
    }
    return (
      <td
        key={column.field}
        className={cn(
          "px-4 first:pl-0 last:pr-0",
          isEndAligned(column) && "text-right",
          column.numeric === true && "tabular-nums",
          // Free text keeps wrapping; a one-third panel would otherwise cut its headline.
          (column.numeric === true || column.singleLine === true) && "whitespace-nowrap",
          !showHeader && isFirst && column.hint === undefined && "font-semibold",
        )}
      >
        {column.hint === undefined && dot !== null && isFirst ? (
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

  const reasonHint = cells.find(
    (column) => column.hint !== undefined && hintReasonOf(column.hint, row) !== undefined,
  )?.hint;

  return (
    <HintReasonRowScope
      hint={reasonHint}
      row={row}
      renderBoxRow={(box) =>
        asPhoneList ? (
          <li data-reason-row="true" className="border-b border-border-row pb-3 last:border-b-0">
            {box}
          </li>
        ) : (
          <tr data-reason-row="true" className="border-b border-border-row last:border-b-0">
            <td
              colSpan={
                cells.length + (rowLink !== undefined ? 1 : 0) + (rowActions !== undefined ? 1 : 0)
              }
              className="pb-3"
            >
              {box}
            </td>
          </tr>
        )
      }
    >
      {asPhoneList ? (
        <DashboardListPhoneRow
          row={row}
          columns={arrangement.columns}
          draw={draw}
          dot={dot}
          translate={cellProps.translate}
          // A list item has no cells to carry the row's stripe, so it takes the card's.
          toneClass={
            rowToneMarker === "bar" && tone !== "neutral" ? cardToneClass(tone) : undefined
          }
          press={press}
          rowTarget={rowTarget}
          rowLink={rowLink}
          rowActions={rowActions}
        />
      ) : (
        <tr
          {...press}
          className={cn(
            "h-10 border-b border-border-row last:border-b-0 [&:has(+[data-reason-row])]:border-b-0",
            rowTarget !== undefined && "cursor-pointer",
            // Rows without a header row carry two lines and need the air around them.
            (rowToneField !== undefined || badges.length > 0 || !showHeader) && "sm:[&>td]:py-3",
            rowToneMarker === "bar" && rowToneClass(tone),
            // Keeps the text off the tone stripe.
            rowToneMarker === "bar" && rowToneClass(tone) !== "" && "[&>td:first-child]:pl-3",
          )}
        >
          {cells.map((column, columnIndex) => renderCell(column, columnIndex))}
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
  columns,
  draw,
  dot,
  translate,
  toneClass,
  press,
  rowTarget,
  rowLink,
  rowActions,
}: {
  readonly row: Row;
  readonly columns: readonly DashboardListColumn[];
  readonly draw: DrawCell;
  readonly dot: ReactNode;
  readonly translate: (key: string) => string;
  readonly toneClass: string | undefined;
  readonly press: { readonly onClick?: (event: MouseEvent<HTMLElement>) => void };
  readonly rowTarget: CellLink | undefined;
  readonly rowLink: Parameters<typeof DashboardListTable>[0]["rowLink"];
  readonly rowActions: readonly DataTableRowAction[] | undefined;
}): ReactNode {
  const [title, ...rest] = columns;
  if (title === undefined) return null;
  const aside = rest.find(
    (column) => (column.display === "due" || column.date === true) && hasContent(column, row),
  );
  const phone = rest.find((column) => column.phone === true && hasContent(column, row));
  const number = phone === undefined ? undefined : String(row[phone.field]);
  const href = number === undefined ? undefined : telHref(number);
  const lines = rest.filter(
    (column) =>
      column !== aside &&
      column !== phone &&
      (column.hint !== undefined || hasContent(column, row)),
  );
  // The hint's second line (the contact) moves down to the number.
  let titleColumn = title;
  let contact: string | undefined;
  if (title.hint !== undefined) {
    const { detailField, ...hint } = title.hint;
    const raw = detailField === undefined ? undefined : row[detailField];
    titleColumn = { ...title, hint };
    contact = typeof raw === "string" && raw !== "" ? raw : undefined;
  }
  const contactLine = [contact, number].filter((part) => part !== undefined).join(", ");
  return (
    <li
      {...press}
      className={cn(
        "relative flex items-center gap-3 border-b border-border-row py-3 last:border-b-0 [&:has(+[data-reason-row])]:border-b-0",
        rowTarget !== undefined && "cursor-pointer",
        toneClass,
      )}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          {title.hint === undefined && dot}
          <span className="min-w-0 font-semibold">{draw(titleColumn, true)}</span>
          {aside !== undefined && (
            <span className="text-muted-foreground">
              <span className="sr-only">{aside.label}: </span>
              {draw(aside)}
            </span>
          )}
        </div>
        {lines.map((column) => (
          <div key={column.field}>
            <span className="sr-only">{column.label}: </span>
            {draw(column)}
          </div>
        ))}
        {contactLine !== "" && <div className="text-muted-foreground">{contactLine}</div>}
        {rowActions !== undefined && (
          <div className="[&_button:first-child]:px-0">
            {/* Without their `display` the first action reads as a text link, the rest sit in its menu.
                "text" is a state, not an action: without it the label would become a button. */}
            <RowActionsCell
              row={listRowOf(row)}
              actions={rowActions.map((action) => {
                if (action.display === "text") return action;
                const { display: _display, ...rest } = action;
                return rest;
              })}
              small
            />
          </div>
        )}
      </div>
      {phone !== undefined && number !== undefined && href !== undefined && (
        <CallButton label={phone.label} number={number} href={href} />
      )}
      {rowLink !== undefined && (
        <span className="sr-only">
          <RowLinkIcon
            link={rowTarget}
            icon={rowLink.icon}
            label={translate("kumiko.dashboard.list.open-row")}
          />
        </span>
      )}
    </li>
  );
}
