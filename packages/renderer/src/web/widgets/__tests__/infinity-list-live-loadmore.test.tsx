import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import type { QueryResult } from "../../../headless/index.ts";
import { isRecord } from "../../../headless/is-record.ts";
import {
  DispatcherProvider,
  type LiveEvent,
  type LiveEventSubscriber,
  LiveEventsProvider,
} from "../../../index.ts";
import { act, createMockDispatcher, render, screen } from "../../__tests__/test-utils.tsx";
import { InfinityList } from "../infinity-list.tsx";

type Row = { readonly id: string; readonly subject: string };
type Page = { readonly rows: readonly Row[]; readonly nextCursor: string | null };

const QUERY = "inbox:query:message:list";
const LIVE_DEBOUNCE_MS = 250;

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

function success(rows: readonly Row[], nextCursor: string | null): QueryResult {
  return { isSuccess: true, data: { rows, nextCursor } };
}

async function flushPromises(): Promise<void> {
  await act(async () => {});
}

const MESSAGE_EVENT: LiveEvent = {
  type: "message",
  data: { aggregateType: "message", eventType: "updated", createdAt: "2026-02-03T04:05:06Z" },
};

/** Renders a live list whose queries stay pending until the test resolves them. */
async function renderLiveList(search?: string) {
  const calls: Array<{ resolve: (res: QueryResult) => void; search: unknown }> = [];
  const dispatcher = createMockDispatcher({
    query: (_type: string, payload: unknown) =>
      new Promise<QueryResult>((resolve) => {
        calls.push({ resolve, search: isRecord(payload) ? payload["search"] : undefined });
      }),
  });
  let emit: ((event: LiveEvent) => void) | undefined;
  const liveEvents: LiveEventSubscriber = (_entity, listener) => {
    emit = listener;
    return () => {};
  };
  const listFor = (term: string | undefined) => (
    <DispatcherProvider dispatcher={dispatcher}>
      <LiveEventsProvider value={liveEvents}>
        <InfinityList<Page, Row>
          query={QUERY}
          {...(term !== undefined && { payload: { search: term } })}
          rows={(data) => data.rows}
          nextCursor={(data) => data.nextCursor}
          rowId={(row) => row.id}
          renderRow={(row) => <span>{row.subject}</span>}
          testId="inbox"
          live={true}
        />
      </LiveEventsProvider>
    </DispatcherProvider>
  );
  const view = render(listFor(search));
  await flushPromises();
  const searches = () => calls.map((call) => call.search);
  const rerender = async (term: string) => {
    view.rerender(listFor(term));
    await flushPromises();
  };
  return { calls, searches, rerender, emit: () => act(() => emit?.(MESSAGE_EVENT)) };
}

async function resolveWith(
  call: { resolve: (res: QueryResult) => void } | undefined,
  id: string,
  subject: string,
  nextCursor: string | null = null,
): Promise<void> {
  call?.resolve(success([{ id, subject }], nextCursor));
  await flushPromises();
}

async function passDebounce(): Promise<void> {
  act(() => {
    jest.advanceTimersByTime(LIVE_DEBOUNCE_MS);
  });
  await flushPromises();
}

describe("InfinityList: live refresh racing a load-more", () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test("a page-1 change whose refresh is superseded by a load-more shows up without another event", async () => {
    const { calls, emit } = await renderLiveList();
    await resolveWith(calls[0], "m1", "Mail (ungelesen)", "c1");
    screen.getByText("Mail (ungelesen)");

    emit();
    await passDebounce();
    expect(calls).toHaveLength(2);

    act(() => {
      for (const callback of activeObservers) callback([{ isIntersecting: true }]);
    });
    await flushPromises();
    expect(calls).toHaveLength(3);

    await resolveWith(calls[1], "m1", "Mail (gelesen)", "c1");
    await resolveWith(calls[2], "m2", "Older mail");
    await passDebounce();
    // The follow-up refresh, if any, is the fourth query.
    await resolveWith(calls[3], "m1", "Mail (gelesen)", "c1");

    screen.getByText("Older mail");
    screen.getByText("Mail (gelesen)");
    expect(screen.queryByText("Mail (ungelesen)")).toBeNull();
  });

  test("a live refresh overtaken by a payload change does not re-query the old payload", async () => {
    const { calls, searches, rerender, emit } = await renderLiveList("old");
    await resolveWith(calls[0], "m1", "Old filter row");

    emit();
    await passDebounce();
    expect(searches()).toEqual(["old", "old"]);

    await rerender("new");
    await resolveWith(calls[1], "m1", "Old filter row");
    await passDebounce();

    expect(searches()).toEqual(["old", "old", "new"]);
    await resolveWith(calls[2], "m2", "New filter row");
    expect(screen.queryByText("Old filter row")).toBeNull();
    screen.getByText("New filter row");
  });

  test("a live event of the new payload that arrives while the old payload's refresh is running is refreshed right away instead of parked behind it", async () => {
    const { calls, searches, rerender, emit } = await renderLiveList("old");
    await resolveWith(calls[0], "m1", "Old filter row");

    emit();
    await passDebounce();
    await rerender("new");
    await resolveWith(calls[2], "m1", "New filter row");
    expect(searches()).toEqual(["old", "old", "new"]);

    emit();
    await passDebounce();
    expect(searches()).toEqual(["old", "old", "new", "new"]);
    await resolveWith(calls[1], "m1", "Old filter row");

    expect(screen.queryByText("Old filter row")).toBeNull();
    await resolveWith(calls[3], "m1", "New filter row (live)");
    screen.getByText("New filter row (live)");
  });
});
