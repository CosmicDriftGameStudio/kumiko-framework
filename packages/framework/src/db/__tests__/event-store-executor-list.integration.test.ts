// executor.list on one entity: paging by offset and by cursor, total, filters, text sort order and
// the hand-over to a SearchAdapter.

import { describe, expect, test } from "bun:test";
import { unsafePushTables } from "@cosmicdrift/kumiko-testing/stack";
import {
  createDateField,
  createEntity,
  createNumberField,
  createTextField,
  SYSTEM_TENANT_ID,
} from "../../engine/index.ts";
import { UnprocessableError } from "../../errors/index.ts";
import { createInMemorySearchAdapter, type SearchAdapter } from "../../search/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { encodeCursor } from "../cursor.ts";
import { asRawClient } from "../query.ts";
import { outsideRowLevelSecurityScope } from "../row-level-security-scope.ts";
import { createTenantDb } from "../tenant-db.ts";
import { dbStage, entityStore, requiredText, tenantDbOf, written } from "./db-stage.ts";

const itemEntity = createEntity({
  name: "pagerItem",
  table: "read_pager_items",
  fields: {
    title: createTextField({
      required: true,
      sortable: true,
      personal: false,
      reason: "test_fixture",
    }),
    rank: createNumberField({ sortable: true }),
    dueDate: createDateField({ sortable: true }),
  },
});

const stage = dbStage({ entities: [itemEntity] });
const items = entityStore(stage, itemEntity);
const { admin } = TestUsers;

type ListQuery = Parameters<typeof items.list>[0];
type ListRows = { readonly rows: readonly Record<string, unknown>[] };

const column = ({ rows }: ListRows, field: string) => rows.map((row) => row[field]);
const listByRank = (query: ListQuery = {}) =>
  items.list({ limit: 50, sort: "rank", sortDirection: "asc", ...query });

/** Creates items with the ranks `from` up to `to - 1`. */
async function seedRanks(to: number, from = 0): Promise<readonly string[]> {
  const ranks = Array.from({ length: to - from }, (_, index) => from + index);
  const rows = ranks.map((rank) => ({ title: `item-${rank}`, rank }));
  return (await written(items.createMany(rows))).map(({ id }) => id);
}

/** Follows the cursor to the end; one page more than the `total` rows need is an endless loop. */
async function sweep(query: ListQuery & { limit: number }, total: number, field = "id") {
  const seen: unknown[] = [];
  let cursor: string | undefined;
  for (let page = 0; page <= Math.ceil(total / query.limit); page++) {
    const result = await items.list({ ...query, cursor });
    seen.push(...column(result, field));
    if (result.nextCursor === null) return seen;
    cursor = result.nextCursor;
  }
  throw new Error(`no last page after ${seen.length} rows`);
}

describe("offset and total", () => {
  test("total is only counted on request", async () => {
    expect(await items.list({ limit: 50, totalCount: true })).toMatchObject({ rows: [], total: 0 });
    await seedRanks(5);

    const uncounted = await items.list({ limit: 50 });

    expect(uncounted.rows).toHaveLength(5);
    expect("total" in uncounted).toBe(false);
    const counted = await items.list({ limit: 2, totalCount: true });
    expect(counted.rows).toHaveLength(2);
    expect(counted.total).toBe(5);
  });

  test("offset picks the page and may lie behind the last row", async () => {
    await seedRanks(10);

    const page = await listByRank({ limit: 3, offset: 2, totalCount: true });
    expect({ ranks: column(page, "rank"), total: page.total }).toEqual({
      ranks: [2, 3, 4],
      total: 10,
    });

    const behind = await listByRank({ limit: 10, offset: 100, totalCount: true });
    expect({ rows: behind.rows, total: behind.total }).toEqual({ rows: [], total: 10 });
  });

  // A caller mixing cursor pagination with page numbers gets the database-stable cursor.
  test("a cursor wins over an offset", async () => {
    await seedRanks(10);
    const first = await listByRank({ limit: 3 });
    expect(column(first, "rank")).toEqual([0, 1, 2]);

    const next = await listByRank({ limit: 3, cursor: String(first.nextCursor), offset: 50 });

    expect(column(next, "rank")).toEqual([3, 4, 5]);
  });

  // LIMIT queries use a Top-N heapsort that is not stable across ties, and each offset sorts a
  // differently sized heap: without an id tie-breaker a row can surface on two pages while another
  // is skipped. 10 rows / page 5 was too forgiving and stayed green without the fix.
  test("rows with the same sort value are on exactly one offset page", async () => {
    const rows = Array.from({ length: 25 }, (_, index) => ({ title: `tie-${index}`, rank: 1 }));
    const ids = (await written(items.createMany(rows))).map(({ id }) => id);

    const seen: unknown[] = [];
    for (let offset = 0; offset < ids.length; offset += 3) {
      seen.push(...column(await listByRank({ limit: 3, offset }), "id"));
    }

    expect(seen.sort()).toEqual([...ids].sort());
  });
});

describe("cursor", () => {
  // Sequential inserts keep heap order == uuidv7 id order, which hides a missing ORDER BY. Delete
  // half, VACUUM, insert again: the higher ids land in reused earlier pages.
  test("without a sort every row comes exactly once", async () => {
    const ids = await seedRanks(100);
    for (const id of ids.filter((_, rank) => rank % 2 === 1)) await written(items.forget({ id }));
    await outsideRowLevelSecurityScope(() =>
      asRawClient(stage.unscopedDb).unsafe(`VACUUM read_pager_items`),
    );
    await seedRanks(150, 100);

    const seen = await sweep({ limit: 3 }, 100);

    expect(seen).toHaveLength(100);
    expect(seen.sort()).toEqual((await items.rows()).map(({ id }) => id).sort());
  });

  test("with a sort page 2 continues behind page 1", async () => {
    await items.add({ title: "re-1001", dueDate: "2026-01-15" });
    await items.add({ title: "re-1002", dueDate: "2026-02-15" });
    await items.add({ title: "re-1003", dueDate: "2026-03-15" });
    const newestFirst: ListQuery = { limit: 2, sort: "dueDate", sortDirection: "desc" };

    const page1 = await items.list(newestFirst);
    expect(column(page1, "title")).toEqual(["re-1003", "re-1002"]);

    const cursor = String(page1.nextCursor);
    const page2 = await items.list({ ...newestFirst, cursor, totalCount: true });
    expect(column(page2, "title")).toEqual(["re-1001"]);
    // total reuses the page query's WHERE (cursor boundary included): pins that the boundary's
    // extra param doesn't desync the shared `params` array between the two queries.
    expect(page2.total).toBe(1);
  });

  // The dates alternate so that uuidv7 id order and dueDate order differ; grouped seeding would let
  // an id-only cursor boundary pass by accident.
  const tied = ["2026-01-10", "2026-02-10", "2026-03-10", "2026-04-10"];
  const ties = [...tied, ...tied, ...tied];
  const withoutDate = [
    undefined,
    "2026-01-05",
    undefined,
    "2026-02-05",
    "2026-01-05",
    undefined,
    "2026-03-05",
    undefined,
    "2026-02-05",
  ];

  test.each([
    ["ties, ascending", "asc", 5, ties],
    ["ties, descending", "desc", 5, ties],
    ["empty dates, ascending", "asc", 2, withoutDate],
    ["empty dates, descending", "desc", 2, withoutDate],
  ] as const)(
    "all pages match the unpaged list: %s",
    async (_label, sortDirection, limit, dates) => {
      for (const dueDate of dates) await items.add({ title: "dated", dueDate });
      const byDate = { sort: "dueDate", sortDirection };
      const unpaged = column(await items.list({ ...byDate, limit: 50 }), "id");
      expect(new Set(unpaged).size).toBe(dates.length);

      expect(await sweep({ ...byDate, limit }, dates.length)).toEqual(unpaged);
    },
  );

  test("a legacy cursor holding only an id still works with a sort", async () => {
    const created: string[] = [];
    for (let index = 0; index < 5; index++) {
      created.push(await items.add({ title: "legacy", dueDate: "2026-05-01" }));
    }

    const cursor = encodeCursor(String(created[0]));

    expect(column(await items.list({ limit: 50, cursor, sort: "dueDate" }), "id")).toEqual(
      created.slice(1),
    );
  });

  test("text sorts without case and with umlauts at their base letter, across pages", async () => {
    for (const title of ["alloq", "Wavect", "Ärger", "xmethod", "Zeta", "WZ-IT", "dreipol"]) {
      await items.add({ title });
    }
    const ascending = ["alloq", "Ärger", "dreipol", "Wavect", "WZ-IT", "xmethod", "Zeta"];
    const byTitle = { limit: 3, sort: "title" };

    expect(await sweep({ ...byTitle, sortDirection: "asc" }, 7, "title")).toEqual(ascending);
    expect(await sweep({ ...byTitle, sortDirection: "desc" }, 7, "title")).toEqual(
      ascending.toReversed(),
    );
  });
});

describe("filter", () => {
  const rank = (op: "eq" | "ne" | "lt" | "gt" | "lte" | "gte", value: number | null) => ({
    field: "rank",
    op,
    value,
  });
  const rankIn = (value: number[]) => ({ field: "rank", op: "in" as const, value });

  const cases: [string, ListQuery, (number | null)[]][] = [
    ["eq", { filter: rank("eq", 5) }, [5]],
    ["ne", { filter: rank("ne", 2) }, [0, 1, 3, 4, 5, 6, 7, 8, 9]],
    ["lt", { filter: rank("lt", 3) }, [0, 1, 2]],
    ["gt", { filter: rank("gt", 7) }, [8, 9]],
    ["lte includes its value", { filter: rank("lte", 3) }, [0, 1, 2, 3]],
    ["gte includes its value", { filter: rank("gte", 7) }, [7, 8, 9]],
    ["in", { filter: rankIn([1, 3, 5]) }, [1, 3, 5]],
    ["in with an empty list matches nothing", { filter: rankIn([]) }, []],
    // `ne` used to compile to `rank <> NULL`, which never matches in SQL.
    ["ne null: the field is set", { filter: rank("ne", null) }, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]],
    ["eq null: the field is not set", { filter: rank("eq", null) }, [null]],
    // The boot validator normally prevents this; returning all rows beats a crash loop.
    [
      "an unknown field is skipped",
      { filter: { field: "doesNotExist", op: "eq", value: 1 } },
      [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, null],
    ],
    ["filters combine with AND", { filters: [rank("gt", 2), rank("lt", 6)] }, [3, 4, 5]],
    ["filters with in", { filters: [rankIn([2, 4, 8])] }, [2, 4, 8]],
    [
      "filter and filters combine with AND",
      { filter: rank("gt", 2), filters: [rankIn([1, 3, 5, 9])] },
      [3, 5, 9],
    ],
    ["filters with an empty list match nothing", { filters: [rankIn([])] }, []],
  ];

  test.each(cases)("%s", async (_label, query, expected) => {
    await seedRanks(10);
    await items.add({ title: "no-rank" });

    const result = await listByRank({ ...query, totalCount: true });

    expect({ ranks: column(result, "rank"), total: result.total }).toEqual({
      ranks: expected,
      total: expected.length,
    });
  });

  test("a date range includes its boundary", async () => {
    for (const dueDate of ["2026-01-10", "2026-02-10", "2026-03-10"]) {
      await items.add({ title: dueDate, dueDate });
    }
    const filter = { field: "dueDate", op: "lte", value: "2026-02-10" } as const;
    const result = await items.list({ limit: 50, sort: "dueDate", sortDirection: "asc", filter });
    expect(column(result, "title")).toEqual(["2026-01-10", "2026-02-10"]);
  });

  test("offset pages through the filtered rows only", async () => {
    await seedRanks(10);
    const filters = [rank("gte", 2), rank("lte", 7)];
    const page = await listByRank({ limit: 2, offset: 2, totalCount: true, filters });
    expect({ ranks: column(page, "rank"), total: page.total }).toEqual({ ranks: [4, 5], total: 6 });
  });

  test("containsIgnoreCase finds a literal part of a text field in any case", async () => {
    for (const title of ["Alpha Invoice", "beta INVOICE", "Gamma", "100% done", "100 done", "a5"]) {
      await items.add({ title, rank: 15 });
    }
    const matches = async (field: string, value: unknown) => {
      const filter = { field, op: "containsIgnoreCase", value } as const;
      return column(await items.list({ sort: "title", sortDirection: "asc", filter }), "title");
    };

    expect(await matches("title", "invoice")).toEqual(["Alpha Invoice", "beta INVOICE"]);
    expect(await matches("title", "100%")).toEqual(["100% done"]);
    expect(await matches("title", "_amma")).toStrictEqual([]);
    expect(await matches("rank", "1")).toStrictEqual([]);
    expect(await matches("title", 5)).toStrictEqual([]);
  });
});

// defaultEntityQueryHandler passes the adapter as an option of the call, because the executor has
// no context adapter available at definition time.
describe("search", () => {
  const adapterWith = (search: SearchAdapter["search"]): SearchAdapter => ({
    ...createInMemorySearchAdapter(),
    search,
  });
  // Mirrors Meilisearch: a search without an explicit limit returns only 50 hits, and no limit
  // exceeds maxTotalHits (1000).
  const adapterFinding = (ids: readonly string[]) =>
    adapterWith(async (_tenantId, _query, options) =>
      ids
        .slice(0, Math.min(options?.limit ?? 50, 1000))
        .map((entityId) => ({ entityType: "pagerItem", entityId })),
    );
  const searchFinding = (ids: readonly string[]) =>
    items.list({ limit: 200, search: "x" }, { searchAdapter: adapterFinding(ids) });

  test("without an adapter it throws instead of silently finding everything", async () => {
    const search = items.list({ limit: 50, search: "irgendwas" });

    await expect(search).rejects.toThrow(UnprocessableError);
    await expect(search).rejects.toMatchObject({
      code: "unprocessable",
      httpStatus: 422,
      details: {
        reason: "search_adapter_not_wired",
        entity: "pagerItem",
        hint: expect.stringContaining("SearchAdapter"),
      },
    });
  });

  test("lists exactly the hits, also more than the adapter's default page of 50", async () => {
    const ids = await seedRanks(62);
    const hits = ids.slice(0, 60);

    expect(column(await searchFinding(hits), "id").sort()).toEqual([...hits].sort());
    expect((await searchFinding([])).rows).toEqual([]);
  });

  test("reaching the candidate cap is flagged as searchTruncated, below it is not", async () => {
    const id = await items.add({ title: "capped" });
    const unknownIds = Array.from({ length: 999 }, () => crypto.randomUUID());

    const atCap = await searchFinding([...unknownIds, id]);
    expect(atCap.searchTruncated).toBe(true);
    expect(column(atCap, "id")).toEqual([id]);

    const belowCap = await searchFinding([...unknownIds.slice(1), id]);
    expect(belowCap.searchTruncated).toBeUndefined();
    expect(column(belowCap, "id")).toEqual([id]);
  });

  // Rows are indexed under the tenant of their stream, even when listed via r.systemScope(): the
  // mode of the db must not redirect the search.
  test("searches the session's tenant, for a systemStream entity the system tenant", async () => {
    const sharedEntity = createEntity({
      name: "pagerSys",
      systemStream: true,
      fields: { title: requiredText },
    });
    const shared = entityStore(stage, sharedEntity);
    await unsafePushTables(stage.unscopedDb, { shared: shared.table });
    const searched: string[] = [];
    const searchAdapter = adapterWith(async (tenantId) => {
      searched.push(tenantId);
      return [];
    });
    const systemDb = createTenantDb({
      db: stage.db,
      tenantId: admin.tenantId,
      mode: "system",
      reason: "test lists rows across tenants through the executor",
    });

    await items.as(admin, tenantDbOf(stage.db, admin)).list({ search: "x" }, { searchAdapter });
    await items.as(admin, systemDb).list({ search: "x" }, { searchAdapter });
    await shared.list({ search: "x" }, { searchAdapter });

    expect(searched).toEqual([admin.tenantId, admin.tenantId, SYSTEM_TENANT_ID]);
  });
});
