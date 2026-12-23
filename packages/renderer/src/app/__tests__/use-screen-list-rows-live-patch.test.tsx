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
} from "../../index.ts";
import { createMockDispatcher, type MockQueryHandler } from "../../testing.ts";
import { AppFeaturesProvider } from "../app-features-context.tsx";
import type { FeatureSchema } from "../feature-schema.ts";
import { useScreenListRows } from "../use-screen-list-rows.ts";

const QUERY_TYPE = "f:query:invoice:list";
const ENTITY = "invoice";
const FOREIGN_ENTITY = "other";

const features: readonly FeatureSchema[] = [
  {
    featureName: "invoicing",
    entities: {},
    screens: [],
    queryLiveEntities: { [QUERY_TYPE]: [FOREIGN_ENTITY] },
  },
];

type Row = { id: string; version: number; name: string };
type Call = Readonly<Record<string, unknown>>;

const aggregates: ListAggregates = {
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

function createLiveFeed(): {
  subscribe: LiveEventSubscriber;
  emit: (id: string | undefined, eventType?: string, aggregateType?: string) => void;
} {
  const listeners = new Map<string, Set<Parameters<LiveEventSubscriber>[1]>>();
  return {
    subscribe: (entity, listener) => {
      const set = listeners.get(entity) ?? new Set();
      listeners.set(entity, set);
      set.add(listener);
      return () => set.delete(listener);
    },
    emit: (id, eventType = "updated", aggregateType = ENTITY) => {
      for (const listener of listeners.get(aggregateType) ?? []) {
        listener({
          type: aggregateType,
          data: {
            ...(id !== undefined && { id }),
            aggregateType,
            eventType,
            createdAt: "2026-01-01T00:00:00.000Z",
          },
        });
      }
    },
  };
}

function idsOfInFilter(payload: Call): readonly string[] | undefined {
  const filters = payload["filters"];
  if (!Array.isArray(filters)) return undefined;
  for (const filter of filters) {
    if (isPlainObject(filter) && filter["field"] === "id" && Array.isArray(filter["value"])) {
      return filter["value"].filter((v): v is string => typeof v === "string");
    }
  }
  return undefined;
}

// A tiny list server: id filter, `fields: ["id"]`, cursor pages of two rows when `pageSize` is set.
function createServer(initial: Row[], pageSize?: number) {
  const state = {
    rows: initial,
    calls: [] as Call[],
    fail: false,
    ignoresIdFilter: false,
    // Holds back the answers of the requests `holdWhen` picks while `hold` is set; an answer keeps the rows of the request moment.
    hold: undefined as Promise<void> | undefined,
    holdWhen: (payload: Call): boolean => payload["cursor"] !== undefined,
  };
  const compute = (_type: string, payload: unknown): QueryResult<unknown> => {
    if (!isPlainObject(payload)) throw new Error("expected an object payload");
    state.calls.push(payload);
    if (state.fail && idsOfInFilter(payload) !== undefined) {
      return {
        isSuccess: false,
        error: { code: "network", httpStatus: 0, i18nKey: "kumiko:error:network", message: "x" },
      };
    }
    const wanted = state.ignoresIdFilter ? undefined : idsOfInFilter(payload);
    if (wanted !== undefined) {
      return { isSuccess: true, data: { rows: state.rows.filter((r) => wanted.includes(r.id)) } };
    }
    const limit = typeof payload["limit"] === "number" ? payload["limit"] : 50;
    const cursor = typeof payload["cursor"] === "string" ? Number(payload["cursor"]) : 0;
    // An id-only probe or a comparison (a limit other than the list's own) asks for a range, not a page.
    const asksRange = Array.isArray(payload["fields"]) || limit !== BASE_PAYLOAD.limit;
    const size = asksRange ? limit : (pageSize ?? limit);
    const offset = typeof payload["offset"] === "number" ? payload["offset"] : 0;
    const page = state.rows.slice(cursor + offset, cursor + offset + size);
    const next = pageSize !== undefined && cursor + size < state.rows.length ? cursor + size : null;
    const rows = Array.isArray(payload["fields"]) ? page.map((r) => ({ id: r.id })) : page;
    return {
      isSuccess: true,
      data: {
        rows,
        nextCursor: next === null ? null : String(next),
        ...(payload["totalCount"] === true && { total: state.rows.length }),
      },
    };
  };
  const answer = (
    type: string,
    payload: unknown,
  ): QueryResult<unknown> | Promise<QueryResult<unknown>> => {
    const result = compute(type, payload);
    const held = isPlainObject(payload) && state.holdWhen(payload);
    return state.hold !== undefined && held ? state.hold.then(() => result) : result;
  };
  return { state, answer };
}

const row = (id: string, version = 1, name = id): Row => ({ id, version, name });
const BASE_PAYLOAD = { limit: 20, sort: "name", sortDirection: "asc", offset: 0, totalCount: true };

function setup(
  server: ReturnType<typeof createServer>,
  options: {
    infinite?: boolean;
    payload?: Call;
    appFeatures?: readonly FeatureSchema[];
    query?: MockQueryHandler;
  } = {},
) {
  const feed = createLiveFeed();
  const dispatcher = createMockDispatcher({ query: options.query ?? server.answer });
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <DispatcherProvider dispatcher={dispatcher}>
      <AppFeaturesProvider features={options.appFeatures ?? features}>
        <LiveEventsProvider value={feed.subscribe}>{children}</LiveEventsProvider>
      </AppFeaturesProvider>
    </DispatcherProvider>
  );
  const hook = renderHook(
    ({ payload }: { readonly payload: Call }) =>
      useScreenListRows({
        queryType: QUERY_TYPE,
        payload,
        infinite: options.infinite ?? false,
        aggregates,
        patchEntityName: ENTITY,
      }),
    { wrapper, initialProps: { payload: options.payload ?? BASE_PAYLOAD } },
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
const rowsOf = (...ids: string[]) => ids.map((id) => row(id));

type ListOptions = { infinite?: boolean; payload?: Call; pageSize?: number };

/** A mounted list after its first answer. `payload` overrides parts of BASE_PAYLOAD. */
async function openList(initial: Row[], options: ListOptions = {}) {
  const server = createServer(initial, options.pageSize);
  const { hook, feed } = setup(server, {
    infinite: options.infinite,
    payload: { ...BASE_PAYLOAD, ...options.payload },
  });
  await advance(0);
  const view = () => hook.result.current;
  const loadMore = async () => {
    await act(async () => {
      view().infinite?.onReachEnd();
    });
  };
  return {
    hook,
    feed,
    server,
    view,
    loadMore,
    shown: () => namesOf(view().rows),
    /** The server now holds `next`, one live event arrives and its refetch finishes. */
    async change(next: Row[], id: string | undefined, eventType?: string) {
      server.state.rows = next;
      feed.emit(id, eventType);
      await settle();
    },
    async showNewData() {
      await act(async () => {
        await view().showNewData();
      });
      await advance(0);
    },
    /** Holds back further answers until the returned function is called. */
    holdAnswers() {
      let release: () => void = () => {};
      server.state.hold = new Promise<void>((resolve) => {
        release = resolve;
      });
      return async () => {
        server.state.hold = undefined;
        await act(async () => {
          release();
        });
      };
    },
  };
}

/** An infinite list over `initial` in pages of two, with the second page loaded. */
async function openTwoPages(initial = rowsOf("a", "b", "c", "d"), payload?: Call) {
  const list = await openList(initial, { infinite: true, pageSize: 2, payload });
  await list.loadMore();
  await advance(0);
  return list;
}

describe("useScreenListRows live row patch", () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  test("E1 a changed visible row shows its new values in place with exactly one id query", async () => {
    const list = await openList(rowsOf("a", "b", "c"), { payload: { sort: "id" } });
    expect(list.shown()).toEqual(["a", "b", "c"]);
    const before = list.view().rows;

    await list.change([row("a"), row("b", 2, "b changed"), row("c")], "b");

    expect(list.shown()).toEqual(["a", "b changed", "c"]);
    expect(list.view().rows[0]).toBe(before[0]);
    expect(list.view().waiting.count).toBe(0);
    expect(list.server.state.calls).toHaveLength(2);
    expect(list.server.state.calls[1]).toEqual({
      limit: 1,
      filters: [{ field: "id", op: "in", value: ["b"] }],
    });
  });

  test("E2 a new entry moves no row, shows the button and loads only after the click", async () => {
    const list = await openList(rowsOf("a", "b"));
    const before = list.view().rows;

    await list.change(rowsOf("n", "a", "b"), "n");

    expect(list.view().waiting).toMatchObject({ added: 1, removed: 0, count: 1 });
    expect(list.view().rows).toBe(before);
    expect(list.view().page?.total).toBe(2);
    expect(list.server.state.calls[1]).toEqual({ ...BASE_PAYLOAD, fields: ["id"] });

    await list.showNewData();
    expect(list.shown()).toEqual(["n", "a", "b"]);
    expect(list.view().waiting.count).toBe(0);
    expect(list.view().page?.total).toBe(3);
  });

  test.each([false, true])(
    "the notice clears when the reload returns the identical page (infinite: %p)",
    async (infinite) => {
      const list = await openList(rowsOf("a", "b"), { infinite });
      const before = list.view().rows;

      await list.change(rowsOf("n", "a", "b"), "n");
      expect(list.view().waiting.count).toBe(1);

      // The entry is gone again before the click: the reload answers with exactly the shown page.
      list.server.state.rows = rowsOf("a", "b");
      await list.showNewData();

      expect(list.view().waiting.count).toBe(0);
      expect(list.view().rows).toBe(before);
    },
  );

  test("E3 a deleted row stays until reload and the button appears", async () => {
    const list = await openList(rowsOf("a", "b"));

    await list.change(rowsOf("a"), "b");

    expect(list.shown()).toEqual(["a", "b"]);
    expect(list.view().waiting).toMatchObject({ added: 0, removed: 1, count: 1 });
    expect([...list.view().waiting.removedIds]).toEqual(["b"]);
    await list.showNewData();
    expect(list.shown()).toEqual(["a"]);
    expect(list.view().waiting.count).toBe(0);
  });

  test("E4 changes to entries that are not shown leave the view alone and raise no notice", async () => {
    const list = await openList(rowsOf("a", "b"));
    const before = list.view().rows;

    for (let i = 0; i < 300; i++) list.feed.emit(`hidden-${i}`);
    await settle();

    expect(list.view().rows).toBe(before);
    expect(list.view().waiting.count).toBe(0);
    expect(list.server.state.calls).toHaveLength(2);
    expect(list.server.state.calls[1]?.["fields"]).toEqual(["id"]);
  });

  test("E5 an own write refreshes at once and its live signal raises no notice", async () => {
    const list = await openList(rowsOf("a", "b"));

    list.server.state.rows = [row("a"), row("b", 2, "b edited"), row("n")];
    await act(async () => {
      await list.view().refreshAfterWrite();
    });
    await advance(0);
    expect(list.shown()).toEqual(["a", "b edited", "n"]);

    list.feed.emit("b");
    list.feed.emit("n");
    await settle();
    expect(list.view().waiting.count).toBe(0);
    expect(list.shown()).toEqual(["a", "b edited", "n"]);
  });

  test("E6 an empty list shows the first entry by itself", async () => {
    const list = await openList([]);
    expect(list.view().rows).toEqual([]);

    await list.change(rowsOf("first"), "first");

    expect(list.shown()).toEqual(["first"]);
    expect(list.view().waiting.count).toBe(0);
  });

  test("E7 a resync after a hidden tab or lost connection compares once and moves no row", async () => {
    const list = await openList(rowsOf("a"));

    await list.change([row("n"), row("a", 2, "a2")], undefined, LIVE_RESYNC_EVENT_TYPE);

    expect(list.shown()).toEqual(["a2"]);
    expect(list.view().waiting.added).toBe(1);
    expect(list.server.state.calls).toHaveLength(2);
    expect(list.server.state.calls[1]).toEqual(BASE_PAYLOAD);
  });

  test("an event of another entity or without id compares and swaps the changed row in place", async () => {
    const list = await openList(rowsOf("a"));

    await list.change([row("a", 2, "a2")], undefined);
    expect(list.shown()).toEqual(["a2"]);

    list.server.state.rows = [row("a", 3, "a3")];
    list.feed.emit("x", "updated", FOREIGN_ENTITY);
    await settle();
    expect(list.shown()).toEqual(["a3"]);
  });

  test("a failed id query falls back to a full reload", async () => {
    const list = await openList(rowsOf("a", "b"));
    list.server.state.fail = true;

    await list.change([row("a"), row("b", 2, "b2")], "b");

    expect(list.shown()).toEqual(["a", "b2"]);
    expect(list.server.state.calls.at(-1)).toEqual(BASE_PAYLOAD);
  });

  test("a list handler that ignores the id filter reloads the list and raises no notice", async () => {
    const list = await openList(rowsOf("a", "b"));
    list.server.state.ignoresIdFilter = true;

    await list.change([row("a"), row("b", 2, "b2")], "b");

    expect(list.shown()).toEqual(["a", "b2"]);
    expect(list.view().waiting.count).toBe(0);
    expect(list.server.state.calls.at(-1)).toEqual(BASE_PAYLOAD);
  });

  test("an answer that arrives after a payload change is dropped", async () => {
    const server = createServer(rowsOf("a", "b"));
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    // Unlike holdAnswers, the id query is answered from the rows at release time.
    const { hook, feed } = setup(server, {
      appFeatures: [],
      query: async (type, payload) => {
        if (isPlainObject(payload) && idsOfInFilter(payload) !== undefined) await gate;
        return server.answer(type, payload);
      },
    });
    await advance(0);
    server.state.rows = [row("a"), row("b", 2, "b2")];
    feed.emit("b");
    await advance(LIVE_REFETCH_COALESCE_MS);
    server.state.rows = rowsOf("z");
    hook.rerender({ payload: { ...BASE_PAYLOAD, limit: 19 } });
    await advance(0);
    await act(async () => {
      release();
    });
    await advance(0);

    expect(namesOf(hook.result.current.rows)).toEqual(["z"]);
    expect(hook.result.current.waiting.count).toBe(0);
  });

  test("an older replacement loses against a newer loaded row", async () => {
    const list = await openList([row("a", 3, "a3")]);

    await list.change([row("a", 2, "a2")], "a");

    expect(list.shown()).toEqual(["a3"]);
  });

  test("an infinite list with two pages patches a row of the second page without page queries", async () => {
    const list = await openTwoPages(undefined, { sort: "id" });
    expect(list.shown()).toEqual(["a", "b", "c", "d"]);
    const callsBefore = list.server.state.calls.length;

    await list.change([row("a"), row("b"), row("c", 2, "c2"), row("d")], "c");

    expect(list.shown()).toEqual(["a", "b", "c2", "d"]);
    expect(list.server.state.calls).toHaveLength(callsBefore + 1);
    expect(list.server.state.calls.at(-1)?.["cursor"]).toBeUndefined();
    expect(list.view().waiting.count).toBe(0);
  });

  test("page mode: a new entry behind the full page raises the total silently", async () => {
    const list = await openList(rowsOf("a", "b"), { payload: { limit: 2 } });
    expect(list.view().page?.total).toBe(2);

    await list.change(rowsOf("a", "b", "c"), "c", "created");

    expect(list.shown()).toEqual(["a", "b"]);
    expect(list.view().page?.total).toBe(3);
    expect(list.view().waiting.count).toBe(0);
  });

  test.each<[string, string[], string]>([
    ["behind the last loaded row", ["a", "b", "c", "d", "e"], "e"],
    ["in the middle of page 2", ["a", "b", "bb", "c", "d"], "bb"],
  ])("infinite: a new entry %s raises the notice", async (_where, next, added) => {
    const list = await openTwoPages();

    await list.change(rowsOf(...next), added, "created");

    expect(list.shown()).toEqual(["a", "b", "c", "d"]);
    expect(list.view().waiting.count).toBeGreaterThan(0);
  });

  test("a changed sort field that pushes the row off the page raises the notice", async () => {
    const list = await openList(rowsOf("a", "b"), { payload: { limit: 2 } });

    await list.change([row("a"), row("c"), row("b", 2, "zzz")], "b");

    expect(list.shown()).toEqual(["a", "zzz"]);
    expect(list.view().waiting.count).toBeGreaterThan(0);
  });

  test("a changed sort field that only reorders the same page gives no notice", async () => {
    const list = await openList(rowsOf("a", "b"), { payload: { limit: 2 } });

    await list.change([row("b", 2, "0"), row("a")], "b");

    expect(list.view().waiting.count).toBe(0);
  });

  test("an automatic reload of an infinite list with two pages sends exactly one query", async () => {
    const list = await openTwoPages();
    const callsBefore = list.server.state.calls.length;

    list.feed.emit("x", "updated", FOREIGN_ENTITY);
    await settle();

    expect(list.server.state.calls).toHaveLength(callsBefore + 1);
  });

  test("the notice counts changed entries and drops one that is taken back", async () => {
    const list = await openList(rowsOf("a", "b"));

    await list.change(rowsOf("a", "b", "c"), "c", "created");
    expect(list.view().waiting.count).toBe(1);

    await list.change(rowsOf("a", "b", "c", "d"), "d", "created");
    expect(list.view().waiting.count).toBe(2);

    await list.change(rowsOf("a", "b", "c"), "d", "deleted");
    expect(list.view().waiting.count).toBe(1);

    list.server.state.rows = rowsOf("a", "b");
    list.feed.emit("c", "deleted");
    // The fourth run of a stream waits out the scheduler's growing gap.
    await advance(LIVE_REFETCH_MAX_GAP_MS);
    await settle();
    expect(list.view().waiting.count).toBe(0);
  });

  test("a deleted visible row counts once and a returning row takes it back", async () => {
    const list = await openList(rowsOf("a", "b"));

    await list.change(rowsOf("a"), "b", "deleted");
    expect(list.shown()).toEqual(["a", "b"]);
    expect(list.view().waiting.count).toBe(1);
    expect([...list.view().waiting.removedIds]).toEqual(["b"]);

    await list.change([row("a"), row("b", 2, "b2")], "b");
    expect(list.view().waiting.count).toBe(0);
    expect(list.view().waiting.removedIds.size).toBe(0);
  });

  test("new and gone entries are counted apart", async () => {
    const list = await openList(rowsOf("a", "b", "c"));

    list.server.state.rows = rowsOf("a", "n", "c");
    list.feed.emit("n", "created");
    list.feed.emit("b", "deleted");
    await settle();

    expect(list.view().waiting).toMatchObject({ added: 1, removed: 1, count: 2 });
    expect([...list.view().waiting.removedIds]).toEqual(["b"]);
  });

  test("a changed row that left the probed range counts as gone, not as new", async () => {
    const list = await openList(rowsOf("a", "b"), { payload: { limit: 2 } });

    await list.change([row("a"), row("c"), row("b", 2, "zz")], "b");

    expect(list.view().waiting).toMatchObject({ added: 0, removed: 1, count: 1 });
    expect([...list.view().waiting.removedIds]).toEqual(["b"]);
  });

  test("a row a new entry pushes to the next page is neither grey nor counted as gone", async () => {
    const list = await openList(rowsOf("a", "b"), { payload: { limit: 2 } });

    await list.change(rowsOf("a", "n", "b"), "n", "created");

    expect(list.view().waiting).toMatchObject({ added: 1, removed: 0, count: 1 });
    expect(list.view().waiting.removedIds.size).toBe(0);
  });

  test("a row that only moved up shows the notice with at least one change", async () => {
    const list = await openList(rowsOf("a", "b"), { payload: { limit: 2 } });

    await list.change(rowsOf("a", "x", "b"), "unrelated");

    expect(list.view().waiting).toMatchObject({ added: 0, removed: 0, count: 1 });
  });

  test("the notice survives a re-mixed first page while page 2 is still old", async () => {
    const list = await openTwoPages();

    await list.change(rowsOf("a", "b", "c", "d", "e"), "e", "created");
    expect(list.view().waiting.count).toBeGreaterThan(0);

    list.feed.emit("x", "updated", FOREIGN_ENTITY);
    await settle();

    expect(list.shown()).toEqual(["a", "b", "c", "d"]);
    expect(list.view().waiting.count).toBeGreaterThan(0);
  });

  test("an event during a page request is judged after the answer, which may hold the old row", async () => {
    const list = await openList(rowsOf("a", "b", "c", "d"), {
      infinite: true,
      pageSize: 2,
      payload: { sort: "id" },
    });
    const release = list.holdAnswers();
    await list.loadMore();

    await list.change([row("a"), row("b"), row("c", 2, "c2"), row("d")], "c");
    expect(list.view().waiting.count).toBe(0);

    await release();
    await settle();

    expect(list.shown()).toEqual(["a", "b", "c2", "d"]);
    expect(list.view().waiting.count).toBe(0);
  });

  test("an event during the running id query is not lost to a stale read of the notice", async () => {
    const list = await openList(rowsOf("a", "b"));
    list.server.state.holdWhen = (payload) => idsOfInFilter(payload) !== undefined;
    const release = list.holdAnswers();

    list.server.state.rows = rowsOf("a");
    list.feed.emit("b", "deleted");
    await advance(LIVE_REFETCH_COALESCE_MS);
    list.feed.emit("a");
    await release();
    await settle();

    expect(list.view().waiting.count).toBe(1);
  });

  test("an event while all loaded pages reload is judged after that answer", async () => {
    const list = await openTwoPages();
    const release = list.holdAnswers();
    await act(async () => {
      void list.view().showNewData();
    });

    await list.change(rowsOf("e", "a", "b", "c", "d"), "e", "created");
    expect(list.view().waiting.count).toBe(0);

    await release();
    await settle();

    expect(list.view().waiting.count).toBe(1);
  });

  test("a second click while all loaded pages reload sends no further request", async () => {
    const list = await openTwoPages();
    const release = list.holdAnswers();
    await act(async () => {
      void list.view().showNewData();
    });
    await settle();
    const callsAfterFirstClick = list.server.state.calls.length;

    await act(async () => {
      await list.view().showNewData();
    });
    await settle();
    expect(list.server.state.calls.length).toBe(callsAfterFirstClick);

    await release();
    await settle();
  });

  test("infinite: the notice is gone after switching the filter away and back", async () => {
    const list = await openList(rowsOf("a", "b"), { infinite: true, pageSize: 5 });
    await list.change(rowsOf("a", "b", "c"), "c", "created");
    expect(list.view().waiting.count).toBe(1);

    list.hook.rerender({ payload: { ...BASE_PAYLOAD, limit: 19 } });
    await advance(0);
    list.hook.rerender({ payload: BASE_PAYLOAD });
    await advance(0);

    expect(list.shown()).toEqual(["a", "b", "c"]);
    expect(list.view().waiting.count).toBe(0);
  });

  test("infinite: a click while the next page loads reloads every page after its answer", async () => {
    const list = await openTwoPages(rowsOf("a", "b", "d", "e", "f", "g"));
    await list.change(rowsOf("a", "b", "c", "d", "e", "f", "g"), "c", "created");
    expect(list.view().waiting.count).toBe(1);

    const release = list.holdAnswers();
    await list.loadMore();
    await act(async () => {
      await list.view().showNewData();
    });
    await release();
    await settle();

    expect(list.shown()).toEqual(["a", "b", "c", "d", "e", "f"]);
    expect(list.view().waiting.count).toBe(0);
  });

  test("infinite: a change on page 2 survives a foreign event in the same batch", async () => {
    const list = await openTwoPages(undefined, { sort: "id" });

    list.server.state.rows = [row("a"), row("b"), row("c", 2, "c2")];
    list.feed.emit("c");
    list.feed.emit("d", "deleted");
    list.feed.emit("x", "updated", FOREIGN_ENTITY);
    await settle();
    await advance(LIVE_REFETCH_MAX_GAP_MS);
    await settle();

    expect(list.shown()).toEqual(["a", "b", "c2", "d"]);
    expect(list.view().waiting.count).toBe(1);
    const settledCalls = list.server.state.calls.length;
    await advance(LIVE_REFETCH_MAX_GAP_MS);
    await settle();
    expect(list.server.state.calls).toHaveLength(settledCalls);
  });

  test("infinite: a foreign event keeps the standing notice and moves no row", async () => {
    const list = await openTwoPages();

    await list.change(rowsOf("n", "a", "b", "c", "d"), "n", "created");
    expect(list.view().waiting.count).toBe(1);

    list.feed.emit("x", "updated", FOREIGN_ENTITY);
    await settle();
    await advance(LIVE_REFETCH_MAX_GAP_MS);
    await settle();

    expect(list.shown()).not.toContain("n");
    expect(list.view().waiting.count).toBe(1);
    const settledCalls = list.server.state.calls.length;
    await advance(LIVE_REFETCH_MAX_GAP_MS);
    await settle();
    expect(list.server.state.calls).toHaveLength(settledCalls);
  });

  test("a sort change beyond the probe cap is no false alarm", async () => {
    const many = Array.from({ length: 300 }, (_, i) => row(`r${String(i).padStart(3, "0")}`));
    const list = await openList(many, { infinite: true, pageSize: 150 });
    await list.loadMore();
    await advance(0);
    expect(list.view().rows).toHaveLength(300);

    await list.change(
      many.map((r) => (r.id === "r250" ? row("r250", 2, "zzz") : r)),
      "r250",
    );

    expect(list.shown()).toContain("zzz");
    expect(list.view().waiting.count).toBe(0);
  });

  test("a swapped value does not jump back while the next page is loading", async () => {
    const list = await openList(rowsOf("a", "b", "c", "d"), { payload: { limit: 2 } });

    await list.change([row("a"), row("b", 2, "b2"), row("c"), row("d")], "b");
    expect(list.shown()).toEqual(["a", "b2"]);

    list.server.state.holdWhen = (payload) => payload["offset"] === 2;
    const release = list.holdAnswers();
    list.hook.rerender({ payload: { ...BASE_PAYLOAD, limit: 2, offset: 2 } });
    await advance(0);
    expect(list.shown()).not.toContain("b");

    await release();
    await advance(0);
    expect(list.shown()).toEqual(["c", "d"]);
  });
});
