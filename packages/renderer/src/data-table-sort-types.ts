// Sort wire format. `null` distinguishes “the user has not sorted yet” from
// “sort by X”; this is required for the 3-state toggle
// (asc → desc → null → asc …). The renderer reads the current sort and calls
// onSortChange when the user clicks a sortable header.
export type DataTableSortDir = "asc" | "desc";
export type DataTableSort = {
  readonly field: string;
  readonly dir: DataTableSortDir;
};

// Rendering mode for the row-action column (see DataTableProps.rowActionMode).
export type DataTableRowActionMode = "adaptive" | "inline" | "menu";
