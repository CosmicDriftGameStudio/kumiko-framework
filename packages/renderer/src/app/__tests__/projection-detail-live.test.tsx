import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import type { ProjectionDetailScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import { LIVE_REFETCH_COALESCE_MS } from "../../hooks/live-refetch-scheduler.ts";
import { useQuery } from "../../hooks/use-query.ts";
import {
  LIVE_RESYNC_EVENT_TYPE,
  type LiveEventSubscriber,
  LiveEventsProvider,
} from "../../index.ts";
import { createMockDispatcher, type MockQueryHandler } from "../../testing.ts";
import type { NavApi } from "../nav.tsx";
import { useProjectionDetailData } from "../use-projection-detail-data.ts";

type QueryFn = MockQueryHandler;
type QueryResult = Awaited<ReturnType<QueryFn>>;

function createLiveFeed(): { subscribe: LiveEventSubscriber; emit: (entity: string) => void } {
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

const nav = { searchParams: {} } as unknown as NavApi;

function screenWith(live: boolean | undefined): ProjectionDetailScreenDefinition {
  return {
    id: "run",
    type: "projectionDetail",
    query: "readiness:query:probe-run:latest-summary",
    singleton: true,
    ...(live !== undefined && { live }),
    layout: { sections: [] },
  };
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

function renderDetail(live: boolean | undefined) {
  let calls = 0;
  const dispatcher = createMockDispatcher({
    query: (async () => {
      calls += 1;
      return { isSuccess: true, data: { id: "r1", okCount: calls } } as unknown as QueryResult;
    }) as unknown as QueryFn,
  });
  const feed = createLiveFeed();
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <DispatcherProvider dispatcher={dispatcher}>
      <LiveEventsProvider value={feed.subscribe}>{children}</LiveEventsProvider>
    </DispatcherProvider>
  );
  const hook = renderHook(
    () =>
      useProjectionDetailData({
        screen: screenWith(live),
        nav,
        effectiveEntityId: undefined,
      }),
    { wrapper },
  );
  return { hook, feed, calls: () => calls };
}

describe("projectionDetail live", () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  test("by default an entity event refetches the record and reloads the related lists", async () => {
    const { hook, feed, calls } = renderDetail(undefined);
    await advance(0);
    expect(hook.result.current.reloadNonce).toBe(0);

    feed.emit("probe-run");
    await advance(LIVE_REFETCH_COALESCE_MS);

    expect(calls()).toBe(2);
    expect(hook.result.current.detailQuery.data).toEqual({ id: "r1", okCount: 2 });
    expect(hook.result.current.reloadNonce).toBe(1);
  });

  test("a live answer that equals the shown record redraws nothing and leaves the related lists alone", async () => {
    let calls = 0;
    const dispatcher = createMockDispatcher({
      query: (async () => {
        calls += 1;
        return { isSuccess: true, data: { id: "r1", okCount: 1 } } as unknown as QueryResult;
      }) as unknown as QueryFn,
    });
    const feed = createLiveFeed();
    let renders = 0;
    const hook = renderHook(
      () => {
        renders += 1;
        return useProjectionDetailData({
          screen: screenWith(true),
          nav,
          effectiveEntityId: undefined,
        });
      },
      {
        wrapper: ({ children }: { readonly children: ReactNode }) => (
          <DispatcherProvider dispatcher={dispatcher}>
            <LiveEventsProvider value={feed.subscribe}>{children}</LiveEventsProvider>
          </DispatcherProvider>
        ),
      },
    );
    await advance(0);
    const shownRecord = hook.result.current.detailQuery.data;
    const rendersBefore = renders;

    feed.emit("probe-run");
    await advance(LIVE_REFETCH_COALESCE_MS);

    expect(calls).toBe(2);
    expect(hook.result.current.detailQuery.data).toBe(shownRecord);
    expect(hook.result.current.reloadNonce).toBe(0);
    expect(renders).toBe(rendersBefore);
  });

  test("with live: false an entity event changes nothing", async () => {
    const { hook, feed, calls } = renderDetail(false);
    await advance(0);

    feed.emit("probe-run");
    await advance(LIVE_REFETCH_COALESCE_MS);

    expect(calls()).toBe(1);
    expect(hook.result.current.reloadNonce).toBe(0);
  });

  test("with live: false a reload after a write refetches the record and reloads the related lists once", async () => {
    const { hook, calls } = renderDetail(false);
    await advance(0);

    await act(async () => {
      await hook.result.current.reloadDetail();
    });

    expect(calls()).toBe(2);
    expect(hook.result.current.detailQuery.data).toEqual({ id: "r1", okCount: 2 });
    expect(hook.result.current.reloadNonce).toBe(1);
  });

  test("with live: false a record another hook on the same query loads reseeds the form", async () => {
    let calls = 0;
    const dispatcher = createMockDispatcher({
      query: (async () => {
        calls += 1;
        return { isSuccess: true, data: { id: "r1", okCount: calls } } as unknown as QueryResult;
      }) as unknown as QueryFn,
    });
    const screen = screenWith(false);
    const wrapper = ({ children }: { readonly children: ReactNode }) => (
      <DispatcherProvider dispatcher={dispatcher}>{children}</DispatcherProvider>
    );
    const hook = renderHook(
      () => ({
        detail: useProjectionDetailData({ screen, nav, effectiveEntityId: undefined }),
        sibling: useQuery(screen.query, {}),
      }),
      { wrapper },
    );
    await advance(0);
    expect(hook.result.current.detail.reloadNonce).toBe(0);

    await act(async () => {
      await hook.result.current.sibling.refetch();
    });

    expect(hook.result.current.detail.detailQuery.data).toEqual({ id: "r1", okCount: 2 });
    expect(hook.result.current.detail.reloadNonce).toBe(1);
  });
});
