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
import type { ReferenceLink } from "../list-reference-links.ts";
import { useScreenListRows } from "../use-screen-list-rows.ts";

// A list row carries the names of linked records in `_refs`. Renaming such a record changes the row's
// content, not its version: the row is swapped in place, nothing moves, and only referring rows are asked.

const QUERY = "f:query:invoice:list";
const features: readonly FeatureSchema[] = [
  { featureName: "invoicing", entities: {}, screens: [], queryLiveEntities: {} },
];
const PAYLOAD = { limit: 20, sort: "number", sortDirection: "asc" };
const SINGLE_LINK: readonly ReferenceLink[] = [{ field: "customerId", entity: "customer" }];
const MULTI_LINK: readonly ReferenceLink[] = [{ field: "customerIds", entity: "customer" }];

type Row = Readonly<Record<string, unknown>>;
type Call = Readonly<Record<string, unknown>>;

const aggregates: ListAggregates = {
  grouped: false,
  rows: [],
  groupPages: { queryType: QUERY, requests: [], onResult: () => {}, refreshNonce: 0, resetKey: "" },
  refresh: () => {},
  loading: false,
  error: null,
};

const invoice = (id: string, customerId: string, customerName: string, version = 1): Row => ({
  id,
  version,
  number: id,
  customerId,
  _refs: { customerId: customerName },
});

function createFeed() {
  const listeners = new Map<string, Set<Parameters<LiveEventSubscriber>[1]>>();
  const subscribe: LiveEventSubscriber = (entity, listener) => {
    const set = listeners.get(entity) ?? new Set();
    listeners.set(entity, set);
    set.add(listener);
    return () => set.delete(listener);
  };
  const emit = (entity: string, id?: string): void => {
    for (const listener of listeners.get(entity) ?? []) {
      listener({
        type: entity,
        data: {
          ...(id !== undefined && { id }),
          aggregateType: entity,
          eventType: "updated",
          createdAt: "2026-01-01T00:00:00.000Z",
        },
      });
    }
  };
  return { subscribe, emit };
}

function idsOfFilter(payload: Call): readonly unknown[] | undefined {
  const filters = Array.isArray(payload["filters"]) ? payload["filters"] : [];
  const byId = filters.find((filter) => isPlainObject(filter) && filter["field"] === "id");
  return isPlainObject(byId) && Array.isArray(byId["value"]) ? byId["value"] : undefined;
}

function createServer(initial: Row[]) {
  const state = { rows: initial, calls: [] as Call[] };
  const answer = (_type: string, payload: unknown): QueryResult<unknown> => {
    if (!isPlainObject(payload)) throw new Error("expected an object payload");
    state.calls.push(payload);
    const ids = idsOfFilter(payload);
    const rows = ids === undefined ? state.rows : state.rows.filter((r) => ids.includes(r["id"]));
    return { isSuccess: true, data: { rows, nextCursor: null } };
  };
  return { state, answer };
}

function setup(server: ReturnType<typeof createServer>, links: readonly ReferenceLink[]) {
  const feed = createFeed();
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
        queryType: QUERY,
        payload: PAYLOAD,
        infinite: false,
        aggregates,
        patchEntityName: "invoice",
        referenceLinks: links,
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

const customerNames = (rows: readonly Call[]) =>
  rows.map((r) => (isPlainObject(r["_refs"]) ? r["_refs"]["customerId"] : undefined));

describe("useScreenListRows linked names", () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  test("a same-version row with other content replaces the shown one; an older version never wins", async () => {
    const server = createServer([invoice("a", "c1", "Acme"), invoice("b", "c2", "Beta")]);
    const { hook, feed } = setup(server, SINGLE_LINK);
    await advance(0);

    server.state.rows = [invoice("a", "c1", "Acme AG"), invoice("b", "c2", "Beta")];
    feed.emit("invoice", "a");
    await settle();
    expect(customerNames(hook.result.current.rows)).toEqual(["Acme AG", "Beta"]);

    server.state.rows = [invoice("a", "c1", "Stale name", 0), invoice("b", "c2", "Beta")];
    feed.emit("invoice", "a");
    await settle();
    expect(customerNames(hook.result.current.rows)).toEqual(["Acme AG", "Beta"]);
    expect(hook.result.current.waiting.count).toBe(0);
  });

  test("renaming a linked record re-asks exactly the rows that show it and moves nothing", async () => {
    const server = createServer([
      invoice("a", "c1", "Acme"),
      invoice("b", "c2", "Beta"),
      invoice("c", "c1", "Acme"),
    ]);
    const { hook, feed } = setup(server, SINGLE_LINK);
    await advance(0);

    server.state.rows = [
      invoice("a", "c1", "Acme AG"),
      invoice("b", "c2", "Beta"),
      invoice("c", "c1", "Acme AG"),
    ];
    feed.emit("customer", "c1");
    await settle();

    const asked = server.state.calls.at(-1);
    expect(asked && idsOfFilter(asked)).toEqual(["a", "c"]);
    expect(customerNames(hook.result.current.rows)).toEqual(["Acme AG", "Beta", "Acme AG"]);
    expect(hook.result.current.waiting.count).toBe(0);
  });

  test("a row that links several records is found by any of them", async () => {
    const multi = (id: string, ids: string[]): Row => ({
      id,
      version: 1,
      number: id,
      customerIds: ids,
    });
    const server = createServer([multi("a", ["c1", "c2"]), multi("b", ["c3"])]);
    const { feed } = setup(server, MULTI_LINK);
    await advance(0);
    const before = server.state.calls.length;

    feed.emit("customer", "c2");
    await settle();

    const asked = server.state.calls.at(-1);
    expect(server.state.calls.length).toBeGreaterThan(before);
    expect(asked && idsOfFilter(asked)).toEqual(["a"]);
  });

  test("a signal without ids compares the shown range", async () => {
    const server = createServer([invoice("a", "c1", "Acme"), invoice("b", "c2", "Beta")]);
    const { hook, feed } = setup(server, SINGLE_LINK);
    await advance(0);

    server.state.rows = [invoice("a", "c1", "Acme AG"), invoice("b", "c2", "Beta")];
    feed.emit("customer");
    await settle();

    const asked = server.state.calls.at(-1);
    expect(asked && idsOfFilter(asked)).toBeUndefined();
    expect(customerNames(hook.result.current.rows)).toEqual(["Acme AG", "Beta"]);
  });

  test("a linked record no shown row refers to causes no request", async () => {
    const server = createServer([invoice("a", "c1", "Acme"), invoice("b", "c2", "Beta")]);
    const { hook, feed } = setup(server, SINGLE_LINK);
    await advance(0);
    const before = server.state.calls.length;
    const rows = hook.result.current.rows;

    feed.emit("customer", "c9");
    await settle();
    await advance(LIVE_REFETCH_COALESCE_MS);

    expect(server.state.calls.length).toBe(before);
    expect(hook.result.current.rows).toBe(rows);
  });
});
