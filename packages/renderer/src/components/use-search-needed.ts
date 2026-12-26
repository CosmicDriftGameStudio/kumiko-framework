import { useRef } from "react";
import { NAMED_FILTER_FACET_FIELD } from "../app/named-filter-facet.ts";
import { TRASH_FACET_FIELD } from "../app/trash-facet.ts";
import type { DataTableFacet } from "../data-table-facet-types.ts";

/** Rows that stand on a phone screen at once; a shorter list is read faster than searched. */
export const SEARCHLESS_ROW_LIMIT = 5;

/** Sticky once true, so the field never vanishes (and loses focus) while someone types or clears. */
export function useSearchNeeded(input: {
  readonly query: string;
  readonly narrowed: boolean;
  readonly rowCount: number;
  readonly total: number | undefined;
  readonly hasMore: boolean;
}): boolean {
  const needed = useRef(false);
  if (
    input.query !== "" ||
    input.narrowed ||
    input.hasMore ||
    Math.max(input.rowCount, input.total ?? 0) > SEARCHLESS_ROW_LIMIT
  ) {
    needed.current = true;
  }
  return needed.current;
}

/** Facets worth offering when every record is on screen: none on a short list, else those whose field
 *  varies. The trash facet stays, it is the only way to deleted rows, and so do named filters: they
 *  choose what the list shows at all. */
export function facetsThatNarrow(
  facets: readonly DataTableFacet[] | undefined,
  rows: readonly Readonly<Record<string, unknown>>[],
  shortList: boolean,
): readonly DataTableFacet[] | undefined {
  return facets?.filter(({ field }) => {
    if (field === TRASH_FACET_FIELD || field === NAMED_FILTER_FACET_FIELD) return true;
    if (shortList) return false;
    // A field the rows do not carry cannot be judged from them.
    if (rows.every((row) => row[field] === undefined)) return true;
    return differs(rows, field);
  });
}

export function differs(
  rows: readonly Readonly<Record<string, unknown>>[],
  field: string,
): boolean {
  return new Set(rows.map((row) => JSON.stringify(row[field]))).size > 1;
}
