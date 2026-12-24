import type { ArrangeRow } from "../app/arrange-model.ts";

export type ArrangeListRow = { readonly id: string; readonly title: string };

/** The rows of all lists on the page by the id of the row they belong to; null: the outer list. */
export type ArrangeLists = ReadonlyMap<string | null, readonly ArrangeListRow[]>;

/** The order of the data as rows of height one, so a position does not depend on what is scrolled into view. */
export function arrangeRowsOf(lists: ArrangeLists): readonly ArrangeRow[] {
  const placed = (rows: readonly ArrangeListRow[] | undefined, parentId: string | null) =>
    (rows ?? []).map(({ id }) => ({ id, parentId }));
  const outer = lists.get(null);
  const ordered =
    outer === undefined
      ? [...lists].flatMap(([parentId, rows]) => placed(rows, parentId))
      : placed(outer, null).flatMap((row) => [row, ...placed(lists.get(row.id), row.id)]);
  return ordered.map((row, index) => ({ ...row, top: index, height: 1 }));
}
