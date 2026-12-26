import { type ListColumnSpec, normalizeListColumn } from "@cosmicdrift/kumiko-framework/ui-types";
import { differs } from "./use-search-needed.ts";

/** Whether every record of the list is on screen, and which columns still tell the rows apart then. */
export function wholeListView<TColumn extends { readonly field: string }>(input: {
  readonly rows: readonly Readonly<Record<string, unknown>>[];
  readonly hasMore: boolean | undefined;
  readonly narrowed: boolean | undefined;
  readonly total: number;
  readonly grouped: boolean;
  readonly filterValues: Readonly<Record<string, readonly unknown[]>> | undefined;
  readonly screenColumns: readonly ListColumnSpec[];
  readonly columns: readonly TColumn[];
}): { readonly wholeListShown: boolean; readonly columnsShown: readonly TColumn[] } {
  const { rows } = input;
  // Rows that have not arrived yet say nothing, so the controls wait for at least one.
  const wholeListShown =
    rows.length > 0 &&
    input.hasMore !== true &&
    input.narrowed !== true &&
    input.total <= rows.length &&
    !input.grouped &&
    !Object.values(input.filterValues ?? {}).some((values) => values.length > 0);
  if (!wholeListShown) return { wholeListShown, columnsShown: input.columns };
  const sameEverywhere = new Set(
    input.screenColumns
      .map((column) => normalizeListColumn(column))
      .filter((column) => column.onlyWhenDiffering === true && !differs(rows, column.field))
      .map((column) => column.field),
  );
  return {
    wholeListShown,
    columnsShown: input.columns.filter((column) => !sameEverywhere.has(column.field)),
  };
}
