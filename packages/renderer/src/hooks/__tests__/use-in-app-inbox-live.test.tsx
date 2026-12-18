import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import {
  IN_APP_NOTIFICATION_DELIVERED_EVENT,
  IN_APP_NOTIFICATION_QUERIES,
} from "@cosmicdrift/kumiko-types/in-app-notification-types";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import {
  PageVisibilityProvider,
  type PageVisibilityState,
} from "../../context/page-visibility-context.tsx";
import { type LiveEventSubscriber, LiveEventsProvider } from "../../index.ts";
import { createMockDispatcher } from "../../testing.ts";
import { LIVE_REFETCH_COALESCE_MS } from "../live-refetch-scheduler.ts";
import { useInAppInbox } from "../use-in-app-inbox.ts";

function setup() {
  const listeners = new Set<Parameters<LiveEventSubscriber>[1]>();
  const subscribe: LiveEventSubscriber = (entity, listener) => {
    if (entity !== IN_APP_NOTIFICATION_DELIVERED_EVENT) return () => {};
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  const deliver = (): void => {
    for (const listener of listeners) {
      listener({
        type: IN_APP_NOTIFICATION_DELIVERED_EVENT,
        data: {
          aggregateType: IN_APP_NOTIFICATION_DELIVERED_EVENT,
          eventType: "delivered",
          createdAt: "2026-01-01T00:00:00.000Z",
        },
      });
    }
  };

  let visibility: PageVisibilityState = "visible";
  const visibilityListeners = new Set<() => void>();
  const store = {
    getSnapshot: () => visibility,
    subscribe: (listener: () => void) => {
      visibilityListeners.add(listener);
      return () => visibilityListeners.delete(listener);
    },
  };
  const show = async (next: PageVisibilityState): Promise<void> => {
    visibility = next;
    await act(async () => {
      for (const listener of visibilityListeners) listener();
    });
  };

  let countCalls = 0;
  const dispatcher = createMockDispatcher({
    query: async (type) => {
      if (type === IN_APP_NOTIFICATION_QUERIES.unreadCount) {
        countCalls += 1;
        return { isSuccess: true, data: { count: countCalls } };
      }
      return { isSuccess: true, data: { rows: [], nextCursor: null } };
    },
  });
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <DispatcherProvider dispatcher={dispatcher}>
      <PageVisibilityProvider value={store}>
        <LiveEventsProvider value={subscribe}>{children}</LiveEventsProvider>
      </PageVisibilityProvider>
    </DispatcherProvider>
  );
  return { wrapper, deliver, show, countCalls: () => countCalls };
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

describe("useInAppInbox live", () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  test("a burst of notifications reloads the bell once", async () => {
    const { wrapper, deliver, countCalls } = setup();
    renderHook(() => useInAppInbox(false), { wrapper });
    await advance(0);
    expect(countCalls()).toBe(1);

    for (let i = 0; i < 5; i += 1) deliver();
    await advance(LIVE_REFETCH_COALESCE_MS);

    expect(countCalls()).toBe(2);
  });

  test("opening the bell before the coalesce window ends does not drop the pending reload", async () => {
    const { wrapper, deliver, countCalls } = setup();
    const { rerender } = renderHook(({ open }) => useInAppInbox(open), {
      wrapper,
      initialProps: { open: false },
    });
    await advance(0);
    expect(countCalls()).toBe(1);

    deliver();
    rerender({ open: true });
    await advance(LIVE_REFETCH_COALESCE_MS);

    expect(countCalls()).toBe(2);
  });

  test("a hidden tab loads nothing and catches up once on return", async () => {
    const { wrapper, deliver, show, countCalls } = setup();
    const { result } = renderHook(() => useInAppInbox(false), { wrapper });
    await advance(0);
    expect(countCalls()).toBe(1);

    await show("hidden");
    for (let i = 0; i < 5; i += 1) deliver();
    await advance(LIVE_REFETCH_COALESCE_MS * 4);
    expect(countCalls()).toBe(1);

    await show("visible");
    await advance(LIVE_REFETCH_COALESCE_MS);

    expect(countCalls()).toBe(2);
    expect(result.current.unreadCount).toBe(2);
  });

  test("a hidden tab that saw no notification does not reload on return", async () => {
    const { wrapper, show, countCalls } = setup();
    renderHook(() => useInAppInbox(false), { wrapper });
    await advance(0);

    await show("hidden");
    await show("visible");
    await advance(LIVE_REFETCH_COALESCE_MS);

    expect(countCalls()).toBe(1);
  });
});
