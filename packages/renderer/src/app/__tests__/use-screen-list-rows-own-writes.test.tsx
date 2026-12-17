import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { DispatcherProvider, useDispatcher } from "../../context/dispatcher-context.tsx";
import { OWN_WRITE_WINDOW_MS, withOwnWriteMemory } from "../../context/own-writes.ts";
import { LIVE_REFETCH_COALESCE_MS } from "../../hooks/live-refetch-scheduler.ts";
import { NOTHING_WAITING, type WaitingChanges } from "../../hooks/row-comparison.ts";
import type { ListAggregates } from "../../hooks/use-list-aggregates.ts";
import { type LiveEventSubscriber, LiveEventsProvider } from "../../index.ts";
import { createMockDispatcher } from "../../testing.ts";
import { AppFeaturesProvider } from "../app-features-context.tsx";
import type { FeatureSchema } from "../feature-schema.ts";
import { useScreenListRows } from "../use-screen-list-rows.ts";

const QUERY_TYPE = "ps:query:incident:list";
const ENTITY = "incident";
const PAYLOAD = { limit: 20 };

const features: readonly FeatureSchema[] = [
  { featureName: "ps", entities: {}, screens: [], queryLiveEntities: { [QUERY_TYPE]: [ENTITY] } },
];

const ungrouped: ListAggregates = {
  grouped: false,
  rows: [],
  groupPages: {
    queryType: QUERY_TYPE,
    requests: [],
    onResult: () => {},
    refreshNonce: 0,
    resetKey: "",
  },
  refresh: () => {},
  loading: false,
  error: null,
};

function setup(aggregates: ListAggregates = ungrouped) {
  const server = { ids: ["a", "b"] };
  let listener: Parameters<LiveEventSubscriber>[1] | undefined;
  const subscribe: LiveEventSubscriber = (entity, next) => {
    if (entity === ENTITY) listener = next;
    return () => {};
  };
  const dispatcher = createMockDispatcher({
    query: (_type, payload) => {
      const filters = isPlainObject(payload) ? payload["filters"] : undefined;
      const filter = Array.isArray(filters) ? filters[0] : undefined;
      const wanted = isPlainObject(filter) ? filter["value"] : undefined;
      const ids = Array.isArray(wanted)
        ? server.ids.filter((id) => wanted.includes(id))
        : server.ids;
      return {
        isSuccess: true,
        data: { rows: ids.map((id) => ({ id, version: 1 })), nextCursor: null },
      };
    },
    write: (_type, payload) => ({
      isSuccess: true,
      data: isPlainObject(payload) ? payload["answer"] : {},
    }),
  });
  const remembering = withOwnWriteMemory(dispatcher);
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <DispatcherProvider dispatcher={remembering}>
      <AppFeaturesProvider features={features}>
        <LiveEventsProvider value={subscribe}>{children}</LiveEventsProvider>
      </AppFeaturesProvider>
    </DispatcherProvider>
  );
  const seenCounts: number[] = [];
  const hook = renderHook(
    ({ shown }: { readonly shown: ListAggregates }) => {
      const list = useScreenListRows({
        queryType: QUERY_TYPE,
        payload: PAYLOAD,
        infinite: false,
        aggregates: shown,
        patchEntityName: ENTITY,
      });
      seenCounts.push(list.waiting.count);
      return { list, dispatcher: useDispatcher() };
    },
    { wrapper, initialProps: { shown: aggregates } },
  );
  return {
    hook,
    seenCounts,
    ids: () => hook.result.current.list.rows.map((row) => row["id"]),
    change: (ids: string[], changedId: string) => {
      server.ids = ids;
      listener?.({
        type: ENTITY,
        data: {
          id: changedId,
          aggregateType: ENTITY,
          eventType: "incident.changed",
          createdAt: "2026-01-01T00:00:00.000Z",
        },
      });
    },
    write: (payload: unknown) =>
      act(async () => {
        await hook.result.current.dispatcher.write("ps:write:incident:open", payload);
      }),
  };
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

async function settle(): Promise<void> {
  await advance(LIVE_REFETCH_COALESCE_MS);
  for (let round = 0; round < 4; round++) await advance(0);
}

describe("what this session wrote itself", () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  test("a created entry appears without a click, and the notice never shows", async () => {
    const list = setup();
    await advance(0);

    await list.write({ title: "Ausfall", answer: { id: "n" } });
    list.change(["n", "a", "b"], "n");
    await settle();

    expect(list.ids()).toEqual(["n", "a", "b"]);
    expect(Math.max(...list.seenCounts)).toBe(0);
  });

  test("the signal may arrive before the write is answered", async () => {
    const list = setup();
    await advance(0);

    list.change(["n", "a", "b"], "n");
    await settle();
    expect(list.ids()).toEqual(["a", "b"]);
    await list.write({ answer: { id: "n" } });
    await settle();

    expect(list.ids()).toEqual(["n", "a", "b"]);
    expect(list.hook.result.current.list.waiting.count).toBe(0);
  });

  test("an entry that leaves the list through the own write goes at once, whatever key names it", async () => {
    const list = setup();
    await advance(0);

    await list.write({ incidentId: "a", answer: {} });
    list.change(["b"], "a");
    await settle();

    expect(list.ids()).toEqual(["b"]);
  });

  test("someone else's entry waits behind the notice, also right after an own write", async () => {
    const list = setup();
    await advance(0);

    await list.write({ answer: { id: "mine" } });
    list.change(["theirs", "a", "b"], "theirs");
    await settle();

    expect(list.ids()).toEqual(["a", "b"]);
    expect(list.hook.result.current.list.waiting).toMatchObject({ added: 1, count: 1 });
  });

  test("after the window a change to the same record counts as someone else's", async () => {
    const list = setup();
    await advance(0);

    await list.write({ id: "a", answer: {} });
    await advance(OWN_WRITE_WINDOW_MS);
    list.change(["b"], "a");
    await settle();

    expect(list.ids()).toEqual(["a", "b"]);
    expect(list.hook.result.current.list.waiting.removed).toBe(1);
  });

  test("a new group is only counted: right after an own write the groups reload", async () => {
    let shown = 0;
    const groupedWith = (waiting: WaitingChanges): ListAggregates => ({
      ...ungrouped,
      grouped: true,
      calm: { waiting, error: null, show: async () => void shown++ },
    });
    const list = setup(groupedWith(NOTHING_WAITING));
    const oneMore = groupedWith({ ...NOTHING_WAITING, added: 1, count: 1 });

    list.hook.rerender({ shown: oneMore });
    expect(shown).toBe(0);
    await list.write({ answer: { id: "n" } });

    expect(shown).toBe(1);
    expect(list.hook.result.current.list.waiting.count).toBe(0);
  });
});
