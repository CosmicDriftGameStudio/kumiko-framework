import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import type { DispatcherError, QueryResult } from "../../headless/index.ts";
import { createMockDispatcher } from "../../testing.ts";
import { createQueryHub, type QueryHubRequest, queryHubKey } from "../query-hub.ts";
import { createQueryPools } from "../query-pool.ts";

const NETWORK_ERROR: DispatcherError = {
  code: "network_error",
  httpStatus: 0,
  i18nKey: "dispatcher.errors.network",
  message: "offline",
};
const FORBIDDEN: DispatcherError = {
  code: "forbidden",
  httpStatus: 403,
  i18nKey: "errors.forbidden",
  message: "forbidden",
};

type Script = { next: QueryResult<unknown> | undefined; calls: string[] };

function scriptedHub(retainedAnswers: number) {
  const script: Script = { next: undefined, calls: [] };
  const dispatcher = createMockDispatcher({
    query: async (type, payload) => {
      script.calls.push(`${type}:${JSON.stringify(payload)}`);
      return script.next ?? { isSuccess: true, data: { type } };
    },
  });
  const hub = createQueryHub(dispatcher, createQueryPools(), { retainedAnswers });
  return { hub, script };
}

function requestOf(type: string): QueryHubRequest {
  return { type, payload: {}, concurrency: undefined, autoLoad: true, batch: false };
}

const keyOf = (type: string): string => queryHubKey(type, "{}");

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

async function open(hub: ReturnType<typeof scriptedHub>["hub"], type: string) {
  const unsubscribe = hub.subscribe(keyOf(type), requestOf(type), () => {});
  await settle();
  return unsubscribe;
}

async function close(unsubscribe: () => void): Promise<void> {
  unsubscribe();
  await settle();
}

afterEach(() => {
  setSystemTime();
});

describe("query hub retained answers", () => {
  test("a subscriber that loads on demand starts empty", async () => {
    const { hub, script } = scriptedHub(5);
    await close(await open(hub, "f:query:a"));
    const before = script.calls.length;
    const request = { ...requestOf("f:query:a"), autoLoad: false };
    const unsubscribe = hub.subscribe(keyOf("f:query:a"), request, () => {});
    await settle();
    expect(hub.getState(keyOf("f:query:a"))?.hasData).toBe(false);
    expect(script.calls).toHaveLength(before);
    unsubscribe();
  });

  test("by default an entry is gone after the last unsubscribe", async () => {
    const { hub } = scriptedHub(0);
    await close(await open(hub, "f:query:a"));
    expect(hub.getState(keyOf("f:query:a"))).toBeUndefined();
  });

  test("a retained entry shows its old data at once and keeps it when the reload fails", async () => {
    setSystemTime(1000);
    const { hub, script } = scriptedHub(5);
    await close(await open(hub, "f:query:a"));
    expect(hub.getState(keyOf("f:query:a"))?.hasData).toBe(true);

    setSystemTime(2000);
    script.next = { isSuccess: false, error: NETWORK_ERROR };
    const seen: Array<{ hasData: boolean; loading: boolean }> = [];
    const unsubscribe = hub.subscribe(keyOf("f:query:a"), requestOf("f:query:a"), () => {
      const state = hub.getState(keyOf("f:query:a"));
      if (state !== undefined) seen.push({ hasData: state.hasData, loading: state.loading });
    });
    expect(hub.getState(keyOf("f:query:a"))).toMatchObject({ hasData: true, error: null });
    await settle();

    const state = hub.getState(keyOf("f:query:a"));
    expect(state?.hasData).toBe(true);
    expect(state?.data).toEqual({ type: "f:query:a" });
    expect(state?.error).toEqual(NETWORK_ERROR);
    expect(seen.every((entry) => entry.hasData)).toBe(true);
    expect(hub.getAnsweredAt(keyOf("f:query:a"))).toBe(1000);
    unsubscribe();
  });

  test("a new answer moves the answer time, also when the data is the same", async () => {
    setSystemTime(1000);
    const { hub } = scriptedHub(5);
    const unsubscribe = await open(hub, "f:query:a");
    expect(hub.getAnsweredAt(keyOf("f:query:a"))).toBe(1000);
    setSystemTime(4000);
    await hub.load(keyOf("f:query:a"), "refetch");
    expect(hub.getAnsweredAt(keyOf("f:query:a"))).toBe(4000);
    unsubscribe();
  });

  test("keeps at most N entries and drops the oldest first", async () => {
    const { hub } = scriptedHub(2);
    for (const type of ["f:query:a", "f:query:b", "f:query:c"]) await close(await open(hub, type));
    expect(hub.getState(keyOf("f:query:a"))).toBeUndefined();
    expect(hub.getState(keyOf("f:query:b"))?.hasData).toBe(true);
    expect(hub.getState(keyOf("f:query:c"))?.hasData).toBe(true);
  });

  test("an entry that never had data is not kept", async () => {
    const { hub, script } = scriptedHub(5);
    script.next = { isSuccess: false, error: NETWORK_ERROR };
    await close(await open(hub, "f:query:a"));
    expect(hub.getState(keyOf("f:query:a"))).toBeUndefined();
  });

  test("reloadType leaves retained entries alone", async () => {
    const { hub, script } = scriptedHub(5);
    await close(await open(hub, "f:query:a"));
    const before = script.calls.length;
    await hub.reloadType("f:query:a");
    expect(script.calls).toHaveLength(before);
  });

  test("a request still running when the screen closes is dropped, its late answer is not kept", async () => {
    let release: (() => void) | undefined;
    const slow = createMockDispatcher({
      query: () =>
        new Promise<QueryResult<unknown>>((resolve) => {
          release = () => resolve({ isSuccess: true, data: { late: true } });
        }),
    });
    const slowHub = createQueryHub(slow, createQueryPools(), { retainedAnswers: 5 });
    const unsubscribe = slowHub.subscribe(keyOf("f:query:s"), requestOf("f:query:s"), () => {});
    await close(unsubscribe);
    release?.();
    await settle();
    expect(slowHub.getState(keyOf("f:query:s"))).toBeUndefined();
  });

  test("a refusal on reload empties the entry instead of showing old data", async () => {
    const { hub, script } = scriptedHub(5);
    await close(await open(hub, "f:query:a"));
    script.next = { isSuccess: false, error: FORBIDDEN };
    const unsubscribe = await open(hub, "f:query:a");
    const state = hub.getState(keyOf("f:query:a"));
    expect(state?.hasData).toBe(false);
    expect(state?.data).toBeUndefined();
    expect(state?.error).toEqual(FORBIDDEN);
    expect(hub.getAnsweredAt(keyOf("f:query:a"))).toBeNull();
    unsubscribe();
  });

  test("without retention a refusal behaves as before and keeps the data on screen", async () => {
    const { hub, script } = scriptedHub(0);
    const unsubscribe = await open(hub, "f:query:a");
    script.next = { isSuccess: false, error: FORBIDDEN };
    await hub.load(keyOf("f:query:a"), "refetch");
    expect(hub.getState(keyOf("f:query:a"))).toMatchObject({ hasData: true, error: FORBIDDEN });
    unsubscribe();
  });
});
