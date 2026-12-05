import type { ListRowViewModel } from "../headless/index.ts";
import type { DataTableProps } from "../primitives.tsx";

export type RowExpansion = {
  readonly renderExpandedRow: NonNullable<DataTableProps["renderExpandedRow"]>;
  readonly onToggleRowExpanded: NonNullable<DataTableProps["onToggleRowExpanded"]>;
};

export function resolveRowActions({
  rowActions,
  onRowClick,
  rowActionMode,
  onCellChange,
}: Pick<DataTableProps, "rowActions" | "onRowClick" | "rowActionMode" | "onCellChange">) {
  // The row click already runs rowClick actions, so with a clickable row they
  // must not reappear in the kebab (a list whose only action is the rowClick
  // one gets no actions column at all). "menu" mode is the exception: every row
  // shows the kebab, and the opener is one of its entries.
  // `inMenu: false` is the explicit opt-out that holds in every mode, except with
  // editable cells: there the kebab is the only keyboard route to the rowClick action.
  const shownActions =
    onCellChange !== undefined
      ? rowActions
      : rowActions?.filter((action) => action.inMenu !== false);
  const menuActions =
    shownActions !== undefined && onRowClick !== undefined && rowActionMode !== "menu"
      ? shownActions.filter((action) => action.rowClick !== true || action.inMenu === true)
      : shownActions;
  // The table keeps every action in "inline" mode, and with editable cells the
  // first cell is not a keyboard link (FirstCellLink is off), so the kebab is
  // then the only keyboard route to the rowClick action.
  const tableActions =
    rowActionMode === "inline" || onCellChange !== undefined ? shownActions : menuActions;
  const rowClickAction = rowActions?.find((action) => action.rowClick === true);
  const rowClickIsHidden = (row: ListRowViewModel): boolean =>
    rowClickAction?.isVisible !== undefined && !rowClickAction.isVisible(row);
  const rowOpener = (row: ListRowViewModel): (() => void) | undefined =>
    onRowClick !== undefined && !rowClickIsHidden(row) ? () => onRowClick(row) : undefined;
  return { menuActions, tableActions, rowClickLabel: rowClickAction?.label, rowOpener };
}

export function resolveRowExpansion({
  renderExpandedRow,
  onToggleRowExpanded,
}: Pick<DataTableProps, "renderExpandedRow" | "onToggleRowExpanded">): RowExpansion | undefined {
  if (renderExpandedRow === undefined || onToggleRowExpanded === undefined) return undefined;
  return { renderExpandedRow, onToggleRowExpanded };
}

export function isEmptyTable({
  rows,
  serverGroups,
}: Pick<DataTableProps, "rows" | "serverGroups">) {
  return rows.length === 0 && (serverGroups?.groups.length ?? 0) === 0;
}
