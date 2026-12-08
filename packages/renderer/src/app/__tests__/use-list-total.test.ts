import { describe, expect, test } from "bun:test";
import { namedFilterCountPayload } from "../named-filter-facet.ts";

describe("list total payload", () => {
  test("keeps the fixed screen filter and reduces the list to one row plus the total", () => {
    expect(
      namedFilterCountPayload({
        filter: { state: "open" },
        search: "x",
        limit: 50,
        sort: "title",
        sortDirection: "asc",
        offset: 50,
      }),
    ).toEqual({ filter: { state: "open" }, search: "x", limit: 1, totalCount: true });
  });
});
