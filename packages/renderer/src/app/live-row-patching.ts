import type { Dispatch, SetStateAction } from "react";
import type { DispatcherError } from "../headless/index.ts";
import {
  subscribeToEntities,
  type useLiveEntitiesWithLinks,
} from "../hooks/live-query-entities.ts";
import { createLiveRefetchScheduler } from "../hooks/live-refetch-scheduler.ts";
import type { useRefetchEvents } from "../hooks/use-refetch-events.ts";
import type { LiveEvent } from "../sse/live-events.tsx";
import { judgeReferenceEvents } from "./list-reference-links.ts";
import { changedIdsOf, ownEntityNamesOf, planFor } from "./row-patch-plan.ts";
import {
  type AnswerKey,
  idsBehind,
  type NewDataState,
  type RunContext,
  type RunSink,
  runCompare,
  runPatch,
  stillCurrent,
} from "./row-patch-run.ts";
import {
  carriedReplacements,
  mergeReplacements,
  type ReplacementState,
} from "./row-replacements.ts";

export type TotalState = AnswerKey & { readonly total: number };

export type ErrorState = AnswerKey & { readonly error: DispatcherError };

export type PendingWork = {
  readonly events: readonly LiveEvent[];
  /** Judge the standing notice even without a new event. */
  readonly judgeNotice: boolean;
};
export const NO_WORK: PendingWork = { events: [], judgeNotice: false };
export const hasWork = (work: PendingWork): boolean => work.events.length > 0 || work.judgeNotice;

/** The hook's refs and setters a live run reads from and writes to. */
type PatchTargets = {
  readonly latestRef: { readonly current: RunContext & { readonly pageLoading: boolean } };
  readonly pending: { current: PendingWork };
  // Written by the run itself: a follow-up run starts in a microtask, before any render shows its predecessor's result.
  readonly newDataRef: { current: NewDataState | null };
  readonly triggerRef: { current: (() => void) | null };
  readonly setReplacementState: Dispatch<SetStateAction<ReplacementState>>;
  readonly setNewData: Dispatch<SetStateAction<NewDataState | null>>;
  readonly setTotalState: Dispatch<SetStateAction<TotalState | null>>;
  readonly setErrorState: Dispatch<SetStateAction<ErrorState | null>>;
  readonly setUnshownChanges: Dispatch<SetStateAction<number>>;
};

type LiveSource = {
  readonly liveEntities: ReturnType<typeof useLiveEntitiesWithLinks>;
  readonly subscribeLive: ReturnType<typeof useRefetchEvents>;
  readonly searchesIndex: boolean;
};

/** Subscribes to the list's live signals and patches the shown rows; returns the teardown. */
export function startLivePatching(source: LiveSource, targets: PatchTargets): () => void {
  const { latestRef, pending, newDataRef, triggerRef } = targets;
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
    const reloadAutomatically = async (): Promise<void> => {
      await ctx.reloadFirstPage();
      if (!stale()) enqueue(workAfterReload(ctx, events, ownEntityNames));
    };
    const sink = createRunSink(ctx, targets, { stale, reloadAutomatically });
    const standing = stillCurrent(newDataRef.current, ctx);
    const plan = planFor(ctx, judged, idsBehind(standing));
    if (plan.kind === "reload" || (plan.kind === "compare" && ctx.rows.length === 0)) {
      await sink.reloadAutomatically();
    } else if (plan.kind === "compare") {
      await runCompare(ctx, sink);
    } else if (ctx.entityName !== undefined) {
      const batch = { entityName: ctx.entityName, plan, events: judged.rest, standing };
      await runPatch(ctx, sink, batch);
    }
  };

  const scheduler = createLiveRefetchScheduler(run);
  triggerRef.current = scheduler.trigger;
  const unsubscribe = subscribeToEntities(
    source.subscribeLive,
    source.liveEntities,
    (event) => enqueue({ events: [event], judgeNotice: false }),
    { includeSearchIndexed: source.searchesIndex },
  );
  return () => {
    disposed = true;
    triggerRef.current = null;
    unsubscribe();
    scheduler.dispose();
    pending.current = NO_WORK;
  };
}

// A foreign event reloads the first page only. Own changes of the same batch may lie on a later page, and
// the standing notice may just have become visible, so both are judged once more. That run holds own events
// only and never comes back here, so there is no loop.
function workAfterReload(
  ctx: RunContext,
  events: readonly LiveEvent[],
  ownEntityNames: ReadonlySet<string>,
): PendingWork {
  const own = events.filter((event) => changedIdsOf(event, ownEntityNames) !== undefined);
  return ctx.infinite && own.length < events.length ? { events: own, judgeNotice: true } : NO_WORK;
}

function createRunSink(
  ctx: RunContext,
  targets: PatchTargets,
  run: Pick<RunSink, "stale" | "reloadAutomatically">,
): RunSink {
  const { resetKey, answerToken } = ctx;
  return {
    ...run,
    answerIsCurrent: () => targets.latestRef.current.answerToken === answerToken,
    storeRows: (changedRows) =>
      targets.setReplacementState((prev) => ({
        fieldsKey: ctx.fieldsKey,
        answerToken,
        byId: mergeReplacements(carriedReplacements(prev, ctx), changedRows),
      })),
    showWaiting: (waitingNow) => {
      targets.newDataRef.current = waitingNow;
      targets.setNewData(waitingNow);
    },
    showError: (error) => {
      targets.setErrorState(error === null ? null : { resetKey, answerToken, error });
    },
    noteUnshownChange: () => targets.setUnshownChanges((count) => count + 1),
    showTotal: (total) => {
      if (total !== undefined) targets.setTotalState({ resetKey, answerToken, total });
    },
  };
}
