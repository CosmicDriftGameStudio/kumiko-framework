import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import { act, render, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import type { Command, Dispatcher, QueryResult } from "../../headless/index.ts";
import {
  LIVE_RESYNC_EVENT_TYPE,
  type LiveEventSubscriber,
  LiveEventsProvider,
} from "../../index.ts";
import { createMockDispatcher } from "../../testing.ts";
import { LIVE_REFETCH_COALESCE_MS } from "../live-refetch-scheduler.ts";
import { useQuery } from "../use-query.ts";

const INVOICES = "f:query:invoice:count";
const ORDERS = "f:query:order:count";
const CUSTOMERS = "f:query:customer:count";

function createLiveFeed(): {
  subscribe: LiveEventSubscriber;
  emit: (entity: string) => void;
} {
  const listeners = new Map<string, Set<() => void>>();
  return {
    subscribe: (entity, listener) => {
      const set = listeners.get(entity) ?? new Set();
      listeners.set(entity, set);
      const wrapped = () =>
        listener({
          type: entity,
          data: {
            aggregateType: entity,
            eventType: LIVE_RESYNC_EVENT_TYPE,
            createdAt: "2026-01-01T00:00:00.000Z",
          },
        });
      set.add(wrapped);
      return () => set.delete(wrapped);
    },
    emit: (entity) => {
      for (const listener of listeners.get(entity) ?? []) listener();
    },
  };
}

function wrapperFor(dispatcher: Dispatcher, subscribe: LiveEventSubscriber) {
  return ({ children }: { readonly children: ReactNode }) => (
    <DispatcherProvider dispatcher={dispatcher}>
      <LiveEventsProvider value={subscribe}>{children}</LiveEventsProvider>
    </DispatcherProvider>
  );
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

function count(n: number): QueryResult {
  return { isSuccess: true, data: { n } };
}

// Answers every query with the number of requests so far, so a reload shows up in the data.
function createBatchSpy(overrides: (query: Command) => QueryResult | undefined = () => undefined) {
  const requests: Command[][] = [];
  const singles: string[] = [];
  const dispatcher = createMockDispatcher({
    query: async (type) => {
      singles.push(type);
      return count(singles.length);
    },
    queryBatch: async (queries) => {
      requests.push([...queries]);
      return queries.map((query) => overrides(query) ?? count(requests.length));
    },
  });
  return { dispatcher, requests, singles };
}

function renderCounters(
  dispatcher: Dispatcher,
  feed: ReturnType<typeof createLiveFeed>,
  types: readonly string[],
) {
  return renderHook(
    () => types.map((type) => useQuery<{ n: number }>(type, {}, { live: true, batch: true })),
    { wrapper: wrapperFor(dispatcher, feed.subscribe) },
  );
}

function Counter({ type }: { readonly type: string }): ReactNode {
  useQuery(type, {}, { batch: true });
  return null;
}

describe("useQuery batch", () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  test("hooks mounting in the same tick share one request, each reads its own slot", async () => {
    const { dispatcher, requests, singles } = createBatchSpy((query) =>
      query.type === ORDERS ? count(20) : undefined,
    );
    const { result } = renderCounters(dispatcher, createLiveFeed(), [INVOICES, ORDERS, CUSTOMERS]);
    await advance(0);

    expect(requests).toHaveLength(1);
    expect(requests[0]?.map((query) => query.type)).toEqual([INVOICES, ORDERS, CUSTOMERS]);
    expect(singles).toEqual([]);
    expect(result.current.map((hook) => hook.data)).toEqual([{ n: 1 }, { n: 20 }, { n: 1 }]);
    expect(result.current.every((hook) => !hook.loading)).toBe(true);
  });

  test("a failed slot only fails its own hook", async () => {
    const { dispatcher } = createBatchSpy((query) =>
      query.type === ORDERS
        ? {
            isSuccess: false,
            error: {
              code: "forbidden",
              httpStatus: 403,
              i18nKey: "errors.forbidden",
              message: "no",
            },
          }
        : undefined,
    );
    const { result } = renderCounters(dispatcher, createLiveFeed(), [INVOICES, ORDERS, CUSTOMERS]);
    await advance(0);

    expect(result.current.map((hook) => hook.error?.code ?? null)).toEqual([
      null,
      "forbidden",
      null,
    ]);
    expect(result.current[0]?.data).toEqual({ n: 1 });
    expect(result.current[1]?.data).toBeNull();
    expect(result.current[2]?.data).toEqual({ n: 1 });
  });

  test("a rejecting queryBatch fails every waiting hook instead of leaving them loading", async () => {
    const dispatcher = createMockDispatcher({
      queryBatch: async () => {
        throw new Error("wrapper broke the contract");
      },
    });
    const { result } = renderCounters(dispatcher, createLiveFeed(), [INVOICES, ORDERS]);
    await advance(0);

    expect(result.current.map((hook) => hook.error?.code ?? null)).toEqual([
      "network_error",
      "network_error",
    ]);
    expect(result.current.every((hook) => !hook.loading)).toBe(true);
  });

  test("a live event reloads only the affected queries, in one request", async () => {
    const { dispatcher, requests } = createBatchSpy();
    const feed = createLiveFeed();
    const { result } = renderCounters(dispatcher, feed, [INVOICES, ORDERS, CUSTOMERS]);
    await advance(0);
    expect(requests).toHaveLength(1);

    feed.emit("invoice");
    await advance(LIVE_REFETCH_COALESCE_MS);

    expect(requests).toHaveLength(2);
    expect(requests[1]?.map((query) => query.type)).toEqual([INVOICES]);
    expect(result.current.map((hook) => hook.data)).toEqual([{ n: 2 }, { n: 1 }, { n: 1 }]);
  });

  test("events on several entities inside the window leave as one request; a burst on one entity too", async () => {
    const { dispatcher, requests } = createBatchSpy();
    const feed = createLiveFeed();
    renderCounters(dispatcher, feed, [INVOICES, ORDERS, CUSTOMERS]);
    await advance(0);

    for (let i = 0; i < 5; i++) feed.emit("invoice");
    feed.emit("order");
    await advance(LIVE_REFETCH_COALESCE_MS);

    expect(requests).toHaveLength(2);
    expect(requests[1]?.map((query) => query.type).sort()).toEqual([INVOICES, ORDERS].sort());
  });

  test("a dispatcher without queryBatch loads each query on its own", async () => {
    const singles: string[] = [];
    const dispatcher = createMockDispatcher({
      query: async (type) => {
        singles.push(type);
        return count(1);
      },
    });
    const { result } = renderCounters(dispatcher, createLiveFeed(), [INVOICES, ORDERS]);
    await advance(0);

    expect(singles).toEqual([INVOICES, ORDERS]);
    expect(result.current.map((hook) => hook.data)).toEqual([{ n: 1 }, { n: 1 }]);
  });

  test("queries without batch stay single requests next to batched ones", async () => {
    const { dispatcher, requests, singles } = createBatchSpy();
    renderHook(
      () => [
        useQuery(INVOICES, {}, { batch: true }),
        useQuery(ORDERS, {}, { batch: true }),
        useQuery(CUSTOMERS, {}),
      ],
      { wrapper: wrapperFor(dispatcher, createLiveFeed().subscribe) },
    );
    await advance(0);

    expect(requests).toHaveLength(1);
    expect(requests[0]).toHaveLength(2);
    expect(singles).toEqual([CUSTOMERS]);
  });

  test("the request is cancelled only once every query in it is gone", async () => {
    const signals: AbortSignal[] = [];
    const dispatcher = createMockDispatcher({
      queryBatch: (_queries, opts) => {
        if (opts?.signal) signals.push(opts.signal);
        return new Promise(() => {});
      },
    });
    const Wrapper = wrapperFor(dispatcher, createLiveFeed().subscribe);
    const view = (types: readonly string[]) => (
      <Wrapper>
        {types.map((type) => (
          <Counter key={type} type={type} />
        ))}
      </Wrapper>
    );
    const { rerender, unmount } = render(view([INVOICES, ORDERS]));
    await advance(0);

    expect(signals).toHaveLength(1);
    rerender(view([ORDERS]));
    await advance(0);
    expect(signals[0]?.aborted).toBe(false);
    unmount();
    await advance(0);
    expect(signals[0]?.aborted).toBe(true);
  });
});
