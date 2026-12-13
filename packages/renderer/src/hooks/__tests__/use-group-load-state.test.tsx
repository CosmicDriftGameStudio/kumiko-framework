import { describe, expect, test } from "bun:test";
import { act, renderHook } from "../../web/__tests__/test-utils.tsx";
import { useGroupLoadState } from "../use-group-load-state.ts";

describe("useGroupLoadState", () => {
  test("a filter change starts over and asks the headings on screen to report again", () => {
    const { result, rerender } = renderHook(({ resetKey }) => useGroupLoadState(resetKey), {
      initialProps: { resetKey: "status|{}" },
    });
    act(() => {
      result.current.onHeaderVisible("open");
      result.current.onLoadMore("open");
      result.current.onResult("open#0", { rows: [{ id: "1" }], nextCursor: null, loading: false });
    });
    expect(result.current.state.results.size).toBe(1);

    const reportBefore = result.current.onHeaderVisible;

    rerender({ resetKey: 'status|{"filters":[1]}' });

    expect(result.current.onHeaderVisible).not.toBe(reportBefore);
    expect(result.current.state.visible.size).toBe(0);
    expect(result.current.state.results.size).toBe(0);
    expect(result.current.state.requestedPages.size).toBe(0);
  });
});
