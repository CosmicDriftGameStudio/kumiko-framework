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

// A bundled frame (bulk change) names its rows in `ids`; a single change names one in `id`.
function changedIdsOf(
  event: LiveEvent,
  ownEntityNames: ReadonlySet<string>,
): readonly string[] | undefined {
  const { id, ids, eventType, aggregateType } = event.data;
  if (eventType === LIVE_RESYNC_EVENT_TYPE || !ownEntityNames.has(aggregateType)) return undefined;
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
  if (loadedRows.length === 0) return { kind: "reload" };
  const changedIds = new Set<string>(standingIds);
  for (const event of events) {
    const ids = changedIdsOf(event, ownEntityNames);
    if (ids === undefined) return { kind: "reload" };
    for (const id of ids) changedIds.add(id);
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
  /** Unloaded changed entries a reload would show. */
  readonly addedIds: ReadonlySet<string>;
  /** Loaded entries a reload would drop: gone, filtered out or sorted out of the shown range. */
  readonly removedIds: ReadonlySet<string>;
  /** The probe holds an unloaded entry no changed id explains (a row only moved up). */
  readonly extra: boolean;
};

const countOf = (state: NewDataState): number =>
  Math.max(state.addedIds.size + state.removedIds.size, state.extra ? 1 : 0);

const idsBehind = (state: NewDataState | null): ReadonlySet<string> | undefined =>
  state === null ? undefined : new Set([...state.addedIds, ...state.removedIds]);

export type WaitingChanges = {
  readonly added: number;
  readonly removed: number;
  /** Entries behind the notice; 0 without one. */
  readonly count: number;
  /** Shown rows whose own change makes a reload drop them, not rows merely pushed to the next page. */
  readonly removedIds: ReadonlySet<string>;
};

export const NOTHING_WAITING: WaitingChanges = {
  added: 0,
  removed: 0,
  count: 0,
  removedIds: new Set(),
};

const waitingOf = (state: NewDataState): WaitingChanges => ({
  added: state.addedIds.size,
  removed: state.removedIds.size,
  count: countOf(state),
  removedIds: state.removedIds,
});

export type ChangedRowPatch = {
  readonly rows: readonly Row[];
  /** Changed entries waiting behind the notice; `count` is 0 without one. */
  readonly waiting: WaitingChanges;
  readonly showNewData: () => Promise<void>;
  /** Total of the newest probe answer, until the next complete answer or payload change. */
  readonly total: number | undefined;
};

type TotalState = {
  readonly resetKey: string;
  readonly answerToken: unknown;
  readonly total: number;
};

type AnswerKey = { readonly resetKey: string; readonly answerToken: unknown };

function stillCurrent<T extends AnswerKey>(state: T | null, key: AnswerKey): T | null {
  if (state === null || state.resetKey !== key.resetKey) return null;
  return state.answerToken === key.answerToken ? state : null;
}

type PatchContext = AnswerKey & {
  readonly dispatcher: ReturnType<typeof useDispatcher>;
  readonly queryType: string;
  readonly payload: Payload;
  readonly rows: readonly Row[];
  readonly infinite: boolean;
  readonly allLoaded: boolean;
};
type RowsToPatch = Extract<PatchPlan, { readonly kind: "patch" }>;
type ChangedRows = { readonly rows: readonly Row[]; readonly sortMovedIds: readonly string[] };

const NO_CHANGED_ROWS: ChangedRows = { rows: [], sortMovedIds: [] };

/** Null when the answer cannot be trusted and the list has to reload. */
async function fetchChangedRows(
  ctx: PatchContext,
  ids: readonly string[],
): Promise<ChangedRows | null> {
  const answer = await ctx.dispatcher.query<PagedRows>(
    ctx.queryType,
    rowPatchPayload(ctx.payload, ids),
  );
  const requestedIds: ReadonlySet<unknown> = new Set(ids);
  // A hand-written list handler may ignore the id filter and answer with other rows.
  if (!answer.isSuccess || answer.data.rows.some((row) => !requestedIds.has(row["id"]))) {
    return null;
  }
  const { rows } = answer.data;
  const sortField = ctx.payload["sort"];
  if (typeof sortField !== "string") return { rows, sortMovedIds: [] };
  const loadedById = new Map(ctx.rows.map((row) => [row["id"], row]));
  return {
    rows,
    sortMovedIds: rows
      .filter((row) => sortValueChanged(loadedById.get(row["id"]), row, sortField))
      .map((row) => String(row["id"])),
  };
}

// Payload keys that only narrow by `filters`, order the rows or page through them. Anything else
// (search, a named or screen filter, trash view, ...) selects rows by a rule the pushed row cannot be judged against.
const PUSHABLE_PAYLOAD_KEYS: ReadonlySet<string> = new Set([
  "filters",
  "sort",
  "sortDirection",
  "limit",
  "offset",
  "cursor",
  "totalCount",
  "fields",
  "includeDeleted",
  "onlyDeleted",
]);

function payloadAllowsPushedRows(payload: Payload): boolean {
  if (payload["includeDeleted"] === true || payload["onlyDeleted"] === true) return false;
  // An explicitly undefined key narrows nothing and is not sent.
  const setKeys = Object.keys(payload).filter((key) => payload[key] !== undefined);
  if (!setKeys.every((key) => PUSHABLE_PAYLOAD_KEYS.has(key))) return false;
  const { fields } = payload;
  return fields === undefined || (Array.isArray(fields) && fields.every(isString));
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

// The server pushes rows of the entity's own generated list query only.
const isOwnEntityList = (queryType: string, entityName: string): boolean =>
  queryType.endsWith(`:query:${toKebab(entityName)}:list`);

/** Columns whose value decides whether a row is listed and where; null when a rule cannot be judged from columns. */
function membershipFields(payload: Payload): readonly string[] | null {
  const names = new Set<string>();
  const { filters, sort } = payload;
  if (filters !== undefined) {
    if (!Array.isArray(filters)) return null;
    for (const filter of filters) {
      const field = typeof filter === "object" && filter !== null ? filter["field"] : undefined;
      if (typeof field !== "string") return null;
      names.add(field);
    }
  }
  if (typeof sort === "string") names.add(sort);
  return [...names];
}

function keepsMembership(shown: Row, pushed: Row, columns: readonly string[]): boolean {
  return columns.every(
    (column) =>
      column in shown &&
      column in pushed &&
      JSON.stringify(shown[column]) === JSON.stringify(pushed[column]),
  );
}

function pushedRowOf(events: readonly LiveEvent[], id: string): Row | undefined {
  const newest = events.filter((event) => event.data.id === id).at(-1);
  return newest?.data.row;
}

type PushedRows = { readonly rows: readonly Row[]; readonly remainingIds: readonly string[] };

/**
 * Loaded changed rows the server already sent along. A row counts only when it still belongs to the
 * shown list (same value in every filtered and sorted column) and carries every requested column;
 * all other ids stay with the request.
 */
export function takePushedRows(
  ctx: Pick<PatchContext, "payload" | "queryType" | "rows">,
  entityName: string,
  events: readonly LiveEvent[],
  ids: readonly string[],
): PushedRows {
  const columns = membershipFields(ctx.payload);
  if (
    columns === null ||
    !payloadAllowsPushedRows(ctx.payload) ||
    !isOwnEntityList(ctx.queryType, entityName)
  ) {
    return { rows: [], remainingIds: ids };
  }
  const requested = Array.isArray(ctx.payload["fields"]) ? ctx.payload["fields"] : [];
  const shownById = new Map(ctx.rows.map((row) => [row["id"], row]));
  const rows: Row[] = [];
  const remainingIds: string[] = [];
  for (const id of ids) {
    const pushed = pushedRowOf(events, id);
    const shown = shownById.get(id);
    const usable =
      pushed !== undefined &&
      shown !== undefined &&
      pushed["id"] === id &&
      versionOf(pushed) !== undefined &&
      requested.every((column) => column in pushed) &&
      keepsMembership(shown, pushed, columns);
    if (usable) rows.push(pushed);
    else remainingIds.push(id);
  }
  return { rows, remainingIds };
}

/** Takes the rows the server sent along and asks for the rest; null when the list has to reload. */
async function changedRowsOf(
  ctx: PatchContext,
  entityName: string,
  events: readonly LiveEvent[],
  ids: readonly string[],
): Promise<ChangedRows | null> {
  const pushed = takePushedRows(ctx, entityName, events, ids);
  if (pushed.remainingIds.length === 0) return { rows: pushed.rows, sortMovedIds: [] };
  const fetched = await fetchChangedRows(ctx, pushed.remainingIds);
  if (fetched === null) return null;
  return { rows: [...pushed.rows, ...fetched.rows], sortMovedIds: fetched.sortMovedIds };
}

type PendingWork = {
  readonly events: readonly LiveEvent[];
  /** Judge the standing notice even without a new event. */
  readonly judgeNotice: boolean;
};
const NO_WORK: PendingWork = { events: [], judgeNotice: false };
const hasWork = (work: PendingWork): boolean => work.events.length > 0 || work.judgeNotice;

// A foreign event reloads the first page only. Own changes of the same batch may lie on a later page, and
// the standing notice may just have become visible, so both are judged once more. That run holds own events
// only and never comes back here, so there is no loop.
function workAfterReload(
  ctx: PatchContext,
  events: readonly LiveEvent[],
  ownEntityNames: ReadonlySet<string>,
): PendingWork {
  const own = events.filter((event) => changedIdsOf(event, ownEntityNames) !== undefined);
  return ctx.infinite && own.length < events.length ? { events: own, judgeNotice: true } : NO_WORK;
}

const needsProbe = (
  plan: RowsToPatch,
  changed: ChangedRows,
  standing: NewDataState | null,
): boolean => standing !== null || plan.unloadedChangedIds.length + changed.sortMovedIds.length > 0;

async function probeIds(ctx: PatchContext): Promise<PagedRows | null> {
  const probe = await ctx.dispatcher.query<PagedRows>(
    ctx.queryType,
    ctx.infinite
      ? idsProbePayload(ctx.payload, ctx.rows.length, ctx.allLoaded)
      : idsProbePayload(ctx.payload),
  );
  return probe.isSuccess ? probe.data : null;
}

function mergeReplacements(
  known: ReadonlyMap<unknown, Row>,
  fresh: readonly Row[],
): ReadonlyMap<unknown, Row> {
  const merged = new Map(known);
  for (const row of fresh) {
    const previous = merged.get(row["id"]);
    const previousVersion = previous === undefined ? undefined : versionOf(previous);
    const version = versionOf(row);
    if (previousVersion === undefined || (version !== undefined && version > previousVersion)) {
      merged.set(row["id"], row);
    }
  }
  return merged;
}

// The old total stays with the old rows while the notice waits, otherwise "1–13 of 13" stands under 12 rows.
const totalToShow = (
  ctx: PatchContext,
  waiting: NewDataState | null,
  probe: PagedRows | null,
): number | undefined => (ctx.infinite || waiting !== null ? undefined : probe?.total);

/** What a reload would change beyond the swapped rows; null when nothing. */
function waitingChanges(
  ctx: PatchContext,
  plan: RowsToPatch,
  changed: ChangedRows,
  probe: PagedRows | null,
): NewDataState | null {
  const returnedIds = new Set(changed.rows.map((row) => row["id"]));
  const removedIds = new Set(plan.loadedChangedIds.filter((id) => !returnedIds.has(id)));
  const addedIds = new Set<string>();
  let extra = false;
  if (probe !== null) {
    const probed = new Set(probe.rows.map((row) => String(row["id"])));
    const explained = new Set([
      ...ctx.rows.map((row) => String(row["id"])),
      ...plan.unloadedChangedIds,
    ]);
    for (const id of plan.unloadedChangedIds) if (probed.has(id)) addedIds.add(id);
    // Past MAX_PATCHED_ROWS the probe stops short of the loaded range: a missing id proves nothing.
    const probeCoversRange = !ctx.infinite || ctx.rows.length <= MAX_PATCHED_ROWS;
    if (probeCoversRange)
      for (const id of changed.sortMovedIds) if (!probed.has(id)) removedIds.add(id);
    extra = [...probed].some((id) => !explained.has(id));
  }
  if (addedIds.size === 0 && removedIds.size === 0 && !extra) return null;
  return { resetKey: ctx.resetKey, answerToken: ctx.answerToken, addedIds, removedIds, extra };
}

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
  };
  const latestRef = useRef(latest);
  latestRef.current = latest;
  const pending = useRef<PendingWork>(NO_WORK);

  const standing = stillCurrent(newData, latest);
  const waiting = useMemo(
    () => (standing === null ? NOTHING_WAITING : waitingOf(standing)),
    [standing],
  );
  // Written by `run` itself: a follow-up run starts in a microtask, before any render shows its predecessor's result.
  const newDataRef = useRef<NewDataState | null>(null);
  const triggerRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!pageLoading && hasWork(pending.current)) triggerRef.current?.();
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

    const enqueue = (work: PendingWork): void => {
      // skip: nothing to judge
      if (!hasWork(work)) return;
      pending.current = {
        events: [...pending.current.events, ...work.events],
        judgeNotice: pending.current.judgeNotice || work.judgeNotice,
      };
      triggerRef.current?.();
    };

    const run = async (): Promise<void> => {
      const ctx = latestRef.current;
      // An answer still on its way may predate these events: they wait for it.
      if (ctx.pageLoading || ctx.entityName === undefined) return;
      if (!hasWork(pending.current)) return;
      const { events } = pending.current;
      pending.current = NO_WORK;
      const stale = (): boolean => disposed || latestRef.current.resetKey !== ctx.resetKey;
      const standingNow = stillCurrent(newDataRef.current, ctx);
      const ownEntityNames = new Set([ctx.entityName, toKebab(ctx.entityName)]);
      const plan = planPatch({
        events,
        loadedRows: ctx.rows,
        ownEntityNames,
        standingIds: idsBehind(standingNow),
      });
      if (plan.kind === "reload") {
        await ctx.reloadFirstPage();
        if (!stale()) enqueue(workAfterReload(ctx, events, ownEntityNames));
        return;
      }
      let changed = NO_CHANGED_ROWS;
      if (plan.loadedChangedIds.length > 0) {
        const answered = await changedRowsOf(ctx, ctx.entityName, events, plan.loadedChangedIds);
        if (stale()) return;
        if (answered === null) {
          await ctx.reloadFirstPage();
          return;
        }
        changed = answered;
        setReplacementState((prev) => ({
          fieldsKey: ctx.fieldsKey,
          byId: mergeReplacements(
            prev.fieldsKey === ctx.fieldsKey ? prev.byId : NO_REPLACEMENTS,
            changed.rows,
          ),
        }));
      }

      let probe: PagedRows | null = null;
      if (needsProbe(plan, changed, standingNow)) {
        probe = await probeIds(ctx);
        if (stale()) return;
        if (probe === null) {
          await ctx.reloadFirstPage();
          return;
        }
      }

      const waitingNow = waitingChanges(ctx, plan, changed, probe);
      // skip: a complete answer arrived meanwhile and cleared the notice
      if (latestRef.current.answerToken === ctx.answerToken) {
        newDataRef.current = waitingNow;
        setNewData(waitingNow);
      }
      const total = totalToShow(ctx, waitingNow, probe);
      if (total !== undefined) {
        setTotalState({ resetKey: ctx.resetKey, answerToken: ctx.answerToken, total });
      }
    };

    const scheduler = createLiveRefetchScheduler(run);
    triggerRef.current = scheduler.trigger;
    const unsubscribe = subscribeToEntities(subscribeLive, liveEntities, (event) => {
      enqueue({ events: [event], judgeNotice: false });
    });
    return () => {
      disposed = true;
      triggerRef.current = null;
      unsubscribe();
      scheduler.dispose();
      pending.current = NO_WORK;
    };
  }, [enabled, liveEntities, subscribeLive]);

  const total = stillCurrent(totalState, latest)?.total;

  return { rows: patchedRows, waiting, showNewData: reload, total };
}
