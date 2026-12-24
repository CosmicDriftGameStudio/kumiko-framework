import { describe, expect, test } from "bun:test";
import { buildListQueryPayload } from "../screen-shared.tsx";

type ListState = Parameters<typeof buildListQueryPayload>[0];
const untouched: ListState = {
  limit: 50,
  search: "",
  sort: null,
  usePager: false,
  page: 1,
  useInfinite: false,
  cursor: undefined,
};
const byName = { field: "name", dir: "asc" } as const;

// Entity lists and projection lists share this payload; a key that does not apply is left out,
// never sent empty.
describe("buildListQueryPayload", () => {
  test.each<[string, Partial<ListState>, Record<string, unknown>]>([
    ["untouched: only the limit", {}, {}],
    ["search", { search: "acme" }, { search: "acme" }],
    ["sort", { sort: byName }, { sort: "name", sortDirection: "asc" }],
    ["pager, page 1: no offset", { usePager: true }, { totalCount: true }],
    ["pager, page 3", { usePager: true, page: 3 }, { totalCount: true, offset: 100 }],
    ["infinite, first page", { useInfinite: true }, {}],
    ["infinite, later page", { useInfinite: true, cursor: "row-42" }, { cursor: "row-42" }],
    [
      "the pager wins over infinite",
      { usePager: true, useInfinite: true, cursor: "row-42" },
      { totalCount: true },
    ],
    ["a cursor without paging is ignored", { cursor: "row-42" }, {}],
    [
      "search, sort and pager together",
      { limit: 25, search: "acme", sort: byName, usePager: true, page: 2 },
      {
        limit: 25,
        search: "acme",
        sort: "name",
        sortDirection: "asc",
        offset: 25,
        totalCount: true,
      },
    ],
  ])("%s", (_name, state, payload) => {
    expect(buildListQueryPayload({ ...untouched, ...state })).toEqual({ limit: 50, ...payload });
  });
});
