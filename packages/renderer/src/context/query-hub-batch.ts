import { buildNetworkError } from "../headless/dispatcher/network-error.ts";
import type { Command, Dispatcher, QueryResult } from "../headless/index.ts";
import {
  createLiveRefetchScheduler,
  type LiveRefetchScheduler,
} from "../hooks/live-refetch-scheduler.ts";

type Ticket = {
  readonly query: Command;
  readonly signal: AbortSignal;
  readonly settle: (result: QueryResult) => void;
};

export type QueryBatchCollector = {
  // Resolves with this query's slot of the one request that carries every query enqueued in the same tick.
  readonly enqueue: (type: string, payload: unknown, signal: AbortSignal) => Promise<QueryResult>;
};

const ABORTED_RESULT: QueryResult = {
  isSuccess: false,
  error: {
    code: "aborted",
    httpStatus: 0,
    i18nKey: "dispatcher.errors.aborted",
    message: "request was aborted",
  },
};

export function createQueryBatchCollector(
  queryBatch: NonNullable<Dispatcher["queryBatch"]>,
): QueryBatchCollector {
  let pending: Ticket[] = [];

  async function flush(): Promise<void> {
    const tickets = pending;
    pending = [];
    const live = tickets.filter((ticket) => !ticket.signal.aborted);
    for (const ticket of tickets) if (ticket.signal.aborted) ticket.settle(ABORTED_RESULT);
    // skip: every caller gave up before the flush, no request needed
    if (live.length === 0) return;

    // The request is only cancelled once nobody waits for any of its slots.
    const ctrl = new AbortController();
    let waiting = live.length;
    for (const ticket of live) {
      ticket.signal.addEventListener(
        "abort",
        () => {
          waiting -= 1;
          if (waiting === 0) ctrl.abort();
        },
        { once: true },
      );
    }
    let results: readonly QueryResult[];
    try {
      results = await queryBatch(
        live.map((ticket) => ticket.query),
        { signal: ctrl.signal },
      );
    } catch (cause) {
      // Wrapper dispatchers may reject despite the never-rejects contract; nobody may stay loading.
      const failure: QueryResult = { isSuccess: false, error: buildNetworkError(cause) };
      for (const ticket of live) ticket.settle(failure);
      return;
    }
    for (const [index, ticket] of live.entries()) {
      ticket.settle(results[index] ?? ABORTED_RESULT);
    }
  }

  return {
    enqueue(type, payload, signal) {
      return new Promise<QueryResult>((resolve) => {
        if (pending.length === 0) queueMicrotask(() => void flush());
        pending.push({ query: { type, payload }, signal, settle: resolve });
      });
    },
  };
}

// One coalescing scheduler for all batched live entries: an event marks the affected
// entries, and the single trailing run reloads exactly those, so they leave as one request.
// A single marked key follows its own `batch` option: a batch of one only adds the envelope.
export function createBatchLiveReloader(reload: (key: string, alone: boolean) => Promise<void>): {
  readonly forKey: (key: string) => LiveRefetchScheduler;
} {
  const marked = new Set<string>();
  const shared = createLiveRefetchScheduler(async () => {
    const keys = [...marked];
    marked.clear();
    await Promise.all(keys.map((key) => reload(key, keys.length === 1)));
  });
  return {
    forKey: (key) => ({
      trigger: () => {
        marked.add(key);
        shared.trigger();
      },
      dispose: () => {
        marked.delete(key);
      },
    }),
  };
}
