import { describe, expect, test } from "bun:test";
import { act, renderHook } from "../../web/__tests__/test-utils.tsx";
import { useGroupLoadState } from "../use-group-load-state.ts";

describe("useGroupLoadState", () => {
  test("a filter change drops loaded pages but keeps the headings that are on screen", () => {
    const { result, rerender } = renderHook(({ resetKey }) => useGroupLoadState(resetKey), {
      initialProps: { resetKey: "status|{}" },
    });
    act(() => {
      result.current.onHeaderVisible("open");
      result.current.onLoadMore("open");
      result.current.onResult("open#0", { rows: [{ id: "1" }], nextCursor: null, loading: false });
    });
    expect(result.current.state.results.size).toBe(1);

    rerender({ resetKey: 'status|{"filters":[1]}' });

    expect([...result.current.state.visible]).toEqual(["open"]);
    expect(result.current.state.results.size).toBe(0);
    expect(result.current.state.requestedPages.size).toBe(0);
  });
});
