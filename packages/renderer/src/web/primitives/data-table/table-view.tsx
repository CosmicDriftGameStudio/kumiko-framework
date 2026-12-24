import type { ReactNode } from "react";
import { cn } from "../../lib/cn.ts";
import { Table, TableBody, TableCell, TableFooter, TableRow } from "../../ui/table.tsx";
import { isInsideCardFrame } from "./card-frame.ts";
import { ColumnWidthGroup } from "./column-resize-handle.tsx";
import { renderEmptyBlock } from "./row-render-parts.tsx";
import { SubListColumnWidths } from "./sub-list-column-widths.tsx";
import { renderTableBody } from "./table-body.tsx";
import { FILL_TABLE_CLASS, FlushTable, MUTED_HEADER_CELLS_CLASS } from "./table-chrome.tsx";
import { renderTableHeader } from "./table-header-row.tsx";
import { FooterValueRow, SummaryFooterRow, TotalsFooterRow } from "./totals-footer.tsx";
import type { DataTableModel } from "./use-data-table-state.ts";

// The rows of a sub-list move between tables, so without a header of its own it follows the outer one.
const isAlignedSubList = (m: DataTableModel): boolean =>
  m.showHeader === false && m.arrange !== undefined;

function renderColumnWidths(m: DataTableModel): ReactNode {
  const { sizing } = m;
  if (isAlignedSubList(m)) {
    return <SubListColumnWidths columns={m.columns} leadWidth={m.leadColumnWidth} />;
  }
  if (sizing === undefined || !sizing.fixed) return null;
  return (
    <ColumnWidthGroup
      fields={m.columns.map((col) => col.field)}
      sizing={sizing}
      expandColumnWidth={m.leadColumnWidth}
      hasSelectColumn={m.selection.active}
      hasActionsColumn={m.hasTableActions}
    />
  );
}

function renderSummaryRow(m: DataTableModel): ReactNode {
  if (m.summaryRow === undefined) return null;
  return (
    <SummaryFooterRow
      summary={m.summaryRow}
      colSpan={m.fullColSpan}
      cellClassName={m.density.cell}
      columns={m.columns}
      cellPin={m.pins.bodyCell}
      leadingCells={{ select: m.selection.active, expand: m.leadColumnWidth > 0 }}
      actionsCell={m.hasTableActions ? { fillsHeight: m.fillsHeight } : undefined}
    />
  );
}

function renderTotalsRow(m: DataTableModel): ReactNode {
  const { totals } = m;
  if (totals === undefined) return null;
  return (
    <TotalsFooterRow
      totals={totals}
      columns={m.columns}
      cellPin={m.pins.bodyCell}
      leadingCells={{ select: m.selection.active, expand: m.leadColumnWidth > 0 }}
      actionsCell={m.hasTableActions ? { fillsHeight: m.fillsHeight } : undefined}
      cellClassName={m.density.cell}
    />
  );
}

function renderFooterRows(m: DataTableModel): ReactNode {
  if (m.footerRows === undefined || m.footerRows.length === 0) return null;
  return m.footerRows.map((row) => (
    <FooterValueRow
      key={row.key}
      row={row}
      columns={m.columns}
      cellPin={m.pins.bodyCell}
      leadingCells={{ select: m.selection.active, expand: m.leadColumnWidth > 0 }}
      actionsCell={m.hasTableActions ? { fillsHeight: m.fillsHeight } : undefined}
      cellClassName={m.density.cell}
    />
  ));
}

// All rows share one tfoot; a second tfoot is invalid HTML.
// Labelled footer rows carry figures that read like the body, so they keep the body font size.
function renderTableFooter(m: DataTableModel): ReactNode {
  const summary = renderSummaryRow(m);
  const totals = renderTotalsRow(m);
  const footerRows = renderFooterRows(m);
  if (summary === null && totals === null && footerRows === null) return null;
  return (
    <TableFooter className={cn("bg-muted", footerRows === null && "text-[12.5px]")}>
      {summary}
      {totals}
      {footerRows}
    </TableFooter>
  );
}

// A framed list that is empty keeps its header row; the empty state fills one spanning row below it.
function renderEmptyBody(m: DataTableModel): ReactNode {
  return (
    <TableBody>
      <TableRow className="hover:bg-transparent">
        <TableCell colSpan={m.fullColSpan} className="p-0">
          {renderEmptyBlock(m)}
        </TableCell>
      </TableRow>
    </TableBody>
  );
}

export function renderTableView(m: DataTableModel): ReactNode {
  const { fillsHeight, chromeless, sizing, testId } = m;
  const TableRoot = fillsHeight ? FlushTable : Table;
  return (
    // dashboard-01 pattern: `rounded-lg border` frame, the header row
    // carries the bg-muted gray. `bg-card` (instead of transparent) -> the list
    // sits on the same card surface as forms; on themes with a colored page
    // background (e.g. cream) lists would otherwise not match the cards.
    // `chromeless` drops that frame for a host with its own boundary already (a tab panel).
    // `scrollBody`: the scroll surface and its border live on the wrapper
    // in renderTableContent (table-content.tsx), so the table renders frameless and without the
    // vendored `overflow-x-auto` container — that container would become
    // the sticky header's scrollport and the header would never stick.
    <div
      className={cn(
        !fillsHeight && "overflow-hidden",
        !fillsHeight && chromeless !== true && !isInsideCardFrame(m) && "rounded-lg border bg-card",
      )}
    >
      <TableRoot
        data-testid={testId}
        className={cn(
          fillsHeight && FILL_TABLE_CLASS,
          m.headerTone === "muted" && MUTED_HEADER_CELLS_CLASS,
          // Together with the inset of the expansion area this is the outer table's edge.
          isAlignedSubList(m) && "[&>tbody>tr>td:last-child]:pr-[22px]",
        )}
        {...(sizing?.tableStyle !== undefined && { style: sizing.tableStyle })}
      >
        {renderColumnWidths(m)}
        {m.showHeader !== false && renderTableHeader(m)}
        {m.isEmpty ? renderEmptyBody(m) : renderTableBody(m)}
        {m.isEmpty ? null : renderTableFooter(m)}
      </TableRoot>
    </div>
  );
}
