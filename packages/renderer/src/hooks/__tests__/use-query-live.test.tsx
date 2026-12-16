import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import {
  PageVisibilityProvider,
  type PageVisibilityState,
} from "../../context/page-visibility-context.tsx";
import type { Dispatcher, QueryResult } from "../../headless/index.ts";
import {
  LIVE_RESYNC_EVENT_TYPE,
  type LiveEventSubscriber,
  LiveEventsProvider,
  SEARCH_INDEXED_EVENT_TYPE,
} from "../../index.ts";
import { createMockDispatcher } from "../../testing.ts";
import { LIVE_REFETCH_COALESCE_MS } from "../live-refetch-scheduler.ts";
import { useQuery } from "../use-query.ts";

const QUERY_TYPE = "f:query:invoice:list";

function createLiveFeed(): {
  subscribe: LiveEventSubscriber;
  emit: (entity: string, eventType?: string) => void;
} {
  const listeners = new Map<string, Set<(eventType: string) => void>>();
  return {
    subscribe: (entity, listener) => {
      const set = listeners.get(entity) ?? new Set();
      listeners.set(entity, set);
      const wrapped = (eventType: string) =>
        listener({
          type: entity,
          data: {
            aggregateType: entity,
            eventType,
            createdAt: "2026-01-01T00:00:00.000Z",
          },
        });
      set.add(wrapped);
      return () => set.delete(wrapped);
    },
    emit: (entity, eventType = LIVE_RESYNC_EVENT_TYPE) => {
      for (const listener of listeners.get(entity) ?? []) listener(eventType);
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

function createFakePageVisibility() {
  let visibility: PageVisibilityState = "visible";
  const listeners = new Set<() => void>();
  return {
    listeners,
    store: {
      getSnapshot: () => visibility,
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    show: async (next: PageVisibilityState): Promise<void> => {
      visibility = next;
      await act(async () => {
        for (const listener of listeners) listener();
      });
    },
  };
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

function success(n: number): QueryResult {
  return { isSuccess: true, data: { n } };
}

describe("useQuery live refetch", () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  test("a burst of events inside the window triggers one refetch", async () => {
    let calls = 0;
    const dispatcher = createMockDispatcher({
      query: async () => {
        calls += 1;
        return success(calls);
      },
    });
    const feed = createLiveFeed();
    const { result } = renderHook(() => useQuery<{ n: number }>(QUERY_TYPE, {}, { live: true }), {
      wrapper: wrapperFor(dispatcher, feed.subscribe),
    });
    await advance(0);
    expect(calls).toBe(1);

    for (let i = 0; i < 5; i++) feed.emit("invoice");
    expect(calls).toBe(1);
    await advance(LIVE_REFETCH_COALESCE_MS);

    expect(calls).toBe(2);
    expect(result.current.data).toEqual({ n: 2 });
  });

  test("a hidden page does not refetch and catches up with one refetch when it is shown", async () => {
    let calls = 0;
    const dispatcher = createMockDispatcher({
      query: async () => {
        calls += 1;
        return success(calls);
      },
    });
    const feed = createLiveFeed();
    const { show, store, listeners } = createFakePageVisibility();
    const Wrapper = wrapperFor(dispatcher, feed.subscribe);
    const { unmount } = renderHook(() => useQuery(QUERY_TYPE, {}, { live: true }), {
      wrapper: ({ children }: { readonly children: ReactNode }) => (
        <PageVisibilityProvider value={store}>
          <Wrapper>{children}</Wrapper>
        </PageVisibilityProvider>
      ),
    });
    await advance(0);
    expect(calls).toBe(1);

    await show("hidden");
    for (let i = 0; i < 20; i++) {
      feed.emit("invoice", "invoice.updated");
      await advance(LIVE_REFETCH_COALESCE_MS);
    }
    expect(calls).toBe(1);

    await show("visible");
    await advance(LIVE_REFETCH_COALESCE_MS);
    expect(calls).toBe(2);

    // Nothing changed while hidden: showing the page again costs no request.
    await show("hidden");
    await show("visible");
    await advance(LIVE_REFETCH_COALESCE_MS * 4);
    expect(calls).toBe(2);

    feed.emit("invoice", "invoice.updated");
    await advance(LIVE_REFETCH_COALESCE_MS);
    expect(calls).toBe(3);

    unmount();
    expect(listeners.size).toBe(0);
  });

  test.each([
    ["without a search term stays idle", {}, [SEARCH_INDEXED_EVENT_TYPE], 1],
    ["with a search term refetches once", { search: "acme" }, [SEARCH_INDEXED_EVENT_TYPE], 2],
    [
      "refetches once after a write and its index signal",
      {},
      ["invoice.updated", SEARCH_INDEXED_EVENT_TYPE],
      2,
    ],
  ])("after a hidden phase a query %s", async (_name, payload, missedEventTypes, expectedCalls) => {
    let calls = 0;
    const dispatcher = createMockDispatcher({
      query: async () => {
        calls += 1;
        return success(calls);
      },
    });
    const feed = createLiveFeed();
    const { show, store } = createFakePageVisibility();
    const Wrapper = wrapperFor(dispatcher, feed.subscribe);
    renderHook(() => useQuery(QUERY_TYPE, payload, { live: true }), {
      wrapper: ({ children }: { readonly children: ReactNode }) => (
        <PageVisibilityProvider value={store}>
          <Wrapper>{children}</Wrapper>
        </PageVisibilityProvider>
      ),
    });
    await advance(0);
    await show("hidden");
    for (const eventType of missedEventTypes) feed.emit("invoice", eventType);
    await show("visible");
    await advance(LIVE_REFETCH_COALESCE_MS);
    expect(calls).toBe(expectedCalls);
  });

  test("the index-commit signal refetches a query with a search term", async () => {
    let calls = 0;
    const dispatcher = createMockDispatcher({
      query: async () => {
        calls += 1;
        return success(calls);
      },
    });
    const feed = createLiveFeed();
    renderHook(() => useQuery<{ n: number }>(QUERY_TYPE, { search: "acme" }, { live: true }), {
      wrapper: wrapperFor(dispatcher, feed.subscribe),
    });
    await advance(0);
    expect(calls).toBe(1);

    feed.emit("invoice", SEARCH_INDEXED_EVENT_TYPE);
    await advance(LIVE_REFETCH_COALESCE_MS);

    expect(calls).toBe(2);
  });

  test("the index-commit signal is ignored without a search term", async () => {
    let calls = 0;
    const dispatcher = createMockDispatcher({
      query: async () => {
        calls += 1;
        return success(calls);
      },
    });
    const feed = createLiveFeed();
    renderHook(() => useQuery<{ n: number }>(QUERY_TYPE, { search: "  " }, { live: true }), {
      wrapper: wrapperFor(dispatcher, feed.subscribe),
    });
    await advance(0);
    expect(calls).toBe(1);

    feed.emit("invoice", SEARCH_INDEXED_EVENT_TYPE);
    await advance(LIVE_REFETCH_COALESCE_MS);
    expect(calls).toBe(1);

    feed.emit("invoice");
    await advance(LIVE_REFETCH_COALESCE_MS);
    expect(calls).toBe(2);
  });

  test("the live refetch runs in the background without a loading flip", async () => {
    const dispatcher = createMockDispatcher({ query: async () => success(1) });
    const feed = createLiveFeed();
    const { result } = renderHook(() => useQuery(QUERY_TYPE, {}, { live: true }), {
      wrapper: wrapperFor(dispatcher, feed.subscribe),
    });
    await advance(0);

    feed.emit("invoice");
    await act(async () => {
      jest.advanceTimersByTime(LIVE_REFETCH_COALESCE_MS - 1);
    });
    expect(result.current.loading).toBe(false);
    feed.emit("invoice");
    await advance(LIVE_REFETCH_COALESCE_MS);
    expect(result.current.loading).toBe(false);
  });

  test("events during an in-flight refetch queue exactly one follow-up", async () => {
    const pending: Array<(result: QueryResult) => void> = [];
    let calls = 0;
    const dispatcher = createMockDispatcher({
      query: async () => {
        calls += 1;
        if (calls === 1) return success(calls);
        return new Promise<QueryResult>((resolve) => pending.push(resolve));
      },
    });
    const feed = createLiveFeed();
    renderHook(() => useQuery(QUERY_TYPE, {}, { live: true }), {
      wrapper: wrapperFor(dispatcher, feed.subscribe),
    });
    await advance(0);

    feed.emit("invoice");
    await advance(LIVE_REFETCH_COALESCE_MS);
    expect(calls).toBe(2);

    feed.emit("invoice");
    feed.emit("invoice");
    feed.emit("invoice");
    await advance(LIVE_REFETCH_COALESCE_MS * 4);
    expect(calls).toBe(2);

    await act(async () => {
      pending[0]?.(success(2));
    });
    expect(calls).toBe(3);

    await act(async () => {
      pending[1]?.(success(3));
    });
    await advance(LIVE_REFETCH_COALESCE_MS * 4);
    expect(calls).toBe(3);
  });

  test("a failed refetch keeps the last data and reports the error", async () => {
    let calls = 0;
    const dispatcher = createMockDispatcher({
      query: async () => {
        calls += 1;
        if (calls === 1) return success(1);
        return {
          isSuccess: false,
          error: {
            code: "internal_error",
            httpStatus: 500,
            i18nKey: "errors.internal",
            message: "boom",
          },
        };
      },
    });
    const feed = createLiveFeed();
    const { result } = renderHook(() => useQuery<{ n: number }>(QUERY_TYPE, {}, { live: true }), {
      wrapper: wrapperFor(dispatcher, feed.subscribe),
    });
    await advance(0);

    feed.emit("invoice");
    await advance(LIVE_REFETCH_COALESCE_MS);

    expect(result.current.data).toEqual({ n: 1 });
    expect(result.current.error?.code).toBe("internal_error");
    expect(result.current.loading).toBe(false);
  });

  test("unmounting drops a pending coalesced refetch", async () => {
    let calls = 0;
    const dispatcher = createMockDispatcher({
      query: async () => {
        calls += 1;
        return success(calls);
      },
    });
    const feed = createLiveFeed();
    const { unmount } = renderHook(() => useQuery(QUERY_TYPE, {}, { live: true }), {
      wrapper: wrapperFor(dispatcher, feed.subscribe),
    });
    await advance(0);

    feed.emit("invoice");
    unmount();
    await advance(LIVE_REFETCH_COALESCE_MS * 4);

    expect(calls).toBe(1);
  });
});
