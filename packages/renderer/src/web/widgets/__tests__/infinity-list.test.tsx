import { describe, expect, test } from "bun:test";
import { sleep } from "@cosmicdrift/kumiko-testing/helpers";
import type { ComponentProps, ReactNode } from "react";
import type { Dispatcher, QueryResult } from "../../../headless/index.ts";
import { isRecord } from "../../../headless/is-record.ts";
import { LIVE_REFETCH_COALESCE_MS } from "../../../hooks/live-refetch-scheduler.ts";
import {
  DispatcherProvider,
  type LiveEvent,
  type LiveEventSubscriber,
  LiveEventsProvider,
} from "../../../index.ts";
import {
  act,
  createMockDispatcher,
  fireEvent,
  render,
  screen,
  waitFor,
} from "../../__tests__/test-utils.tsx";
import { InfinityList, type InfinityListSelection } from "../infinity-list.tsx";

// Fake LiveEventSubscriber for live-mode tests — collects subscribers,
// `inject(type, data)` fires the ones matching `data.aggregateType`.
// Same shape as production; mirrors use-query-live.test.tsx's helper.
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

// jsdom has no IntersectionObserver — stub tracks the live observers so tests
// can fire the "sentinel became visible" event manually instead of
// simulating real scrolling. disconnect() removes the entry, so observers of
// unmounted components or superseded effects never linger across tests.
type IntersectCallback = (entries: readonly { isIntersecting: boolean }[]) => void;
const activeObservers = new Set<IntersectCallback>();
globalThis.IntersectionObserver = class {
  private readonly cb: IntersectCallback;
  constructor(cb: IntersectCallback) {
    this.cb = cb;
    activeObservers.add(cb);
  }
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {
    activeObservers.delete(this.cb);
  }
} as unknown as typeof IntersectionObserver;

// Waiting for the row alone races the observer-registering effect: wait until
// exactly the current component's observer is registered, then fire it.
async function fireIntersect(): Promise<void> {
  await waitFor(() => expect(activeObservers.size).toBe(1));
  for (const cb of activeObservers) cb([{ isIntersecting: true }]);
}

type Row = { readonly id: string; readonly subject: string };
type Page = { readonly rows: readonly Row[]; readonly nextCursor: string | null };
type ListProps = Partial<ComponentProps<typeof InfinityList<Page, Row>>>;

function inbox(props: ListProps = {}) {
  return (
    <InfinityList<Page, Row>
      query="inbox:query:message:list"
      rows={(data) => data.rows}
      nextCursor={(data) => data.nextCursor}
      rowId={(row) => row.id}
      renderRow={(row) => <span>{row.subject}</span>}
      testId="inbox"
      {...props}
    />
  );
}

function renderList(ui: ReactNode, dispatcher: Dispatcher, live?: LiveEventSubscriber) {
  const wrap = (node: ReactNode) => (
    <DispatcherProvider dispatcher={dispatcher}>
      {live ? <LiveEventsProvider value={live}>{node}</LiveEventsProvider> : node}
    </DispatcherProvider>
  );
  const view = render(wrap(ui));
  return { rerender: (next: ReactNode) => view.rerender(wrap(next)) };
}

const row = (id: string, subject: string): Row => ({ id, subject });

function page(rows: readonly Row[], nextCursor: string | null = null): QueryResult {
  return { isSuccess: true, data: { rows, nextCursor } };
}

// The nth query gets the nth result; the last one repeats.
function serve(...results: [QueryResult, ...QueryResult[]]) {
  const payloads: Array<Readonly<Record<string, unknown>>> = [];
  const dispatcher = createMockDispatcher({
    query: async (_type: string, payload: unknown) => {
      if (!isRecord(payload)) throw new Error("expected a record payload");
      payloads.push(payload);
      return results[Math.min(payloads.length, results.length) - 1] ?? results[0];
    },
  });
  return { dispatcher, payloads };
}

// Every query stays pending until the test resolves it.
function pending() {
  const resolvers: Array<(res: QueryResult) => void> = [];
  const dispatcher = createMockDispatcher({
    query: () =>
      new Promise<QueryResult>((resolve) => {
        resolvers.push(resolve);
      }),
  });
  return { dispatcher, resolvers };
}

const shows = (subject: string) => waitFor(() => screen.getByText(subject));

describe("InfinityList", () => {
  test("endContent follows the rows inside the scroll area and stays out of the empty state", async () => {
    const { dispatcher } = serve(page([row("m1", "Hallo")]), page([]));
    const view = (query: string) =>
      inbox({ query, emptyState: <p>Leer</p>, endContent: <p>Nicht gefunden?</p> });
    const { rerender } = renderList(view("inbox:query:message:list"), dispatcher);
    await shows("Hallo");
    const hint = screen.getByText("Nicht gefunden?");
    expect(screen.getByTestId("inbox").lastElementChild).toBe(hint);
    rerender(view("inbox:query:message:search"));
    await shows("Leer");
    expect(screen.queryByText("Nicht gefunden?")).toBeNull();
  });

  test("rendert die erste Seite", async () => {
    renderList(inbox(), serve(page([row("m1", "Hallo")])).dispatcher);
    await shows("Hallo");
  });

  test("loads the next page as soon as the sentinel becomes visible", async () => {
    const { dispatcher, payloads } = serve(
      page([row("m1", "Erste")], "c1"),
      page([row("m2", "Zweite")]),
    );
    renderList(inbox(), dispatcher);
    await shows("Erste");
    await fireIntersect();
    await shows("Zweite");
    screen.getByText("Erste");
    expect(payloads.length).toBe(2);
  });

  test("deduplicates by rowId when appending — a row that reappears on page 2 is not rendered twice", async () => {
    // Page 2 re-serves m2, as an offset cursor does after a live merge shifted the offset.
    const { dispatcher } = serve(
      page([row("m1", "Erste"), row("m2", "Zweite")], "c1"),
      page([row("m2", "Zweite"), row("m3", "Dritte")]),
    );
    renderList(inbox(), dispatcher);
    await shows("Zweite");
    await fireIntersect();
    await shows("Dritte");
    expect(screen.getAllByText("Zweite")).toHaveLength(1);
  });

  test("Error → ErrorState, Retry reloads", async () => {
    const error = {
      code: "internal",
      httpStatus: 500,
      message: "kaputt",
      i18nKey: "errors.internal",
    };
    const { dispatcher, payloads } = serve({ isSuccess: false, error }, page([row("m1", "Hallo")]));
    renderList(inbox(), dispatcher);
    await waitFor(() => screen.getByRole("button"));
    fireEvent.click(screen.getByRole("button"));
    await shows("Hallo");
    expect(payloads.length).toBe(2);
  });

  test("leeres Result rendert Empty-State", async () => {
    renderList(inbox({ emptyState: <span>Keine Nachrichten</span> }), serve(page([])).dispatcher);
    await shows("Keine Nachrichten");
  });

  // Without request sequencing, a slow first response (keystroke 1 in a search field)
  // lands after a faster second one and the rows no longer match the payload.
  test("discards an outdated response when an earlier request resolves later", async () => {
    const { dispatcher, resolvers } = pending();
    const { rerender } = renderList(inbox({ payload: { search: "Bo" } }), dispatcher);
    await waitFor(() => expect(resolvers.length).toBe(1));
    rerender(inbox({ payload: { search: "Bob" } }));
    await waitFor(() => expect(resolvers.length).toBe(2));

    resolvers[1]?.(page([row("m2", "Bob-Treffer")]));
    await shows("Bob-Treffer");

    resolvers[0]?.(page([row("m1", "Bo-Treffer")]));
    await waitFor(() => {
      expect(screen.queryByText("Bo-Treffer")).toBeNull();
      screen.getByText("Bob-Treffer");
    });
  });

  // InfinityList once used dispatcher.query without subscribing to live events,
  // so an inbox stayed stale until the user reloaded.
  describe("Live-Mode", () => {
    // Live refresh is debounced by 250ms; CI needs headroom beyond default 1s.
    const liveWait = { timeout: 3000 } as const;
    const showsLive = (subject: string) => waitFor(() => screen.getByText(subject), liveWait);

    function event(id: string, aggregateType = "message"): LiveEvent["data"] {
      return { id, aggregateType, version: 1, eventType: "updated", createdAt: "" };
    }

    function renderLive(dispatcher: Dispatcher, props: ListProps = {}) {
      const fake = makeFakeLiveEvents();
      renderList(inbox({ live: true, ...props }), dispatcher, fake.subscriber);
      return fake;
    }

    test("SSE event merges only the first page, already loaded subsequent pages remain intact", async () => {
      const { dispatcher, payloads } = serve(
        page([row("m1", "Alt-1")], "c1"),
        page([row("m2", "Alt-2")]),
        // Live refresh of the first page: m1 stays, a new row lands on top.
        page([row("m3", "Neu"), row("m1", "Alt-1")], "c1"),
      );
      const fake = renderLive(dispatcher, { pageSize: 1 });
      await shows("Alt-1");
      await fireIntersect();
      await shows("Alt-2");
      expect(payloads.length).toBe(2);

      act(() => fake.inject("message.created", event("m3")));

      await showsLive("Neu");
      screen.getByText("Alt-1");
      screen.getByText("Alt-2");
      expect(screen.getAllByText("Alt-1").length).toBe(1);
      // The live refresh only requests the first page — no cursor in the payload.
      expect(payloads[2]).toEqual({ limit: 1 });
    });

    // staleRows once kept exactly the rows MISSING from the fresh page-1 response,
    // so a row deleted elsewhere never left the list.
    test("Row deleted from page 1 → disappears after refresh", async () => {
      const { dispatcher } = serve(
        page([row("m1", "Erste"), row("m2", "Zweite")]),
        page([row("m2", "Zweite")]),
      );
      const fake = renderLive(dispatcher);
      await shows("Erste");
      screen.getByText("Zweite");

      act(() => fake.inject("message.deleted", event("m1")));

      await waitFor(() => expect(screen.queryByText("Erste")).toBeNull(), liveWait);
      screen.getByText("Zweite");
    });

    // "Not in the fresh ids" alone must not drop a row that lives on page 2.
    test("Row from page 2 remains after a page-1 refresh", async () => {
      const { dispatcher, payloads } = serve(
        page([row("m1", "Erste")], "c1"),
        page([row("m2", "Zweite")]),
        // m1 was deleted elsewhere and m3 arrives; m2 is outside this fetch.
        page([row("m3", "Neu")]),
      );
      const fake = renderLive(dispatcher, { pageSize: 1 });
      await shows("Erste");
      await fireIntersect();
      await shows("Zweite");
      expect(payloads.length).toBe(2);

      act(() => fake.inject("message.created", event("m3")));

      await showsLive("Neu");
      expect(screen.queryByText("Erste")).toBeNull();
      screen.getByText("Zweite");
    });

    test("a burst of rapid SSE events triggers exactly one refresh query", async () => {
      const { dispatcher, payloads } = serve(page([row("m1", "Alt")]), page([row("m1", "Neu")]));
      const fake = renderLive(dispatcher);
      await shows("Alt");

      act(() => {
        for (const id of ["a", "b", "c", "d", "e"]) fake.inject("message.updated", event(id));
      });

      await showsLive("Neu");
      expect(payloads.length).toBe(2);
    });

    test("Event during an ongoing refresh: exactly one trailing pass afterward", async () => {
      let calls = 0;
      let releaseRefresh: () => void = () => {};
      const dispatcher = createMockDispatcher({
        query: () => {
          calls += 1;
          const result = page([row("m1", `v${calls}`)]);
          if (calls !== 2) return Promise.resolve(result);
          return new Promise<QueryResult>((resolve) => {
            releaseRefresh = () => resolve(result);
          });
        },
      });
      const fake = renderLive(dispatcher);
      await shows("v1");

      act(() => fake.inject("message.updated", event("a")));
      await waitFor(() => expect(calls).toBe(2), liveWait);

      act(() => fake.inject("message.updated", event("b")));
      act(() => releaseRefresh());

      await showsLive("v3");
      expect(calls).toBe(3);
    });

    test.each<[string, boolean, string, string]>([
      ["live=false: SSE event is ignored, no refetch", false, "message.created", "message"],
      ["only events for the query entity trigger the refresh", true, "note.created", "note"],
    ])("%s", async (_name, live, type, aggregateType) => {
      const { dispatcher, payloads } = serve(page([row("m1", "Hallo")]));
      const fake = renderLive(dispatcher, { live });
      await shows("Hallo");

      fake.inject(type, event("x1", aggregateType));

      // An unwanted refetch only starts after the coalescing window.
      await sleep(LIVE_REFETCH_COALESCE_MS + 50);
      expect(payloads.length).toBe(1);
    });

    // The normal case for a screen that mounts while writes are already streaming in.
    test("SSE event during the initial loading phase still lets the mount request complete", async () => {
      const { dispatcher, resolvers } = pending();
      const fake = renderLive(dispatcher);
      await waitFor(() => expect(resolvers.length).toBe(1));

      act(() => fake.inject("message.created", event("m2")));
      await waitFor(() => expect(resolvers.length).toBe(2));

      act(() => resolvers[0]?.(page([row("m1", "Hallo")])));
      act(() => resolvers[1]?.(page([row("m1", "Hallo")])));

      await shows("Hallo");
    });
  });
});

describe("InfinityList selection position", () => {
  const threeRows = serve(
    page([row("m1", "Eins"), row("m2", "Zwei"), row("m3", "Drei")]),
  ).dispatcher;

  function renderSelection(selectedId: string | null) {
    const seen: InfinityListSelection[] = [];
    const view = (id: string | null) =>
      inbox({
        testId: undefined,
        selectedId: id,
        onSelectionChange: (selection) => seen.push(selection),
      });
    const { rerender } = renderList(view(selectedId), threeRows);
    return { seen, select: (id: string) => rerender(view(id)) };
  }

  test("reports index, total and both neighbours for a middle row", async () => {
    const { seen } = renderSelection("m2");
    await waitFor(() => expect(seen.length).toBeGreaterThan(0));
    expect(seen.at(-1)).toEqual({
      index: 1,
      total: 3,
      prevId: "m1",
      nextId: "m3",
      hasMore: false,
    });
  });

  test("has no previous neighbour on the first row and follows a changed selection", async () => {
    const { seen, select } = renderSelection("m1");
    await waitFor(() => expect(seen.at(-1)?.index).toBe(0));
    expect(seen.at(-1)?.prevId).toBeNull();
    select("m3");
    await waitFor(() => expect(seen.at(-1)?.index).toBe(2));
    expect(seen.at(-1)?.nextId).toBeNull();
  });

  test("stays silent without a selection or for a row that is not loaded", async () => {
    const { seen, select } = renderSelection(null);
    await waitFor(() => screen.getByText("Drei"));
    select("missing");
    expect(seen).toEqual([]);
  });
});
