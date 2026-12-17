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
import { createMockDispatcher } from "../../testing.ts";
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
  options: { infinite?: boolean; payload?: Call } = {},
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

describe("useScreenListRows live row patch", () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  test("E1 a changed visible row shows its new values in place with exactly one id query", async () => {
    const server = createServer([row("a"), row("b"), row("c")]);
    const { hook, feed } = setup(server, { payload: { ...BASE_PAYLOAD, sort: "id" } });
    await advance(0);
    expect(namesOf(hook.result.current.rows)).toEqual(["a", "b", "c"]);
    const before = hook.result.current.rows;

    server.state.rows = [row("a"), row("b", 2, "b changed"), row("c")];
    feed.emit("b");
    await settle();

    expect(namesOf(hook.result.current.rows)).toEqual(["a", "b changed", "c"]);
    expect(hook.result.current.rows[0]).toBe(before[0]);
    expect(hook.result.current.waiting.count).toBe(0);
    expect(server.state.calls).toHaveLength(2);
    expect(server.state.calls[1]).toEqual({
      limit: 1,
      filters: [{ field: "id", op: "in", value: ["b"] }],
    });
  });

  test("E2 a new entry moves no row, shows the button and loads only after the click", async () => {
    const server = createServer([row("a"), row("b")]);
    const { hook, feed } = setup(server);
    await advance(0);
    const before = hook.result.current.rows;

    server.state.rows = [row("n"), row("a"), row("b")];
    feed.emit("n");
    await settle();

    expect(hook.result.current.waiting).toMatchObject({ added: 1, removed: 0, count: 1 });
    expect(hook.result.current.rows).toBe(before);
    expect(hook.result.current.page?.total).toBe(2);
    expect(server.state.calls[1]).toEqual({
      ...BASE_PAYLOAD,
      fields: ["id"],
    });

    await act(async () => {
      await hook.result.current.showNewData();
    });
    await advance(0);
    expect(namesOf(hook.result.current.rows)).toEqual(["n", "a", "b"]);
    expect(hook.result.current.waiting.count).toBe(0);
    expect(hook.result.current.page?.total).toBe(3);
  });

  for (const infinite of [false, true]) {
    test(`the notice clears when the reload returns the identical page (infinite: ${infinite})`, async () => {
      const server = createServer([row("a"), row("b")]);
      const { hook, feed } = setup(server, { infinite });
      await advance(0);
      const before = hook.result.current.rows;

      server.state.rows = [row("n"), row("a"), row("b")];
      feed.emit("n");
      await settle();
      expect(hook.result.current.waiting.count).toBe(1);

      // The entry is gone again before the click: the reload answers with exactly the shown page.
      server.state.rows = [row("a"), row("b")];
      await act(async () => {
        await hook.result.current.showNewData();
      });
      await advance(0);

      expect(hook.result.current.waiting.count).toBe(0);
      expect(hook.result.current.rows).toBe(before);
    });
  }

  test("E3 a deleted row stays until reload and the button appears", async () => {
    const server = createServer([row("a"), row("b")]);
    const { hook, feed } = setup(server);
    await advance(0);

    server.state.rows = [row("a")];
    feed.emit("b");
    await settle();

    expect(namesOf(hook.result.current.rows)).toEqual(["a", "b"]);
    expect(hook.result.current.waiting).toMatchObject({ added: 0, removed: 1, count: 1 });
    expect([...hook.result.current.waiting.removedIds]).toEqual(["b"]);
    await act(async () => {
      await hook.result.current.showNewData();
    });
    await advance(0);
    expect(namesOf(hook.result.current.rows)).toEqual(["a"]);
    expect(hook.result.current.waiting.count).toBe(0);
  });

  test("E4 changes to entries that are not shown leave the view alone and raise no notice", async () => {
    const server = createServer([row("a"), row("b")]);
    const { hook, feed } = setup(server);
    await advance(0);
    const before = hook.result.current.rows;

    for (let i = 0; i < 300; i++) feed.emit(`hidden-${i}`);
    await settle();

    expect(hook.result.current.rows).toBe(before);
    expect(hook.result.current.waiting.count).toBe(0);
    expect(server.state.calls).toHaveLength(2);
    expect(server.state.calls[1]?.["fields"]).toEqual(["id"]);
  });

  test("E5 an own write refreshes at once and its live signal raises no notice", async () => {
    const server = createServer([row("a"), row("b")]);
    const { hook, feed } = setup(server);
    await advance(0);

    server.state.rows = [row("a"), row("b", 2, "b edited"), row("n")];
    await act(async () => {
      await hook.result.current.refreshAfterWrite();
    });
    await advance(0);
    expect(namesOf(hook.result.current.rows)).toEqual(["a", "b edited", "n"]);

    feed.emit("b");
    feed.emit("n");
    await settle();
    expect(hook.result.current.waiting.count).toBe(0);
    expect(namesOf(hook.result.current.rows)).toEqual(["a", "b edited", "n"]);
  });

  test("E6 an empty list shows the first entry by itself", async () => {
    const server = createServer([]);
    const { hook, feed } = setup(server);
    await advance(0);
    expect(hook.result.current.rows).toEqual([]);

    server.state.rows = [row("first")];
    feed.emit("first");
    await settle();

    expect(namesOf(hook.result.current.rows)).toEqual(["first"]);
    expect(hook.result.current.waiting.count).toBe(0);
  });

  test("E7 a resync after a hidden tab or lost connection compares once and moves no row", async () => {
    const server = createServer([row("a")]);
    const { hook, feed } = setup(server);
    await advance(0);

    server.state.rows = [row("n"), row("a", 2, "a2")];
    feed.emit(undefined, LIVE_RESYNC_EVENT_TYPE);
    await settle();

    expect(namesOf(hook.result.current.rows)).toEqual(["a2"]);
    expect(hook.result.current.waiting.added).toBe(1);
    expect(server.state.calls).toHaveLength(2);
    expect(server.state.calls[1]).toEqual(BASE_PAYLOAD);
  });

  test("an event of another entity or without id compares and swaps the changed row in place", async () => {
    const server = createServer([row("a")]);
    const { hook, feed } = setup(server);
    await advance(0);

    server.state.rows = [row("a", 2, "a2")];
    feed.emit(undefined);
    await settle();
    expect(namesOf(hook.result.current.rows)).toEqual(["a2"]);

    server.state.rows = [row("a", 3, "a3")];
    feed.emit("x", "updated", FOREIGN_ENTITY);
    await settle();
    expect(namesOf(hook.result.current.rows)).toEqual(["a3"]);
  });

  test("a failed id query falls back to a full reload", async () => {
    const server = createServer([row("a"), row("b")]);
    const { hook, feed } = setup(server);
    await advance(0);

    server.state.rows = [row("a"), row("b", 2, "b2")];
    server.state.fail = true;
    feed.emit("b");
    await settle();

    expect(namesOf(hook.result.current.rows)).toEqual(["a", "b2"]);
    expect(server.state.calls.at(-1)).toEqual(BASE_PAYLOAD);
  });

  test("a list handler that ignores the id filter reloads the list and raises no notice", async () => {
    const server = createServer([row("a"), row("b")]);
    server.state.ignoresIdFilter = true;
    const { hook, feed } = setup(server);
    await advance(0);

    server.state.rows = [row("a"), row("b", 2, "b2")];
    feed.emit("b");
    await settle();

    expect(namesOf(hook.result.current.rows)).toEqual(["a", "b2"]);
    expect(hook.result.current.waiting.count).toBe(0);
    expect(server.state.calls.at(-1)).toEqual(BASE_PAYLOAD);
  });

  test("an answer that arrives after a payload change is dropped", async () => {
    const server = createServer([row("a"), row("b")]);
    const feed = createLiveFeed();
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const inner = server.answer;
    const dispatcher = createMockDispatcher({
      query: async (type, payload) => {
        if (isPlainObject(payload) && idsOfInFilter(payload) !== undefined) await gate;
        return inner(type, payload);
      },
    });
    const gated = renderHook(
      ({ payload }: { readonly payload: Call }) =>
        useScreenListRows({
          queryType: QUERY_TYPE,
          payload,
          infinite: false,
          aggregates,
          patchEntityName: ENTITY,
        }),
      {
        wrapper: ({ children }: { readonly children: ReactNode }) => (
          <DispatcherProvider dispatcher={dispatcher}>
            <LiveEventsProvider value={feed.subscribe}>{children}</LiveEventsProvider>
          </DispatcherProvider>
        ),
        initialProps: { payload: BASE_PAYLOAD },
      },
    );
    await advance(0);
    server.state.rows = [row("a"), row("b", 2, "b2")];
    feed.emit("b");
    await advance(LIVE_REFETCH_COALESCE_MS);
    server.state.rows = [row("z")];
    gated.rerender({ payload: { ...BASE_PAYLOAD, limit: 19 } });
    await advance(0);
    await act(async () => {
      release();
    });
    await advance(0);

    expect(namesOf(gated.result.current.rows)).toEqual(["z"]);
    expect(gated.result.current.waiting.count).toBe(0);
  });

  test("an older replacement loses against a newer loaded row", async () => {
    const server = createServer([row("a", 3, "a3")]);
    const { hook, feed } = setup(server);
    await advance(0);

    server.state.rows = [row("a", 2, "a2")];
    feed.emit("a");
    await settle();

    expect(namesOf(hook.result.current.rows)).toEqual(["a3"]);
  });

  test("an infinite list with two pages patches a row of the second page without page queries", async () => {
    const server = createServer([row("a"), row("b"), row("c"), row("d")], 2);
    const { hook, feed } = setup(server, {
      infinite: true,
      payload: { ...BASE_PAYLOAD, sort: "id" },
    });
    await advance(0);
    await act(async () => {
      hook.result.current.infinite?.onReachEnd();
    });
    await advance(0);
    expect(namesOf(hook.result.current.rows)).toEqual(["a", "b", "c", "d"]);
    const callsBefore = server.state.calls.length;

    server.state.rows = [row("a"), row("b"), row("c", 2, "c2"), row("d")];
    feed.emit("c");
    await settle();

    expect(namesOf(hook.result.current.rows)).toEqual(["a", "b", "c2", "d"]);
    expect(server.state.calls).toHaveLength(callsBefore + 1);
    expect(server.state.calls.at(-1)?.["cursor"]).toBeUndefined();
    expect(hook.result.current.waiting.count).toBe(0);
  });

  test("page mode: a new entry behind the full page raises the total silently", async () => {
    const server = createServer([row("a"), row("b")]);
    const { hook, feed } = setup(server, { payload: { ...BASE_PAYLOAD, limit: 2 } });
    await advance(0);
    expect(hook.result.current.page?.total).toBe(2);

    server.state.rows = [row("a"), row("b"), row("c")];
    feed.emit("c", "created");
    await settle();

    expect(namesOf(hook.result.current.rows)).toEqual(["a", "b"]);
    expect(hook.result.current.page?.total).toBe(3);
    expect(hook.result.current.waiting.count).toBe(0);
  });

  test("infinite: a new entry behind the last loaded row raises the notice", async () => {
    const server = createServer([row("a"), row("b"), row("c"), row("d")], 2);
    const { hook, feed } = setup(server, { infinite: true });
    await advance(0);
    await act(async () => {
      hook.result.current.infinite?.onReachEnd();
    });
    await advance(0);

    server.state.rows = [row("a"), row("b"), row("c"), row("d"), row("e")];
    feed.emit("e", "created");
    await settle();

    expect(namesOf(hook.result.current.rows)).toEqual(["a", "b", "c", "d"]);
    expect(hook.result.current.waiting.count).toBeGreaterThan(0);
  });

  test("infinite: a new entry in the middle of page 2 raises the notice", async () => {
    const server = createServer([row("a"), row("b"), row("c"), row("d")], 2);
    const { hook, feed } = setup(server, { infinite: true });
    await advance(0);
    await act(async () => {
      hook.result.current.infinite?.onReachEnd();
    });
    await advance(0);

    server.state.rows = [row("a"), row("b"), row("bb"), row("c"), row("d")];
    feed.emit("bb", "created");
    await settle();

    expect(namesOf(hook.result.current.rows)).toEqual(["a", "b", "c", "d"]);
    expect(hook.result.current.waiting.count).toBeGreaterThan(0);
  });

  test("a changed sort field that pushes the row off the page raises the notice", async () => {
    const server = createServer([row("a"), row("b")]);
    const { hook, feed } = setup(server, { payload: { ...BASE_PAYLOAD, limit: 2 } });
    await advance(0);

    server.state.rows = [row("a"), row("c"), row("b", 2, "zzz")];
    feed.emit("b");
    await settle();

    expect(namesOf(hook.result.current.rows)).toEqual(["a", "zzz"]);
    expect(hook.result.current.waiting.count).toBeGreaterThan(0);
  });

  test("a changed sort field that only reorders the same page gives no notice", async () => {
    const server = createServer([row("a"), row("b")]);
    const { hook, feed } = setup(server, { payload: { ...BASE_PAYLOAD, limit: 2 } });
    await advance(0);

    server.state.rows = [row("b", 2, "0"), row("a")];
    feed.emit("b");
    await settle();

    expect(hook.result.current.waiting.count).toBe(0);
  });

  test("an automatic reload of an infinite list with two pages sends exactly one query", async () => {
    const server = createServer([row("a"), row("b"), row("c"), row("d")], 2);
    const { hook, feed } = setup(server, { infinite: true });
    await advance(0);
    await act(async () => {
      hook.result.current.infinite?.onReachEnd();
    });
    await advance(0);
    const callsBefore = server.state.calls.length;

    feed.emit("x", "updated", FOREIGN_ENTITY);
    await settle();

    expect(server.state.calls).toHaveLength(callsBefore + 1);
  });

  test("the notice counts changed entries and drops one that is taken back", async () => {
    const server = createServer([row("a"), row("b")]);
    const { hook, feed } = setup(server);
    await advance(0);

    server.state.rows = [row("a"), row("b"), row("c")];
    feed.emit("c", "created");
    await settle();
    expect(hook.result.current.waiting.count).toBe(1);

    server.state.rows = [row("a"), row("b"), row("c"), row("d")];
    feed.emit("d", "created");
    await settle();
    expect(hook.result.current.waiting.count).toBe(2);

    server.state.rows = [row("a"), row("b"), row("c")];
    feed.emit("d", "deleted");
    await settle();
    expect(hook.result.current.waiting.count).toBe(1);

    server.state.rows = [row("a"), row("b")];
    feed.emit("c", "deleted");
    // The fourth run of a stream waits out the scheduler's growing gap.
    await advance(LIVE_REFETCH_MAX_GAP_MS);
    await settle();
    expect(hook.result.current.waiting.count).toBe(0);
  });

  test("a deleted visible row counts once and a returning row takes it back", async () => {
    const server = createServer([row("a"), row("b")]);
    const { hook, feed } = setup(server);
    await advance(0);

    server.state.rows = [row("a")];
    feed.emit("b", "deleted");
    await settle();
    expect(namesOf(hook.result.current.rows)).toEqual(["a", "b"]);
    expect(hook.result.current.waiting.count).toBe(1);
    expect([...hook.result.current.waiting.removedIds]).toEqual(["b"]);

    server.state.rows = [row("a"), row("b", 2, "b2")];
    feed.emit("b");
    await settle();
    expect(hook.result.current.waiting.count).toBe(0);
    expect(hook.result.current.waiting.removedIds.size).toBe(0);
  });

  test("new and gone entries are counted apart", async () => {
    const server = createServer([row("a"), row("b"), row("c")]);
    const { hook, feed } = setup(server);
    await advance(0);

    server.state.rows = [row("a"), row("n"), row("c")];
    feed.emit("n", "created");
    feed.emit("b", "deleted");
    await settle();

    expect(hook.result.current.waiting).toMatchObject({ added: 1, removed: 1, count: 2 });
    expect([...hook.result.current.waiting.removedIds]).toEqual(["b"]);
  });

  test("a changed row that left the probed range counts as gone, not as new", async () => {
    const server = createServer([row("a"), row("b")]);
    const { hook, feed } = setup(server, { payload: { ...BASE_PAYLOAD, limit: 2 } });
    await advance(0);

    server.state.rows = [row("a"), row("c"), row("b", 2, "zz")];
    feed.emit("b");
    await settle();

    expect(hook.result.current.waiting).toMatchObject({ added: 0, removed: 1, count: 1 });
    expect([...hook.result.current.waiting.removedIds]).toEqual(["b"]);
  });

  test("a row a new entry pushes to the next page is neither grey nor counted as gone", async () => {
    const server = createServer([row("a"), row("b")]);
    const { hook, feed } = setup(server, { payload: { ...BASE_PAYLOAD, limit: 2 } });
    await advance(0);

    server.state.rows = [row("a"), row("n"), row("b")];
    feed.emit("n", "created");
    await settle();

    expect(hook.result.current.waiting).toMatchObject({ added: 1, removed: 0, count: 1 });
    expect(hook.result.current.waiting.removedIds.size).toBe(0);
  });

  test("a row that only moved up shows the notice with at least one change", async () => {
    const server = createServer([row("a"), row("b")]);
    const { hook, feed } = setup(server, { payload: { ...BASE_PAYLOAD, limit: 2 } });
    await advance(0);

    server.state.rows = [row("a"), row("x"), row("b")];
    feed.emit("unrelated");
    await settle();

    expect(hook.result.current.waiting).toMatchObject({ added: 0, removed: 0, count: 1 });
  });

  test("the notice survives a re-mixed first page while page 2 is still old", async () => {
    const server = createServer([row("a"), row("b"), row("c"), row("d")], 2);
    const { hook, feed } = setup(server, { infinite: true });
    await advance(0);
    await act(async () => {
      hook.result.current.infinite?.onReachEnd();
    });
    await advance(0);

    server.state.rows = [row("a"), row("b"), row("c"), row("d"), row("e")];
    feed.emit("e", "created");
    await settle();
    expect(hook.result.current.waiting.count).toBeGreaterThan(0);

    feed.emit("x", "updated", FOREIGN_ENTITY);
    await settle();

    expect(namesOf(hook.result.current.rows)).toEqual(["a", "b", "c", "d"]);
    expect(hook.result.current.waiting.count).toBeGreaterThan(0);
  });

  test("an event during a page request is judged after the answer, which may hold the old row", async () => {
    const server = createServer([row("a"), row("b"), row("c"), row("d")], 2);
    const { hook, feed } = setup(server, {
      infinite: true,
      payload: { ...BASE_PAYLOAD, sort: "id" },
    });
    await advance(0);
    let release: () => void = () => {};
    server.state.hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    await act(async () => {
      hook.result.current.infinite?.onReachEnd();
    });

    server.state.rows = [row("a"), row("b"), row("c", 2, "c2"), row("d")];
    feed.emit("c");
    await settle();
    expect(hook.result.current.waiting.count).toBe(0);

    server.state.hold = undefined;
    await act(async () => {
      release();
    });
    await settle();

    expect(namesOf(hook.result.current.rows)).toEqual(["a", "b", "c2", "d"]);
    expect(hook.result.current.waiting.count).toBe(0);
  });

  test("an event during the running id query is not lost to a stale read of the notice", async () => {
    const server = createServer([row("a"), row("b")]);
    const { hook, feed } = setup(server);
    await advance(0);
    let release: () => void = () => {};
    server.state.holdWhen = (payload) => idsOfInFilter(payload) !== undefined;
    server.state.hold = new Promise<void>((resolve) => {
      release = resolve;
    });

    server.state.rows = [row("a")];
    feed.emit("b", "deleted");
    await advance(LIVE_REFETCH_COALESCE_MS);
    feed.emit("a");
    await act(async () => {
      release();
    });
    await settle();

    expect(hook.result.current.waiting.count).toBe(1);
  });

  test("an event while all loaded pages reload is judged after that answer", async () => {
    const server = createServer([row("a"), row("b"), row("c"), row("d")], 2);
    const { hook, feed } = setup(server, { infinite: true });
    await advance(0);
    await act(async () => {
      hook.result.current.infinite?.onReachEnd();
    });
    await advance(0);
    let release: () => void = () => {};
    server.state.hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    await act(async () => {
      void hook.result.current.showNewData();
    });

    server.state.rows = [row("e"), row("a"), row("b"), row("c"), row("d")];
    feed.emit("e", "created");
    await settle();
    expect(hook.result.current.waiting.count).toBe(0);

    server.state.hold = undefined;
    await act(async () => {
      release();
    });
    await settle();

    expect(hook.result.current.waiting.count).toBe(1);
  });

  test("a second click while all loaded pages reload sends no further request", async () => {
    const server = createServer([row("a"), row("b"), row("c"), row("d")], 2);
    const { hook } = setup(server, { infinite: true });
    await advance(0);
    await act(async () => {
      hook.result.current.infinite?.onReachEnd();
    });
    await advance(0);
    let release: () => void = () => {};
    server.state.hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    await act(async () => {
      void hook.result.current.showNewData();
    });
    await settle();
    const callsAfterFirstClick = server.state.calls.length;

    await act(async () => {
      await hook.result.current.showNewData();
    });
    await settle();
    expect(server.state.calls.length).toBe(callsAfterFirstClick);

    server.state.hold = undefined;
    await act(async () => {
      release();
    });
    await settle();
  });

  test("infinite: the notice is gone after switching the filter away and back", async () => {
    const server = createServer([row("a"), row("b")], 5);
    const { hook, feed } = setup(server, { infinite: true });
    await advance(0);
    server.state.rows = [row("a"), row("b"), row("c")];
    feed.emit("c", "created");
    await settle();
    expect(hook.result.current.waiting.count).toBe(1);

    hook.rerender({ payload: { ...BASE_PAYLOAD, limit: 19 } });
    await advance(0);
    hook.rerender({ payload: BASE_PAYLOAD });
    await advance(0);

    expect(namesOf(hook.result.current.rows)).toEqual(["a", "b", "c"]);
    expect(hook.result.current.waiting.count).toBe(0);
  });

  test("infinite: a click while the next page loads reloads every page after its answer", async () => {
    const server = createServer(
      ["a", "b", "d", "e", "f", "g"].map((id) => row(id)),
      2,
    );
    const { hook, feed } = setup(server, { infinite: true });
    await advance(0);
    await act(async () => {
      hook.result.current.infinite?.onReachEnd();
    });
    await advance(0);
    server.state.rows = ["a", "b", "c", "d", "e", "f", "g"].map((id) => row(id));
    feed.emit("c", "created");
    await settle();
    expect(hook.result.current.waiting.count).toBe(1);

    let release: () => void = () => {};
    server.state.hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    await act(async () => {
      hook.result.current.infinite?.onReachEnd();
    });
    await act(async () => {
      await hook.result.current.showNewData();
    });
    server.state.hold = undefined;
    await act(async () => {
      release();
    });
    await settle();

    expect(namesOf(hook.result.current.rows)).toEqual(["a", "b", "c", "d", "e", "f"]);
    expect(hook.result.current.waiting.count).toBe(0);
  });

  test("infinite: a change on page 2 survives a foreign event in the same batch", async () => {
    const server = createServer([row("a"), row("b"), row("c"), row("d")], 2);
    const { hook, feed } = setup(server, {
      infinite: true,
      payload: { ...BASE_PAYLOAD, sort: "id" },
    });
    await advance(0);
    await act(async () => {
      hook.result.current.infinite?.onReachEnd();
    });
    await advance(0);

    server.state.rows = [row("a"), row("b"), row("c", 2, "c2")];
    feed.emit("c");
    feed.emit("d", "deleted");
    feed.emit("x", "updated", FOREIGN_ENTITY);
    await settle();
    await advance(LIVE_REFETCH_MAX_GAP_MS);
    await settle();

    expect(namesOf(hook.result.current.rows)).toEqual(["a", "b", "c2", "d"]);
    expect(hook.result.current.waiting.count).toBe(1);
    const settledCalls = server.state.calls.length;
    await advance(LIVE_REFETCH_MAX_GAP_MS);
    await settle();
    expect(server.state.calls).toHaveLength(settledCalls);
  });

  test("infinite: a foreign event keeps the standing notice and moves no row", async () => {
    const server = createServer([row("a"), row("b"), row("c"), row("d")], 2);
    const { hook, feed } = setup(server, { infinite: true });
    await advance(0);
    await act(async () => {
      hook.result.current.infinite?.onReachEnd();
    });
    await advance(0);

    server.state.rows = [row("n"), row("a"), row("b"), row("c"), row("d")];
    feed.emit("n", "created");
    await settle();
    expect(hook.result.current.waiting.count).toBe(1);

    feed.emit("x", "updated", FOREIGN_ENTITY);
    await settle();
    await advance(LIVE_REFETCH_MAX_GAP_MS);
    await settle();

    expect(namesOf(hook.result.current.rows)).not.toContain("n");
    expect(hook.result.current.waiting.count).toBe(1);
    const settledCalls = server.state.calls.length;
    await advance(LIVE_REFETCH_MAX_GAP_MS);
    await settle();
    expect(server.state.calls).toHaveLength(settledCalls);
  });

  test("a sort change beyond the probe cap is no false alarm", async () => {
    const many = Array.from({ length: 300 }, (_, i) => row(`r${String(i).padStart(3, "0")}`));
    const server = createServer(many, 150);
    const { hook, feed } = setup(server, { infinite: true });
    await advance(0);
    await act(async () => {
      hook.result.current.infinite?.onReachEnd();
    });
    await advance(0);
    expect(hook.result.current.rows).toHaveLength(300);

    server.state.rows = many.map((r) => (r.id === "r250" ? row("r250", 2, "zzz") : r));
    feed.emit("r250");
    await settle();

    expect(namesOf(hook.result.current.rows)).toContain("zzz");
    expect(hook.result.current.waiting.count).toBe(0);
  });

  test("a swapped value does not jump back while the next page is loading", async () => {
    const server = createServer([row("a"), row("b"), row("c"), row("d")]);
    const { hook, feed } = setup(server, { payload: { ...BASE_PAYLOAD, limit: 2 } });
    await advance(0);

    server.state.rows = [row("a"), row("b", 2, "b2"), row("c"), row("d")];
    feed.emit("b");
    await settle();
    expect(namesOf(hook.result.current.rows)).toEqual(["a", "b2"]);

    let release: () => void = () => {};
    server.state.holdWhen = (payload) => payload["offset"] === 2;
    server.state.hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    hook.rerender({ payload: { ...BASE_PAYLOAD, limit: 2, offset: 2 } });
    await advance(0);
    expect(namesOf(hook.result.current.rows)).not.toContain("b");

    await act(async () => {
      release();
    });
    await advance(0);
    expect(namesOf(hook.result.current.rows)).toEqual(["c", "d"]);
  });
});
