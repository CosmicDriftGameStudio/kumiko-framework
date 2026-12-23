import { describe, expect, test } from "bun:test";
import { sleep } from "@cosmicdrift/kumiko-testing/helpers";
import {
  DispatcherProvider,
  type LiveEvent,
  type LiveEventSubscriber,
  LiveEventsProvider,
  useQuery,
} from "../../index.ts";
import { act, createMockDispatcher, render, waitFor } from "./test-utils.tsx";

// Fake LiveEventSubscriber for testing. It collects subscribers so the test can call
// `inject(type, data)` to trigger matching listeners. Unlike the old
// `__injectLiveEvent` seams in the module singleton, the fake lives in the provider
// tree, matching the production pattern.
function makeFakeLiveEvents(): {
  subscriber: LiveEventSubscriber;
  inject: (type: string, data: LiveEvent["data"]) => void;
} {
  const listeners = new Set<{ entity: string; cb: (e: LiveEvent) => void }>();
  return {
    subscriber: (entity, cb) => {
      const entry = { entity, cb };
      listeners.add(entry);
      return () => {
        listeners.delete(entry);
      };
    },
    inject: (type, data) => {
      for (const l of listeners) {
        if (l.entity === data.aggregateType) l.cb({ type, data });
      }
    },
  };
}

function Probe({ live }: { readonly live: boolean }): React.ReactElement {
  const q = useQuery<{ count: number }>("tasks:query:task:list", {}, { live });
  return <div data-testid="probe">{q.data?.count ?? "loading"}</div>;
}

/** Each query answers with the number of queries run so far. */
function renderProbe(live: boolean) {
  let calls = 0;
  const dispatcher = createMockDispatcher({
    query: async () => {
      calls += 1;
      return { isSuccess: true, data: { count: calls } };
    },
  });
  const fake = makeFakeLiveEvents();
  const { getByTestId } = render(
    <DispatcherProvider dispatcher={dispatcher}>
      <LiveEventsProvider value={fake.subscriber}>
        <Probe live={live} />
      </LiveEventsProvider>
    </DispatcherProvider>,
  );
  const inject = (entity: string) =>
    fake.inject(`${entity}.created`, {
      id: "e1",
      aggregateType: entity,
      version: 1,
      eventType: "updated",
      createdAt: "",
    });
  return { inject, shown: () => getByTestId("probe").textContent, calls: () => calls };
}

describe("useQuery live-mode", () => {
  test("live=true: injected event triggert refetch", async () => {
    const probe = renderProbe(true);
    await waitFor(() => expect(probe.shown()).toBe("1"));

    act(() => {
      probe.inject("task");
    });

    await waitFor(() => expect(probe.shown()).toBe("2"));
  });

  test.each<[string, boolean, string]>([
    ["live=false ignores an event of the query entity", false, "task"],
    ["live=true ignores an event of another entity", true, "note"],
  ])("%s: no refetch", async (_name, live, entity) => {
    const probe = renderProbe(live);
    await waitFor(() => expect(probe.shown()).toBe("1"));

    probe.inject(entity);

    // Window for an unwanted second refetch; calls must stay at 1.
    await sleep(50);
    expect(probe.shown()).toBe("1");
    expect(probe.calls()).toBe(1);
  });
});
