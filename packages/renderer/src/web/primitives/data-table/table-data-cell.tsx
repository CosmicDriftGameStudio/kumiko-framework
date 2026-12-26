import type { ReactNode } from "react";
import { isEmptyCellValue, NUMERIC_COLUMN_TYPES } from "../../../headless/cell-text.ts";
import type { ListColumnViewModel, ListRowViewModel } from "../../../headless/index.ts";
import { Icon } from "../../icons.tsx";
import { cn } from "../../lib/cn.ts";
import { TableCell } from "../../ui/table.tsx";
import {
  cellLinkProp,
  cellTitle,
  DataTableCell,
  FIT_CONTENT_CELL_CLASS,
  FirstCellLink,
  TABULAR_COLUMN_TYPES,
} from "../data-table-cell.tsx";
import { CopyButton } from "../share-actions.tsx";
import { stickyActionsCellClass } from "./actions-column.tsx";
import { CellEditorSelect } from "./cell-editor-select.tsx";
import { columnCellPresentationProps } from "./data-cell-props.ts";
import { hintColumnWidthStyle } from "./hint-column-width.ts";
import { isRowActionColumn, isStickyRowActionColumn } from "./row-action-column.ts";
import type { DataTableModel } from "./use-data-table-state.ts";

// Cells stay on one line and end in "…" when the text does not fit (the full text is the
// cell's `title`); max-w-* bounds a column in the auto layout, where truncation needs a width.
// Hint cells wrap: their sentence and detail line are the row's content.
const ONE_LINE_COLUMN_TYPES: ReadonlySet<string> = new Set(["timestamp", "date"]);

// Projection lists synthesize every column as type "text"; their dates carry a format spec.
export function isDateColumn(col: ListColumnViewModel): boolean {
  if (ONE_LINE_COLUMN_TYPES.has(col.type)) return true;
  const renderer: unknown = col.renderer;
  return (
    typeof renderer === "object" &&
    renderer !== null &&
    "format" in renderer &&
    typeof renderer.format === "string" &&
    ONE_LINE_COLUMN_TYPES.has(renderer.format)
  );
}

function autoLayoutCellClassName(
  m: DataTableModel,
  col: ListColumnViewModel,
  colIndex: number,
): string {
  if (m.sizing !== undefined && isDateColumn(col)) return "whitespace-nowrap";
  if (col.multiline === true) return "min-w-64 max-w-md whitespace-pre-line break-words";
  // A one-line neighbour would hold its full width and leave the text a sliver.
  if (m.columns.some((other) => other.multiline === true) && !isDateColumn(col))
    return "max-w-xs whitespace-normal break-words";
  // max-w-xs would cap a hint column that states a wider width.
  if (col.hint !== undefined && col.width !== undefined) return "whitespace-normal break-words";
  if (col.hint !== undefined) return "max-w-xs whitespace-normal break-words";
  return colIndex === 0 ? "max-w-md truncate" : "max-w-xs truncate";
}

function fixedLayoutCellClassName(col: ListColumnViewModel): string {
  return col.hint !== undefined || col.multiline === true
    ? "overflow-hidden whitespace-normal break-words"
    : "overflow-hidden truncate";
}

function dataCellClassName(
  m: DataTableModel,
  row: ListRowViewModel,
  col: ListColumnViewModel,
  colIndex: number,
  pinClassName: string | undefined,
): string {
  return cn(
    col.fileDisplay === undefined
      ? m.sizing?.fixed === true
        ? fixedLayoutCellClassName(col)
        : autoLayoutCellClassName(m, col, colIndex)
      : FIT_CONTENT_CELL_CLASS,
    "px-3 first:pl-6 last:pr-[34px]",
    cellTextClass(m, row, col, colIndex),
    col.ellipsis === true && "truncate",
    col.multiline === true && "whitespace-pre-line",
    (NUMERIC_COLUMN_TYPES.has(col.type) || col.display === "due") && "text-right",
    isRowActionColumn(col) && "sm:text-right",
    isStickyRowActionColumn(m.columns, col, m.hasTableActions) &&
      stickyActionsCellClass(m.fillsHeight),
    TABULAR_COLUMN_TYPES.has(col.type) && "tabular-nums",
    col.highlighted === true && "bg-accent/40",
    m.density.cell,
    m.density.cellHeight,
    pinClassName,
  );
}

function isStruckRow(m: DataTableModel, row: ListRowViewModel): boolean {
  return m.rowStruck?.(row) === true;
}

function isMutedRow(m: DataTableModel, row: ListRowViewModel): boolean {
  return m.rowMuted?.(row) === true;
}

// Rows and sub-rows share their columns, the weight of the name tells them apart.
function arrangedNameClass(m: DataTableModel): string | undefined {
  if (m.arrange === undefined) return undefined;
  return m.arrange.parentId === null
    ? "text-foreground [&_button]:font-semibold"
    : "text-foreground [&_button]:font-normal";
}

function cellTextClass(
  m: DataTableModel,
  row: ListRowViewModel,
  col: ListColumnViewModel,
  colIndex: number,
): string {
  // An editable cell stays legible in a struck row: the select is the way to fix the row.
  if (
    isStruckRow(m, row) &&
    !isRowActionColumn(col) &&
    m.cellEditor?.(row, col.field) === undefined
  ) {
    // The decoration does not reach into the opener button, an inline-block.
    return "text-muted-foreground line-through [&_button]:line-through";
  }
  if (col.concealed === true || col.tone === "muted") return "text-muted-foreground";
  if (col.emphasis === true) return "font-semibold text-foreground";
  if (isMutedRow(m, row)) return "text-muted-foreground";
  if (colIndex === 0 && !m.hasEmphasisColumn) {
    return arrangedNameClass(m) ?? "font-medium text-foreground";
  }
  return "text-foreground";
}

function ConcealedCell({
  concealed,
  children,
}: {
  readonly concealed: boolean;
  readonly children: ReactNode;
}): ReactNode {
  if (!concealed) return children;
  return (
    <span data-concealed="" className="inline-flex items-center gap-1.5">
      <Icon name="lock" className="size-3.5 shrink-0" />
      {children}
    </span>
  );
}

function copyableText(value: unknown): string | undefined {
  if (typeof value === "string") return value === "" ? undefined : value;
  return typeof value === "number" ? String(value) : undefined;
}

function CellCopyButton({
  row,
  field,
  translate,
}: {
  readonly row: ListRowViewModel;
  readonly field: string;
  readonly translate: DataTableModel["tableTranslate"];
}): ReactNode {
  const text = copyableText(row.values[field]);
  if (text === undefined) return null;
  return (
    <CopyButton
      text={text}
      label={translate?.("kumiko.copy.copy") ?? "Copy"}
      copiedLabel={translate?.("kumiko.copy.copied") ?? "Copied"}
      variant="secondary"
      className="ml-2 min-h-0 px-2 py-0.5 text-xs"
      testId={`cell-copy-${row.id}-${field}`}
    />
  );
}

export function RowNote({ note }: { readonly note: string }): ReactNode {
  return (
    <span className="rounded-full border bg-card px-2 py-0.5 text-xs font-medium">{note}</span>
  );
}

function TrailingRowNote({
  note,
  colIndex,
}: {
  readonly note: string | undefined;
  readonly colIndex: number;
}): ReactNode {
  if (note === undefined || colIndex !== 0) return null;
  return (
    <span className="ml-2">
      <RowNote note={note} />
    </span>
  );
}

// Two-line rows without a header read as a menu; a chevron says they open.
export function readsAsMenu(m: DataTableModel): boolean {
  return m.showHeader === false && m.columns.length === 1 && m.columns[0]?.hint !== undefined;
}

export function renderDataCell(
  m: DataTableModel,
  row: ListRowViewModel,
  col: ListColumnViewModel,
  colIndex: number,
  opensOnClick: boolean,
): ReactNode {
  const { onCellChange, onRowClick, tableTranslate, tableLocale } = m;
  const bodyPin = m.pins.bodyCell(col.field);
  const linksFirstCell = colIndex === 0 && opensOnClick && onCellChange === undefined;
  const wrapsCellInOpener = linksFirstCell && col.hint === undefined;
  const editor = m.cellEditor?.(row, col.field);
  const note = m.rowNote?.(row);
  const showsChevron = opensOnClick && readsAsMenu(m);
  return (
    <TableCell
      key={col.field}
      data-testid={`cell-${row.id}-${col.field}`}
      data-highlighted={col.highlighted === true ? "true" : undefined}
      className={cn(
        dataCellClassName(m, row, col, colIndex, bodyPin.className),
        note !== undefined && "grayscale",
        showsChevron && "relative pr-16!",
      )}
      style={{ ...bodyPin.style, ...hintColumnWidthStyle(col, m.sizing !== undefined) }}
      title={cellTitle(row.values[col.field])}
    >
      {editor !== undefined ? (
        <CellEditorSelect editor={editor} />
      ) : (
        <FirstCellLink
          enabled={wrapsCellInOpener}
          onOpen={() => onRowClick?.(row)}
          empty={col.hint === undefined && isEmptyCellValue(row.values[col.field])}
          emptyLabel={m.rowClickLabel}
          emptyPlaceholder={col.emptyPlaceholder}
        >
          <ConcealedCell concealed={col.concealed === true}>
            <DataTableCell
              value={row.values[col.field]}
              row={row.values}
              field={col.field}
              type={col.type}
              renderer={col.renderer}
              translate={tableTranslate}
              locale={tableLocale}
              {...columnCellPresentationProps(col)}
              {...(col.fileDisplay !== undefined && {
                fileDisplay: col.fileDisplay,
              })}
              {...(onCellChange !== undefined && {
                onChange: (value: unknown) => onCellChange(row.id, col.field, value),
              })}
              {...cellLinkProp(col, row, !linksFirstCell)}
              {...(linksFirstCell && !wrapsCellInOpener && { onOpenRow: () => onRowClick?.(row) })}
            />
          </ConcealedCell>
        </FirstCellLink>
      )}
      {showsChevron && (
        <Icon
          name="chevron-right"
          className="absolute top-1/2 right-6 size-4 -translate-y-1/2 text-muted-foreground"
        />
      )}
      <TrailingRowNote note={note} colIndex={colIndex} />
      {col.copyable === true && (
        <CellCopyButton row={row} field={col.field} translate={tableTranslate} />
      )}
    </TableCell>
  );
}
