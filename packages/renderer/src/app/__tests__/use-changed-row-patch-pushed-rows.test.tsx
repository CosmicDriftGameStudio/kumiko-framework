import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import type { QueryResult } from "../../headless/index.ts";
import { LIVE_REFETCH_COALESCE_MS } from "../../hooks/live-refetch-scheduler.ts";
import type { ListAggregates } from "../../hooks/use-list-aggregates.ts";
import { type LiveEventSubscriber, LiveEventsProvider } from "../../index.ts";
import { createMockDispatcher } from "../../testing.ts";
import { AppFeaturesProvider } from "../app-features-context.tsx";
import type { FeatureSchema } from "../feature-schema.ts";
import { useScreenListRows } from "../use-screen-list-rows.ts";

const QUERY_TYPE = "f:query:invoice:list";
const ENTITY = "invoice";

const features: readonly FeatureSchema[] = [
  { featureName: "invoicing", entities: {}, screens: [], queryLiveEntities: {} },
];

type Row = Readonly<Record<string, unknown>>;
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
  emit: (id: string, version: number, row?: Row) => void;
  emitIds: (ids: readonly string[]) => void;
} {
  const listeners = new Set<Parameters<LiveEventSubscriber>[1]>();
  return {
    subscribe: (_entity, listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    emitIds: (ids) => {
      for (const listener of listeners) {
        listener({
          type: ENTITY,
          data: {
            ids,
            aggregateType: ENTITY,
            eventType: "updated",
            createdAt: "2026-01-01T00:00:00.000Z",
          },
        });
      }
    },
    emit: (id, version, row) => {
      for (const listener of listeners) {
        listener({
          type: ENTITY,
          data: {
            id,
            version,
            aggregateType: ENTITY,
            eventType: "updated",
            createdAt: "2026-01-01T00:00:00.000Z",
            ...(row !== undefined && { row }),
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

function createServer(initial: Row[]) {
  const state = { rows: initial, calls: [] as Call[] };
  const answer = (_type: string, payload: unknown): QueryResult<unknown> => {
    if (!isPlainObject(payload)) throw new Error("expected an object payload");
    state.calls.push(payload);
    const wanted = idsOfInFilter(payload);
    const matching =
      wanted === undefined
        ? state.rows
        : state.rows.filter((r) => wanted.includes(String(r["id"])));
    const fields = payload["fields"];
    const rows =
      Array.isArray(fields) && fields.length === 1 && fields[0] === "id"
        ? matching.map((r) => ({ id: r["id"] }))
        : matching;
    return { isSuccess: true, data: { rows, nextCursor: null } };
  };
  return { state, answer };
}

const row = (id: string, version = 1, name = id, extra: Row = {}): Row => ({
  id,
  version,
  name,
  ...extra,
});

function setup(server: ReturnType<typeof createServer>, payload: Call) {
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
        queryType: QUERY_TYPE,
        payload,
        infinite: false,
        aggregates,
        patchEntityName: ENTITY,
      }),
    { wrapper },
  );
  return { hook, feed };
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
const BY_ID = { limit: 20, sort: "id", sortDirection: "asc" };

describe("changed row patch with pushed rows", () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  test("a visible row changing a column that is neither filtered nor sorted shows without a request", async () => {
    const server = createServer([row("a"), row("b")]);
    const { hook, feed } = setup(server, BY_ID);
    await advance(0);
    const before = hook.result.current.rows;

    feed.emit("b", 2, row("b", 2, "b pushed"));
    await settle();

    expect(namesOf(hook.result.current.rows)).toEqual(["a", "b pushed"]);
    expect(hook.result.current.rows[0]).toBe(before[0]);
    expect(hook.result.current.waiting.count).toBe(0);
    expect(server.state.calls).toHaveLength(1);
  });

  test("a changed filtered column asks the server as before", async () => {
    const server = createServer([row("a", 1, "x"), row("b", 1, "x")]);
    const payload = { ...BY_ID, filters: [{ field: "name", op: "eq", value: "x" }] };
    const { hook, feed } = setup(server, payload);
    await advance(0);

    server.state.rows = [row("a", 1, "x")];
    feed.emit("b", 2, row("b", 2, "y"));
    await settle();

    expect(server.state.calls).toHaveLength(2);
    expect(server.state.calls[1]).toEqual({
      limit: 1,
      filters: [
        { field: "name", op: "eq", value: "x" },
        { field: "id", op: "in", value: ["b"] },
      ],
    });
    expect(hook.result.current.waiting).toMatchObject({ removed: 1, count: 1 });
  });

  test("a changed sorted column asks the server as before", async () => {
    const server = createServer([row("a", 1, "a"), row("b", 1, "b")]);
    const { feed } = setup(server, { limit: 20, sort: "name", sortDirection: "asc" });
    await advance(0);

    server.state.rows = [row("a", 1, "a"), row("b", 2, "z")];
    feed.emit("b", 2, row("b", 2, "z"));
    await settle();

    expect(server.state.calls[1]).toMatchObject({
      filters: [{ field: "id", op: "in", value: ["b"] }],
    });
  });

  test("a pushed row missing a requested column is not used", async () => {
    const server = createServer([row("a"), row("b")]);
    const { hook, feed } = setup(server, { ...BY_ID, fields: ["name", "version"] });
    await advance(0);

    server.state.rows = [row("a"), row("b", 2, "b fetched")];
    feed.emit("b", 2, { id: "b", version: 2 });
    await settle();

    expect(server.state.calls).toHaveLength(2);
    expect(namesOf(hook.result.current.rows)).toEqual(["a", "b fetched"]);
  });

  test("a pushed row carrying every requested column is used", async () => {
    const server = createServer([row("a"), row("b")]);
    const { hook, feed } = setup(server, { ...BY_ID, fields: ["name", "version"] });
    await advance(0);

    feed.emit("b", 2, row("b", 2, "b pushed"));
    await settle();

    expect(server.state.calls).toHaveLength(1);
    expect(namesOf(hook.result.current.rows)).toEqual(["a", "b pushed"]);
  });

  test("a pushed row older than the shown one never replaces it", async () => {
    const server = createServer([row("a"), row("b", 3, "b newest")]);
    const { hook, feed } = setup(server, BY_ID);
    await advance(0);

    feed.emit("b", 2, row("b", 2, "b old"));
    await settle();

    expect(namesOf(hook.result.current.rows)).toEqual(["a", "b newest"]);
    expect(server.state.calls).toHaveLength(1);
  });

  test("a narrowing key the client cannot judge keeps the request", async () => {
    const server = createServer([row("a"), row("b")]);
    const { hook, feed } = setup(server, { ...BY_ID, search: "b" });
    await advance(0);

    server.state.rows = [row("a"), row("b", 2, "b fetched")];
    feed.emit("b", 2, row("b", 2, "b pushed"));
    await settle();

    expect(server.state.calls).toHaveLength(2);
    expect(namesOf(hook.result.current.rows)).toEqual(["a", "b fetched"]);
  });

  test("an event without a row keeps the request", async () => {
    const server = createServer([row("a"), row("b")]);
    const { hook, feed } = setup(server, BY_ID);
    await advance(0);

    server.state.rows = [row("a"), row("b", 2, "b fetched")];
    feed.emit("b", 2);
    await settle();

    expect(server.state.calls).toHaveLength(2);
    expect(namesOf(hook.result.current.rows)).toEqual(["a", "b fetched"]);
  });

  test("a payload key set to undefined does not cost the request", async () => {
    const server = createServer([row("a"), row("b")]);
    const { hook, feed } = setup(server, { ...BY_ID, search: undefined });
    await advance(0);

    feed.emit("b", 2, row("b", 2, "b pushed"));
    await settle();

    expect(server.state.calls).toHaveLength(1);
    expect(namesOf(hook.result.current.rows)).toEqual(["a", "b pushed"]);
  });

  test("a bundled frame fetches only the named visible rows and never reloads the list", async () => {
    const server = createServer([row("a"), row("b")]);
    const { hook, feed } = setup(server, BY_ID);
    await advance(0);

    server.state.rows = [row("a"), row("b", 2, "b fetched")];
    feed.emitIds(["b"]);
    await settle();

    expect(idsOfInFilter(server.state.calls[1] ?? {})).toEqual(["b"]);
    expect(namesOf(hook.result.current.rows)).toEqual(["a", "b fetched"]);
  });

  test("a bundled frame after a single frame for the same row drops the older pushed row", async () => {
    const server = createServer([row("a"), row("b")]);
    const { hook, feed } = setup(server, BY_ID);
    await advance(0);

    server.state.rows = [row("a"), row("b", 3, "b fetched")];
    feed.emit("b", 2, row("b", 2, "b pushed"));
    feed.emitIds(["b"]);
    await settle();

    expect(server.state.calls).toHaveLength(2);
    expect(namesOf(hook.result.current.rows)).toEqual(["a", "b fetched"]);
  });
});
