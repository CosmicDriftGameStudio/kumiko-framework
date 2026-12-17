import { useEffect, useMemo, useRef, useState } from "react";
import { useDispatcher } from "../context/dispatcher-context.tsx";
import type { DispatcherError } from "../headless/index.ts";
import {
  payloadHasSearchTerm,
  subscribeToEntities,
  useLiveEntitiesForQuery,
} from "../hooks/live-query-entities.ts";
import { createLiveRefetchScheduler } from "../hooks/live-refetch-scheduler.ts";
import {
  compareRows,
  MAX_PATCHED_ROWS,
  NOTHING_WAITING,
  type RowComparison,
  rowChanged,
  versionOf,
  type WaitingChanges,
} from "../hooks/row-comparison.ts";
import { useRefetchEvents } from "../hooks/use-refetch-events.ts";
import {
  LIVE_RESYNC_EVENT_TYPE,
  type LiveEvent,
  SEARCH_INDEXED_EVENT_TYPE,
} from "../sse/live-events.tsx";
import {
  type JudgedEvents,
  judgeReferenceEvents,
  NO_REFERENCE_LINKS,
  type ReferenceLink,
  referenceEntityNames,
} from "./list-reference-links.ts";
import { toKebab } from "./qn.ts";
import type { PagedRows } from "./screen-shared.tsx";

type Row = Readonly<Record<string, unknown>>;
type Payload = Readonly<Record<string, unknown>>;

export { MAX_PATCHED_ROWS, NOTHING_WAITING, type WaitingChanges };

const NO_REPLACEMENTS: ReadonlyMap<unknown, Row> = new Map();

const PAGING_KEYS: ReadonlySet<string> = new Set([
  "cursor",
  "offset",
  "totalCount",
  "sort",
  "sortDirection",
]);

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
    if (replacement === undefined) return row;
    const loadedVersion = versionOf(row);
    const replacementVersion = versionOf(replacement);
    const ordered =
      loadedVersion !== undefined &&
      replacementVersion !== undefined &&
      replacementVersion !== loadedVersion;
    // An identical row is not replaced: a new object would reload what hangs on the rows.
    const wins = (ordered || trustUnversioned) && rowChanged(row, replacement);
    if (!wins) return row;
    replaced = true;
    return replacement;
  });
  return replaced ? next : rows;
}

export type PatchPlan =
  | { readonly kind: "reload" }
  | { readonly kind: "compare" }
  | {
      readonly kind: "patch";
      readonly loadedChangedIds: readonly string[];
      readonly unloadedChangedIds: readonly string[];
    };

export const COMPARE_PLAN: PatchPlan = { kind: "compare" };

// A bundled frame (bulk change) names its rows in `ids`; a single change names one in `id`.
function changedIdsOf(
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

// Keyed by the requested columns: a row fetched with other `fields` must not stand in for this list's rows.
type ReplacementState = {
  readonly fieldsKey: string;
  /** The answer the replacements were compared against: versionless ones are valid for it only. */
  readonly answerToken: unknown;
  readonly byId: ReadonlyMap<unknown, Row>;
};
const fieldsKeyOf = (payload: Payload): string => JSON.stringify(payload["fields"] ?? null);

function pruneReplacements(
  byId: ReadonlyMap<unknown, Row>,
  rows: readonly Row[],
  keepUnversioned: boolean,
): ReadonlyMap<unknown, Row> {
  const loadedVersions = new Map(rows.map((row) => [row["id"], versionOf(row)]));
  const kept = new Map<unknown, Row>();
  for (const [id, replacement] of byId) {
    const loadedVersion = loadedVersions.get(id);
    const version = versionOf(replacement);
    const versioned = loadedVersion !== undefined && version !== undefined;
    const keeps =
      versioned && version !== loadedVersion ? version > loadedVersion : keepUnversioned;
    if (keeps) kept.set(id, replacement);
  }
  return kept.size === byId.size ? byId : kept;
}

// Replacements of an earlier answer survive only where their version still beats the loaded row.
function carriedReplacements(
  prev: ReplacementState,
  ctx: Pick<PatchContext, "fieldsKey" | "answerToken" | "rows">,
): ReadonlyMap<unknown, Row> {
  if (prev.fieldsKey !== ctx.fieldsKey) return NO_REPLACEMENTS;
  return prev.answerToken === ctx.answerToken
    ? prev.byId
    : pruneReplacements(prev.byId, ctx.rows, false);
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

const waitingOf = (state: NewDataState): WaitingChanges => ({
  added: state.addedIds.size,
  removed: state.removedIds.size,
  count: countOf(state),
  addedIds: state.addedIds,
  removedIds: state.removedIds,
});

export type ChangedRowPatch = {
  readonly rows: readonly Row[];
  /** Changed entries waiting behind the notice; `count` is 0 without one. */
  readonly waiting: WaitingChanges;
  readonly showNewData: () => Promise<void>;
  /** Total of the newest probe answer, until the next complete answer or payload change. */
  readonly total: number | undefined;
  /** The last quiet comparison failed: shown above the rows until one succeeds or a new answer arrives. */
  readonly error: DispatcherError | null;
};

type TotalState = {
  readonly resetKey: string;
  readonly answerToken: unknown;
  readonly total: number;
};

type ErrorState = {
  readonly resetKey: string;
  readonly answerToken: unknown;
  readonly error: DispatcherError;
};

type AnswerKey = { readonly resetKey: string; readonly answerToken: unknown };

function stillCurrent<T extends AnswerKey>(state: T | null, key: AnswerKey): T | null {
  if (state === null || state.resetKey !== key.resetKey) return null;
  return state.answerToken === key.answerToken ? state : null;
}

type PatchContext = AnswerKey & {
  readonly fieldsKey: string;
  readonly dispatcher: ReturnType<typeof useDispatcher>;
  readonly queryType: string;
  readonly payload: Payload;
  readonly rows: readonly Row[];
  /** `rows` with the in-place swaps applied: what the user sees. */
  readonly shownRows: readonly Row[];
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

type FetchedComparison =
  | { readonly kind: "failed"; readonly error: DispatcherError | null }
  | { readonly kind: "unmatchable" }
  | { readonly kind: "compared"; readonly comparison: RowComparison; readonly answer: PagedRows };

// The answer is not written into the query hub: the shown rows must not move before the user asks.
async function fetchComparison(ctx: PatchContext): Promise<FetchedComparison> {
  const limit = ctx.infinite
    ? Math.min(ctx.rows.length + (ctx.allLoaded ? 1 : 0), MAX_PATCHED_ROWS)
    : ctx.payload["limit"];
  const answer = await ctx.dispatcher.query<PagedRows>(ctx.queryType, {
    ...ctx.payload,
    ...(ctx.infinite && { limit }),
  });
  if (!answer.isSuccess) return { kind: "failed", error: answer.error };
  if (!Array.isArray(answer.data.rows)) return { kind: "failed", error: null };
  const comparison = compareRows({
    shown: ctx.shownRows,
    fresh: answer.data.rows,
    freshLimit: typeof limit === "number" ? limit : undefined,
  });
  return comparison === null
    ? { kind: "unmatchable" }
    : { kind: "compared", comparison, answer: answer.data };
}

function newDataOfComparison(ctx: AnswerKey, comparison: RowComparison): NewDataState | null {
  const { addedIds, removedIds } = comparison;
  if (addedIds.size === 0 && removedIds.size === 0) return null;
  return {
    resetKey: ctx.resetKey,
    answerToken: ctx.answerToken,
    addedIds,
    removedIds,
    extra: false,
  };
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
    if (previousVersion === undefined || (version !== undefined && version >= previousVersion)) {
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

type RunContext = PatchContext & {
  readonly entityName: string | undefined;
  readonly reloadFirstPage: () => Promise<void>;
  readonly referenceLinks: readonly ReferenceLink[];
};

/** What one run may write; the hook owns the state behind it. */
type RunSink = {
  readonly stale: () => boolean;
  /** False once a complete answer arrived meanwhile: its rows and notice are newer than this run. */
  readonly answerIsCurrent: () => boolean;
  readonly reloadAutomatically: () => Promise<void>;
  readonly storeRows: (rows: readonly Row[]) => void;
  readonly showWaiting: (waiting: NewDataState | null) => void;
  readonly showTotal: (total: number | undefined) => void;
  /** The quiet comparison could not be made; null once one succeeds. */
  readonly showError: (error: DispatcherError | null) => void;
};

async function runCompare(ctx: RunContext, sink: RunSink): Promise<void> {
  const fetched = await fetchComparison(ctx);
  if (sink.stale()) return;
  // A failed answer keeps what is shown and says so; the next signal tries again.
  if (fetched.kind === "failed") {
    if (fetched.error !== null) sink.showError(fetched.error);
    return;
  }
  // Rows without a usable unique id cannot be matched: the old reload stays.
  if (fetched.kind === "unmatchable") {
    await sink.reloadAutomatically();
    return;
  }
  // skip: a complete answer arrived meanwhile and is newer than this comparison
  if (!sink.answerIsCurrent()) return;
  const { comparison, answer } = fetched;
  sink.showError(null);
  if (comparison.changedRows.length > 0) sink.storeRows(comparison.changedRows);
  const compared = newDataOfComparison(ctx, comparison);
  sink.showWaiting(compared);
  sink.showTotal(totalToShow(ctx, compared, answer));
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

async function runPatch(
  ctx: RunContext,
  entityName: string,
  plan: RowsToPatch,
  events: readonly LiveEvent[],
  standing: NewDataState | null,
  sink: RunSink,
): Promise<void> {
  let changed = NO_CHANGED_ROWS;
  if (plan.loadedChangedIds.length > 0) {
    const answered = await changedRowsOf(ctx, entityName, events, plan.loadedChangedIds);
    if (sink.stale()) return;
    if (answered === null) {
      await ctx.reloadFirstPage();
      return;
    }
    changed = answered;
    sink.storeRows(changed.rows);
  }
  let probe: PagedRows | null = null;
  if (needsProbe(plan, changed, standing)) {
    probe = await probeIds(ctx);
    if (sink.stale()) return;
    if (probe === null) {
      await ctx.reloadFirstPage();
      return;
    }
  }
  const waitingNow = waitingChanges(ctx, plan, changed, probe);
  // skip: a complete answer arrived meanwhile and cleared the notice
  if (sink.answerIsCurrent()) sink.showWaiting(waitingNow);
  sink.showTotal(totalToShow(ctx, waitingNow, probe));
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

function planFor(
  ctx: RunContext,
  judged: JudgedEvents,
  ownEntityNames: ReadonlySet<string>,
  standing: NewDataState | null,
): PatchPlan {
  // A projection list has no entity of its own and a search term is a rule an id filter cannot judge: both compare.
  if (ctx.entityName === undefined || payloadHasSearchTerm(ctx.payload)) return COMPARE_PLAN;
  const plan = planPatch({
    events: judged.rest,
    loadedRows: ctx.rows,
    ownEntityNames,
    standingIds: idsBehind(standing),
  });
  return withReferencingRows(plan, judged.referencingRowIds, ctx.rows);
}

const ownEntityNamesOf = (entityName: string | undefined): ReadonlySet<string> =>
  new Set(entityName === undefined ? [] : [entityName, toKebab(entityName)]);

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
  referenceLinks = NO_REFERENCE_LINKS,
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
  /** Columns that point to records of other entities: renaming such a record changes the shown names. */
  readonly referenceLinks?: readonly ReferenceLink[];
  readonly enabled: boolean;
  readonly infinite: boolean;
  readonly allLoaded: boolean;
  readonly pageLoading: boolean;
  readonly reloadFirstPage: () => Promise<void>;
  readonly reload: () => Promise<void>;
}): ChangedRowPatch {
  const dispatcher = useDispatcher();
  const subscribeLive = useRefetchEvents();
  const queryEntities = useLiveEntitiesForQuery(queryType);
  const linkedKey = referenceEntityNames(referenceLinks).join(",");
  const liveEntities = useMemo(
    () =>
      linkedKey === "" ? queryEntities : [...new Set([...queryEntities, ...linkedKey.split(",")])],
    [queryEntities, linkedKey],
  );
  const fieldsKey = fieldsKeyOf(payload);
  const searchesIndex = payloadHasSearchTerm(payload);
  const [replacementState, setReplacementState] = useState<ReplacementState>({
    fieldsKey,
    answerToken,
    byId: NO_REPLACEMENTS,
  });
  const [newData, setNewData] = useState<NewDataState | null>(null);
  const [totalState, setTotalState] = useState<TotalState | null>(null);
  const [errorState, setErrorState] = useState<ErrorState | null>(null);

  const replacements =
    replacementState.fieldsKey === fieldsKey ? replacementState.byId : NO_REPLACEMENTS;
  const replacementsMatchAnswer = replacementState.answerToken === answerToken;
  const patchedRows = useMemo(
    () => applyReplacements(rows, replacements, replacementsMatchAnswer),
    [rows, replacements, replacementsMatchAnswer],
  );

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
    shownRows: patchedRows,
    answerToken,
    entityName,
    referenceLinks,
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
      const byId = pruneReplacements(prev.byId, rows, prev.answerToken === answerToken);
      return byId === prev.byId ? prev : { ...prev, byId };
    });
  }, [rows, pageLoading, answerToken]);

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
      if (ctx.pageLoading) return;
      if (!hasWork(pending.current)) return;
      const { events, judgeNotice } = pending.current;
      pending.current = NO_WORK;
      const ownEntityNames = ownEntityNamesOf(ctx.entityName);
      const judged = judgeReferenceEvents({
        events,
        links: ctx.referenceLinks,
        ownEntityNames,
        rows: ctx.shownRows,
      });
      // skip: only linked records changed that no shown row refers to
      if (!judgeNotice && judged.rest.length === 0 && judged.referencingRowIds.length === 0) return;
      const stale = (): boolean => disposed || latestRef.current.resetKey !== ctx.resetKey;
      const sink: RunSink = {
        stale,
        answerIsCurrent: () => latestRef.current.answerToken === ctx.answerToken,
        reloadAutomatically: async () => {
          await ctx.reloadFirstPage();
          if (!stale()) enqueue(workAfterReload(ctx, events, ownEntityNames));
        },
        storeRows: (changedRows) =>
          setReplacementState((prev) => ({
            fieldsKey: ctx.fieldsKey,
            answerToken: ctx.answerToken,
            byId: mergeReplacements(carriedReplacements(prev, ctx), changedRows),
          })),
        showWaiting: (waitingNow) => {
          newDataRef.current = waitingNow;
          setNewData(waitingNow);
        },
        showError: (error) => {
          const { resetKey, answerToken } = ctx;
          setErrorState(error === null ? null : { resetKey, answerToken, error });
        },
        showTotal: (total) => {
          if (total !== undefined) {
            setTotalState({ resetKey: ctx.resetKey, answerToken: ctx.answerToken, total });
          }
        },
      };
      const standingNow = stillCurrent(newDataRef.current, ctx);
      const plan = planFor(ctx, judged, ownEntityNames, standingNow);
      if (plan.kind === "reload" || (plan.kind === "compare" && ctx.rows.length === 0)) {
        await sink.reloadAutomatically();
      } else if (plan.kind === "compare") {
        await runCompare(ctx, sink);
      } else if (ctx.entityName !== undefined) {
        await runPatch(ctx, ctx.entityName, plan, judged.rest, standingNow, sink);
      }
    };

    const scheduler = createLiveRefetchScheduler(run);
    triggerRef.current = scheduler.trigger;
    const unsubscribe = subscribeToEntities(
      subscribeLive,
      liveEntities,
      (event) => enqueue({ events: [event], judgeNotice: false }),
      { includeSearchIndexed: searchesIndex },
    );
    return () => {
      disposed = true;
      triggerRef.current = null;
      unsubscribe();
      scheduler.dispose();
      pending.current = NO_WORK;
    };
  }, [enabled, liveEntities, subscribeLive, searchesIndex]);

  const total = stillCurrent(totalState, latest)?.total;

  const error = stillCurrent(errorState, latest)?.error ?? null;

  return { rows: patchedRows, waiting, showNewData: reload, total, error };
}
