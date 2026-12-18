import type { Dispatcher, DispatcherError, QueryResult } from "../headless/index.ts";
import { isRecord } from "../headless/is-record.ts";
import { payloadHasSearchTerm, subscribeToEntities } from "../hooks/live-query-entities.ts";
import {
  createLiveRefetchScheduler,
  type LiveRefetchScheduler,
} from "../hooks/live-refetch-scheduler.ts";
import type { LiveEventSubscriber } from "../sse/live-events.tsx";
import { createBatchLiveReloader, createQueryBatchCollector } from "./query-hub-batch.ts";
import type { QueryPools, QuerySlot } from "./query-pool.ts";
import { shareStructure } from "./share-structure.ts";

export type QueryEntryState = {
  // undefined until the first success
  readonly data: unknown;
  readonly hasData: boolean;
  readonly error: DispatcherError | null;
  readonly loading: boolean;
  // true after the first success or non-abort error
  readonly settled: boolean;
};

export type QueryLoadMode = "mount" | "refetch" | "poll" | "live";

/** "answered": a fresh answer for this key arrived, from this request or the one that replaced it. */
export type QueryLoadOutcome = "answered" | "failed";

export type QueryHubRequest = {
  readonly type: string;
  readonly payload: unknown;
  readonly concurrency: number | undefined;
  readonly autoLoad: boolean;
  // Loads together with the other batch entries of the same tick when the dispatcher can batch.
  readonly batch: boolean;
};

export type QueryHub = {
  readonly subscribe: (key: string, request: QueryHubRequest, listener: () => void) => () => void;
  readonly getState: (key: string) => QueryEntryState | undefined;
  // Counts every successful answer, also one that equals the shown data and therefore wakes no
  // state listener. For code that must react to "an answer arrived" and not to "data changed".
  readonly getAnswerSeq: (key: string) => number;
  // Time (ms) of the last successful answer, kept current also when the data stayed the same; null before the first.
  readonly getAnsweredAt: (key: string) => number | null;
  readonly subscribeAnswers: (key: string, listener: () => void) => () => void;
  readonly load: (key: string, mode: QueryLoadMode) => Promise<void>;
  // Like `load`, but says whether a fresh answer arrived; a replaced request reports its successor's.
  readonly loadWithOutcome: (key: string, mode: QueryLoadMode) => Promise<QueryLoadOutcome>;
  // Reloads every mounted query of this type whatever its payload; for a writer that sits beside the list it changes.
  readonly reloadType: (type: string) => Promise<void>;
  readonly watchLive: (
    key: string,
    subscribeLive: LiveEventSubscriber,
    liveEntities: readonly string[],
  ) => () => void;
};

// How a load leaves: by the entry's own `batch` option, or always through the collector.
type Route = "default" | "collected";

type Run = {
  readonly ctrl: AbortController;
  readonly route: Route;
  // Only requests started in the same synchronous pass can be joined by a refetch.
  joinable: boolean;
  promise: Promise<QueryLoadOutcome>;
};

type LiveWatch = {
  watchers: number;
  readonly scheduler: LiveRefetchScheduler;
};

type Entry = {
  readonly request: QueryHubRequest;
  state: QueryEntryState;
  answerSeq: number;
  answeredAt: number | null;
  readonly listeners: Set<() => void>;
  readonly answerListeners: Set<() => void>;
  refCount: number;
  running: Run | undefined;
  live: LiveWatch | undefined;
};

const EMPTY_STATE: QueryEntryState = {
  data: undefined,
  hasData: false,
  error: null,
  loading: false,
  settled: false,
};

export function isValidConcurrency(value: number | undefined): value is number {
  return value !== undefined && Number.isFinite(value) && value >= 1;
}

export function queryHubKey(type: string, payloadKey: string): string {
  return `${type}\n${payloadKey}`;
}

export function selectQueryData<TData>(
  state: QueryEntryState,
  resultField: string | undefined,
): TData | null {
  if (!state.hasData) return null;
  const value =
    resultField === undefined
      ? state.data
      : isRecord(state.data)
        ? state.data[resultField]
        : undefined;
  if (value === undefined || value === null) return null;
  return value as TData; // @cast-boundary engine-payload: hub caches untyped query results shared by hooks with different TData
}

export type QueryHubOptions = {
  // How many entries with data stay in memory after their last unsubscribe, oldest dropped first.
  // RAM only, never persisted. 0 keeps the web behaviour: an entry lives while a hook uses it.
  readonly retainedAnswers?: number;
};

// A refusal says the old data must not be shown any more, whatever it was answered before.
export function isAccessRefusal(error: DispatcherError): boolean {
  return error.httpStatus === 401 || error.httpStatus === 403 || error.httpStatus === 404;
}

export function createQueryHub(
  dispatcher: Dispatcher,
  pools: QueryPools,
  options: QueryHubOptions = {},
): QueryHub {
  const { retainedAnswers = 0 } = options;
  const entries = new Map<string, Entry>();
  // Keys of entries nobody is subscribed to, in the order they were let go.
  const retained = new Set<string>();
  const collector =
    dispatcher.queryBatch === undefined
      ? undefined
      : createQueryBatchCollector(dispatcher.queryBatch.bind(dispatcher));
  const batchLive = createBatchLiveReloader((key, alone) =>
    load(key, "live", alone ? "default" : "collected"),
  );

  function setState(entry: Entry, state: QueryEntryState): void {
    entry.state = state;
    for (const listener of [...entry.listeners]) listener();
  }

  function send(
    request: QueryHubRequest,
    route: Route,
    signal: AbortSignal,
  ): Promise<QueryResult<unknown>> {
    const { type, payload, concurrency, batch } = request;
    const collected = route === "collected" || (route === "default" && batch);
    return collected && collector !== undefined && !isValidConcurrency(concurrency)
      ? collector.enqueue(type, payload, signal)
      : dispatcher.query(type, payload, { signal });
  }

  function settleAnswer(entry: Entry, answer: unknown): void {
    const { state } = entry;
    // An unchanged answer keeps the old reference, so nobody redraws or reloads what depends on it.
    const data = state.hasData ? shareStructure(state.data, answer) : answer;
    entry.answerSeq += 1;
    entry.answeredAt = Date.now();
    const unchanged =
      state.hasData &&
      state.data === data &&
      state.error === null &&
      !state.loading &&
      state.settled;
    if (!unchanged) {
      setState(entry, { data, hasData: true, error: null, loading: false, settled: true });
    }
    for (const listener of [...entry.answerListeners]) listener();
  }

  // A replaced request ends with whatever its successor brings: its own caller still wants a fresh answer.
  function outcomeOfSuccessor(entry: Entry, run: Run): Promise<QueryLoadOutcome> {
    const successor = entry.running;
    return successor === undefined || successor === run
      ? Promise.resolve("failed")
      : successor.promise;
  }

  async function execute(entry: Entry, run: Run): Promise<QueryLoadOutcome> {
    const { ctrl } = run;
    const { type, concurrency } = entry.request;
    let slot: QuerySlot | null = null;
    let result: QueryResult<unknown>;
    try {
      if (isValidConcurrency(concurrency)) {
        slot = await pools.acquire(type, Math.floor(concurrency), ctrl.signal);
        // skip: aborted while queued, the superseding run owns the state
        if (slot === null) return outcomeOfSuccessor(entry, run);
        // skip: slot granted just as the run was superseded, finally frees it
        if (ctrl.signal.aborted) return outcomeOfSuccessor(entry, run);
      }
      result = await send(entry.request, run.route, ctrl.signal);
    } finally {
      slot?.release();
      if (entry.running === run) entry.running = undefined;
    }
    // skip: a newer run already superseded this one, don't clobber its state
    if (ctrl.signal.aborted) return outcomeOfSuccessor(entry, run);
    if (result.isSuccess) {
      settleAnswer(entry, result.data);
      return "answered";
    }
    // skip: a cancelled request, the newer run replaces this result
    if (result.error.code === "aborted") return outcomeOfSuccessor(entry, run);
    settleFailure(entry, result.error);
    return "failed";
  }

  function settleFailure(entry: Entry, error: DispatcherError): void {
    if (retainedAnswers > 0 && isAccessRefusal(error)) {
      entry.answeredAt = null;
      setState(entry, { ...EMPTY_STATE, error, settled: true });
      return;
    }
    setState(entry, { ...entry.state, error, loading: false, settled: true });
  }

  function start(entry: Entry, background: boolean, route: Route): Promise<QueryLoadOutcome> {
    const run: Run = {
      ctrl: new AbortController(),
      route,
      joinable: true,
      promise: Promise.resolve("failed"),
    };
    entry.running = run;
    queueMicrotask(() => {
      run.joinable = false;
    });
    if (!background) setState(entry, { ...entry.state, loading: true });
    run.promise = execute(entry, run);
    return run.promise;
  }

  function load(key: string, mode: QueryLoadMode, route: Route = "default"): Promise<void> {
    return loadWithOutcome(key, mode, route).then(() => undefined);
  }

  function loadWithOutcome(
    key: string,
    mode: QueryLoadMode,
    route: Route = "default",
  ): Promise<QueryLoadOutcome> {
    const entry = entries.get(key);
    if (entry === undefined) return Promise.resolve("failed");
    const { running } = entry;
    if (running !== undefined) {
      if (mode === "mount" || mode === "poll") return running.promise;
      if (running.joinable) return running.promise;
      running.ctrl.abort();
    }
    const background =
      mode === "poll" || mode === "live" || (mode === "mount" && entry.state.hasData);
    return start(entry, background, route);
  }

  function release(key: string, entry: Entry): void {
    entry.refCount -= 1;
    if (entry.refCount > 0) return;
    // Deferred so StrictMode and a resubscribe on option change keep the entry.
    queueMicrotask(() => {
      if (entry.refCount > 0 || entries.get(key) !== entry) return;
      entry.running?.ctrl.abort();
      entry.live?.scheduler.dispose();
      entry.live = undefined;
      if (retainedAnswers > 0 && entry.state.hasData) {
        // The next subscriber starts from the old data, a failure of the abandoned request must not show.
        entry.state = { ...entry.state, error: null, loading: false };
        retained.delete(key);
        retained.add(key);
        for (const oldest of retained) {
          if (retained.size <= retainedAnswers) break;
          retained.delete(oldest);
          entries.delete(oldest);
        }
        return;
      }
      entries.delete(key);
    });
  }

  return {
    subscribe(key, request, listener) {
      let entry = entries.get(key);
      const wasRetained = retained.delete(key);
      // A subscriber that loads on demand gets no reload, so it must not mistake old data for an answer.
      const kept = wasRetained && request.autoLoad ? entry : undefined;
      if (entry === undefined || wasRetained) {
        entry = {
          request,
          state: kept?.state ?? EMPTY_STATE,
          answerSeq: kept?.answerSeq ?? 0,
          answeredAt: kept?.answeredAt ?? null,
          listeners: new Set(),
          answerListeners: new Set(),
          refCount: 0,
          running: undefined,
          live: undefined,
        };
        entries.set(key, entry);
      }
      entry.refCount += 1;
      entry.listeners.add(listener);
      if (request.autoLoad) void load(key, "mount");
      const joined = entry;
      return () => {
        joined.listeners.delete(listener);
        release(key, joined);
      };
    },

    getState: (key) => entries.get(key)?.state,

    getAnswerSeq: (key) => entries.get(key)?.answerSeq ?? 0,

    getAnsweredAt: (key) => entries.get(key)?.answeredAt ?? null,

    subscribeAnswers(key, listener) {
      const entry = entries.get(key);
      if (entry === undefined) return () => {};
      entry.answerListeners.add(listener);
      return () => {
        entry.answerListeners.delete(listener);
      };
    },

    load: (key, mode) => load(key, mode),

    loadWithOutcome: (key, mode) => loadWithOutcome(key, mode),

    async reloadType(type) {
      const keys = [...entries]
        // An idle entry (autoLoad off, never answered) belongs to an owner that loads it on demand.
        .filter(
          ([, entry]) =>
            entry.refCount > 0 &&
            entry.request.type === type &&
            (entry.request.autoLoad || entry.state.hasData),
        )
        .map(([key]) => key);
      await Promise.all(keys.map((key) => load(key, "refetch")));
    },

    // Every watcher of a key listens on its own entities but they share one scheduler, so one
    // event burst is one request however many views watch the key.
    watchLive(key, subscribeLive, liveEntities) {
      const entry = entries.get(key);
      if (entry === undefined) return () => {};
      if (entry.live === undefined) {
        entry.live = {
          watchers: 0,
          // Every live refetch without a concurrency cap leaves in the shared batch, whatever the
          // entry's `batch` option: one signal then costs one request for all side queries of the page.
          scheduler:
            collector !== undefined && !isValidConcurrency(entry.request.concurrency)
              ? batchLive.forKey(key)
              : createLiveRefetchScheduler(() => load(key, "live")),
        };
      }
      const watch = entry.live;
      watch.watchers += 1;
      const unsubscribe = subscribeToEntities(
        subscribeLive,
        liveEntities,
        watch.scheduler.trigger,
        {
          includeSearchIndexed: payloadHasSearchTerm(entry.request.payload),
        },
      );
      return () => {
        unsubscribe();
        watch.watchers -= 1;
        if (watch.watchers > 0 || entry.live !== watch) return;
        watch.scheduler.dispose();
        entry.live = undefined;
      };
    },
  };
}
