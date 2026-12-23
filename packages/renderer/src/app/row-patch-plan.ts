import { payloadHasSearchTerm } from "../hooks/live-query-entities.ts";
import { MAX_PATCHED_ROWS, versionOf } from "../hooks/row-comparison.ts";
import {
  LIVE_RESYNC_EVENT_TYPE,
  type LiveEvent,
  SEARCH_INDEXED_EVENT_TYPE,
} from "../sse/live-events.tsx";
import type { JudgedEvents } from "./list-reference-links.ts";
import { toKebab } from "./qn.ts";
import type { Row } from "./row-replacements.ts";

export type PatchPlan =
  | { readonly kind: "reload" }
  | { readonly kind: "compare" }
  | {
      readonly kind: "patch";
      readonly loadedChangedIds: readonly string[];
      readonly unloadedChangedIds: readonly string[];
    };

export type RowsToPatch = Extract<PatchPlan, { readonly kind: "patch" }>;

export const COMPARE_PLAN: PatchPlan = { kind: "compare" };

export const ownEntityNamesOf = (entityName: string | undefined): ReadonlySet<string> =>
  new Set(entityName === undefined ? [] : [entityName, toKebab(entityName)]);

// A bundled frame (bulk change) names its rows in `ids`; a single change names one in `id`.
export function changedIdsOf(
  event: LiveEvent,
  ownEntityNames: ReadonlySet<string>,
): readonly string[] | undefined {
  const { id, ids, eventType, aggregateType } = event.data;
  if (eventType === LIVE_RESYNC_EVENT_TYPE || eventType === SEARCH_INDEXED_EVENT_TYPE) {
    return undefined;
  }
  if (!ownEntityNames.has(aggregateType)) return undefined;
  if (id !== undefined) return [id];
  return ids;
}

export function planPatch(args: {
  readonly events: readonly LiveEvent[];
  readonly loadedRows: readonly Row[];
  readonly ownEntityNames: ReadonlySet<string>;
  /** Ids already counted as waiting: judged again with every batch. */
  readonly standingIds?: ReadonlySet<string> | undefined;
}): PatchPlan {
  const { events, loadedRows, ownEntityNames, standingIds } = args;
  // skip: nothing shown can jump, the first entries may simply appear
  if (loadedRows.length === 0) return { kind: "reload" };
  const changedIds = new Set<string>(standingIds);
  for (const event of events) {
    const ids = changedIdsOf(event, ownEntityNames);
    if (ids === undefined) return COMPARE_PLAN;
    for (const id of ids) changedIds.add(id);
  }
  const loadedById = new Map(loadedRows.map((row) => [row["id"], row]));
  const loadedChangedIds = [...changedIds].filter((id) => loadedById.has(id));
  if (loadedChangedIds.length > MAX_PATCHED_ROWS) return COMPARE_PLAN;
  const versionless = loadedChangedIds.some((id) => {
    const row = loadedById.get(id);
    return row === undefined || versionOf(row) === undefined;
  });
  if (versionless) return COMPARE_PLAN;
  return {
    kind: "patch",
    loadedChangedIds,
    unloadedChangedIds: [...changedIds].filter((id) => !loadedById.has(id)),
  };
}

export function planFor(
  list: {
    readonly entityName: string | undefined;
    readonly payload: Readonly<Record<string, unknown>>;
    readonly rows: readonly Row[];
  },
  judged: JudgedEvents,
  standingIds: ReadonlySet<string> | undefined,
): PatchPlan {
  // A projection list has no entity of its own and a search term is a rule an id filter cannot judge: both compare.
  if (list.entityName === undefined || payloadHasSearchTerm(list.payload)) return COMPARE_PLAN;
  const plan = planPatch({
    events: judged.rest,
    loadedRows: list.rows,
    ownEntityNames: ownEntityNamesOf(list.entityName),
    standingIds,
  });
  return withReferencingRows(plan, judged.referencingRowIds, list.rows);
}

/** Shown rows that refer to a changed linked record are re-asked like changed rows of the list itself. */
function withReferencingRows(
  plan: PatchPlan,
  referencingIds: readonly string[],
  rows: readonly Row[],
): PatchPlan {
  if (plan.kind !== "patch" || referencingIds.length === 0) return plan;
  const known = new Set(plan.loadedChangedIds);
  const added = referencingIds.filter((id) => !known.has(id));
  const loadedChangedIds = [...plan.loadedChangedIds, ...added];
  if (loadedChangedIds.length > MAX_PATCHED_ROWS) return COMPARE_PLAN;
  const referencing = new Set(referencingIds);
  const versionless = rows.some(
    (row) => referencing.has(String(row["id"])) && versionOf(row) === undefined,
  );
  return versionless ? COMPARE_PLAN : { ...plan, loadedChangedIds };
}
