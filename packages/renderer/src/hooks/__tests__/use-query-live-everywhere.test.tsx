import { afterEach, beforeEach, describe, expect, jest, spyOn, test } from "bun:test";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { AppFeaturesProvider } from "../../app/app-features-context.tsx";
import type { FeatureSchema } from "../../app/feature-schema.ts";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import type { Command, Dispatcher, QueryResult } from "../../headless/index.ts";
import {
  LIVE_RESYNC_EVENT_TYPE,
  type LiveEventSubscriber,
  LiveEventsProvider,
} from "../../index.ts";
import { createMockDispatcher } from "../../testing.ts";
import { taskEntity } from "../../web/__tests__/test-utils.tsx";
import { resetDeadLiveWarnings } from "../live-query-entities.ts";
import { LIVE_REFETCH_COALESCE_MS } from "../live-refetch-scheduler.ts";
import { useQuery } from "../use-query.ts";

const LIST = "f:query:invoice:list";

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

function wrapperFor(
  dispatcher: Dispatcher,
  subscribe: LiveEventSubscriber,
  features?: readonly FeatureSchema[],
) {
  return ({ children }: { readonly children: ReactNode }) => {
    const live = <LiveEventsProvider value={subscribe}>{children}</LiveEventsProvider>;
    return (
      <DispatcherProvider dispatcher={dispatcher}>
        {features === undefined ? (
          live
        ) : (
          <AppFeaturesProvider features={features}>{live}</AppFeaturesProvider>
        )}
      </DispatcherProvider>
    );
  };
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

const ok = (data: unknown): QueryResult => ({ isSuccess: true, data });
const failure: QueryResult = {
  isSuccess: false,
  error: { code: "boom", httpStatus: 500, i18nKey: "errors.boom", message: "boom" },
};

describe("hub: an unchanged answer", () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  function renderCounted(answers: QueryResult[]) {
    let call = 0;
    const dispatcher = createMockDispatcher({
      query: async () => answers[Math.min(call++, answers.length - 1)] ?? ok(null),
    });
    const feed = createLiveFeed();
    let renders = 0;
    const hook = renderHook(
      () => {
        renders += 1;
        return useQuery<{ rows: { id: string }[] }>(LIST, {}, { live: true, trackAnswers: false });
      },
      { wrapper: wrapperFor(dispatcher, feed.subscribe) },
    );
    return { hook, feed, renders: () => renders };
  }

  test("a live answer equal to the shown data wakes nobody and keeps the data reference", async () => {
    const { hook, feed, renders } = renderCounted([
      ok({ rows: [{ id: "a" }] }),
      ok({ rows: [{ id: "a" }] }),
    ]);
    await advance(0);
    const shown = hook.result.current.data;
    const before = renders();

    feed.emit("invoice");
    await advance(LIVE_REFETCH_COALESCE_MS);

    expect(hook.result.current.data).toBe(shown);
    expect(renders()).toBe(before);
  });

  test("the first answer after an error wakes the listeners even when the data is the same", async () => {
    const { hook, feed, renders } = renderCounted([
      ok({ rows: [{ id: "a" }] }),
      failure,
      ok({ rows: [{ id: "a" }] }),
    ]);
    await advance(0);

    feed.emit("invoice");
    await advance(LIVE_REFETCH_COALESCE_MS);
    expect(hook.result.current.error?.code).toBe("boom");
    const afterError = renders();

    feed.emit("invoice");
    await advance(LIVE_REFETCH_COALESCE_MS * 4);
    expect(hook.result.current.error).toBeNull();
    expect(renders()).toBeGreaterThan(afterError);
  });

  test("trackAnswers counts an identical answer without changing the data", async () => {
    let call = 0;
    const dispatcher = createMockDispatcher({
      query: async () => {
        call += 1;
        return ok({ rows: [{ id: "a" }] });
      },
    });
    const feed = createLiveFeed();
    const { result } = renderHook(
      () => useQuery<{ rows: { id: string }[] }>(LIST, {}, { live: true, trackAnswers: true }),
      { wrapper: wrapperFor(dispatcher, feed.subscribe) },
    );
    await advance(0);
    const shown = result.current.data;
    const seq = result.current.answerSeq;
    expect(seq).toBe(1);

    feed.emit("invoice");
    await advance(LIVE_REFETCH_COALESCE_MS);

    expect(call).toBe(2);
    expect(result.current.data).toBe(shown);
    expect(result.current.answerSeq).toBe(seq + 1);
  });
});

describe("live refetch of many side queries", () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  function setup() {
    const batches: Command[][] = [];
    const singles: unknown[] = [];
    const dispatcher = createMockDispatcher({
      query: async (_type, payload) => {
        singles.push(payload);
        return ok({ n: singles.length });
      },
      queryBatch: async (queries) => {
        batches.push([...queries]);
        return queries.map(() => ok({ n: batches.length }));
      },
    });
    return { dispatcher, batches, singles, feed: createLiveFeed() };
  }

  test("seven live keys on one entity leave as one queryBatch request, without the batch option", async () => {
    const { dispatcher, batches, singles, feed } = setup();
    renderHook(
      () => [0, 1, 2, 3, 4, 5, 6].map((index) => useQuery(LIST, { facet: index }, { live: true })),
      { wrapper: wrapperFor(dispatcher, feed.subscribe) },
    );
    await advance(0);
    expect(singles).toHaveLength(7);
    expect(batches).toHaveLength(0);

    feed.emit("invoice");
    await advance(LIVE_REFETCH_COALESCE_MS);

    expect(batches).toHaveLength(1);
    expect(batches[0]).toHaveLength(7);
    expect(singles).toHaveLength(7);
  });

  test("a key with a concurrency cap stays a single request, the others share one", async () => {
    const { dispatcher, batches, singles, feed } = setup();
    renderHook(
      () => [
        useQuery(LIST, { facet: 1 }, { live: true }),
        useQuery(LIST, { facet: 2 }, { live: true }),
        useQuery(LIST, { facet: 3 }, { live: true, concurrency: 1 }),
      ],
      { wrapper: wrapperFor(dispatcher, feed.subscribe) },
    );
    await advance(0);
    const singlesAfterMount = singles.length;

    feed.emit("invoice");
    await advance(LIVE_REFETCH_COALESCE_MS);

    expect(batches).toHaveLength(1);
    expect(batches[0]).toHaveLength(2);
    expect(singles.length - singlesAfterMount).toBe(1);
  });

  test("one marked key goes out as a plain query, not a batch of one", async () => {
    const { dispatcher, batches, singles, feed } = setup();
    renderHook(() => useQuery(LIST, {}, { live: true }), {
      wrapper: wrapperFor(dispatcher, feed.subscribe),
    });
    await advance(0);
    const batchesAfterMount = batches.length;
    const singlesAfterMount = singles.length;

    feed.emit("invoice");
    await advance(LIVE_REFETCH_COALESCE_MS);

    expect(batches.length).toBe(batchesAfterMount);
    expect(singles.length).toBe(singlesAfterMount + 1);
  });

  test("without queryBatch every key keeps its own request", async () => {
    const singles: unknown[] = [];
    const dispatcher = createMockDispatcher({
      query: async (_type, payload) => {
        singles.push(payload);
        return ok({});
      },
    });
    const feed = createLiveFeed();
    renderHook(
      () => [
        useQuery(LIST, { facet: 1 }, { live: true }),
        useQuery(LIST, { facet: 2 }, { live: true }),
      ],
      { wrapper: wrapperFor(dispatcher, feed.subscribe) },
    );
    await advance(0);
    feed.emit("invoice");
    await advance(LIVE_REFETCH_COALESCE_MS);
    expect(singles).toHaveLength(4);
  });
});

describe("dead live warning", () => {
  let warn: ReturnType<typeof spyOn<Console, "warn">>;
  beforeEach(() => {
    resetDeadLiveWarnings();
    warn = spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    warn.mockRestore();
  });

  const features: readonly FeatureSchema[] = [
    {
      featureName: "f",
      entities: { task: taskEntity },
      screens: [],
      queryLiveEntities: { "f:query:report:summary": ["invoice"] },
    },
  ];

  function mountLive(type: string, withFeatures: readonly FeatureSchema[] | undefined = features) {
    const dispatcher = createMockDispatcher({ query: async () => ok({}) });
    renderHook(() => useQuery(type, {}, { live: true }), {
      wrapper: wrapperFor(dispatcher, createLiveFeed().subscribe, withFeatures),
    });
  }

  test("an entity the app schema does not know warns once per query type", () => {
    mountLive("x:query:made-up:list");
    mountLive("x:query:made-up:list");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain("made-up");
  });

  test("a three-part name warns", () => {
    mountLive("x:made-up:list");
    expect(warn).toHaveBeenCalledTimes(1);
  });

  test("a known entity or a declared live entity is silent", () => {
    mountLive("f:query:task:list");
    mountLive("f:query:report:summary");
    mountLive("f:query:invoice:list");
    expect(warn).not.toHaveBeenCalled();
  });

  test("without an AppFeaturesProvider nothing is judged", () => {
    const dispatcher = createMockDispatcher({ query: async () => ok({}) });
    renderHook(() => useQuery("x:query:made-up:list", {}, { live: true }), {
      wrapper: wrapperFor(dispatcher, createLiveFeed().subscribe),
    });
    expect(warn).not.toHaveBeenCalled();
  });
});
