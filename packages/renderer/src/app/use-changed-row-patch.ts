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
      readonly unloadedChangedIds: readonly string[];
    };

export function planPatch(args: {
  readonly events: readonly LiveEvent[];
  readonly loadedRows: readonly Row[];
  readonly ownEntityNames: ReadonlySet<string>;
  /** Ids already counted as waiting: judged again with every batch. */
  readonly standingIds: ReadonlySet<string>;
}): PatchPlan {
  const { events, loadedRows, ownEntityNames, standingIds } = args;
  if (loadedRows.length === 0) return { kind: "reload" };
  const changedIds = new Set<string>(standingIds);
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
    unloadedChangedIds: [...changedIds].filter((id) => !loadedById.has(id)),
  };
}

// Keyed by the requested columns: a row fetched with other `fields` must not stand in for this list's rows.
type ReplacementState = { readonly fieldsKey: string; readonly byId: ReadonlyMap<unknown, Row> };
const fieldsKeyOf = (payload: Payload): string => JSON.stringify(payload["fields"] ?? null);

function pruneReplacements(
  byId: ReadonlyMap<unknown, Row>,
  rows: readonly Row[],
): ReadonlyMap<unknown, Row> {
  const loadedVersions = new Map(rows.map((row) => [row["id"], versionOf(row)]));
  const kept = new Map<unknown, Row>();
  for (const [id, replacement] of byId) {
    const loadedVersion = loadedVersions.get(id);
    const version = versionOf(replacement);
    if (loadedVersion !== undefined && version !== undefined && version > loadedVersion) {
      kept.set(id, replacement);
    }
  }
  return kept.size === byId.size ? byId : kept;
}
type NewDataState = {
  readonly resetKey: string;
  readonly answerToken: unknown;
  /** Changed entries a reload would show: gone, filtered out, newly in range or sorted out of it. */
  readonly ids: ReadonlySet<string>;
  /** The probe holds an unloaded entry no changed id explains (a row only moved up). */
  readonly extra: boolean;
};

const NO_IDS: ReadonlySet<string> = new Set();
const countOf = (state: NewDataState): number => Math.max(state.ids.size, state.extra ? 1 : 0);

export type ChangedRowPatch = {
  readonly rows: readonly Row[];
  /** Changed entries waiting behind the notice; 0 without one. */
  readonly newDataCount: number;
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
 * standing. A cheap ids probe of the shown range runs when an unloaded entry changed, a sort value
 * of a shown row changed or the notice already stands. The notice counts changed ids, judged again
 * with every batch: a reordering of the same rows adds none, a withdrawn change drops out.
 * `answerToken` changes with every complete answer and clears the notice; `reloadFirstPage` serves
 * the automatic fallbacks, `reload` the click. Events wait while `pageLoading`.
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
  pageLoading,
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
  readonly pageLoading: boolean;
  readonly reloadFirstPage: () => Promise<void>;
  readonly reload: () => Promise<void>;
}): ChangedRowPatch {
  const dispatcher = useDispatcher();
  const subscribeLive = useRefetchEvents();
  const liveEntities = useLiveEntitiesForQuery(queryType);
  const fieldsKey = fieldsKeyOf(payload);
  const [replacementState, setReplacementState] = useState<ReplacementState>({
    fieldsKey,
    byId: NO_REPLACEMENTS,
  });
  const [newData, setNewData] = useState<NewDataState | null>(null);
  const [totalState, setTotalState] = useState<TotalState | null>(null);

  const replacements =
    replacementState.fieldsKey === fieldsKey ? replacementState.byId : NO_REPLACEMENTS;
  const patchedRows = useMemo(() => applyReplacements(rows, replacements), [rows, replacements]);

  const latest = {
    shownRows: patchedRows,
    infinite,
    allLoaded,
    pageLoading,
    reloadFirstPage,
    dispatcher,
    queryType,
    payload,
    resetKey,
    fieldsKey,
    rows,
    answerToken,
    entityName,
    reload,
  };
  const latestRef = useRef(latest);
  latestRef.current = latest;
  const pendingEvents = useRef<LiveEvent[]>([]);

  const standing =
    newData !== null && newData.resetKey === resetKey && newData.answerToken === answerToken
      ? newData
      : null;
  const newDataCount = standing === null ? 0 : countOf(standing);
  // Written by `run` itself: a follow-up run starts in a microtask, before any render shows its predecessor's result.
  const newDataRef = useRef<NewDataState | null>(null);
  const triggerRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!pageLoading && pendingEvents.current.length > 0) triggerRef.current?.();
  }, [pageLoading]);

  // A complete answer settles every replacement that is not newer than its row, so the map stays small.
  useEffect(() => {
    // skip: an answer is still on its way, the shown one may be the previous one
    if (pageLoading) return;
    setReplacementState((prev) => {
      const byId = pruneReplacements(prev.byId, rows);
      return byId === prev.byId ? prev : { fieldsKey: prev.fieldsKey, byId };
    });
  }, [rows, pageLoading]);

  useEffect(() => {
    // skip: no patching, the list reloads itself
    if (!enabled || liveEntities.length === 0) return;
    let disposed = false;

    const run = async (): Promise<void> => {
      const ctx = latestRef.current;
      // An answer still on its way may predate these events: they wait for it.
      if (ctx.pageLoading || ctx.entityName === undefined) return;
      const events = pendingEvents.current.splice(0);
      if (events.length === 0) return;
      const stale = (): boolean => disposed || latestRef.current.resetKey !== ctx.resetKey;
      const current = newDataRef.current;
      const standingNow =
        current !== null &&
        current.resetKey === ctx.resetKey &&
        current.answerToken === ctx.answerToken
          ? current
          : null;
      const standingIds = standingNow?.ids ?? NO_IDS;
      const plan = planPatch({
        events,
        loadedRows: ctx.rows,
        ownEntityNames: new Set([ctx.entityName, toKebab(ctx.entityName)]),
        standingIds,
      });
      if (plan.kind === "reload") {
        await ctx.reloadFirstPage();
        return;
      }
      const counted = new Set<string>();
      const sortMoved = new Set<string>();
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
        for (const id of plan.loadedChangedIds) if (!returned.has(id)) counted.add(id);
        const sortField = ctx.payload["sort"];
        if (typeof sortField === "string") {
          const loadedById = new Map(ctx.rows.map((row) => [row["id"], row]));
          for (const row of answer.data.rows) {
            if (sortValueChanged(loadedById.get(row["id"]), row, sortField)) {
              sortMoved.add(String(row["id"]));
            }
          }
        }
        setReplacementState((prev) => {
          const byId = new Map(prev.fieldsKey === ctx.fieldsKey ? prev.byId : NO_REPLACEMENTS);
          for (const [id, row] of returned) {
            const known = byId.get(id);
            const knownVersion = known === undefined ? undefined : versionOf(known);
            const version = versionOf(row);
            if (knownVersion === undefined || (version !== undefined && version > knownVersion)) {
              byId.set(id, row);
            }
          }
          return { fieldsKey: ctx.fieldsKey, byId };
        });
      }

      let extra = false;
      let probeTotal: unknown;
      if (plan.unloadedChangedIds.length > 0 || sortMoved.size > 0 || standingNow !== null) {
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
        probeTotal = probe.data.total;
        const probed = new Set(probe.data.rows.map((row) => String(row["id"])));
        const loadedIds = new Set(ctx.rows.map((row) => String(row["id"])));
        const changed = new Set([...plan.loadedChangedIds, ...plan.unloadedChangedIds]);
        for (const id of plan.unloadedChangedIds) if (probed.has(id)) counted.add(id);
        // Past MAX_PATCHED_ROWS the probe stops short of the loaded range: a missing id proves nothing.
        const probeCoversRange = !ctx.infinite || ctx.rows.length <= MAX_PATCHED_ROWS;
        if (probeCoversRange) for (const id of sortMoved) if (!probed.has(id)) counted.add(id);
        extra = [...probed].some((id) => !loadedIds.has(id) && !changed.has(id));
      }

      const hasChange = counted.size > 0 || extra;
      const next = hasChange
        ? { resetKey: ctx.resetKey, answerToken: ctx.answerToken, ids: counted, extra }
        : null;
      // skip: a complete answer arrived meanwhile and cleared the notice
      if (latestRef.current.answerToken === ctx.answerToken) {
        newDataRef.current = next;
        setNewData(next);
      }
      // The old total stays with the old rows while the notice waits, otherwise "1–13 of 13" stands under 12 rows.
      if (!hasChange && !ctx.infinite && typeof probeTotal === "number") {
        setTotalState({ resetKey: ctx.resetKey, answerToken: ctx.answerToken, total: probeTotal });
      }
    };

    const scheduler = createLiveRefetchScheduler(run);
    triggerRef.current = scheduler.trigger;
    const unsubscribe = subscribeToEntities(subscribeLive, liveEntities, (event) => {
      pendingEvents.current.push(event);
      scheduler.trigger();
    });
    return () => {
      disposed = true;
      triggerRef.current = null;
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

  return { rows: patchedRows, newDataCount, showNewData: reload, total };
}
