import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import { act, renderHook } from "@testing-library/react";
import { type DebouncedWriteResult, useDebouncedWrite } from "../use-debounced-write.ts";

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

function deferredWrite() {
  const calls: number[] = [];
  const resolvers: ((result: DebouncedWriteResult) => void)[] = [];
  const write = (value: number): Promise<DebouncedWriteResult> => {
    calls.push(value);
    return new Promise((resolve) => resolvers.push(resolve));
  };
  return { calls, resolvers, write };
}

const ok: DebouncedWriteResult = { isSuccess: true };

describe("useDebouncedWrite", () => {
  test("writes only the last value once the delay has passed", async () => {
    const { calls, resolvers, write } = deferredWrite();
    const { result } = renderHook(() => useDebouncedWrite(write, 600));
    act(() => {
      result.current.schedule(1);
      jest.advanceTimersByTime(400);
      result.current.schedule(2);
      jest.advanceTimersByTime(400);
    });
    expect(calls).toEqual([]);
    await act(async () => {
      jest.advanceTimersByTime(200);
    });
    expect(calls).toEqual([2]);
    await act(async () => resolvers[0]?.(ok));
  });

  test("unmounting writes the waiting value", async () => {
    const { calls, write } = deferredWrite();
    const { result, unmount } = renderHook(() => useDebouncedWrite(write, 600));
    act(() => result.current.schedule(7));
    await act(async () => unmount());
    expect(calls).toEqual([7]);
  });

  test("a value scheduled during a write waits for it, the newest of several wins", async () => {
    const { calls, resolvers, write } = deferredWrite();
    const { result } = renderHook(() => useDebouncedWrite(write, 100));
    act(() => result.current.schedule(1));
    await act(async () => {
      jest.advanceTimersByTime(100);
    });
    expect(calls).toEqual([1]);

    act(() => {
      result.current.schedule(2);
      result.current.schedule(3);
    });
    await act(async () => {
      jest.advanceTimersByTime(100);
    });
    expect(calls).toEqual([1]);

    await act(async () => resolvers[0]?.(ok));
    expect(calls).toEqual([1, 3]);
    await act(async () => resolvers[1]?.(ok));
  });

  test("a failed or rejected write sets failed, the next success clears it", async () => {
    const outcomes: (DebouncedWriteResult | Error)[] = [
      { isSuccess: false },
      new Error("offline"),
      ok,
    ];
    const write = async (): Promise<DebouncedWriteResult> => {
      const outcome = outcomes.shift();
      if (outcome === undefined || outcome instanceof Error)
        throw outcome ?? new Error("no outcome");
      return outcome;
    };
    const { result } = renderHook(() => useDebouncedWrite(write, 10));
    expect(result.current.failed).toBe(false);

    act(() => result.current.schedule(1));
    await act(async () => {
      jest.advanceTimersByTime(10);
    });
    expect(result.current.failed).toBe(true);

    act(() => result.current.schedule(2));
    await act(async () => {
      jest.advanceTimersByTime(10);
    });
    expect(result.current.failed).toBe(true);

    act(() => result.current.schedule(3));
    await act(async () => {
      jest.advanceTimersByTime(10);
    });
    expect(result.current.failed).toBe(false);
  });

  test("flush writes right away without waiting for the delay", async () => {
    const { calls, resolvers, write } = deferredWrite();
    const { result } = renderHook(() => useDebouncedWrite(write, 600));
    act(() => result.current.schedule(5));
    let flushed: Promise<void> | undefined;
    await act(async () => {
      flushed = result.current.flush();
    });
    expect(calls).toEqual([5]);
    await act(async () => {
      resolvers[0]?.(ok);
      await flushed;
    });
  });
});
