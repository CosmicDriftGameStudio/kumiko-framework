import { describe, expect, mock, test } from "bun:test";
import { createStore, shallowEqual } from "../../headless/index.ts";
import { useStore, useStoreSelector } from "../../index.ts";
import { act, renderHook } from "./test-utils.tsx";

/** Mounts the hook; `renders` counts how often its component ran. */
function mountCounted<Result>(hook: () => Result) {
  const renders = mock();
  const { result } = renderHook(() => {
    renders();
    return hook();
  });
  return { result, renders };
}

describe("useStore", () => {
  test("follows setState, but not a setState with the same reference", () => {
    const store = createStore({ count: 0 });
    const { result, renders } = mountCounted(() => useStore(store));
    expect(result.current).toEqual({ count: 0 });

    act(() => store.setState(store.getSnapshot()));
    expect(renders).toHaveBeenCalledTimes(1);

    act(() => store.setState({ count: 7 }));
    expect(result.current).toEqual({ count: 7 });
  });
});

describe("useStoreSelector", () => {
  test("renders again only when the selected slice changes", () => {
    const store = createStore({ a: 1, b: 2 });
    const { result, renders } = mountCounted(() => useStoreSelector(store, (state) => state.a));
    expect(result.current).toBe(1);

    act(() => store.setState({ a: 1, b: 99 }));
    expect(renders).toHaveBeenCalledTimes(1);

    act(() => store.setState({ a: 5, b: 99 }));
    expect(renders).toHaveBeenCalledTimes(2);
    expect(result.current).toBe(5);
  });

  test("a new state whose selected value is equal does not render again", () => {
    const store = createStore({ a: 1, b: 2 });
    const { renders } = mountCounted(() => useStoreSelector(store, (state) => state.a + state.b));
    act(() => store.setState({ a: 1, b: 2 }));
    expect(renders).toHaveBeenCalledTimes(1);
  });

  // With the default Object.is every new object literal would render again.
  test("shallowEqual keeps the identity of a selected object literal", () => {
    const store = createStore({ a: 1, b: 2, irrelevant: 0 });
    const { result, renders } = mountCounted(() =>
      useStoreSelector(store, ({ a, b }) => ({ a, b }), shallowEqual),
    );
    const first = result.current;
    expect(first).toEqual({ a: 1, b: 2 });

    act(() => store.setState({ a: 1, b: 2, irrelevant: 99 }));
    expect(result.current).toBe(first);
    expect(renders).toHaveBeenCalledTimes(1);
  });

  test("a custom equals gets the previous and the next selected value", () => {
    const store = createStore({ count: 0 });
    const equals = mock((_previous: number, _next: number) => false);
    const { renders } = mountCounted(() => useStoreSelector(store, (state) => state.count, equals));
    act(() => store.setState({ count: 1 }));
    // React may read the snapshot several times per render: the pair only has to appear.
    expect(equals.mock.calls).toContainEqual([0, 1]);
    expect(renders.mock.calls.length).toBeGreaterThan(1);
  });
});
