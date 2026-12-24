export type ArrangePosition = {
  /** Null: the record stands at the top level. */
  readonly parentId: string | null;
  /** The sibling it stands right before; null: at the end. */
  readonly beforeId: string | null;
};

/** A row that is on screen, with its place on the vertical axis the pointer moves along. */
export type ArrangeRow = {
  readonly id: string;
  readonly parentId: string | null;
  readonly top: number;
  readonly height: number;
};

function byTop(rows: readonly ArrangeRow[]): readonly ArrangeRow[] {
  return [...rows].sort((a, b) => a.top - b.top);
}

function middleOf(row: ArrangeRow): number {
  return row.top + row.height / 2;
}

function siblingsOf(rows: readonly ArrangeRow[], parentId: string | null): readonly ArrangeRow[] {
  return rows.filter((row) => row.parentId === parentId);
}

function groupTargetAt(
  rows: readonly ArrangeRow[],
  movedId: string,
  y: number,
): ArrangePosition | undefined {
  const groups = siblingsOf(rows, null).filter((row) => row.id !== movedId);
  // An open group reaches to the bottom of its last sub-row, its middle is the middle of the whole block.
  const before = groups.find((group) => {
    const bottom = Math.max(
      ...[group, ...siblingsOf(rows, group.id)].map((row) => row.top + row.height),
    );
    return y < (group.top + bottom) / 2;
  });
  return { parentId: null, beforeId: before?.id ?? null };
}

function memberTargetAt(
  rows: readonly ArrangeRow[],
  movedId: string,
  y: number,
): ArrangePosition | undefined {
  const others = rows.filter((row) => row.id !== movedId);
  const over = others.filter((row) => row.top <= y).at(-1) ?? others[0];
  if (over === undefined) return undefined;
  if (over.parentId === null) {
    return { parentId: over.id, beforeId: siblingsOf(others, over.id)[0]?.id ?? null };
  }
  const siblings = siblingsOf(others, over.parentId);
  const next = siblings.find((row) => y < middleOf(row));
  return { parentId: over.parentId, beforeId: next?.id ?? null };
}

/** Where a row lands when it is dropped at `y`. A top-level row only changes its order, a sub-row
 *  joins the group it is dropped on: before that group's first visible sub-row, at the end of a folded one. */
export function arrangeTargetAt(
  rows: readonly ArrangeRow[],
  movedId: string,
  y: number,
): ArrangePosition | undefined {
  const ordered = byTop(rows);
  const moved = ordered.find((row) => row.id === movedId);
  if (moved === undefined) return undefined;
  return moved.parentId === null
    ? groupTargetAt(ordered, movedId, y)
    : memberTargetAt(ordered, movedId, y);
}

export function arrangePositionOf(
  rows: readonly ArrangeRow[],
  id: string,
): ArrangePosition | undefined {
  const ordered = byTop(rows);
  const row = ordered.find((candidate) => candidate.id === id);
  if (row === undefined) return undefined;
  const siblings = siblingsOf(ordered, row.parentId);
  return { parentId: row.parentId, beforeId: siblings[siblings.indexOf(row) + 1]?.id ?? null };
}

export function isSameArrangePosition(a: ArrangePosition, b: ArrangePosition): boolean {
  return a.parentId === b.parentId && a.beforeId === b.beforeId;
}

const JUST_BELOW_MIDDLE = 0.75;
const LAST_OF_ROW = 0.99;

/** One place up or down for people who cannot drag; undefined at the end of the way.
 *  Counted in rows of height one, whatever their height on screen. */
export function arrangeStep(
  shown: readonly ArrangeRow[],
  movedId: string,
  direction: "up" | "down",
): ArrangePosition | undefined {
  const rows = byTop(shown).map((row, index) => ({ ...row, top: index, height: 1 }));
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
