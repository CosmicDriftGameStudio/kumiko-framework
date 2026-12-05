import { describe, expect, test } from "bun:test";
import { pagerRange } from "../pager-range.ts";

describe("pagerRange", () => {
  test("empty result set is one empty page", () => {
    expect(pagerRange({ page: 1, limit: 25, total: 0 })).toEqual({
      totalPages: 1,
      safePage: 1,
      from: 0,
      to: 0,
    });
  });

  test("first page of several", () => {
    expect(pagerRange({ page: 1, limit: 25, total: 60 })).toEqual({
      totalPages: 3,
      safePage: 1,
      from: 1,
      to: 25,
    });
  });

  test("last page is cut at total", () => {
    expect(pagerRange({ page: 3, limit: 25, total: 60 })).toEqual({
      totalPages: 3,
      safePage: 3,
      from: 51,
      to: 60,
    });
  });

  test("page beyond the end clamps to the last page", () => {
    const range = pagerRange({ page: 9, limit: 25, total: 60 });
    expect(range.safePage).toBe(3);
    expect(range.from).toBe(51);
  });

  test("page below one clamps to the first page", () => {
    expect(pagerRange({ page: 0, limit: 10, total: 5 }).safePage).toBe(1);
  });
});
