import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import { LIVE_REFETCH_MAX_GAP_MS } from "../../hooks/live-refetch-scheduler.ts";
import { useCapUsage } from "../../hooks/use-create-cap-reached.ts";
import { type LiveEvent, LiveEventsProvider } from "../../sse/live-events.tsx";
import { act, cleanup, createMockDispatcher, render } from "./test-utils.tsx";

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  cleanup();
  jest.useRealTimers();
});

async function advance(ms: number): Promise<void> {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

function Watcher({ entity }: { readonly entity: string }): null {
  useCapUsage(true, [entity]);
  return null;
}

describe("cap usage live reload", () => {
  test("two views on different entities share one reload per burst and each hears its own entity", async () => {
    let usageRequests = 0;
    const listeners = new Map<string, Set<(event: LiveEvent) => void>>();
    const dispatcher = createMockDispatcher({
      query: async () => {
        usageRequests += 1;
        return { isSuccess: true, data: { rows: [] } };
      },
    });
    render(
      <LiveEventsProvider
        value={(entity, listener) => {
          const set = listeners.get(entity) ?? new Set();
          set.add(listener);
          listeners.set(entity, set);
          return () => set.delete(listener);
        }}
      >
        <DispatcherProvider dispatcher={dispatcher}>
          <Watcher entity="note" />
          <Watcher entity="task" />
        </DispatcherProvider>
      </LiveEventsProvider>,
    );
    await advance(0);
    expect(usageRequests).toBe(1);
    const event = (aggregateType: string): LiveEvent => ({
      type: "entity",
      data: { aggregateType, eventType: `${aggregateType}.created`, createdAt: "2026-01-01" },
    });
    for (const entity of ["note", "task"]) {
      for (const emit of listeners.get(entity) ?? []) emit(event(entity));
    }
    await advance(LIVE_REFETCH_MAX_GAP_MS);
    expect(usageRequests).toBe(2);
    await advance(LIVE_REFETCH_MAX_GAP_MS);
    expect(usageRequests).toBe(2);
  });

  test("a 403 on the usage stops the live reloads", async () => {
    let usageRequests = 0;
    const listeners = new Set<(event: LiveEvent) => void>();
    const everRegistered: ((event: LiveEvent) => void)[] = [];
    const dispatcher = createMockDispatcher({
      query: async () => {
        usageRequests += 1;
        return {
          isSuccess: false,
          error: { code: "forbidden", httpStatus: 403, i18nKey: "errors.forbidden", message: "no" },
        };
      },
    });
    render(
      <LiveEventsProvider
        value={(_entity, listener) => {
          listeners.add(listener);
          everRegistered.push(listener);
          return () => listeners.delete(listener);
        }}
      >
        <DispatcherProvider dispatcher={dispatcher}>
          <Watcher entity="note" />
        </DispatcherProvider>
      </LiveEventsProvider>,
    );
    await advance(0);
    expect(usageRequests).toBe(1);
    expect(everRegistered.length).toBeGreaterThan(0);
    expect(listeners.size).toBe(0);
    for (const emit of everRegistered) {
      emit({
        type: "entity",
        data: { aggregateType: "note", eventType: "note.created", createdAt: "2026-01-01" },
      });
    }
    await advance(LIVE_REFETCH_MAX_GAP_MS);
    expect(usageRequests).toBe(1);
  });
});
