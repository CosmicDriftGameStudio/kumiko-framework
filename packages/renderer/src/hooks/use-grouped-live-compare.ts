import {
  isListAggregateResult,
  type ListAggregateGroup,
  type ListAggregateResult,
} from "@cosmicdrift/kumiko-types/list-aggregate-types";
import { relatedListGroupKey } from "@cosmicdrift/kumiko-types/screen";
import { useCallback, useEffect, useRef, useState } from "react";
import { useDispatcher } from "../context/dispatcher-context.tsx";
import type { Command, Dispatcher, DispatcherError, QueryResult } from "../headless/index.ts";
import type {
  GroupCompareTarget,
  GroupLiveView,
  RowSwap,
  ServerGroupsBuild,
} from "./list-server-groups.ts";
import { subscribeToEntities, useLiveEntitiesWithLinks } from "./live-query-entities.ts";
import { createLiveRefetchScheduler } from "./live-refetch-scheduler.ts";
import { compareRows, NOTHING_WAITING, type WaitingChanges } from "./row-comparison.ts";
import { useRefetchEvents } from "./use-refetch-events.ts";

type Row = Readonly<Record<string, unknown>>;
type Payload = Readonly<Record<string, unknown>>;

export const EMPTY_GROUP_VIEW: GroupLiveView = {
  freshGroups: new Map(),
  heldFirstPages: new Map(),
  swaps: new Map(),
};

type CompareOutcome = {
  /** The groups answer the comparison was made against; a newer one (after the click) voids it. */
  readonly base: ListAggregateResult;
  readonly view: GroupLiveView;
  readonly waiting: WaitingChanges;
  readonly totals: ListAggregateResult | undefined;
};

export type GroupedLiveCompare = {
  readonly view: GroupLiveView;
  /** The last comparison could not be made: null once one succeeds, the click or a new answer. */
  readonly error: DispatcherError | null;
  /** The click: drops the outcome, also one still on its way. */
  readonly reset: () => void;
  /** Remembers the build a comparison starts from: call it after every commit. */
  readonly record: (build: ServerGroupsBuild) => void;
  /** Reads what the current build shows. */
  readonly settle: (build: ServerGroupsBuild) => {
    readonly waiting: WaitingChanges;
    readonly totals: ListAggregateResult | undefined;
  };
};

async function askAll(
  dispatcher: Dispatcher,
  queryType: string,
  payloads: readonly Payload[],
): Promise<readonly QueryResult[]> {
  const queries: Command[] = payloads.map((payload) => ({ type: queryType, payload }));
  if (dispatcher.queryBatch !== undefined) return dispatcher.queryBatch(queries);
  return Promise.all(queries.map((query) => dispatcher.query(query.type, query.payload)));
}

function aggregateOf(result: QueryResult | undefined): ListAggregateResult | undefined {
  return result?.isSuccess === true && isListAggregateResult(result.data) ? result.data : undefined;
}

function rowsOf(result: QueryResult | undefined): readonly Row[] | undefined {
  if (!result?.isSuccess) return undefined;
  const { data } = result;
  if (typeof data !== "object" || data === null || !("rows" in data)) return undefined;
  const { rows } = data;
  return Array.isArray(rows) ? rows : undefined;
}

const keyedGroups = (groups: readonly ListAggregateGroup[]): Map<string, ListAggregateGroup> =>
  new Map(groups.map((group) => [relatedListGroupKey(group.key), group]));

type GroupsFacts = {
  readonly base: ListAggregateResult;
  readonly targets: readonly GroupCompareTarget[];
  readonly openKeys: ReadonlySet<string>;
};

type Tally = {
  added: number;
  removed: number;
  readonly addedIds: Set<string>;
  readonly removedIds: Set<string>;
  readonly swaps: Map<unknown, RowSwap>;
  readonly heldFirstPages: Map<string, readonly Row[]>;
};

function addCountChange(tally: Tally, change: number): void {
  tally.added += Math.max(change, 0);
  tally.removed += Math.max(-change, 0);
}

/** False when the rows have no usable ids and cannot be matched. */
function tallyTarget(
  target: GroupCompareTarget,
  freshRows: readonly Row[],
  countChange: number,
  tally: Tally,
): boolean {
  const comparison = compareRows({
    shown: target.shownRows,
    fresh: freshRows,
    freshLimit: target.limit,
  });
  if (comparison === null) return false;
  const loadedById = new Map(target.loadedRows.map((row) => [row["id"], row]));
  for (const row of comparison.changedRows) {
    const replaced = loadedById.get(row["id"]);
    if (replaced !== undefined) tally.swaps.set(row["id"], { replaced, row });
  }
  tally.heldFirstPages.set(target.groupKey, target.firstPageRows);
  tally.added += comparison.addedIds.size;
  tally.removed += comparison.removedIds.size;
  for (const id of comparison.addedIds) tally.addedIds.add(id);
  for (const id of comparison.removedIds) tally.removedIds.add(id);
  // Entries beyond the loaded rows only show in the group's count.
  if (comparison.addedIds.size === 0 && comparison.removedIds.size === 0) {
    addCountChange(tally, countChange);
  }
  return true;
}

function countChangeOf(
  key: string,
  fresh: ReadonlyMap<string, ListAggregateGroup>,
  base: ReadonlyMap<string, ListAggregateGroup>,
): number {
  return (fresh.get(key)?.count ?? 0) - (base.get(key)?.count ?? 0);
}

/** Null when a group's rows have no usable ids: the groups reload then, as they did before. */
function compareOpenGroups(
  facts: GroupsFacts,
  fresh: ReadonlyMap<string, ListAggregateGroup>,
  base: ReadonlyMap<string, ListAggregateGroup>,
  results: readonly QueryResult[],
): Tally | null {
  const tally: Tally = {
    added: 0,
    removed: 0,
    addedIds: new Set(),
    removedIds: new Set(),
    swaps: new Map(),
    heldFirstPages: new Map(),
  };
  for (const [index, target] of facts.targets.entries()) {
    const freshRows = rowsOf(results[index]);
    // A failed group query keeps that group as shown; the next signal asks again.
    if (freshRows === undefined) {
      tally.heldFirstPages.set(target.groupKey, target.firstPageRows);
      continue;
    }
    const countChange = countChangeOf(target.groupKey, fresh, base);
    if (!tallyTarget(target, freshRows, countChange, tally)) return null;
  }
  return tally;
}

function compareGroupSets(
  facts: GroupsFacts,
  fresh: ReadonlyMap<string, ListAggregateGroup>,
  base: ReadonlyMap<string, ListAggregateGroup>,
  tally: Tally,
): void {
  for (const [key, group] of fresh) if (!base.has(key)) tally.added += group.count;
  const compared = new Set(facts.targets.map((target) => target.groupKey));
  for (const [key, group] of base) {
    if (!fresh.has(key) && !compared.has(key)) tally.removed += group.count;
  }
  // An open group that was not compared (rows not loaded yet) only shows a changed count after the click.
  for (const key of facts.openKeys) {
    if (compared.has(key) || !fresh.has(key) || !base.has(key)) continue;
    addCountChange(tally, countChangeOf(key, fresh, base));
  }
}

type JudgedAnswers =
  /** Keeps what is shown and says so; the next signal asks again. */
  | { readonly kind: "failed"; readonly error: DispatcherError | null }
  /** Rows without a unique string id cannot be matched: the old reload stays. */
  | { readonly kind: "unmatchable" }
  | { readonly kind: "compared"; readonly outcome: CompareOutcome };

/** `results` hold the groups, the totals if asked for, then one page per compare target. */
function judgeAnswers(
  facts: GroupsFacts,
  results: readonly QueryResult[],
  withTotals: boolean,
): JudgedAnswers {
  const [groupsResult, totalsResult] = results;
  const freshGroups = aggregateOf(groupsResult);
  if (freshGroups === undefined) {
    const error = groupsResult?.isSuccess === false ? groupsResult.error : null;
    return { kind: "failed", error };
  }
  const fresh = keyedGroups(freshGroups.groups);
  const base = keyedGroups(facts.base.groups);
  const tally = compareOpenGroups(facts, fresh, base, results.slice(withTotals ? 2 : 1));
  if (tally === null) return { kind: "unmatchable" };
  compareGroupSets(facts, fresh, base, tally);
  const { added, removed, addedIds, removedIds, heldFirstPages, swaps } = tally;
  const count = added + removed;
  const unchanged = count === 0;
  const outcome: CompareOutcome = {
    base: facts.base,
    view: { freshGroups: fresh, heldFirstPages, swaps },
    waiting: unchanged ? NOTHING_WAITING : { added, removed, count, addedIds, removedIds },
    totals: unchanged && withTotals ? aggregateOf(totalsResult) : undefined,
  };
  return { kind: "compared", outcome };
}

/**
 * Runs `compare` for every live signal and once more for an answer that replaced the one a signal
 * came in for. The returned function forgets the signal.
 */
function useSignalledCompare({
  enabled,
  searchesIndex,
  liveEntities,
  groupsAnswer,
  compare,
}: {
  readonly enabled: boolean;
  readonly searchesIndex: boolean;
  readonly liveEntities: ReturnType<typeof useLiveEntitiesWithLinks>;
  readonly groupsAnswer: ListAggregateResult | undefined;
  readonly compare: (isDisposed: () => boolean) => Promise<void>;
}): () => void {
  const subscribeLive = useRefetchEvents();
  // A signal since the last click: an answer asked for before it may lack the change, and a comparison
  // with the answer it replaces is void, so the new answer is compared once more.
  const signalledRef = useRef(false);
  const triggerRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    // skip: nothing to compare against, the groups load themselves
    if (!enabled || liveEntities.length === 0) return;
    let disposed = false;
    const scheduler = createLiveRefetchScheduler(() => compare(() => disposed));
    triggerRef.current = () => scheduler.trigger();
    const unsubscribe = subscribeToEntities(
      subscribeLive,
      liveEntities,
      () => {
        signalledRef.current = true;
        scheduler.trigger();
      },
      {
        includeSearchIndexed: searchesIndex,
      },
    );
    return () => {
      disposed = true;
      triggerRef.current = null;
      unsubscribe();
      scheduler.dispose();
    };
  }, [enabled, liveEntities, subscribeLive, searchesIndex, compare]);

  useEffect(() => {
    // skip: no answer yet, or nothing changed since it was asked for
    if (groupsAnswer === undefined || !signalledRef.current) return;
    signalledRef.current = false;
    triggerRef.current?.();
  }, [groupsAnswer]);

  return useCallback(() => {
    signalledRef.current = false;
  }, []);
}

// The waiting entries belong to the first pages they were counted on: a reloaded page voids them.
function firstPagesStand(view: GroupLiveView, build: ServerGroupsBuild): boolean {
  return (build.targets ?? []).every((target) => {
    const held = view.heldFirstPages.get(target.groupKey);
    return held === undefined || held === target.firstPageRows;
  });
}

/**
 * Live signals of a grouped list: asks quietly for the groups, the totals and the first rows of every
 * open group (one batch), shows what cannot jump (closed groups' counts, swapped rows) and keeps the rest
 * behind the notice. The shown answer is replaced only by `refresh`, the click.
 */
export function useGroupedLiveCompare(args: {
  readonly queryType: string;
  readonly enabled: boolean;
  readonly searchesIndex: boolean;
  readonly groupsPayload: Payload;
  readonly totalsPayload: Payload | undefined;
  readonly groupsAnswer: ListAggregateResult | undefined;
  readonly refresh: () => void;
  /** Entities whose records the rows name (reference columns): any signal of one asks for a comparison. */
  readonly linkedEntities?: readonly string[];
}): GroupedLiveCompare {
  const { queryType, enabled, searchesIndex } = args;
  const dispatcher = useDispatcher();
  const liveEntities = useLiveEntitiesWithLinks(queryType, args.linkedEntities);
  const epochRef = useRef(0);
  const [failure, setFailure] = useState<{
    readonly base: ListAggregateResult;
    readonly error: DispatcherError;
  } | null>(null);
  const [outcome, setOutcome] = useState<CompareOutcome | null>(null);
  const factsRef = useRef<GroupsFacts | null>(null);
  const latest = { ...args, dispatcher };
  const latestRef = useRef(latest);
  latestRef.current = latest;

  const compare = useCallback(async (isDisposed: () => boolean): Promise<void> => {
    const ctx = latestRef.current;
    const facts = factsRef.current;
    // skip: no settled answer to compare with; the next one triggers again
    if (facts === null || ctx.groupsAnswer !== facts.base) return;
    const epoch = epochRef.current;
    const payloads = [
      ctx.groupsPayload,
      ...(ctx.totalsPayload === undefined ? [] : [ctx.totalsPayload]),
      ...facts.targets.map((target) => target.payload),
    ];
    // The group page queries come last so their results line up with `facts.targets`.
    const results = await askAll(ctx.dispatcher, ctx.queryType, payloads);
    // skip: the click or a newer answer came in while asking
    if (
      isDisposed() ||
      epochRef.current !== epoch ||
      latestRef.current.groupsAnswer !== facts.base
    ) {
      return;
    }
    const judged = judgeAnswers(facts, results, ctx.totalsPayload !== undefined);
    if (judged.kind === "failed") {
      if (judged.error !== null) setFailure({ base: facts.base, error: judged.error });
      return;
    }
    setFailure(null);
    if (judged.kind === "unmatchable") {
      ctx.refresh();
      return;
    }
    setOutcome(judged.outcome);
  }, []);
  const forgetSignal = useSignalledCompare({
    enabled,
    searchesIndex,
    liveEntities,
    groupsAnswer: args.groupsAnswer,
    compare,
  });

  const current = outcome !== null && outcome.base === args.groupsAnswer ? outcome : null;
  const settle = useCallback(
    (build: ServerGroupsBuild) => {
      const standing = current !== null && firstPagesStand(current.view, build) ? current : null;
      return { waiting: standing?.waiting ?? NOTHING_WAITING, totals: standing?.totals };
    },
    [current],
  );
  // Called after the commit: a render React throws away must not become the basis of a comparison.
  const record = useCallback((build: ServerGroupsBuild) => {
    const base = latestRef.current.groupsAnswer;
    factsRef.current =
      base === undefined
        ? null
        : {
            base,
            targets: build.targets ?? [],
            openKeys: new Set(
              build.groups.filter((group) => !group.collapsed).map((group) => group.key),
            ),
          };
  }, []);
  const reset = useCallback(() => {
    epochRef.current += 1;
    forgetSignal();
    setOutcome(null);
    setFailure(null);
  }, [forgetSignal]);
  const error = failure !== null && failure.base === args.groupsAnswer ? failure.error : null;
  return { view: current?.view ?? EMPTY_GROUP_VIEW, error, settle, record, reset };
}
