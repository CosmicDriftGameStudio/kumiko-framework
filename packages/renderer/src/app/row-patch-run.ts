import type { useDispatcher } from "../context/dispatcher-context.tsx";
import type { DispatcherError } from "../headless/index.ts";
import {
  compareRows,
  MAX_PATCHED_ROWS,
  type RowComparison,
  type WaitingChanges,
} from "../hooks/row-comparison.ts";
import type { LiveEvent } from "../sse/live-events.tsx";
import type { ReferenceLink } from "./list-reference-links.ts";
import { takePushedRows } from "./pushed-rows.ts";
import type { RowsToPatch } from "./row-patch-plan.ts";
import type { Row } from "./row-replacements.ts";
import type { PagedRows } from "./screen-shared.tsx";

type Payload = Readonly<Record<string, unknown>>;

export type AnswerKey = { readonly resetKey: string; readonly answerToken: unknown };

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

export type RunContext = PatchContext & {
  readonly entityName: string | undefined;
  readonly reloadFirstPage: () => Promise<void>;
  readonly referenceLinks: readonly ReferenceLink[];
};

export type NewDataState = AnswerKey & {
  /** Unloaded changed entries a reload would show. */
  readonly addedIds: ReadonlySet<string>;
  /** Loaded entries a reload would drop: gone, filtered out or sorted out of the shown range. */
  readonly removedIds: ReadonlySet<string>;
  /** The probe holds an unloaded entry no changed id explains (a row only moved up). */
  readonly extra: boolean;
};

/** What one run may write; the hook owns the state behind it. */
export type RunSink = {
  readonly stale: () => boolean;
  /** False once a complete answer arrived meanwhile: its rows and notice are newer than this run. */
  readonly answerIsCurrent: () => boolean;
  readonly reloadAutomatically: () => Promise<void>;
  readonly storeRows: (rows: readonly Row[]) => void;
  readonly showWaiting: (waiting: NewDataState | null) => void;
  readonly showTotal: (total: number | undefined) => void;
  /** Records outside the shown rows changed; what a shown row counts about them may be outdated. */
  readonly noteUnshownChange: () => void;
  /** The quiet comparison could not be made; null once one succeeds. */
  readonly showError: (error: DispatcherError | null) => void;
};

export function stillCurrent<T extends AnswerKey>(state: T | null, key: AnswerKey): T | null {
  if (state === null || state.resetKey !== key.resetKey) return null;
  return state.answerToken === key.answerToken ? state : null;
}

export const idsBehind = (state: NewDataState | null): ReadonlySet<string> | undefined =>
  state === null ? undefined : new Set([...state.addedIds, ...state.removedIds]);

export const waitingOf = (state: NewDataState): WaitingChanges => ({
  added: state.addedIds.size,
  removed: state.removedIds.size,
  count: Math.max(state.addedIds.size + state.removedIds.size, state.extra ? 1 : 0),
  addedIds: state.addedIds,
  removedIds: state.removedIds,
});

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

// The old total stays with the old rows while the notice waits, otherwise "1–13 of 13" stands under 12 rows.
const totalToShow = (
  ctx: PatchContext,
  waiting: NewDataState | null,
  probe: PagedRows | null,
): number | undefined => (ctx.infinite || waiting !== null ? undefined : probe?.total);

export async function runCompare(ctx: RunContext, sink: RunSink): Promise<void> {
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
  sink.noteUnshownChange();
  const { comparison, answer } = fetched;
  sink.showError(null);
  if (comparison.changedRows.length > 0) sink.storeRows(comparison.changedRows);
  const compared = newDataOfComparison(ctx, comparison);
  sink.showWaiting(compared);
  sink.showTotal(totalToShow(ctx, compared, answer));
}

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
  return { rows, sortMovedIds: sortMovedIdsOf(ctx, rows) };
}

function sortMovedIdsOf(ctx: PatchContext, fresh: readonly Row[]): readonly string[] {
  const sortField = ctx.payload["sort"];
  if (typeof sortField !== "string") return [];
  const loadedById = new Map(ctx.rows.map((row) => [row["id"], row]));
  return fresh
    .filter((row) => sortValueChanged(loadedById.get(row["id"]), row, sortField))
    .map((row) => String(row["id"]));
}

function sortValueChanged(shown: Row | undefined, fresh: Row, sortField: string): boolean {
  return (
    shown !== undefined && JSON.stringify(shown[sortField]) !== JSON.stringify(fresh[sortField])
  );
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

async function probeIds(ctx: PatchContext): Promise<PagedRows | null> {
  const probe = await ctx.dispatcher.query<PagedRows>(
    ctx.queryType,
    ctx.infinite
      ? idsProbePayload(ctx.payload, ctx.rows.length, ctx.allLoaded)
      : idsProbePayload(ctx.payload),
  );
  return probe.isSuccess ? probe.data : null;
}

function judgeProbe(
  ctx: PatchContext,
  plan: RowsToPatch,
  sortMovedIds: readonly string[],
  probe: PagedRows | null,
) {
  if (probe === null) return { addedIds: new Set<string>(), movedOutIds: [], extra: false };
  const probed = new Set(probe.rows.map((row) => String(row["id"])));
  const explained = new Set([
    ...ctx.rows.map((row) => String(row["id"])),
    ...plan.unloadedChangedIds,
  ]);
  // Past MAX_PATCHED_ROWS the probe stops short of the loaded range: a missing id proves nothing.
  const probeCoversRange = !ctx.infinite || ctx.rows.length <= MAX_PATCHED_ROWS;
  return {
    addedIds: new Set(plan.unloadedChangedIds.filter((id) => probed.has(id))),
    movedOutIds: probeCoversRange ? sortMovedIds.filter((id) => !probed.has(id)) : [],
    extra: [...probed].some((id) => !explained.has(id)),
  };
}

/** What a reload would change beyond the swapped rows; null when nothing. */
function waitingChanges(
  ctx: PatchContext,
  plan: RowsToPatch,
  changed: ChangedRows,
  probe: PagedRows | null,
): NewDataState | null {
  const returnedIds = new Set(changed.rows.map((row) => row["id"]));
  const goneIds = plan.loadedChangedIds.filter((id) => !returnedIds.has(id));
  const { addedIds, movedOutIds, extra } = judgeProbe(ctx, plan, changed.sortMovedIds, probe);
  const removedIds = new Set([...goneIds, ...movedOutIds]);
  if (addedIds.size === 0 && removedIds.size === 0 && !extra) return null;
  return { resetKey: ctx.resetKey, answerToken: ctx.answerToken, addedIds, removedIds, extra };
}

export async function runPatch(
  ctx: RunContext,
  sink: RunSink,
  batch: {
    readonly entityName: string;
    readonly plan: RowsToPatch;
    readonly events: readonly LiveEvent[];
    readonly standing: NewDataState | null;
  },
): Promise<void> {
  const { entityName, plan, events, standing } = batch;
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
  if (plan.unloadedChangedIds.length > 0) sink.noteUnshownChange();
  let probe: PagedRows | null = null;
  const unsureCount = plan.unloadedChangedIds.length + changed.sortMovedIds.length;
  if (standing !== null || unsureCount > 0) {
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
