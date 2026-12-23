import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import { queryContract } from "@cosmicdrift/kumiko-types/handler-contract";
import { act, render, renderHook, waitFor } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import {
  PageVisibilityProvider,
  type PageVisibilityState,
} from "../../context/page-visibility-context.tsx";
import { createStore, type Dispatcher, type QueryResult } from "../../headless/index.ts";
import { createMockDispatcher, type MockQueryHandler } from "../../testing.ts";
import { useQuery } from "../use-query.ts";

function wrapperFor(dispatcher: Dispatcher) {
  return ({ children }: { readonly children: ReactNode }) => (
    <DispatcherProvider dispatcher={dispatcher}>{children}</DispatcherProvider>
  );
}

function countingDispatcher(): { dispatcher: Dispatcher; calls: () => number } {
  let calls = 0;
  const query: MockQueryHandler = async () => {
    calls += 1;
    return { isSuccess: true, data: { n: calls } };
  };
  return { dispatcher: createMockDispatcher({ query }), calls: () => calls };
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

async function flush(): Promise<void> {
  await act(async () => {});
}

const QUERY_TYPE = "f:query:x:list" as const;
const EVERY_SECOND = { refetchIntervalMs: 1000 };
const aborted: QueryResult = {
  isSuccess: false,
  error: { code: "aborted", httpStatus: 499, message: "aborted", i18nKey: "x" },
};

/** Polls `QUERY_TYPE` every second unless `options` say otherwise. */
function renderPolling<T = { n: number }>(
  dispatcher: Dispatcher,
  options: Parameters<typeof useQuery>[2] = {},
) {
  return renderHook(() => useQuery<T>(QUERY_TYPE, {}, { ...EVERY_SECOND, ...options }), {
    wrapper: wrapperFor(dispatcher),
  });
}

/** Polls with the payload `{ id }`; `rerender({ id })` changes it. */
function renderPollingById(dispatcher: Dispatcher) {
  return renderHook(
    ({ id }: { readonly id: number }) => useQuery(QUERY_TYPE, { id }, EVERY_SECOND),
    { wrapper: wrapperFor(dispatcher), initialProps: { id: 1 } },
  );
}

describe("useQuery refetchIntervalMs", () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  test("re-runs the query on every interval tick", async () => {
    const { dispatcher, calls } = countingDispatcher();
    const { result } = renderPolling(dispatcher);
    await advance(0);
    expect(calls()).toBe(1);

    await advance(1000);
    expect(calls()).toBe(2);
    await advance(1000);
    expect(calls()).toBe(3);
    expect(result.current.data).toEqual({ n: 3 });
  });

  test("unmount stops the ticks", async () => {
    const { dispatcher, calls } = countingDispatcher();
    const { unmount } = renderPolling(dispatcher);
    await advance(1000);
    const before = calls();
    unmount();
    await advance(5000);
    expect(calls()).toBe(before);
  });

  test("enabled: false never ticks", async () => {
    const { dispatcher, calls } = countingDispatcher();
    renderPolling(dispatcher, { enabled: false });
    await advance(5000);
    expect(calls()).toBe(0);
  });

  test("a tick while a fetch is in flight is skipped instead of aborting it", async () => {
    let calls = 0;
    let release: (() => void) | undefined;
    const query: MockQueryHandler = async (_type, _payload, opts) => {
      calls += 1;
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return opts?.signal?.aborted ? aborted : { isSuccess: true, data: { done: true } };
    };
    const { result } = renderPolling<{ done: boolean }>(createMockDispatcher({ query }));
    await advance(0);
    expect(calls).toBe(1);

    await advance(3000);
    expect(calls).toBe(1);

    await act(async () => {
      release?.();
    });
    expect(result.current.data).toEqual({ done: true });

    await advance(1000);
    expect(calls).toBe(2);
  });

  describe("option changes while mounted", () => {
    test("a payload change refetches and the interval keeps ticking with it, on one timer", async () => {
      const payloads: unknown[] = [];
      const query: MockQueryHandler = async (_type, payload) => {
        payloads.push(payload);
        return { isSuccess: true, data: { n: payloads.length } };
      };
      const { rerender } = renderPollingById(createMockDispatcher({ query }));
      await advance(0);
      expect(payloads).toEqual([{ id: 1 }]);

      rerender({ id: 2 });
      await advance(0);
      expect(payloads).toEqual([{ id: 1 }, { id: 2 }]);

      // One tick per interval: a leftover timer from the old payload would add a second call.
      await advance(1000);
      expect(payloads).toEqual([{ id: 1 }, { id: 2 }, { id: 2 }]);
      await advance(1000);
      expect(payloads).toEqual([{ id: 1 }, { id: 2 }, { id: 2 }, { id: 2 }]);
    });

    test("enabled true to false stops the ticks", async () => {
      const { dispatcher, calls } = countingDispatcher();
      const { rerender } = renderHook(
        ({ enabled }: { readonly enabled: boolean }) =>
          useQuery(QUERY_TYPE, {}, { enabled, refetchIntervalMs: 1000 }),
        { wrapper: wrapperFor(dispatcher), initialProps: { enabled: true } },
      );
      await advance(0);
      await advance(1000);
      const before = calls();
      expect(before).toBe(2);

      rerender({ enabled: false });
      await advance(5000);
      expect(calls()).toBe(before);
    });

    test("an interval change replaces the old frequency", async () => {
      const { dispatcher, calls } = countingDispatcher();
      const { rerender } = renderHook(
        ({ ms }: { readonly ms: number }) => useQuery(QUERY_TYPE, {}, { refetchIntervalMs: ms }),
        { wrapper: wrapperFor(dispatcher), initialProps: { ms: 1000 } },
      );
      await advance(0);
      expect(calls()).toBe(1);

      rerender({ ms: 250 });
      await advance(0);
      const afterRerender = calls();

      // Stepped, so each tick's fetch settles before the next tick fires.
      for (let tick = 0; tick < 4; tick += 1) await advance(250);
      expect(calls() - afterRerender).toBe(4);

      await advance(250);
      expect(calls() - afterRerender).toBe(5);
    });

    test("a fetch aborted by a payload change does not leave polling blocked", async () => {
      const payloads: unknown[] = [];
      const query: MockQueryHandler = async (_type, payload, opts) => {
        payloads.push(payload);
        if ((payload as { id: number }).id === 1) {
          // Hangs until the hook aborts it, like a slow request that gets superseded.
          await new Promise<void>((resolve) => {
            opts?.signal?.addEventListener("abort", () => resolve());
          });
          return aborted;
        }
        return { isSuccess: true, data: { done: true } };
      };
      const { rerender } = renderPollingById(createMockDispatcher({ query }));
      await advance(0);
      expect(payloads).toEqual([{ id: 1 }]);

      rerender({ id: 2 });
      await advance(0);
      expect(payloads).toEqual([{ id: 1 }, { id: 2 }]);

      await advance(1000);
      expect(payloads).toEqual([{ id: 1 }, { id: 2 }, { id: 2 }]);
    });
  });

  test("background ticks do not flip loading to true", async () => {
    const { dispatcher, calls } = countingDispatcher();
    const seenLoading: boolean[] = [];
    const { result } = renderHook(
      () => {
        const r = useQuery<{ n: number }>(QUERY_TYPE, {}, EVERY_SECOND);
        seenLoading.push(r.loading);
        return r;
      },
      { wrapper: wrapperFor(dispatcher) },
    );
    await advance(0);
    expect(result.current.loading).toBe(false);
    seenLoading.length = 0;

    await advance(1000);
    await advance(1000);
    expect(calls()).toBe(3);
    expect(result.current.data).toEqual({ n: 3 });
    expect(seenLoading.every((l) => l === false)).toBe(true);
  });

  describe("page visibility", () => {
    async function renderWithVisibility(options: Parameters<typeof useQuery>[2]) {
      const { dispatcher, calls } = countingDispatcher();
      const visibility = createStore<PageVisibilityState>("visible");
      const wrapper = ({ children }: { readonly children: ReactNode }) => (
        <DispatcherProvider dispatcher={dispatcher}>
          <PageVisibilityProvider value={visibility}>{children}</PageVisibilityProvider>
        </DispatcherProvider>
      );
      renderHook(() => useQuery(QUERY_TYPE, {}, options), { wrapper });
      await advance(0);
      const show = (state: PageVisibilityState) => act(async () => visibility.setState(state));
      return { calls, show };
    }

    test("ticks are skipped while the page is hidden", async () => {
      const { calls, show } = await renderWithVisibility(EVERY_SECOND);
      expect(calls()).toBe(1);

      await show("hidden");
      await advance(3000);
      expect(calls()).toBe(1);
    });

    test("returning to the page fetches once, then polling continues", async () => {
      const { calls, show } = await renderWithVisibility(EVERY_SECOND);
      await show("hidden");
      await advance(3000);

      await show("visible");
      expect(calls()).toBe(2);
      await advance(1000);
      expect(calls()).toBe(3);
    });

    test("a hook without refetchIntervalMs does not fetch when the page becomes visible", async () => {
      const { calls, show } = await renderWithVisibility({});
      await show("hidden");
      await show("visible");
      expect(calls()).toBe(1);
    });
  });
});

function deferredDispatcher() {
  const pending: { payload: unknown; settle: (result: QueryResult) => void }[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  let started = 0;
  const query: MockQueryHandler = (_type, payload) => {
    started += 1;
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    return new Promise<QueryResult>((resolve) => {
      pending.push({
        payload,
        settle: (result) => {
          inFlight -= 1;
          resolve(result);
        },
      });
    });
  };
  return {
    dispatcher: createMockDispatcher({ query }),
    pending,
    inFlight: () => inFlight,
    maxInFlight: () => maxInFlight,
    started: () => started,
  };
}

type Deferred = ReturnType<typeof deferredDispatcher>;

async function mount(fake: Deferred, ui: ReactElement) {
  const view = render(ui, { wrapper: wrapperFor(fake.dispatcher) });
  await flush();
  return {
    ...view,
    update: async (next: ReactElement) => {
      view.rerender(next);
      await flush();
    },
  };
}

function Probe({ id, concurrency }: { readonly id: number; readonly concurrency: number }) {
  const { data, loading } = useQuery<{ id: number }>(QUERY_TYPE, { id }, { concurrency });
  return <span data-testid={`probe-${id}`}>{loading ? "loading" : String(data?.id)}</span>;
}

function Waiting({ onRefetch }: { readonly onRefetch: (refetch: () => Promise<void>) => void }) {
  const { refetch } = useQuery<{ id: number }>(QUERY_TYPE, { id: 1 }, { concurrency: 1 });
  onRefetch(refetch);
  return null;
}

function Free({ id }: { readonly id: number }) {
  useQuery(QUERY_TYPE, { id });
  return null;
}

const probes = (ids: readonly number[], concurrency: number) => (
  <>
    {ids.map((id) => (
      <Probe key={id} id={id} concurrency={concurrency} />
    ))}
  </>
);

async function settleNext(fake: Deferred, result?: QueryResult): Promise<void> {
  const call = fake.pending.shift();
  if (call === undefined) throw new Error("no pending query to settle");
  await act(async () => {
    call.settle(result ?? { isSuccess: true, data: call.payload });
  });
}

describe("useQuery concurrency", () => {
  const ids = Array.from({ length: 35 }, (_, i) => i);

  test("35 hooks with concurrency 4 never run more than 4 queries at once", async () => {
    const fake = deferredDispatcher();
    const view = await mount(fake, probes(ids, 4));
    expect(fake.inFlight()).toBe(4);

    while (fake.pending.length > 0) {
      await settleNext(fake);
      expect(fake.inFlight()).toBeLessThanOrEqual(4);
    }
    expect(fake.started()).toBe(35);
    expect(fake.maxInFlight()).toBe(4);
    expect(view.getByTestId("probe-34").textContent).toBe("34");
  });

  test("without the option all queries start at once", async () => {
    const fake = deferredDispatcher();
    await mount(
      fake,
      <div>
        {ids.map((id) => (
          <Free key={id} id={id} />
        ))}
      </div>,
    );
    expect(fake.inFlight()).toBe(35);
  });

  test("unmounting a waiting hook takes no slot and blocks nobody", async () => {
    const fake = deferredDispatcher();
    const view = await mount(fake, probes([0, 1, 2], 2));
    expect(fake.inFlight()).toBe(2);

    // Hook 2 is waiting; unmount it, then free one slot.
    await view.update(probes([0, 1], 2));
    expect(fake.started()).toBe(2);

    await settleNext(fake);
    expect(fake.started()).toBe(2);
    expect(fake.inFlight()).toBe(1);

    // A hook mounted afterwards gets the freed slot immediately.
    await view.update(probes([0, 1, 3], 2));
    expect(fake.started()).toBe(3);
    expect(fake.inFlight()).toBe(2);
  });

  test("a failing request frees its slot for the next waiter", async () => {
    const fake = deferredDispatcher();
    const view = await mount(fake, probes([0, 1], 1));
    expect(fake.started()).toBe(1);

    await settleNext(fake, {
      isSuccess: false,
      error: { code: "boom", httpStatus: 500, i18nKey: "boom", message: "boom" },
    });
    expect(fake.started()).toBe(2);
    expect(fake.inFlight()).toBe(1);
    await settleNext(fake);
    expect(view.getByTestId("probe-1").textContent).toBe("1");
  });

  test("a waiting hook whose payload changes queues again with the new payload", async () => {
    const fake = deferredDispatcher();
    const tree = (waitingId: number) => (
      <>
        <Probe key="running" id={0} concurrency={1} />
        <Probe key="waiting" id={waitingId} concurrency={1} />
      </>
    );
    const view = await mount(fake, tree(1));
    expect(fake.started()).toBe(1);

    await view.update(tree(2));
    expect(fake.started()).toBe(1);

    await settleNext(fake);
    expect(fake.started()).toBe(2);
    expect(fake.pending.map((call) => call.payload)).toEqual([{ id: 2 }]);
    expect(fake.inFlight()).toBe(1);
    await settleNext(fake);
    expect(fake.maxInFlight()).toBe(1);
    expect(view.getByTestId("probe-2").textContent).toBe("2");
  });

  test("refetch() of a waiting hook does not take a second queue position or a slot", async () => {
    const fake = deferredDispatcher();
    let refetchWaiting: () => Promise<void> = async () => {};
    await mount(
      fake,
      <>
        <Probe id={0} concurrency={1} />
        <Waiting onRefetch={(refetch) => (refetchWaiting = refetch)} />
      </>,
    );
    expect(fake.started()).toBe(1);

    await act(async () => {
      void refetchWaiting();
    });
    expect(fake.started()).toBe(1);

    await settleNext(fake);
    expect(fake.started()).toBe(2);
    expect(fake.inFlight()).toBe(1);
    await settleNext(fake);
    expect(fake.started()).toBe(2);
    expect(fake.inFlight()).toBe(0);
    expect(fake.maxInFlight()).toBe(1);
  });
});

describe("useQuery with a handler contract", () => {
  test("queries by qualifiedName and does not refetch for a new, same-named contract object", async () => {
    const seenTypes: string[] = [];
    const dispatcher = createMockDispatcher({
      query: async (type: string) => {
        seenTypes.push(type);
        return { isSuccess: true, data: { n: seenTypes.length } };
      },
    });
    const { result, rerender } = renderHook(
      () => useQuery(queryContract<{ id: string }, { n: number }>(QUERY_TYPE), { id: "a" }),
      { wrapper: wrapperFor(dispatcher) },
    );
    await waitFor(() => expect(result.current.data).toEqual({ n: 1 }));

    rerender();
    rerender();
    await act(async () => {});

    expect(seenTypes).toEqual([QUERY_TYPE]);
    expect(result.current.data?.n).toBe(1);
  });
});
