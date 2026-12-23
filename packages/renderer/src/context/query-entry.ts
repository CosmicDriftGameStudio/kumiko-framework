import type { Dispatcher, DispatcherError, QueryResult } from "../headless/index.ts";
import type { LiveRefetchScheduler } from "../hooks/live-refetch-scheduler.ts";
import type { QueryEntryState, QueryHubRequest, QueryLoadOutcome } from "./query-hub.ts";
import type { createQueryBatchCollector } from "./query-hub-batch.ts";
import type { QueryPools, QuerySlot } from "./query-pool.ts";
import { shareStructure } from "./share-structure.ts";

// How a load leaves: by the entry's own `batch` option, or always through the collector.
export type Route = "default" | "collected";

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

export type Entry = {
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

// A refusal says the old data must not be shown any more, whatever it was answered before.
export function isAccessRefusal(error: DispatcherError): boolean {
  return error.httpStatus === 401 || error.httpStatus === 403 || error.httpStatus === 404;
}

export function createEntry(request: QueryHubRequest, kept: Entry | undefined): Entry {
  return {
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
}

function setState(entry: Entry, state: QueryEntryState): void {
  entry.state = state;
  for (const listener of [...entry.listeners]) listener();
}

export function createRunStarter({
  dispatcher,
  pools,
  collector,
  retainedAnswers,
}: {
  readonly dispatcher: Dispatcher;
  readonly pools: QueryPools;
  readonly collector: ReturnType<typeof createQueryBatchCollector> | undefined;
  readonly retainedAnswers: number;
}) {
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

  return start;
}
