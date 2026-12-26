import { describe, expect, test } from "bun:test";
import { renderHook } from "@testing-library/react";
import { NAMED_FILTER_FACET_FIELD } from "../../app/named-filter-facet.ts";
import { TRASH_FACET_FIELD } from "../../app/trash-facet.ts";
import { facetsThatNarrow, useSearchNeeded } from "../use-search-needed.ts";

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

describe("facetsThatNarrow", () => {
  const facets = ["status", "kind", NAMED_FILTER_FACET_FIELD, TRASH_FACET_FIELD].map((field) => ({
    field,
    label: field,
    options: [],
  }));
  const rows = [
    { status: "open", kind: "mail" },
    { status: "done", kind: "mail" },
  ];
  const fields = (shortList: boolean) =>
    facetsThatNarrow(facets, rows, shortList)?.map(({ field }) => field);

  test("a short list keeps only named filters and the way to deleted rows", () => {
    expect(fields(true)).toEqual([NAMED_FILTER_FACET_FIELD, TRASH_FACET_FIELD]);
  });

  test("a longer list drops the filter whose field has one value", () => {
    expect(fields(false)).toEqual(["status", NAMED_FILTER_FACET_FIELD, TRASH_FACET_FIELD]);
  });
});
