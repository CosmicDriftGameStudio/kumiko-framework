import { describe, expect, test } from "bun:test";
import { pagedListSchema, pageRows } from "../paged-list.ts";

type Row = {
  readonly id: string;
  readonly name: string | null;
  readonly score: number | null;
};

const SORTABLE = ["name", "score"] as const;

const rows: readonly Row[] = [
  { id: "r1", name: "Bravo", score: 2 },
  { id: "r2", name: "alpha", score: 2 },
  { id: "r3", name: null, score: null },
  { id: "r4", name: "Charlie", score: 5 },
  { id: "r5", name: "ALPHABET", score: 1 },
];

const options = { searchFields: ["name"] as const, defaultSort: "name" } as const;
// pageRows with searchFields takes the parsed payload, where `search` is always there.
const query = { limit: 50, search: "" };
const idsOf = (page: { rows: readonly Row[] }) => page.rows.map((row) => row.id);

describe("pageRows", () => {
  test("searches case-insensitively on the search fields", () => {
    expect(idsOf(pageRows(rows, { limit: 50, search: " ALPHA " }, options))).toEqual(["r2", "r5"]);
  });

  test("takes searchFields only with a request from a searchable schema", () => {
    const unsearched = pageRows(rows, { limit: 50 }, { defaultSort: "name" });
    expect(unsearched.rows).toHaveLength(rows.length);
    // @ts-expect-error -- a schema without `search` can never fill the search fields
    pageRows(rows, { limit: 50 }, options);
    // @ts-expect-error -- an empty list of search fields would match nothing
    pageRows(rows, query, { searchFields: [], defaultSort: "name" });
  });

  test("sorts by the default field with missing values last", () => {
    expect(idsOf(pageRows(rows, query, options))).toEqual(["r2", "r5", "r1", "r4", "r3"]);
  });

  test("puts missing values first in descending order, like the server list", () => {
    expect(idsOf(pageRows(rows, { ...query, limit: 50, sortDirection: "desc" }, options))).toEqual([
      "r3",
      "r4",
      "r1",
      "r5",
      "r2",
    ]);
  });

  test("breaks ties by id in both directions", () => {
    const asc = pageRows(rows, { ...query, limit: 50, sort: "score" }, options);
    expect(idsOf(asc)).toEqual(["r5", "r1", "r2", "r4", "r3"]);
    const desc = pageRows(
      rows,
      { ...query, limit: 50, sort: "score", sortDirection: "desc" },
      options,
    );
    expect(idsOf(desc)).toEqual(["r3", "r4", "r1", "r2", "r5"]);
  });

  test("orders instant strings by time whatever their fraction digit count", () => {
    type RunRow = { readonly id: string; readonly requestedAt: string };
    const runs: readonly RunRow[] = [
      { id: "a", requestedAt: "2026-03-01T10:00:00.5Z" },
      { id: "b", requestedAt: "2026-03-01T10:00:00Z" },
      { id: "c", requestedAt: "2026-03-01T10:00:00.25Z" },
    ];
    const page = pageRows(runs, { limit: 50 }, { defaultSort: "requestedAt" });
    expect(page.rows.map((row) => row.id)).toEqual(["b", "c", "a"]);
  });

  test("applies offset and limit and never returns a cursor", () => {
    const page = pageRows(rows, { ...query, limit: 2, offset: 2 }, options);
    expect(idsOf(page)).toEqual(["r1", "r4"]);
    expect(page.nextCursor).toBeNull();
    expect(idsOf(pageRows(rows, { ...query, limit: 2, offset: 4 }, options))).toEqual(["r3"]);
    expect(idsOf(pageRows(rows, { ...query, limit: 2, offset: 10 }, options))).toEqual([]);
  });

  test("reports the matching total only when totalCount is set", () => {
    const withTotal = pageRows(rows, { limit: 1, search: "alpha", totalCount: true }, options);
    expect(withTotal.total).toBe(2);
    expect("total" in pageRows(rows, { limit: 1, search: "alpha" }, options)).toBe(false);
    expect("total" in pageRows(rows, { ...query, limit: 1, totalCount: false }, options)).toBe(
      false,
    );
  });
});

describe("pagedListSchema", () => {
  const schema = pagedListSchema(SORTABLE);

  test("defaults the limit and accepts offset, sort and totalCount", () => {
    expect(schema.parse({})).toEqual({ limit: 50 });
    expect(
      schema.parse({
        limit: 10,
        offset: 20,
        sort: "score",
        sortDirection: "desc",
        totalCount: true,
      }),
    ).toEqual({ limit: 10, offset: 20, sort: "score", sortDirection: "desc", totalCount: true });
  });

  test("declares search only when asked to, as a string that defaults to empty", () => {
    expect("search" in schema.shape).toBe(false);
    const searchable = pagedListSchema(SORTABLE, { searchable: true });
    expect(searchable.parse({})).toEqual({ limit: 50, search: "" });
    expect(searchable.parse({ search: "ab" }).search).toBe("ab");
  });

  test("rejects unknown sort fields, a negative offset and an oversized limit", () => {
    expect(schema.safeParse({ sort: "other" }).success).toBe(false);
    expect(schema.safeParse({ offset: -1 }).success).toBe(false);
    expect(schema.safeParse({ limit: 100_000 }).success).toBe(false);
  });

  test("rejects a cursor instead of silently serving page one", () => {
    const result = schema.safeParse({ cursor: "MjA=" });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["cursor"]);
  });
});
