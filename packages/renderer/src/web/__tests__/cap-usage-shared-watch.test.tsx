import { afterEach, describe, expect, test } from "bun:test";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import { useCapUsage } from "../../hooks/use-create-cap-reached.ts";
import { type LiveEvent, LiveEventsProvider } from "../../sse/live-events.tsx";
import { cleanup, createMockDispatcher, render, waitFor } from "./test-utils.tsx";

afterEach(cleanup);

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
    await waitFor(() => expect(usageRequests).toBe(1));
    const event = (aggregateType: string): LiveEvent => ({
      type: "entity",
      data: { aggregateType, eventType: `${aggregateType}.created`, createdAt: "2026-01-01" },
    });
    for (const entity of ["note", "task"]) {
      for (const emit of listeners.get(entity) ?? []) emit(event(entity));
    }
    await waitFor(() => expect(usageRequests).toBe(2));
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(usageRequests).toBe(2);
  });
});
