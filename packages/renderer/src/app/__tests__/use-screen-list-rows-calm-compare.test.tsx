import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import type { QueryResult } from "../../headless/index.ts";
import {
  LIVE_REFETCH_COALESCE_MS,
  LIVE_REFETCH_MAX_GAP_MS,
} from "../../hooks/live-refetch-scheduler.ts";
import type { ListAggregates } from "../../hooks/use-list-aggregates.ts";
import {
  LIVE_RESYNC_EVENT_TYPE,
  type LiveEventSubscriber,
  LiveEventsProvider,
  SEARCH_INDEXED_EVENT_TYPE,
} from "../../index.ts";
import { createMockDispatcher } from "../../testing.ts";
import { AppFeaturesProvider } from "../app-features-context.tsx";
import type { FeatureSchema } from "../feature-schema.ts";
import { useScreenListRows } from "../use-screen-list-rows.ts";

// Lists that cannot patch by id (a search term, a projection, a signal without ids) compare a quiet
// answer with the shown rows: changed rows swap in place, entries a reload would add or drop wait
// behind the notice, and nothing moves before the click.

const ENTITY_QUERY = "f:query:invoice:list";
const PROJECTION_QUERY = "f:query:invoice-overview:list";
const ENTITY = "invoice";

const features: readonly FeatureSchema[] = [
  {
    featureName: "invoicing",
    entities: {},
    screens: [],
    queryLiveEntities: { [PROJECTION_QUERY]: [ENTITY] },
  },
];

type Row = { id?: string | number; version?: number; name: string };
type Call = Readonly<Record<string, unknown>>;

const aggregates: ListAggregates = {
  grouped: false,
  rows: [],
  groupPages: {
    queryType: ENTITY_QUERY,
    requests: [],
    onResult: () => {},
    refreshNonce: 0,
    resetKey: "",
  },
  refresh: () => {},
  loading: false,
  error: null,
};

function createLiveFeed(): {
  subscribe: LiveEventSubscriber;
  emit: (id: string | undefined, eventType?: string) => void;
} {
  const listeners = new Map<string, Set<Parameters<LiveEventSubscriber>[1]>>();
  return {
    subscribe: (entity, listener) => {
      const set = listeners.get(entity) ?? new Set();
      listeners.set(entity, set);
      set.add(listener);
      return () => set.delete(listener);
    },
    emit: (id, eventType = "updated") => {
      for (const listener of listeners.get(ENTITY) ?? []) {
        listener({
          type: ENTITY,
          data: {
            ...(id !== undefined && { id }),
            aggregateType: ENTITY,
            eventType,
            createdAt: "2026-01-01T00:00:00.000Z",
          },
        });
      }
    },
  };
}

// Answers the list's own payload only: the first `limit` rows, in server order.
function createServer(initial: Row[]) {
  const state = { rows: initial, calls: [] as Call[], fail: false };
  const answer = (_type: string, payload: unknown): QueryResult<unknown> => {
    if (!isPlainObject(payload)) throw new Error("expected an object payload");
    state.calls.push(payload);
    if (state.fail && state.calls.length > 1) {
      return {
        isSuccess: false,
        error: { code: "network", httpStatus: 0, i18nKey: "kumiko:error:network", message: "x" },
      };
    }
    const limit = typeof payload["limit"] === "number" ? payload["limit"] : 50;
    return { isSuccess: true, data: { rows: state.rows.slice(0, limit), nextCursor: null } };
  };
  return { state, answer };
}

const row = (id: string, version = 1, name = id): Row => ({ id, version, name });
const SEARCHED_PAYLOAD = { limit: 20, search: "inv", sort: "name", sortDirection: "asc" };

function setup(
  server: ReturnType<typeof createServer>,
  options: { queryType?: string; payload?: Call; projection?: boolean; infinite?: boolean } = {},
) {
  const feed = createLiveFeed();
  const dispatcher = createMockDispatcher({ query: server.answer });
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <DispatcherProvider dispatcher={dispatcher}>
      <AppFeaturesProvider features={features}>
        <LiveEventsProvider value={feed.subscribe}>{children}</LiveEventsProvider>
      </AppFeaturesProvider>
    </DispatcherProvider>
  );
  const hook = renderHook(
    () =>
      useScreenListRows({
        queryType: options.queryType ?? ENTITY_QUERY,
        payload: options.payload ?? SEARCHED_PAYLOAD,
        infinite: options.infinite ?? false,
        aggregates,
        ...(options.projection === true ? { calmLive: true } : { patchEntityName: ENTITY }),
      }),
    { wrapper },
  );
  return { hook, feed, server };
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

async function settle(): Promise<void> {
  await advance(LIVE_REFETCH_COALESCE_MS);
  await advance(0);
  await advance(0);
}

const namesOf = (rows: readonly Call[]) => rows.map((r) => r["name"]);

describe("useScreenListRows calm compare", () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  test("a searched list swaps a changed row in place and holds a new entry behind the notice", async () => {
    const server = createServer([row("a"), row("b")]);
    const { hook, feed } = setup(server);
    await advance(0);
    expect(hook.result.current.liveNotices).toBe(true);

    server.state.rows = [row("n"), row("a", 2, "a2"), row("b")];
    feed.emit("a");
    await settle();

    expect(namesOf(hook.result.current.rows)).toEqual(["a2", "b"]);
    expect(hook.result.current.waiting).toMatchObject({ added: 1, removed: 0, count: 1 });
    expect(server.state.calls.at(-1)).toEqual(SEARCHED_PAYLOAD);

    await act(async () => {
      await hook.result.current.showNewData();
    });
    await advance(0);
    expect(namesOf(hook.result.current.rows)).toEqual(["n", "a2", "b"]);
    expect(hook.result.current.waiting.count).toBe(0);
  });

  test("a row that no longer matches the search stays shown and pale until the click", async () => {
    const server = createServer([row("a"), row("b")]);
    const { hook, feed } = setup(server);
    await advance(0);

    server.state.rows = [row("b")];
    feed.emit("a");
    await settle();

    expect(namesOf(hook.result.current.rows)).toEqual(["a", "b"]);
    expect(hook.result.current.waiting.removed).toBe(1);
    expect([...hook.result.current.waiting.removedIds]).toEqual(["a"]);
  });

  test("search.indexed is judged again: an entry that only now matches waits behind the notice", async () => {
    const server = createServer([row("a")]);
    const { hook, feed } = setup(server);
    await advance(0);

    server.state.rows = [row("a"), row("late")];
    feed.emit(undefined, SEARCH_INDEXED_EVENT_TYPE);
    await settle();

    expect(namesOf(hook.result.current.rows)).toEqual(["a"]);
    expect(hook.result.current.waiting.added).toBe(1);
  });

  test("only a changed order moves no row and raises no notice", async () => {
    const server = createServer([row("a"), row("b")]);
    const { hook, feed } = setup(server);
    await advance(0);
    const before = hook.result.current.rows;

    server.state.rows = [row("b"), row("a")];
    feed.emit(undefined);
    await settle();

    expect(hook.result.current.rows).toBe(before);
    expect(hook.result.current.waiting.count).toBe(0);
  });

  test("a signal without an id (restricted role) compares instead of reloading", async () => {
    const server = createServer([row("a"), row("b")]);
    const { hook, feed } = setup(server, { payload: { limit: 20, sort: "name" } });
    await advance(0);
    expect(hook.result.current.liveNotices).toBe(true);

    server.state.rows = [row("a"), row("b", 2, "b2"), row("c")];
    feed.emit(undefined);
    await settle();

    expect(namesOf(hook.result.current.rows)).toEqual(["a", "b2"]);
    expect(hook.result.current.waiting.added).toBe(1);
  });

  test("a projection list compares and shows the notice", async () => {
    const server = createServer([row("a"), row("b")]);
    const { hook, feed } = setup(server, {
      queryType: PROJECTION_QUERY,
      payload: { limit: 20 },
      projection: true,
    });
    await advance(0);
    expect(hook.result.current.liveNotices).toBe(true);

    server.state.rows = [row("a", 2, "a2"), row("b"), row("c")];
    feed.emit("a");
    await settle();

    expect(namesOf(hook.result.current.rows)).toEqual(["a2", "b"]);
    expect(hook.result.current.waiting.added).toBe(1);
  });

  test("a resync compares: rows swap in place and a new entry waits", async () => {
    const server = createServer([row("a")]);
    const { hook, feed } = setup(server);
    await advance(0);

    server.state.rows = [row("n"), row("a", 2, "a2")];
    feed.emit(undefined, LIVE_RESYNC_EVENT_TYPE);
    await settle();

    expect(namesOf(hook.result.current.rows)).toEqual(["a2"]);
    expect(hook.result.current.waiting.added).toBe(1);
  });

  test("rows without a usable id keep the old reload", async () => {
    const server = createServer([{ name: "a" }, { name: "b" }]);
    const { hook, feed } = setup(server);
    await advance(0);

    server.state.rows = [{ name: "a" }, { name: "b2" }];
    feed.emit(undefined);
    await settle();

    expect(namesOf(hook.result.current.rows)).toEqual(["a", "b2"]);
    expect(hook.result.current.waiting.count).toBe(0);
  });

  test("a failed comparison keeps the shown rows and the next signal tries again", async () => {
    const server = createServer([row("a"), row("b")]);
    const { hook, feed } = setup(server);
    await advance(0);
    const before = hook.result.current.rows;

    server.state.fail = true;
    feed.emit(undefined);
    await settle();
    await advance(LIVE_REFETCH_MAX_GAP_MS);
    const callsAfterFailure = server.state.calls.length;
    expect(hook.result.current.rows).toBe(before);
    expect(hook.result.current.waiting.count).toBe(0);
    expect(hook.result.current.error).not.toBeNull();

    server.state.fail = false;
    server.state.rows = [row("a", 2, "a2"), row("b")];
    feed.emit(undefined);
    await settle();
    expect(server.state.calls.length).toBeGreaterThan(callsAfterFailure);
    expect(namesOf(hook.result.current.rows)).toEqual(["a2", "b"]);
    expect(hook.result.current.error).toBeNull();
  });

  test("infinite: asks for as many rows as are loaded and swaps in place", async () => {
    const server = createServer([row("a"), row("b"), row("c")]);
    const { hook, feed } = setup(server, { infinite: true });
    await advance(0);

    server.state.rows = [row("a"), row("b", 2, "b2"), row("c"), row("d")];
    feed.emit(undefined);
    await settle();

    expect(server.state.calls.at(-1)).toMatchObject({ limit: 4 });
    expect(namesOf(hook.result.current.rows)).toEqual(["a", "b2", "c"]);
    expect(hook.result.current.waiting.added).toBe(1);
  });
});
