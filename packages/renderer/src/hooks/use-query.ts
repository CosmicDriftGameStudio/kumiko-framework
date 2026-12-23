import { type QueryContract, qualifiedNameOf } from "@cosmicdrift/kumiko-types/handler-contract";
import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import { useAppFeatures } from "../app/app-features-context.tsx";
import { useQueryHub } from "../context/dispatcher-context.tsx";
import { usePageVisibility } from "../context/page-visibility-context.tsx";
import { isValidConcurrency } from "../context/query-entry.ts";
import {
  type QueryEntryState,
  type QueryLoadOutcome,
  queryHubKey,
  selectQueryData,
} from "../context/query-hub.ts";
import type { DispatcherError } from "../headless/index.ts";
import { useLiveEntitiesForQuery, warnDeadLiveQuery } from "./live-query-entities.ts";
import { useRefetchEvents } from "./use-refetch-events.ts";

export { entityFromQueryType } from "./live-query-entities.ts";

// React wrapper around the query hub of the DispatcherProvider. Hooks with the
// same type and serialized payload share one state per key: one request on
// mount, one per polling tick and live refetch, and a refetch from any hook
// updates all of them. The state is held only while a hook is subscribed
// (unless the provider asks the hub to retain answers); `refetch` reloads after a mutation.
//
// Cancellation lives in the hub: a newer fetch aborts the older one's network
// call, and the last unsubscribe aborts whatever is still running.
//
// Result shape modeled on the dispatcher's own QueryResult: callers branch on
// `loading | data | error` without undefined-juggling. The first render is
// `loading: true, data: null, error: null`. After an error, the last data stays.

export type UseQueryResult<TData> = {
  readonly data: TData | null;
  readonly error: DispatcherError | null;
  readonly loading: boolean;
  readonly refetch: () => Promise<void>;
};

type RefetchOutcome = {
  // `refetch` that also says whether a fresh answer arrived, for a caller that must not go on without one.
  readonly refetchWithOutcome: () => Promise<QueryLoadOutcome>;
};

type AnswerCount = {
  // Counts answers when the hook was asked to `trackAnswers`, else 0.
  readonly answerSeq: number;
  // Time (ms) of the last successful answer for the shown data; null before the first one.
  readonly answeredAt: number | null;
};

export type UseQueryOptions = {
  // When false, skips the automatic fetch-on-mount and re-fetch on
  // dep-change. Useful for lazy queries that only run after a user
  // action. `refetch()` still works as an imperative trigger.
  readonly enabled?: boolean;
  // When true, subscribe to SSE events and refetch on any
  // create/update/delete/restore event of the query's entities: the one parsed
  // from the `<feature>:query:<entity>:<verb>` type plus the handler's
  // `liveEntities` (projected into FeatureSchema.queryLiveEntities, read via
  // useAppFeatures — without an AppFeaturesProvider only the parsed one).
  readonly live?: boolean;
  // Re-runs the query every N ms while enabled. Ticks are silent (no
  // `loading` flip) and skipped while a fetch is still in flight. Only
  // timers are used, so it behaves the same on web and React Native.
  readonly refetchIntervalMs?: number;
  // Caps simultaneous dispatcher.query calls for this query name across
  // all hooks under the same DispatcherProvider; extra requests wait in
  // line (loading stays true). A hook that unmounts or refetches while
  // waiting leaves the line without taking a slot. Unset = no cap.
  readonly concurrency?: number;
  // Reads only this top-level field of the answer; hooks with the same type
  // and payload share one request whatever their resultField.
  readonly resultField?: string;
  // Bundles the query with the other batch queries of the same moment into one request, live
  // refetches included. For many small queries side by side, like menu counters; without
  // dispatcher or server support each one is its own request.
  readonly batch?: boolean;
  // Re-renders on every successful answer, also one that equals the data already shown, and
  // exposes the count as `answerSeq`. Without it an unchanged answer wakes nobody.
  readonly trackAnswers?: boolean;
};

const NO_SUBSCRIPTION = (): (() => void) => () => {};
const NO_ANSWERS = (): number => 0;

export function useQuery<TPayload, TResult>(
  contract: QueryContract<TPayload, TResult>,
  payload: NoInfer<TPayload>,
  options?: UseQueryOptions,
): UseQueryResult<TResult> & AnswerCount & RefetchOutcome;
export function useQuery<TData = unknown>(
  type: string,
  payload: unknown,
  options?: UseQueryOptions,
): UseQueryResult<TData> & AnswerCount & RefetchOutcome;
export function useQuery<TData>(
  target: string | QueryContract<unknown, TData>,
  payload: unknown,
  options: UseQueryOptions = {},
): UseQueryResult<TData> & AnswerCount & RefetchOutcome {
  const type = qualifiedNameOf(target);
  const hub = useQueryHub();
  const {
    enabled = true,
    live = false,
    refetchIntervalMs,
    concurrency,
    resultField,
    batch = false,
    trackAnswers = false,
  } = options;
  const validConcurrency = isValidConcurrency(concurrency) ? concurrency : undefined;

  // Serialize payload so object-identity-changes across renders (the
  // caller building a fresh `{}` every render) don't loop.
  const payloadKey = JSON.stringify(payload);
  const key = queryHubKey(type, payloadKey);
  const payloadRef = useRef(payload);
  payloadRef.current = payload;

  // Must run before the polling and live effects: its subscribe effect creates the hub entry they use.
  const subscribe = useCallback(
    (listener: () => void) =>
      hub.subscribe(
        key,
        {
          type,
          payload: payloadRef.current,
          concurrency: validConcurrency,
          autoLoad: enabled,
          batch,
        },
        listener,
      ),
    [hub, key, type, enabled, validConcurrency, batch],
  );
  const getSnapshot = useCallback(() => hub.getState(key), [hub, key]);
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  // A payload change keeps showing the previous key's answer until the new one settles.
  const lastSettled = useRef<QueryEntryState | undefined>(undefined);
  if (state?.settled === true) lastSettled.current = state;
  const shown = state?.settled === true ? state : lastSettled.current;

  const subscribeAnswers = useCallback(
    (listener: () => void) =>
      trackAnswers ? hub.subscribeAnswers(key, listener) : NO_SUBSCRIPTION(),
    [hub, key, trackAnswers],
  );
  const readAnswerSeq = useCallback(
    () => (trackAnswers ? hub.getAnswerSeq(key) : NO_ANSWERS()),
    [hub, key, trackAnswers],
  );
  const answerSeq = useSyncExternalStore(subscribeAnswers, readAnswerSeq, readAnswerSeq);

  const refetch = useCallback((): Promise<void> => hub.load(key, "refetch"), [hub, key]);
  const refetchWithOutcome = useCallback(
    (): Promise<QueryLoadOutcome> => hub.loadWithOutcome(key, "refetch"),
    [hub, key],
  );

  const pageVisibility = usePageVisibility();
  useEffect(() => {
    // skip: polling off or disabled query
    if (!enabled || refetchIntervalMs === undefined) return;
    // skip: non-positive or non-finite interval disables polling
    if (!Number.isFinite(refetchIntervalMs) || refetchIntervalMs <= 0) return;
    const tick = (): void => {
      // skip: nobody sees the page, the return to the page retries
      if (pageVisibility.getSnapshot() === "hidden") return;
      void hub.load(key, "poll");
    };
    const timer = setInterval(tick, refetchIntervalMs);
    const unsubscribe = pageVisibility.subscribe(tick);
    return () => {
      clearInterval(timer);
      unsubscribe();
    };
  }, [enabled, refetchIntervalMs, hub, key, pageVisibility]);

  // Live mode: the hub opens one SSE subscription per key and refetches on events.
  const subscribeLive = useRefetchEvents();
  const liveEntities = useLiveEntitiesForQuery(type);
  const features = useAppFeatures();
  useEffect(() => {
    if (live && enabled) warnDeadLiveQuery(type, features);
  }, [live, enabled, type, features]);
  useEffect(() => {
    // skip: live mode or query disabled, no SSE subscription needed
    if (!live || !enabled) return;
    // skip: no entity to listen on, nothing to subscribe to
    if (liveEntities.length === 0) return;
    return hub.watchLive(key, subscribeLive, liveEntities);
  }, [live, enabled, liveEntities, hub, key, subscribeLive]);

  return {
    data: shown ? selectQueryData<TData>(shown, resultField) : null,
    error: shown?.error ?? null,
    loading: state === undefined ? enabled : state.loading,
    // Read at render time: an error or any state change redraws, an unchanged answer wakes nobody.
    answeredAt: state?.settled === true && state.hasData ? hub.getAnsweredAt(key) : null,
    refetch,
    refetchWithOutcome,
    answerSeq,
  };
}
