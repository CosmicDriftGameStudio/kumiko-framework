import { describe, expect, test } from "bun:test";
import { renderHook } from "@testing-library/react";
import { useSearchNeeded } from "../use-search-needed.ts";

const base = { query: "", narrowed: false, total: undefined, hasMore: false };

describe("useSearchNeeded", () => {
  test("hides for a handful of rows and stays once shown", () => {
    const { result, rerender } = renderHook((props) => useSearchNeeded(props), {
      initialProps: { ...base, rowCount: 3 },
    });
    expect(result.current).toBe(false);
    rerender({ ...base, rowCount: 6 });
    expect(result.current).toBe(true);
    rerender({ ...base, rowCount: 0 });
    expect(result.current).toBe(true);
  });
});
