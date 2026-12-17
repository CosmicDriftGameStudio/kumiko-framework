import { structurallyEqual } from "../headless/form/form-controller.ts";

type Row = Readonly<Record<string, unknown>>;

// The server caps `limit` at this; more affected rows are cheaper to reload as a whole.
export const MAX_PATCHED_ROWS = 200;

export type WaitingChanges = {
  readonly added: number;
  readonly removed: number;
  /** Entries behind the notice; 0 without one. */
  readonly count: number;
  /** New entries by id; fewer than `added` when only a count is known. */
  readonly addedIds: ReadonlySet<string>;
  /** Shown rows whose own change makes a reload drop them, not rows merely pushed to the next page. */
  readonly removedIds: ReadonlySet<string>;
};

export const NOTHING_WAITING: WaitingChanges = {
  added: 0,
  removed: 0,
  count: 0,
  addedIds: new Set(),
  removedIds: new Set(),
};

export function versionOf(row: Row): number | undefined {
  const { version } = row;
  return typeof version === "number" ? version : undefined;
}

export type RowComparison = {
  /** Fresh rows that replace the shown row with the same id. */
  readonly changedRows: readonly Row[];
  readonly addedIds: ReadonlySet<string>;
  readonly removedIds: ReadonlySet<string>;
};

// A linked record's new name changes a row's content, not its version: equal versions compare by content.
export function rowChanged(shown: Row, fresh: Row): boolean {
  const shownVersion = versionOf(shown);
  const freshVersion = versionOf(fresh);
  if (shownVersion !== undefined && freshVersion !== undefined && freshVersion !== shownVersion) {
    return freshVersion > shownVersion;
  }
  return !structurallyEqual(shown, fresh);
}

/** Null when a row has no string `id` or two rows share one: rows cannot be matched then. */
function uniqueStringIds(rows: readonly Row[]): readonly string[] | null {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const { id } = row;
    if (typeof id !== "string" || seen.has(id)) return null;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

function pushedOffIds(args: {
  readonly coveredIds: readonly string[];
  readonly freshIds: ReadonlySet<string>;
  readonly freshCount: number;
  readonly freshLimit: number | undefined;
  readonly addedCount: number;
}): ReadonlySet<string> {
  const { coveredIds, freshIds, freshCount, freshLimit, addedCount } = args;
  const pushedOff = new Set<string>();
  if (freshLimit === undefined || freshCount < freshLimit) return pushedOff;
  for (let index = coveredIds.length - 1; index >= 0 && pushedOff.size < addedCount; index--) {
    const id = coveredIds[index];
    if (id === undefined || freshIds.has(id)) break;
    pushedOff.add(id);
  }
  return pushedOff;
}

/**
 * Judges a fresh answer against the shown rows by id, never by position. Beyond MAX_PATCHED_ROWS
 * only the covered range counts. Shown rows missing from a full fresh answer, right at its end, are
 * as many as entries were added: they were pushed to the next page, not dropped.
 */
export function compareRows(args: {
  readonly shown: readonly Row[];
  readonly fresh: readonly Row[];
  /** The row limit the fresh answer was asked with. */
  readonly freshLimit: number | undefined;
}): RowComparison | null {
  const { shown, fresh, freshLimit } = args;
  const shownIds = uniqueStringIds(shown);
  const freshIds = uniqueStringIds(fresh);
  if (shownIds === null || freshIds === null) return null;
  const shownById = new Map(shown.map((row) => [row["id"], row]));
  const freshIdSet = new Set(freshIds);
  const changedRows = fresh.filter((row) => {
    const was = shownById.get(row["id"]);
    return was !== undefined && rowChanged(was, row);
  });
  const addedIds = new Set(freshIds.filter((id) => !shownById.has(id)));
  const coveredIds = shownIds.slice(0, MAX_PATCHED_ROWS);
  const pushedOff = pushedOffIds({
    coveredIds,
    freshIds: freshIdSet,
    freshCount: fresh.length,
    freshLimit,
    addedCount: addedIds.size,
  });
  const removedIds = new Set(coveredIds.filter((id) => !freshIdSet.has(id) && !pushedOff.has(id)));
  return { changedRows, addedIds, removedIds };
}
