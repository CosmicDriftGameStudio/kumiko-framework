// A mounted useScreenListRows against a tiny list server and a live feed, on a fake clock.

import { afterEach, beforeEach, jest } from "bun:test";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import { withOwnWriteMemory } from "../../context/own-writes.ts";
import type { QueryResult } from "../../headless/index.ts";
import { LIVE_REFETCH_COALESCE_MS } from "../../hooks/live-refetch-scheduler.ts";
import type { ListAggregates } from "../../hooks/use-list-aggregates.ts";
import { useQuery } from "../../hooks/use-query.ts";
import { type LiveEvent, LiveEventsProvider } from "../../index.ts";
import { createMockDispatcher } from "../../testing.ts";
import { AppFeaturesProvider } from "../app-features-context.tsx";
import type { ReferenceLink } from "../list-reference-links.ts";
import { useScreenListRows } from "../use-screen-list-rows.ts";

export type Row = Readonly<Record<string, unknown>>;
type Payload = Readonly<Record<string, unknown>>;
type WhichRequests = (payload: Payload) => boolean;

export const ENTITY = "invoice";
/** Another entity whose events the list listens to; its ids say nothing about the list's rows. */
export const FOREIGN_ENTITY = "other";
const ENTITY_QUERY = "f:query:invoice:list";
const PROJECTION_QUERY = "f:query:invoice-overview:list";

const features = [
  {
    featureName: "invoicing",
    entities: {},
    screens: [],
    queryLiveEntities: { [ENTITY_QUERY]: [FOREIGN_ENTITY], [PROJECTION_QUERY]: [ENTITY] },
  },
];

export const ungrouped: ListAggregates = {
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

export const row = (id: string, version = 1, name = id, more: Row = {}): Row => ({
  id,
  version,
  name,
  ...more,
});
export const rowsOf = (...ids: string[]): Row[] => ids.map((id) => row(id));

export const BASE_PAYLOAD = {
  limit: 20,
  sort: "name",
  sortDirection: "asc",
  offset: 0,
  totalCount: true,
};

export function idsOfInFilter(payload: Payload | undefined): readonly unknown[] | undefined {
  const filters = Array.isArray(payload?.["filters"]) ? payload["filters"] : [];
  const byId = filters.find((filter) => isPlainObject(filter) && filter["field"] === "id");
  return isPlainObject(byId) && Array.isArray(byId["value"]) ? byId["value"] : undefined;
}
export const asksIds: WhichRequests = (payload) => idsOfInFilter(payload) !== undefined;
export const asksLaterPage: WhichRequests = (payload) => payload["cursor"] !== undefined;

const failure: QueryResult<unknown> = {
  isSuccess: false,
  error: { code: "network", httpStatus: 0, i18nKey: "kumiko:error:network", message: "x" },
};

/** The list server: id filter, `fields: ["id"]`, offset, and cursor pages when `pageSize` is set. */
function createServer(initial: readonly Row[], pageSize: number | undefined) {
  const state = {
    rows: initial,
    calls: [] as Payload[],
    fails: (() => false) as WhichRequests,
    ignoresIdFilter: false,
    held: undefined as { which: WhichRequests; until: Promise<void> } | undefined,
  };
  const pageFor = (payload: Payload): QueryResult<unknown> => {
    if (state.fails(payload)) return failure;
    const wanted = state.ignoresIdFilter ? undefined : idsOfInFilter(payload);
    if (wanted !== undefined) {
      const rows = state.rows.filter(({ id }) => wanted.includes(id));
      return { isSuccess: true, data: { rows, nextCursor: null } };
    }
    const limit = Number(payload["limit"]);
    const onlyIds = Array.isArray(payload["fields"]) && payload["fields"].join() === "id";
    // An id-only probe or a limit other than the list's own asks for a range, not for a page.
    const size = onlyIds || limit !== BASE_PAYLOAD.limit ? limit : (pageSize ?? limit);
    const start = Number(payload["cursor"] ?? 0) + Number(payload["offset"] ?? 0);
    const page = state.rows.slice(start, start + size);
    const hasMore = pageSize !== undefined && start + size < state.rows.length;
    return {
      isSuccess: true,
      data: {
        rows: onlyIds ? page.map(({ id }) => ({ id })) : page,
        nextCursor: hasMore ? String(start + size) : null,
        ...(payload["totalCount"] === true && { total: state.rows.length }),
      },
    };
  };
  const answer = async (_type: string, payload: unknown): Promise<QueryResult<unknown>> => {
    if (!isPlainObject(payload)) throw new Error("expected an object payload");
    state.calls.push(payload);
    // Read now, answered later: a held answer carries the rows of the request moment.
    const result = pageFor(payload);
    if (state.held?.which(payload)) await state.held.until;
    return result;
  };
  return { state, answer };
}

export type Signal = Partial<LiveEvent["data"]> & { readonly entity?: string };

export function createLiveFeed() {
  const listeners = new Map<string, Set<(event: LiveEvent) => void>>();
  return {
    subscribe(entity: string, listener: (event: LiveEvent) => void) {
      const known = listeners.get(entity) ?? new Set();
      listeners.set(entity, known.add(listener));
      return () => known.delete(listener);
    },
    emit({ entity = ENTITY, ...signal }: Signal) {
      const createdAt = "2026-01-01T00:00:00.000Z";
      const data = { aggregateType: entity, eventType: "updated", createdAt, ...signal };
      for (const listener of listeners.get(entity) ?? []) listener({ type: entity, data });
    },
  };
}

/** Fake timers for every test of the calling file. */
export function fakeClock(): void {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });
}

export async function advance(ms: number): Promise<void> {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

/** Long enough for one live refetch and the requests it causes. */
export async function settle(): Promise<void> {
  await advance(LIVE_REFETCH_COALESCE_MS);
  for (let round = 0; round < 4; round++) await advance(0);
}

type ListOptions = {
  /** Overrides parts of BASE_PAYLOAD. */
  readonly payload?: Payload;
  readonly infinite?: boolean;
  readonly pageSize?: number;
  /** `patch`: rows by id (entityList). `compare`: a projection. `reload`: signals reload. */
  readonly live?: "patch" | "compare" | "reload";
  readonly referenceLinks?: readonly ReferenceLink[];
  readonly aggregates?: ListAggregates;
  /** Also mounts a second query of the same type, like a panel beside the list. */
  readonly panelPayload?: Payload;
};

/** A mounted list after its first answer. */
export async function openList(initial: readonly Row[], options: ListOptions = {}) {
  const { live = "patch", infinite = false, panelPayload } = options;
  const queryType = live === "compare" ? PROJECTION_QUERY : ENTITY_QUERY;
  const { state: server, answer } = createServer(initial, options.pageSize);
  const feed = createLiveFeed();
  const dispatcher = withOwnWriteMemory(
    createMockDispatcher({
      query: answer,
      write: (_type, payload) => ({ isSuccess: true, data: Object(payload).answer }),
    }),
  );
  const seenCounts: number[] = [];
  const hook = renderHook(
    ({ payload, aggregates }: { payload: Payload; aggregates: ListAggregates }) => {
      const list = useScreenListRows({
        queryType,
        payload,
        infinite,
        aggregates,
        calmLive: live === "compare",
        ...(live === "patch" && { patchEntityName: ENTITY }),
        ...(options.referenceLinks && { referenceLinks: options.referenceLinks }),
      });
      const panel = useQuery<{ rows: readonly Row[] }>(queryType, panelPayload ?? {}, {
        enabled: panelPayload !== undefined,
      });
      seenCounts.push(list.waiting.count);
      return { list, panel };
    },
    {
      initialProps: {
        payload: { ...BASE_PAYLOAD, ...options.payload },
        aggregates: options.aggregates ?? ungrouped,
      },
      wrapper: ({ children }: { readonly children: ReactNode }) => (
        <DispatcherProvider dispatcher={dispatcher}>
          <AppFeaturesProvider features={features}>
            <LiveEventsProvider value={feed.subscribe}>{children}</LiveEventsProvider>
          </AppFeaturesProvider>
        </DispatcherProvider>
      ),
    },
  );
  await advance(0);
  const view = () => hook.result.current.list;
  return {
    server,
    emit: feed.emit,
    view,
    shown: () => view().rows.map(({ name }) => name),
    panelRows: () => hook.result.current.panel.data?.rows,
    /** Every notice count any render had, to prove the notice never flashed up. */
    seenCounts,
    remembered: () => dispatcher.ownWrites?.getSnapshot(),
    /** The server now holds `next`, the signals arrive and their refetch finishes. */
    async change(next: readonly Row[], ...signals: readonly Signal[]) {
      server.rows = next;
      for (const signal of signals) feed.emit(signal);
      await settle();
    },
    async switchTo(payload: Payload, aggregates = ungrouped) {
      hook.rerender({ payload: { ...BASE_PAYLOAD, ...payload }, aggregates });
      await advance(0);
    },
    async loadMore() {
      await act(async () => view().infinite?.onReachEnd());
      await advance(0);
    },
    /** Clicks the notice. Resolves with the click, not with the answers, which may be held. */
    async showNewData() {
      await act(async () => void view().showNewData());
      await advance(0);
    },
    /** What a row action calls once its write is through; `refresh` may be an older render's. */
    async refreshAfterWrite(refresh = view().refreshAfterWrite) {
      await act(() => refresh());
      await advance(0);
    },
    /** Starts the same without waiting for its answers; the returned function waits for them. */
    async beginRefresh() {
      let answered = Promise.resolve();
      await act(async () => {
        answered = view().refreshAfterWrite();
      });
      return () => act(() => answered);
    },
    async retry() {
      await act(() => view().retry());
      await advance(0);
    },
    async write(payload: Payload, type = "f:write:invoice:open") {
      await act(async () => void (await dispatcher.write(type, payload)));
    },
    /** Holds back further answers of the picked requests until the returned function is called. */
    holdAnswers(which = asksLaterPage) {
      const { promise, resolve } = Promise.withResolvers<void>();
      server.held = { which, until: promise };
      return async () => {
        server.held = undefined;
        await act(async () => resolve());
        await advance(0);
      };
    },
  };
}
