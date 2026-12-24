// InfinityList with `live`: what a live event refreshes, and which answer wins a race.
import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import { sleep } from "@cosmicdrift/kumiko-testing/helpers";
import type { Dispatcher, QueryResult } from "../../../headless/index.ts";
import { isRecord } from "../../../headless/is-record.ts";
import { LIVE_REFETCH_COALESCE_MS } from "../../../hooks/live-refetch-scheduler.ts";
import { LIVE_RESYNC_EVENT_TYPE, type LiveEvent } from "../../../index.ts";
import { act, createMockDispatcher, screen, waitFor } from "../../__tests__/test-utils.tsx";
import { createEventSourceLiveEvents } from "../../sse/live-events.ts";
import {
  failure,
  inbox,
  type ListProps,
  makeFakeLiveEvents,
  page,
  pending,
  renderWithDispatcher,
  row,
  serve,
  shows,
  stubIntersectionsBeforeEach,
  stubsRestoredAfterEach,
} from "./_widget-stage.tsx";

const sentinel = stubIntersectionsBeforeEach();
const stubProperty = stubsRestoredAfterEach();

// InfinityList once used dispatcher.query without subscribing to live events,
// so an inbox stayed stale until the user reloaded.
describe("InfinityList live refresh", () => {
  // Live refresh is debounced by 250ms; CI needs headroom beyond default 1s.
  const liveWait = { timeout: 3000 } as const;
  const showsLive = (subject: string) => waitFor(() => screen.getByText(subject), liveWait);

  function event(id: string, aggregateType = "message"): LiveEvent["data"] {
    return { id, aggregateType, version: 1, eventType: "updated", createdAt: "" };
  }

  function renderLive(dispatcher: Dispatcher, props: ListProps = {}) {
    const fake = makeFakeLiveEvents();
    renderWithDispatcher(inbox({ live: true, ...props }), dispatcher, fake.subscriber);
    return fake;
  }

  test("an event merges only the first page, pages already loaded stay", async () => {
    const { dispatcher, payloads } = serve(
      page([row("m1", "Alt-1")], "c1"),
      page([row("m2", "Alt-2")]),
      // Live refresh of the first page: m1 stays, a new row lands on top.
      page([row("m3", "Neu"), row("m1", "Alt-1")], "c1"),
    );
    const fake = renderLive(dispatcher, { pageSize: 1 });
    await shows("Alt-1");
    await sentinel.fireOnceObserved();
    await shows("Alt-2");
    expect(payloads.length).toBe(2);

    act(() => fake.inject("message.created", event("m3")));

    await showsLive("Neu");
    screen.getByText("Alt-2");
    expect(screen.getAllByText("Alt-1").length).toBe(1);
    // The live refresh only requests the first page: no cursor in the payload.
    expect(payloads[2]).toEqual({ limit: 1 });
  });

  // staleRows once kept exactly the rows MISSING from the fresh page-1 response,
  // so a row deleted elsewhere never left the list.
  test("a row deleted from page 1 disappears after the refresh", async () => {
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
  test("a row from page 2 remains after a page-1 refresh", async () => {
    const { dispatcher, payloads } = serve(
      page([row("m1", "Erste")], "c1"),
      page([row("m2", "Zweite")]),
      // m1 was deleted elsewhere and m3 arrives; m2 is outside this fetch.
      page([row("m3", "Neu")]),
    );
    const fake = renderLive(dispatcher, { pageSize: 1 });
    await shows("Erste");
    await sentinel.fireOnceObserved();
    await shows("Zweite");
    expect(payloads.length).toBe(2);

    act(() => fake.inject("message.created", event("m3")));

    await showsLive("Neu");
    expect(screen.queryByText("Erste")).toBeNull();
    screen.getByText("Zweite");
  });

  test("a burst of rapid events triggers exactly one refresh query", async () => {
    const { dispatcher, payloads } = serve(page([row("m1", "Alt")]), page([row("m1", "Neu")]));
    const fake = renderLive(dispatcher);
    await shows("Alt");

    act(() => fake.inject("message.updated", ...[..."abcde"].map((id) => event(id))));

    await showsLive("Neu");
    expect(payloads.length).toBe(2);
  });

  test("an event during an ongoing refresh causes exactly one trailing pass", async () => {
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
    ["live=false ignores every event", false, "message.created", "message"],
    ["events of another entity are ignored", true, "note.created", "note"],
  ])("%s, no refetch", async (_name, live, type, aggregateType) => {
    const { dispatcher, payloads } = serve(page([row("m1", "Hallo")]));
    const fake = renderLive(dispatcher, { live });
    await shows("Hallo");

    fake.inject(type, event("x1", aggregateType));

    // An unwanted refetch only starts after the coalescing window.
    await sleep(LIVE_REFETCH_COALESCE_MS + 50);
    expect(payloads.length).toBe(1);
  });

  // The normal case for a screen that mounts while writes are already streaming in.
  test("an event during the initial load still lets the mount request complete", async () => {
    const { dispatcher, resolvers } = pending();
    const fake = renderLive(dispatcher);
    await waitFor(() => expect(resolvers.length).toBe(1));

    act(() => fake.inject("message.created", event("m2")));
    await waitFor(() => expect(resolvers.length).toBe(2));

    act(() => resolvers[0]?.(page([row("m1", "Hallo")])));
    act(() => resolvers[1]?.(page([row("m1", "Hallo")])));

    expect(await screen.findAllByText("Hallo")).toHaveLength(1);
  });
});

describe("InfinityList live races", () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  const flushPromises = () => act(async () => {});

  async function passDebounce(): Promise<void> {
    act(() => {
      jest.advanceTimersByTime(LIVE_REFETCH_COALESCE_MS);
    });
    await flushPromises();
  }

  /** Renders a live list whose queries stay pending until `answer` settles the nth one. */
  async function renderPendingLive(search?: string) {
    const { dispatcher, payloads, resolvers } = pending();
    const fake = makeFakeLiveEvents();
    const list = (term?: string) =>
      inbox({ live: true, ...(term !== undefined && { payload: { search: term } }) });
    const view = renderWithDispatcher(list(search), dispatcher, fake.subscriber);
    await flushPromises();
    return {
      queries: resolvers,
      searches: () => payloads.map((sent) => (isRecord(sent) ? sent["search"] : undefined)),
      searchFor: async (term: string) => {
        view.rerender(list(term));
        await flushPromises();
      },
      answer: async (nth: number, result: QueryResult) => {
        resolvers[nth]?.(result);
        await flushPromises();
      },
      emit: async (eventType = "updated") => {
        const createdAt = "2026-02-03T04:05:06Z";
        act(() => fake.inject("message", { aggregateType: "message", eventType, createdAt }));
        await passDebounce();
      },
    };
  }

  test("a page-1 change overtaken by a load-more shows up without another event", async () => {
    const { queries, answer, emit } = await renderPendingLive();
    await answer(0, page([row("m1", "Mail (ungelesen)")], "c1"));
    screen.getByText("Mail (ungelesen)");

    await emit();
    expect(queries).toHaveLength(2);

    act(() => sentinel.fire());
    await flushPromises();
    expect(queries).toHaveLength(3);

    await answer(1, page([row("m1", "Mail (gelesen)")], "c1"));
    await answer(2, page([row("m2", "Older mail")]));
    await passDebounce();
    // The follow-up refresh, if any, is the fourth query.
    await answer(3, page([row("m1", "Mail (gelesen)")], "c1"));

    screen.getByText("Older mail");
    screen.getByText("Mail (gelesen)");
    expect(screen.queryByText("Mail (ungelesen)")).toBeNull();
  });

  test("a refresh overtaken by a payload change does not re-query the old payload", async () => {
    const { searches, searchFor, answer, emit } = await renderPendingLive("old");
    await answer(0, page([row("m1", "Old filter row")]));

    await emit();
    expect(searches()).toEqual(["old", "old"]);

    await searchFor("new");
    await answer(1, page([row("m1", "Old filter row")]));
    await passDebounce();

    expect(searches()).toEqual(["old", "old", "new"]);
    await answer(2, page([row("m2", "New filter row")]));
    expect(screen.queryByText("Old filter row")).toBeNull();
    screen.getByText("New filter row");
  });

  test("an event of the new payload is not parked behind the old payload's refresh", async () => {
    const { searches, searchFor, answer, emit } = await renderPendingLive("old");
    await answer(0, page([row("m1", "Old filter row")]));

    await emit();
    await searchFor("new");
    await answer(2, page([row("m1", "New filter row")]));
    expect(searches()).toEqual(["old", "old", "new"]);

    await emit();
    expect(searches()).toEqual(["old", "old", "new", "new"]);
    await answer(1, page([row("m1", "Old filter row")]));

    expect(screen.queryByText("Old filter row")).toBeNull();
    await answer(3, page([row("m1", "New filter row (live)")]));
    screen.getByText("New filter row (live)");
  });

  // The resync of the first open can arrive while the initial load is still
  // running; that load was issued before the change, so its answer is stale.
  test("a resync that lands during the initial load wins over the older load", async () => {
    const { queries, answer, emit } = await renderPendingLive();
    expect(queries).toHaveLength(1);
    await emit(LIVE_RESYNC_EVENT_TYPE);
    expect(queries).toHaveLength(2);

    await answer(1, page([row("m1", "Frisch")]));
    screen.getByText("Frisch");

    await answer(0, page([row("m1", "Veraltet")]));
    screen.getByText("Frisch");
    expect(screen.queryByText("Veraltet")).toBeNull();
  });

  test("a failed resync during the initial load changes nothing, the load lands", async () => {
    const { queries, answer, emit } = await renderPendingLive();
    await emit(LIVE_RESYNC_EVENT_TYPE);
    expect(queries).toHaveLength(2);

    await answer(1, failure);
    await answer(0, page([row("m1", "Erste Seite")]));
    screen.getByText("Erste Seite");
  });

  // Only what createEventSourceLiveEvents uses; open() is driven by the test.
  class ManualEventSource {
    static latest: ManualEventSource | undefined;
    static readonly CLOSED = 2;
    readyState = 0;
    private readonly listeners = new Map<string, Array<(event: unknown) => void>>();

    constructor(readonly url: string) {
      ManualEventSource.latest = this;
    }

    addEventListener(type: string, listener: (event: unknown) => void): void {
      this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
    }

    close(): void {
      this.readyState = ManualEventSource.CLOSED;
    }

    open(): void {
      this.readyState = 1;
      for (const listener of this.listeners.get("open") ?? []) listener({});
    }
  }

  // Page 1 is queried in parallel with the SSE connection setup. A change between
  // that query and the stream going live emits no frame, so only the resync the
  // first open sends can bring the list up to date.
  test("a change between the page-1 query and the first stream open shows up", async () => {
    stubProperty(globalThis, "EventSource", { writable: true, value: ManualEventSource });
    const { dispatcher, payloads } = serve(
      page([row("m1", "Mail (ungelesen)")]),
      page([row("m1", "Mail (gelesen)")]),
    );
    renderWithDispatcher(inbox({ live: true }), dispatcher, createEventSourceLiveEvents());
    await flushPromises();
    screen.getByText("Mail (ungelesen)");
    expect(payloads).toHaveLength(1);

    expect(ManualEventSource.latest).toBeDefined();
    act(() => ManualEventSource.latest?.open());
    await passDebounce();

    expect(payloads).toHaveLength(2);
    screen.getByText("Mail (gelesen)");
    expect(screen.queryByText("Mail (ungelesen)")).toBeNull();
  });
});
