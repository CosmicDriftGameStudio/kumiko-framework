import type { ReactNode } from "react";
import type { ListColumnViewModel, ListRowViewModel } from "../../../headless/index.ts";
import { TableCell, TableRow } from "../../ui/table.tsx";
import { cellTitle } from "../data-table-cell.tsx";
import { type DataTableBandItem, GroupBand } from "./group-band.tsx";
import { RowArrangeGrip } from "./row-arrange.tsx";
import { EXPANSION_CELL_CLASS, EXPANSION_CONTENT_CLASS, RowExpandToggle } from "./table-chrome.tsx";
import type { DataTableModel } from "./use-data-table-state.ts";

function rowTitle(
  row: ListRowViewModel,
  titleColumn: ListColumnViewModel | undefined,
): string | undefined {
  return titleColumn === undefined ? undefined : cellTitle(row.values[titleColumn.field]);
}

export function renderArrangeGrip(
  m: DataTableModel,
  row: ListRowViewModel,
  titleColumn: ListColumnViewModel | undefined = m.columns[0],
): ReactNode {
  const { expansion, expandedRowIds } = m;
  const folded = expansion !== undefined && expandedRowIds?.has(row.id) !== true;
  return (
    <RowArrangeGrip
      rowId={row.id}
      label={rowTitle(row, titleColumn) ?? row.id}
      {...(folded && { expand: () => expansion.onToggleRowExpanded(row.id) })}
    />
  );
}

// The expand toggle of a row, shared by table and card layout. Named after
// the first data column, the one a user recognizes the row by; a card is named after the column it shows as its title.
export function renderExpandToggle(
  m: DataTableModel,
  row: ListRowViewModel,
  titleColumn: ListColumnViewModel | undefined = m.columns[0],
): ReactNode {
  const { expansion, expandedRowIds, tableTranslate } = m;
  if (expansion === undefined) return null;
  const expanded = expandedRowIds?.has(row.id) === true;
  const title = rowTitle(row, titleColumn) ?? "";
  const labelKey = expanded ? "kumiko.list.row.collapse" : "kumiko.list.row.expand";
  return (
    <RowExpandToggle
      expanded={expanded}
      controlsId={m.expansionDomId(row)}
      label={
        tableTranslate?.(labelKey, { title }) ?? `${expanded ? "Collapse" : "Expand"} ${title}`
      }
      onToggle={() => expansion.onToggleRowExpanded(row.id)}
      testId={`${m.rowTestId(row)}-toggle`}
    />
  );
}

export function renderExpansion(
  m: DataTableModel,
  row: ListRowViewModel,
  as: "row" | "item",
  colSpan: number,
): ReactNode {
  const { expansion, expandedRowIds } = m;
  if (expansion === undefined || expandedRowIds?.has(row.id) !== true) return null;
  const content = expansion.renderExpandedRow(row);
  if (as === "item") {
    return (
      <li
        id={m.expansionDomId(row)}
        data-testid={`${m.rowTestId(row)}-expansion`}
        className="border-b border-border-row bg-muted px-4 pt-1 pb-3.5"
      >
        {content}
      </li>
    );
  }
  return (
    <TableRow
      id={m.expansionDomId(row)}
      data-testid={`${m.rowTestId(row)}-expansion`}
      className="hover:bg-transparent"
    >
      <TableCell colSpan={colSpan} className={EXPANSION_CELL_CLASS}>
        <div className={EXPANSION_CONTENT_CLASS}>{content}</div>
      </TableCell>
    </TableRow>
  );
}

export function renderBand(m: DataTableModel, item: DataTableBandItem): ReactNode {
  return <GroupBand item={item} columnOf={m.columnOf} />;
}

export function renderEmptyBlock(m: DataTableModel): ReactNode {
  const { testId, emptyState, tableTranslate } = m;
  return (
    <div
      data-testid={testId !== undefined ? `${testId}-empty` : "render-list-empty"}
      className="m-6 flex flex-col items-center justify-center gap-3 rounded-[9px] border border-dashed border-border-strong px-6 py-10 text-[13px] text-muted-foreground [&>:first-child]:font-semibold [&>:first-child]:text-foreground"
    >
      {emptyState ?? (
        <span className="text-sm font-semibold text-foreground">
          {tableTranslate?.("kumiko.list.no-entries") ?? "No entries."}
        </span>
      )}
    </div>
  );
}
