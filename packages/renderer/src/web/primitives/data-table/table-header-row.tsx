import type { ReactNode } from "react";
import { NUMERIC_COLUMN_TYPES } from "../../../headless/cell-text.ts";
import type { ListColumnViewModel } from "../../../headless/index.ts";
import { cn } from "../../lib/cn.ts";
import { TableHead, TableHeader, TableRow } from "../../ui/table.tsx";
import { ActionsHeaderCell, stickyActionsCellClass } from "./actions-column.tsx";
import { ColumnResizeHandle } from "./column-resize-handle.tsx";
import { COLUMN_ROLE_ATTRIBUTE } from "./column-role.ts";
import { hintColumnWidthStyle } from "./hint-column-width.ts";
import { isRowActionColumn, isStickyRowActionColumn } from "./row-action-column.ts";
import { SortableHeader } from "./sortable-header.tsx";
import { EXPAND_TOGGLE_CELL_CLASS } from "./table-chrome.tsx";
import { EXPAND_COLUMN_KEY, SELECT_COLUMN_KEY } from "./use-column-pins.ts";
import type { DataTableModel } from "./use-data-table-state.ts";

// A column without a field definition (dashboard, preview list) has no fileDisplay, only the renderer.
function drawsImageOnly(col: ListColumnViewModel): boolean {
  const { renderer } = col;
  const rendererIsImage =
    typeof renderer === "object" &&
    renderer !== null &&
    "format" in renderer &&
    renderer.format === "image";
  return col.fileDisplay?.kind === "image" || rendererIsImage;
}

function renderColumnHeader(m: DataTableModel, col: ListColumnViewModel): ReactNode {
  const { sizing, sort, onSortChange } = m;
  const headerPin = m.pins.headerCell(col.field);
  return (
    <SortableHeader
      key={col.field}
      field={col.field}
      label={col.label}
      // Rows in a hand-made order: a click on the header would take the grips away.
      sortable={col.sortable === true && m.arrange === undefined}
      highlighted={col.highlighted === true}
      numeric={NUMERIC_COLUMN_TYPES.has(col.type) || col.display === "due"}
      actionColumn={isRowActionColumn(col)}
      labelHidden={drawsImageOnly(col)}
      fitContent={col.fileDisplay !== undefined}
      compact={m.compactHeader === true}
      className={cn(
        m.density.header,
        isStickyRowActionColumn(m.columns, col, m.hasTableActions) && stickyActionsCellClass(false),
        headerPin.className,
      )}
      style={{ ...headerPin.style, ...hintColumnWidthStyle(col, sizing !== undefined) }}
      columnField={headerPin.columnField}
      trailing={
        sizing && <ColumnResizeHandle field={col.field} label={col.label} sizing={sizing} />
      }
      {...(sort !== undefined && sort !== null && { sort })}
      {...(onSortChange !== undefined && { onSortChange })}
    />
  );
}

function renderExpandHeaderCell(m: DataTableModel): ReactNode {
  const expandHeaderPin = m.pins.headerCell(EXPAND_COLUMN_KEY);
  return (
    <TableHead
      data-testid="column-expand"
      {...{ [COLUMN_ROLE_ATTRIBUTE]: "expand" }}
      className={cn(
        EXPAND_TOGGLE_CELL_CLASS,
        m.arrange !== undefined && m.expansion !== undefined && "w-16",
        expandHeaderPin.className,
      )}
      style={expandHeaderPin.style}
    />
  );
}

export function renderTableHeader(m: DataTableModel): ReactNode {
  return (
    <TableHeader className={cn("bg-background", m.headerTone === "muted" && "bg-muted")}>
      <TableRow ref={m.headerRowRef} className="hover:bg-transparent">
        {m.selection.headerCell(m.pins.headerCell(SELECT_COLUMN_KEY))}
        {m.leadColumnWidth > 0 && renderExpandHeaderCell(m)}
        {m.columns.map((col) => renderColumnHeader(m, col))}
        {m.hasTableActions && (
          <ActionsHeaderCell
            label={m.tableTranslate?.("kumiko.list.actions") ?? "Actions"}
            style={m.pins.actionsHeaderStyle}
            absorbsLeftover={m.sizing?.fixed === true}
          />
        )}
      </TableRow>
    </TableHeader>
  );
}
