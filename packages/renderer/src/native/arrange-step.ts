import { type ArrangePosition, type ArrangeRow, arrangeTargetAt } from "../app/arrange-model.ts";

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

const JUST_BELOW_MIDDLE = 0.75;
const LAST_OF_ROW = 0.99;

/** One place up or down for people who cannot drag; undefined at the end of the way. */
export function arrangeStep(
  rows: readonly ArrangeRow[],
  movedId: string,
  direction: "up" | "down",
): ArrangePosition | undefined {
  const moved = rows.find((row) => row.id === movedId);
  if (moved === undefined) return undefined;
  const step = direction === "up" ? -1 : 1;
  if (moved.parentId === null) {
    const groups = rows.filter((row) => row.parentId === null);
    const neighbour = groups[groups.indexOf(moved) + step];
    if (neighbour === undefined) return undefined;
    const lastOfBlock =
      rows.filter((row) => row.id === neighbour.id || row.parentId === neighbour.id).at(-1) ??
      neighbour;
    const y = direction === "up" ? neighbour.top : lastOfBlock.top + LAST_OF_ROW;
    return arrangeTargetAt(rows, movedId, y);
  }
  const index = rows.indexOf(moved);
  const neighbour = rows[index + step];
  if (neighbour === undefined) return undefined;
  if (direction === "down") {
    const y = neighbour.parentId === null ? neighbour.top : neighbour.top + JUST_BELOW_MIDDLE;
    return arrangeTargetAt(rows, movedId, y);
  }
  if (neighbour.parentId !== null) return arrangeTargetAt(rows, movedId, neighbour.top);
  // Above the first sub-row stands its own parent, so the step leads to the end of the group before.
  const endOfGroupBefore = rows[index - 2];
  return endOfGroupBefore === undefined
    ? undefined
    : arrangeTargetAt(rows, movedId, endOfGroupBefore.top + JUST_BELOW_MIDDLE);
}
