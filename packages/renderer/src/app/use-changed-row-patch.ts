import { useEffect, useMemo, useRef, useState } from "react";
import { useDispatcher } from "../context/dispatcher-context.tsx";
import { subscribeToEntities, useLiveEntitiesForQuery } from "../hooks/live-query-entities.ts";
import { createLiveRefetchScheduler } from "../hooks/live-refetch-scheduler.ts";
import { useRefetchEvents } from "../hooks/use-refetch-events.ts";
import { LIVE_RESYNC_EVENT_TYPE, type LiveEvent } from "../sse/live-events.tsx";
import { toKebab } from "./qn.ts";
import type { PagedRows } from "./screen-shared.tsx";

type Row = Readonly<Record<string, unknown>>;
type Payload = Readonly<Record<string, unknown>>;

// The server caps `limit` at this; more affected rows are cheaper to reload as a whole.
export const MAX_PATCHED_ROWS = 200;

const NO_REPLACEMENTS: ReadonlyMap<unknown, Row> = new Map();

const PAGING_KEYS: ReadonlySet<string> = new Set([
  "cursor",
  "offset",
  "totalCount",
  "sort",
  "sortDirection",
]);

function versionOf(row: Row): number | undefined {
  const { version } = row;
  return typeof version === "number" ? version : undefined;
}

export function rowPatchPayload(payload: Payload, ids: readonly string[]): Payload {
  const kept = Object.fromEntries(Object.entries(payload).filter(([key]) => !PAGING_KEYS.has(key)));
  const filters = Array.isArray(payload["filters"]) ? payload["filters"] : [];
  return {
    ...kept,
    filters: [...filters, { field: "id", op: "in", value: ids }],
    limit: ids.length,
  };
}

// An infinite list probes everything it has loaded (plus one row when nothing is left to load, to
// see an entry behind the last one). Beyond MAX_PATCHED_ROWS loaded rows the probe stops at the
// server cap, so an entry behind that range goes unnoticed until the next full reload.
export function idsProbePayload(
  payload: Payload,
  loadedRowCount?: number,
  allLoaded = false,
): Payload {
  const limit =
    loadedRowCount === undefined
      ? undefined
      : Math.min(loadedRowCount + (allLoaded ? 1 : 0), MAX_PATCHED_ROWS);
  return { ...payload, fields: ["id"], ...(limit !== undefined && { limit }) };
}

function sortValueChanged(shown: Row | undefined, fresh: Row, sortField: string): boolean {
  return (
    shown !== undefined && JSON.stringify(shown[sortField]) !== JSON.stringify(fresh[sortField])
  );
}

/** Replacement rows win over the loaded ones only while their version is newer. */
export function applyReplacements(
  rows: readonly Row[],
  replacements: ReadonlyMap<unknown, Row>,
): readonly Row[] {
  if (replacements.size === 0) return rows;
  let replaced = false;
  const next = rows.map((row) => {
    const replacement = replacements.get(row["id"]);
    const loadedVersion = versionOf(row);
    const replacementVersion = replacement === undefined ? undefined : versionOf(replacement);
    if (
      replacement === undefined ||
      loadedVersion === undefined ||
      replacementVersion === undefined ||
      replacementVersion <= loadedVersion
    ) {
      return row;
    }
    replaced = true;
    return replacement;
  });
  return replaced ? next : rows;
}

export type PatchPlan =
  | { readonly kind: "reload" }
  | {
      readonly kind: "patch";
      readonly loadedChangedIds: readonly string[];
      readonly hasUnloadedChange: boolean;
    };

export function planPatch(args: {
  readonly events: readonly LiveEvent[];
  readonly loadedRows: readonly Row[];
  readonly ownEntityNames: ReadonlySet<string>;
}): PatchPlan {
  const { events, loadedRows, ownEntityNames } = args;
  if (loadedRows.length === 0) return { kind: "reload" };
  const changedIds = new Set<string>();
  for (const { data } of events) {
    if (
      data.id === undefined ||
      data.eventType === LIVE_RESYNC_EVENT_TYPE ||
      !ownEntityNames.has(data.aggregateType)
    ) {
      return { kind: "reload" };
    }
    changedIds.add(data.id);
  }
  const loadedById = new Map(loadedRows.map((row) => [row["id"], row]));
  const loadedChangedIds = [...changedIds].filter((id) => loadedById.has(id));
  if (loadedChangedIds.length > MAX_PATCHED_ROWS) return { kind: "reload" };
  const versionless = loadedChangedIds.some((id) => {
    const row = loadedById.get(id);
    return row === undefined || versionOf(row) === undefined;
  });
  if (versionless) return { kind: "reload" };
  return {
    kind: "patch",
    loadedChangedIds,
    hasUnloadedChange: loadedChangedIds.length < changedIds.size,
  };
}

type ReplacementState = { readonly resetKey: string; readonly byId: ReadonlyMap<unknown, Row> };
type NewDataState = {
  readonly resetKey: string;
  readonly answerToken: unknown;
};

export type ChangedRowPatch = {
  readonly rows: readonly Row[];
  readonly hasNewData: boolean;
  readonly showNewData: () => Promise<void>;
  /** Total of the newest probe answer, until the next complete answer or payload change. */
  readonly total: number | undefined;
};

type TotalState = {
  readonly resetKey: string;
  readonly answerToken: unknown;
  readonly total: number;
};

/**
 * Live signals of an entity list: swaps the visible rows that changed and leaves everything else
 * standing. A cheap ids probe of the shown range runs when an unloaded entry changed or a sort
 * value of a shown row changed; only an id that is not loaded raises `hasNewData`, a mere
 * reordering of the same rows does not. `answerToken` changes with every complete answer of the
 * list and clears the notice; `reloadFirstPage` serves the automatic fallbacks, `reload` the click.
 */
export function useChangedRowPatch({
  queryType,
  payload,
  resetKey,
  rows,
  answerToken,
  entityName,
  enabled,
  infinite,
  allLoaded,
  reloadFirstPage,
  reload,
}: {
  readonly queryType: string;
  readonly payload: Payload;
  readonly resetKey: string;
  readonly rows: readonly Row[];
  readonly answerToken: unknown;
  readonly entityName: string | undefined;
  readonly enabled: boolean;
  readonly infinite: boolean;
  readonly allLoaded: boolean;
  readonly reloadFirstPage: () => Promise<void>;
  readonly reload: () => Promise<void>;
}): ChangedRowPatch {
  const dispatcher = useDispatcher();
  const subscribeLive = useRefetchEvents();
  const liveEntities = useLiveEntitiesForQuery(queryType);
  const [replacementState, setReplacementState] = useState<ReplacementState>({
    resetKey,
    byId: NO_REPLACEMENTS,
  });
  const [newData, setNewData] = useState<NewDataState | null>(null);
  const [totalState, setTotalState] = useState<TotalState | null>(null);

  const replacements =
    replacementState.resetKey === resetKey ? replacementState.byId : NO_REPLACEMENTS;
  const patchedRows = useMemo(() => applyReplacements(rows, replacements), [rows, replacements]);

  const latest = {
    shownRows: patchedRows,
    infinite,
    allLoaded,
    reloadFirstPage,
    dispatcher,
    queryType,
    payload,
    resetKey,
    rows,
    answerToken,
    entityName,
    reload,
  };
  const latestRef = useRef(latest);
  latestRef.current = latest;
  const pendingEvents = useRef<LiveEvent[]>([]);

  const hasNewData =
    newData !== null && newData.resetKey === resetKey && newData.answerToken === answerToken;
  const hasNewDataRef = useRef(hasNewData);
  hasNewDataRef.current = hasNewData;

  useEffect(() => {
    // skip: no patching, the list reloads itself
    if (!enabled || liveEntities.length === 0) return;
    let disposed = false;

    const run = async (): Promise<void> => {
      const events = pendingEvents.current.splice(0);
      const ctx = latestRef.current;
      if (events.length === 0 || ctx.entityName === undefined) return;
      const stale = (): boolean => disposed || latestRef.current.resetKey !== ctx.resetKey;
      const plan = planPatch({
        events,
        loadedRows: ctx.rows,
        ownEntityNames: new Set([ctx.entityName, toKebab(ctx.entityName)]),
      });
      if (plan.kind === "reload") {
        await ctx.reloadFirstPage();
        return;
      }
      const raiseNotice = (): void =>
        setNewData({ resetKey: ctx.resetKey, answerToken: ctx.answerToken });

      let lostRows = false;
      let sortChanged = false;
      if (plan.loadedChangedIds.length > 0) {
        const answer = await ctx.dispatcher.query<PagedRows>(
          ctx.queryType,
          rowPatchPayload(ctx.payload, plan.loadedChangedIds),
        );
        if (stale()) return;
        const requestedIds: ReadonlySet<unknown> = new Set(plan.loadedChangedIds);
        // A hand-written list handler may ignore the id filter and answer with other rows.
        if (!answer.isSuccess || answer.data.rows.some((row) => !requestedIds.has(row["id"]))) {
          await ctx.reloadFirstPage();
          return;
        }
        const returned = new Map(answer.data.rows.map((row) => [row["id"], row]));
        lostRows = plan.loadedChangedIds.some((id) => !returned.has(id));
        const sortField = ctx.payload["sort"];
        if (typeof sortField === "string") {
          const shownById = new Map(ctx.shownRows.map((row) => [row["id"], row]));
          sortChanged = answer.data.rows.some((row) =>
            sortValueChanged(shownById.get(row["id"]), row, sortField),
          );
        }
        setReplacementState((prev) => {
          const byId = new Map(prev.resetKey === ctx.resetKey ? prev.byId : NO_REPLACEMENTS);
          for (const [id, row] of returned) {
            const known = byId.get(id);
            const knownVersion = known === undefined ? undefined : versionOf(known);
            const version = versionOf(row);
            if (knownVersion === undefined || (version !== undefined && version > knownVersion)) {
              byId.set(id, row);
            }
          }
          return { resetKey: ctx.resetKey, byId };
        });
      }
      if (lostRows) {
        raiseNotice();
        return;
      }
      if (!(plan.hasUnloadedChange || sortChanged) || hasNewDataRef.current) return;

      const probe = await ctx.dispatcher.query<PagedRows>(
        ctx.queryType,
        ctx.infinite
          ? idsProbePayload(ctx.payload, ctx.rows.length, ctx.allLoaded)
          : idsProbePayload(ctx.payload),
      );
      if (stale()) return;
      if (!probe.isSuccess) {
        await ctx.reloadFirstPage();
        return;
      }
      const loadedIds = new Set(latestRef.current.rows.map((row) => row["id"]));
      if (probe.data.rows.some((row) => !loadedIds.has(row["id"]))) {
        // The old total stays with the old rows, otherwise "1–13 of 13" stands under 12 rows.
        raiseNotice();
        return;
      }
      const { total } = probe.data;
      if (!ctx.infinite && typeof total === "number") {
        setTotalState({ resetKey: ctx.resetKey, answerToken: ctx.answerToken, total });
      }
    };

    const scheduler = createLiveRefetchScheduler(run);
    const unsubscribe = subscribeToEntities(subscribeLive, liveEntities, (event) => {
      pendingEvents.current.push(event);
      scheduler.trigger();
    });
    return () => {
      disposed = true;
      unsubscribe();
      scheduler.dispose();
      pendingEvents.current = [];
    };
  }, [enabled, liveEntities, subscribeLive]);

  const total =
    totalState !== null &&
    totalState.resetKey === resetKey &&
    totalState.answerToken === answerToken
      ? totalState.total
      : undefined;

  return { rows: patchedRows, hasNewData, showNewData: reload, total };
}
