import { rowChanged, versionOf } from "../hooks/row-comparison.ts";

export type Row = Readonly<Record<string, unknown>>;

export const NO_REPLACEMENTS: ReadonlyMap<unknown, Row> = new Map();

// Keyed by the requested columns: a row fetched with other `fields` must not stand in for this list's rows.
export type ReplacementState = {
  readonly fieldsKey: string;
  /** The answer the replacements were compared against: versionless ones are valid for it only. */
  readonly answerToken: unknown;
  readonly byId: ReadonlyMap<unknown, Row>;
};

/**
 * Replacement rows win over the loaded ones while their version is newer. Without a version, or with
 * the same one (a linked record's new name), a replacement counts only for the answer it was made for.
 */
export function applyReplacements(
  rows: readonly Row[],
  replacements: ReadonlyMap<unknown, Row>,
  trustUnversioned = false,
): readonly Row[] {
  if (replacements.size === 0) return rows;
  let replaced = false;
  const next = rows.map((row) => {
    const replacement = replacements.get(row["id"]);
    if (replacement === undefined || !replacementWins(row, replacement, trustUnversioned)) {
      return row;
    }
    replaced = true;
    return replacement;
  });
  return replaced ? next : rows;
}

function replacementWins(row: Row, replacement: Row, trustUnversioned: boolean): boolean {
  const loadedVersion = versionOf(row);
  const version = versionOf(replacement);
  const ordered =
    loadedVersion !== undefined && version !== undefined && version !== loadedVersion;
  // An identical row is not replaced: a new object would reload what hangs on the rows.
  return (ordered || trustUnversioned) && rowChanged(row, replacement);
}

export function pruneReplacements(
  byId: ReadonlyMap<unknown, Row>,
  rows: readonly Row[],
  keepUnversioned: boolean,
): ReadonlyMap<unknown, Row> {
  const loadedVersions = new Map(rows.map((row) => [row["id"], versionOf(row)]));
  const kept = [...byId].filter(([id, replacement]) => {
    const loadedVersion = loadedVersions.get(id);
    const version = versionOf(replacement);
    const versioned = loadedVersion !== undefined && version !== undefined;
    return versioned && version !== loadedVersion ? version > loadedVersion : keepUnversioned;
  });
  return kept.length === byId.size ? byId : new Map(kept);
}

// Replacements of an earlier answer survive only where their version still beats the loaded row.
export function carriedReplacements(
  prev: ReplacementState,
  current: {
    readonly fieldsKey: string;
    readonly answerToken: unknown;
    readonly rows: readonly Row[];
  },
): ReadonlyMap<unknown, Row> {
  if (prev.fieldsKey !== current.fieldsKey) return NO_REPLACEMENTS;
  return prev.answerToken === current.answerToken
    ? prev.byId
    : pruneReplacements(prev.byId, current.rows, false);
}

export function mergeReplacements(
  known: ReadonlyMap<unknown, Row>,
  fresh: readonly Row[],
): ReadonlyMap<unknown, Row> {
  const merged = new Map(known);
  for (const row of fresh) {
    const previous = merged.get(row["id"]);
    const previousVersion = previous === undefined ? undefined : versionOf(previous);
    const version = versionOf(row);
    if (previousVersion === undefined || (version !== undefined && version >= previousVersion)) {
      merged.set(row["id"], row);
    }
  }
  return merged;
}
