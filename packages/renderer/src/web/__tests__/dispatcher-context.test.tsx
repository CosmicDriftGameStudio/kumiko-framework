import { describe, expect, mock, test } from "bun:test";
import type { ReactNode } from "react";
import type { Dispatcher } from "../../headless/index.ts";
import {
  DispatcherProvider,
  useDispatcher,
  useDispatcherStatus,
  useOptionalDispatcher,
} from "../../index.ts";
import { createLiveDispatcher } from "../../live/index.ts";
import { act, createMockDispatcher, renderHook } from "./test-utils.tsx";

const under = (dispatcher: Dispatcher) => ({
  wrapper: ({ children }: { children: ReactNode }) => (
    <DispatcherProvider dispatcher={dispatcher}>{children}</DispatcherProvider>
  ),
});

describe("DispatcherContext", () => {
  test("both hooks return the provided instance", () => {
    const dispatcher = createMockDispatcher();
    const { result } = renderHook(
      () => [useDispatcher(), useOptionalDispatcher()],
      under(dispatcher),
    );
    expect(result.current[0]).toBe(dispatcher);
    expect(result.current[1]).toBe(dispatcher);
  });

  test("without a provider useDispatcher throws: the app forgot to wrap its root", () => {
    expect(() => renderHook(() => useDispatcher())).toThrow(/no <DispatcherProvider> mounted/);
  });

  // EntityListBody mounts without a dispatcher and then skips its row actions.
  test("without a provider useOptionalDispatcher returns undefined", () => {
    expect(renderHook(() => useOptionalDispatcher()).result.current).toBeUndefined();
  });

  test("the status is the store's on mount and follows it", () => {
    const dispatcher = createMockDispatcher();
    dispatcher.statusStore.setState("offline");
    const { result } = renderHook(() => useDispatcherStatus(), under(dispatcher));
    expect(result.current).toBe("offline");
    act(() => dispatcher.statusStore.setState("online"));
    expect(result.current).toBe("online");
  });

  // Only the network is faked: the chain from the live dispatcher to the hook is real.
  test("a failed request shows offline, the next successful one online again", async () => {
    const fetch = mock(async () => Response.json({ isSuccess: true, data: {} }));
    fetch.mockRejectedValueOnce(new Error("ECONNREFUSED"));
    const dispatcher = createLiveDispatcher({
      fetch: fetch as unknown as typeof globalThis.fetch,
      readCsrf: () => "t",
    });
    const { result } = renderHook(() => useDispatcherStatus(), under(dispatcher));
    expect(result.current).toBe("online");
    await act(() => dispatcher.write("x", {}));
    expect(result.current).toBe("offline");
    await act(() => dispatcher.write("x", {}));
    expect(result.current).toBe("online");
  });
});
