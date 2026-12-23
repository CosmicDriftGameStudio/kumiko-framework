// Direct coverage for the executor.list extension:
// offset, totalCount, and the "cursor wins over offset" behavior.
// Before this suite, these three branches were covered only indirectly
// through items-create.integration in the Showcase, which was insufficient
// for framework code used by every app.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { unsafeCreateEntityTable } from "@cosmicdrift/kumiko-testing/stack";
import { asRawClient } from "../../db/query.ts";
import {
  createDateField,
  createEntity,
  createNumberField,
  createTextField,
  SYSTEM_TENANT_ID,
} from "../../engine/index.ts";
import { UnprocessableError } from "../../errors/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { ensureTemporalPolyfill } from "../../time/polyfill.ts";
import { encodeCursor } from "../cursor.ts";
import { createEventStoreExecutor } from "../event-store-executor.ts";
import { withEsMaintenance } from "../queries/es-maintenance.ts";
import { buildEntityTable } from "../table-builder.ts";
import { createTenantDb, type TenantDb } from "../tenant-db.ts";
import { type BunTestDb, createTestDb } from "./query/bun-test-db.ts";

const entity = createEntity({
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
const table = buildEntityTable(entity);

let testDb: BunTestDb;
let tdb: TenantDb;
const admin = TestUsers.admin;
const exec = createEventStoreExecutor(table, entity, { entityName: "pagerItem" });

beforeAll(async () => {
  await ensureTemporalPolyfill();
  testDb = await createTestDb();
  await unsafeCreateEntityTable(testDb.db, entity, "pagerItem");
  tdb = createTenantDb({ db: testDb.db, tenantId: admin.tenantId });
});

afterAll(async () => {
  await testDb.cleanup();
});

beforeEach(async () => {
  await withEsMaintenance(testDb.db, (tx) =>
    asRawClient(tx).unsafe(`TRUNCATE kumiko_events, read_pager_items RESTART IDENTITY CASCADE`),
  );
});

type ListQuery = Parameters<typeof exec.list>[0];

const list = (query: ListQuery) => exec.list(query, admin, tdb);
const listByRank = (query: ListQuery = {}) =>
  list({ limit: 50, sort: "rank", sortDirection: "asc", ...query });
const column = (res: { rows: ReadonlyArray<Record<string, unknown>> }, field: string) =>
  res.rows.map((r) => r[field]);
const idStrings = (res: { rows: ReadonlyArray<Record<string, unknown>> }) =>
  res.rows.map((r) => r["id"] as string);

async function createId(fields: Record<string, unknown>): Promise<string> {
  const created = await exec.create(fields, admin, tdb);
  if (!created.isSuccess) throw new Error("create failed");
  return String(created.data.id);
}

// Creates item-<from> up to item-<to - 1>; rank is the index unless `rankOf` says otherwise.
async function seed(to: number, from = 0, rankOf = (i: number) => i): Promise<void> {
  for (let i = from; i < to; i++) {
    await createId({ title: `item-${String(i).padStart(3, "0")}`, rank: rankOf(i) });
  }
}

describe("event-store-executor.list — offset + totalCount (Tier 2.6d)", () => {
  test("without totalCount: response has NO total field (avoids extra COUNT)", async () => {
    await seed(5);
    const res = await list({ limit: 50 });
    expect(res.rows).toHaveLength(5);
    expect("total" in res).toBe(false);
  });

  test("with totalCount=true: response has total = N", async () => {
    await seed(7);
    const res = await list({ limit: 50, totalCount: true });
    expect(res.rows).toHaveLength(7);
    expect(res.total).toBe(7);
  });

  test("offset paginiert deterministisch (sort=rank asc + offset=2 → rows 3-5)", async () => {
    await seed(10);
    const res = await listByRank({ limit: 3, offset: 2, totalCount: true });
    expect(column(res, "rank")).toEqual([2, 3, 4]);
    expect(res.total).toBe(10);
  });

  test("offset >= total: empty rows, total remains correct", async () => {
    await seed(3);
    const res = await listByRank({ limit: 10, offset: 100, totalCount: true });
    expect(res.rows).toHaveLength(0);
    expect(res.total).toBe(3);
  });

  // A caller mixing cursor pagination with page numbers gets the database-stable cursor.
  test("cursor wins over offset (combination is a caller bug, defensive)", async () => {
    await seed(10);
    const first = await listByRank({ limit: 3 });
    expect(column(first, "rank")).toEqual([0, 1, 2]);
    const cursor = first.nextCursor;
    expect(cursor).not.toBeNull();
    if (cursor === null) return;
    // UUIDv7 ids of the same millisecond need not correlate with `rank`, so this only verifies
    // that there is no offset:50 skip (which would be empty): the cursor filter returns rows.
    const next = await listByRank({ limit: 3, cursor, offset: 50 });
    expect(next.rows.length).toBeGreaterThan(0);
  });

  test("totalCount on empty result: total=0, rows=[]", async () => {
    const res = await list({ limit: 50, totalCount: true });
    expect(res.rows).toHaveLength(0);
    expect(res.total).toBe(0);
  });
});

describe("event-store-executor.list — stable order", () => {
  test("offset paging with identical sort value: no row on both pages, union = all rows", async () => {
    // LIMIT queries use a Top-N heapsort that is not stable across ties, and each offset sorts a
    // differently sized heap: without an id tie-breaker a row can surface on two pages while
    // another is skipped. 10 rows / page 5 was too forgiving and stayed green without the fix.
    const total = 25;
    const pageSize = 3;
    await seed(total, 0, () => 1);
    const page1 = await listByRank({ limit: pageSize, offset: 0 });
    const page2 = await listByRank({ limit: pageSize, offset: pageSize });
    const ids2 = column(page2, "id");
    expect(column(page1, "id").filter((id) => ids2.includes(id))).toHaveLength(0);

    const allIds = new Set<unknown>();
    for (let offset = 0; offset < total; offset += pageSize) {
      const page = await listByRank({ limit: pageSize, offset });
      for (const id of column(page, "id")) allIds.add(id);
    }
    expect(allIds.size).toBe(total);
  });

  test("cursor paging without sort: each row exactly once", async () => {
    // Sequential inserts keep heap order == uuidv7 id order, which hides a missing ORDER BY.
    // Delete half, VACUUM, insert again: the higher ids land in reused earlier pages.
    const client = asRawClient(testDb.db);
    await seed(100);
    await client.unsafe(`DELETE FROM read_pager_items WHERE rank::int % 2 = 1`);
    await client.unsafe(`VACUUM read_pager_items`);
    await seed(150, 100);
    const countRow = await client.unsafe(`SELECT count(*)::int AS c FROM read_pager_items`);
    const total = (countRow as unknown as Array<{ c: number }>)[0]?.c ?? 0;

    const seenIds: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < total + 5; page++) {
      const res = await list({ limit: 3, cursor });
      seenIds.push(...idStrings(res));
      if (res.nextCursor === null) break;
      cursor = res.nextCursor;
    }
    expect(seenIds).toHaveLength(total);
    expect(new Set(seenIds).size).toBe(total);
  });
});

describe("event-store-executor.list — filter (Tier 2.7c)", () => {
  const rank = (op: "eq" | "ne" | "lt" | "gt" | "lte" | "gte", value: number) => ({
    field: "rank",
    op,
    value,
  });
  const rankIn = (value: number[]) => ({ field: "rank", op: "in" as const, value });

  const cases: Array<[string, number, ListQuery, number[]]> = [
    ["filter eq: only the rank=5 row", 10, { filter: rank("eq", 5) }, [5]],
    ["filter ne: all except rank=2", 5, { filter: rank("ne", 2) }, [0, 1, 3, 4]],
    ["filter lt: rank < 3", 6, { filter: rank("lt", 3) }, [0, 1, 2]],
    ["filter gt: rank > 7", 10, { filter: rank("gt", 7) }, [8, 9]],
    ["filter lte: boundary included", 6, { filter: rank("lte", 3) }, [0, 1, 2, 3]],
    ["filter gte: boundary included", 10, { filter: rank("gte", 7) }, [7, 8, 9]],
    ["filter in: rank in [1,3,5]", 10, { filter: rankIn([1, 3, 5]) }, [1, 3, 5]],
    ["filter in with empty array: no match-all trap", 5, { filter: rankIn([]) }, []],
    // The boot validator normally prevents this; returning all rows beats a crash loop.
    [
      "filter unknown-field: silent skip, all rows returned",
      3,
      { filter: { field: "doesNotExist", op: "eq", value: 1 } },
      [0, 1, 2],
    ],
    [
      "filters[] AND: two dynamic filters",
      10,
      { filters: [rank("gt", 2), rank("lt", 6)] },
      [3, 4, 5],
    ],
    ["filters[] in: Faceted-Multi-Select", 10, { filters: [rankIn([2, 4, 8])] }, [2, 4, 8]],
    [
      "static filter AND dynamic filters[] (1 is excluded by gt:2)",
      10,
      { filter: rank("gt", 2), filters: [rankIn([1, 3, 5, 9])] },
      [3, 5, 9],
    ],
    ["filters[] with empty in-array: no match-all", 5, { filters: [rankIn([])] }, []],
  ];

  test.each(cases)("%s", async (_name, count, query, expected) => {
    await seed(count);
    expect(column(await listByRank(query), "rank")).toEqual(expected);
  });

  test("filter lte on dueDate: boundary date included", async () => {
    await createId({ title: "d-1", dueDate: "2026-01-10" });
    await createId({ title: "d-2", dueDate: "2026-02-10" });
    await createId({ title: "d-3", dueDate: "2026-03-10" });
    const res = await list({
      limit: 50,
      sort: "dueDate",
      sortDirection: "asc",
      filter: { field: "dueDate", op: "lte", value: "2026-02-10" },
    });
    expect(column(res, "title")).toEqual(["d-1", "d-2"]);
  });

  test("filters[] gte+lte AND, combined with offset paging: second page is correct", async () => {
    await seed(10);
    const res = await listByRank({
      limit: 2,
      offset: 2,
      totalCount: true,
      filters: [rank("gte", 2), rank("lte", 7)],
    });
    // range gte:2/lte:7 → [2,3,4,5,6,7] (6 rows), page size 2 offset 2 → [4,5]
    expect(column(res, "rank")).toEqual([4, 5]);
    expect(res.total).toBe(6);
  });

  // rank is optional: `ne` used to compile to `rank <> NULL`, which never matches in SQL.
  test("filter ne with value null: matches rows with the field set", async () => {
    await seed(3);
    await createId({ title: "no-rank" });
    const res = await listByRank({ filter: { field: "rank", op: "ne", value: null } });
    expect(column(res, "rank")).toEqual([0, 1, 2]);
  });

  test("filter eq with value null: matches rows with the field unset", async () => {
    await seed(3);
    await createId({ title: "no-rank" });
    const res = await list({ limit: 50, filter: { field: "rank", op: "eq", value: null } });
    expect(column(res, "title")).toEqual(["no-rank"]);
  });

  test("filter + totalCount: COUNT respektiert filter", async () => {
    await seed(10);
    const res = await list({ limit: 50, totalCount: true, filter: rank("lt", 4) });
    expect(res.rows).toHaveLength(4);
    expect(res.total).toBe(4);
  });
});

// defaultEntityQueryHandler passes the searchAdapter through runtimeOptions, because the executor
// has no context adapter available at definition time.
describe("event-store-executor.list — runtime SearchAdapter", () => {
  type Search = (
    tenantId: string,
    query: string,
    options?: { limit?: number },
  ) => Promise<Array<{ entityType: string; entityId: string }>>;

  const noop = async () => {};
  const adapterWith = (search: Search) =>
    ({
      configure: noop,
      index: noop,
      indexBatch: noop,
      remove: noop,
      search,
      reset: noop,
    }) as never;

  const hit = (entityId: string) => ({ entityType: "pagerItem", entityId });

  // Mirrors Meilisearch: a search without an explicit limit returns only 50 hits, and no limit
  // exceeds maxTotalHits.
  const limitHonoringAdapter = (hits: readonly string[], maxTotalHits = Number.POSITIVE_INFINITY) =>
    adapterWith(async (_tenantId, _query, options) =>
      hits.slice(0, Math.min(options?.limit ?? 50, maxTotalHits)).map(hit),
    );

  type SearchList = (
    query: { limit: number; search: string },
    user: typeof admin,
    db: TenantDb,
    options: { searchAdapter: never },
  ) => Promise<unknown>;

  async function searchedTenant(
    executor: { list: SearchList },
    db: TenantDb,
  ): Promise<string | undefined> {
    let searched: string | undefined;
    const searchAdapter = adapterWith(async (tenantId) => {
      searched = tenantId;
      return [];
    });
    await executor.list({ limit: 50, search: "x" }, admin, db, { searchAdapter });
    return searched;
  }

  const search = (term: string, searchAdapter: never, limit = 50) =>
    exec.list({ limit, search: term }, admin, tdb, { searchAdapter });

  test("without searchAdapter: search parameter throws instead of silently doing nothing", async () => {
    await seed(3);
    const call = list({ limit: 50, search: "irgendwas" });
    await expect(call).rejects.toThrow(UnprocessableError);
    await expect(call.catch((e: unknown) => e)).resolves.toMatchObject({
      code: "unprocessable",
      httpStatus: 422,
      details: {
        reason: "search_adapter_not_wired",
        entity: "pagerItem",
        hint: expect.stringContaining("SearchAdapter"),
      },
    });
  });

  test("with runtimeOptions.searchAdapter: search filters by returned IDs", async () => {
    await seed(3);
    const allRows = await list({ limit: 50 });
    const matchedId = allRows.rows[1]?.["id"] as string;
    expect(matchedId).toBeDefined();

    const res = await search(
      "x",
      adapterWith(async () => [hit(matchedId)]),
    );

    expect(res.rows).toHaveLength(1);
    expect(res.rows[0]?.["id"]).toBe(matchedId);
  });

  test("search with more than 50 hits keeps every hit, not just the adapter's default page", async () => {
    const ids: string[] = [];
    for (let i = 0; i < 60; i++) ids.push(await createId({ title: `many-${i}`, rank: i }));

    const res = await search("many", limitHonoringAdapter(ids), 200);

    expect(res.rows).toHaveLength(60);
  });

  test("search that reaches the candidate cap is flagged searchTruncated, below it is not", async () => {
    const realId = await createId({ title: "capped", rank: 1 });
    // Meilisearch caps a response at maxTotalHits (1000) however high the limit is asked.
    const capped = Array.from({ length: 999 }, () => crypto.randomUUID());
    const atCap = await search("everything", limitHonoringAdapter([...capped, realId], 1000));
    expect(atCap.searchTruncated).toBe(true);
    expect(column(atCap, "id")).toEqual([realId]);

    const belowCap = await search(
      "everything",
      limitHonoringAdapter([...capped.slice(0, 998), realId], 1000),
    );
    expect(belowCap.searchTruncated).toBeUndefined();
  });

  test("with search without a match (adapter returns []): empty rows + no DB query", async () => {
    await seed(3);
    const res = await search(
      "no-match",
      adapterWith(async () => []),
    );
    expect(res.rows).toHaveLength(0);
  });

  // Non-systemStream entities are indexed under event.tenantId (= session), even when listed via
  // r.systemScope(): db.mode must not redirect search.
  test("system-mode list: search still uses session tenantId (streamTenantFor)", async () => {
    const systemTdb = createTenantDb({
      db: testDb.db,
      tenantId: admin.tenantId,
      mode: "system",
      reason: "test lists rows across tenants through the executor",
    });
    expect(await searchedTenant(exec, systemTdb)).toBe(admin.tenantId);
  });

  test("tenant-mode list: search still uses session tenantId", async () => {
    expect(await searchedTenant(exec, tdb)).toBe(admin.tenantId);
  });

  test("tenant-mode list: systemStream entity searches SYSTEM_TENANT_ID", async () => {
    const sysEntity = createEntity({
      name: "pagerSys",
      table: "read_pager_sys",
      systemStream: true,
      fields: {
        title: createTextField({ required: true, personal: false, reason: "test_fixture" }),
      },
    });
    await unsafeCreateEntityTable(testDb.db, sysEntity, "pagerSys");
    const sysExec = createEventStoreExecutor(buildEntityTable(sysEntity), sysEntity, {
      entityName: "pagerSys",
    });

    expect(await searchedTenant(sysExec, tdb)).toBe(SYSTEM_TENANT_ID);
  });
});

describe("event-store-executor.list — keyset cursor with custom sort", () => {
  async function collectPages(
    direction: "asc" | "desc",
    pageSize: number,
  ): Promise<{ ids: string[]; iterations: number }> {
    const ids: string[] = [];
    let cursor: string | undefined;
    let iterations = 0;
    while (iterations < 10) {
      iterations++;
      const res = await list({
        limit: pageSize,
        cursor,
        sort: "dueDate",
        sortDirection: direction,
      });
      ids.push(...idStrings(res));
      if (res.nextCursor === null) break;
      cursor = res.nextCursor;
    }
    return { ids, iterations };
  }

  async function expectSweepMatchesReference(
    direction: "asc" | "desc",
    pageSize: number,
    count: number,
  ): Promise<void> {
    const reference = await list({ limit: 50, sort: "dueDate", sortDirection: direction });
    const referenceIds = idStrings(reference);
    expect(referenceIds).toHaveLength(count);

    const { ids, iterations } = await collectPages(direction, pageSize);
    expect(iterations).toBeLessThan(10);
    expect(ids).toEqual(referenceIds);
    expect(new Set(ids).size).toBe(count);
  }

  test("Page 2 no longer duplicates the last row of page 1 or skips the oldest", async () => {
    await createId({ title: "re-1001", dueDate: "2026-01-15" });
    await createId({ title: "re-1002", dueDate: "2026-02-15" });
    await createId({ title: "re-1003", dueDate: "2026-03-15" });
    const newestFirst: ListQuery = { limit: 2, sort: "dueDate", sortDirection: "desc" };

    const page1 = await list(newestFirst);
    expect(column(page1, "title")).toEqual(["re-1003", "re-1002"]);
    expect(page1.nextCursor).not.toBeNull();

    const page2 = await list({
      ...newestFirst,
      cursor: page1.nextCursor ?? undefined,
      totalCount: true,
    });
    expect(column(page2, "title")).toEqual(["re-1001"]);
    expect(column(page2, "title")).not.toContain("re-1003");
    // total reuses the page query's WHERE (cursor boundary included): pins that the boundary's
    // extra param doesn't desync the shared `params` array between the two queries.
    expect(page2.total).toBe(1);
  });

  test.each(["asc", "desc"] as const)(
    "Full sweep with ties (sort=dueDate, %s) exactly matches the reference query",
    async (direction) => {
      // Round-robin seeding decorrelates uuidv7 id order from dueDate order; grouped seeding would
      // let the pre-fix id-only cursor boundary pass by accident.
      const dueDates = ["2026-01-10", "2026-02-10", "2026-03-10", "2026-04-10"];
      for (let i = 0; i < 3; i++) {
        for (const dueDate of dueDates) await createId({ title: `tie-${dueDate}-${i}`, dueDate });
      }

      await expectSweepMatchesReference(direction, 5, 12);
    },
  );

  test.each(["asc", "desc"] as const)(
    "Full sweep with NULL dueDate (%s) exactly matches the reference query",
    async (direction) => {
      const seedPlan: Array<{ title: string; dueDate?: string }> = [
        { title: "n-1" },
        { title: "d-1", dueDate: "2026-01-05" },
        { title: "n-2" },
        { title: "d-2", dueDate: "2026-02-05" },
        { title: "d-3", dueDate: "2026-01-05" },
        { title: "n-3" },
        { title: "d-4", dueDate: "2026-03-05" },
        { title: "n-4" },
        { title: "d-5", dueDate: "2026-02-05" },
      ];
      for (const row of seedPlan) await createId(row);

      await expectSweepMatchesReference(direction, 2, 9);
    },
  );

  test("Backward compatibility: legacy id-only cursor + custom sort does not throw and falls back to the id boundary", async () => {
    const created: string[] = [];
    for (let i = 0; i < 5; i++) {
      created.push(await createId({ title: `legacy-${i}`, dueDate: "2026-05-01" }));
    }
    const legacyCursor = encodeCursor(created[0] as string);

    const call = list({ limit: 50, cursor: legacyCursor, sort: "dueDate" });
    await expect(call).resolves.toBeDefined();

    const returnedIds = idStrings(await call);
    expect(returnedIds).not.toContain(created[0]);
    expect(returnedIds).toEqual(created.slice(1));
  });
});

describe("event-store-executor.list — containsIgnoreCase filter", () => {
  async function titlesMatching(field: string, value: unknown): Promise<string[]> {
    const res = await list({
      limit: 50,
      sort: "title",
      sortDirection: "asc",
      filter: { field, op: "containsIgnoreCase", value },
    });
    return res.rows.map((r) => String(r["title"]));
  }

  test("matches a substring regardless of case and treats LIKE wildcards literally", async () => {
    for (const title of ["Alpha Invoice", "beta INVOICE", "Gamma", "100% done", "100 done"]) {
      await createId({ title, rank: 1 });
    }
    expect(await titlesMatching("title", "invoice")).toEqual(["Alpha Invoice", "beta INVOICE"]);
    expect(await titlesMatching("title", "100%")).toEqual(["100% done"]);
    expect(await titlesMatching("title", "_amma")).toEqual([]);
  });

  test("matches nothing on a non-text field or a non-string needle", async () => {
    await createId({ title: "Alpha", rank: 15 });
    expect(await titlesMatching("rank", "1")).toEqual([]);
    expect(await titlesMatching("title", 5)).toEqual([]);
  });
});

describe("event-store-executor.list — text sort order", () => {
  const exec = createEventStoreExecutor(table, entity, { entityName: "pagerItem" });
  const titles = ["alloq", "Wavect", "Ärger", "xmethod", "Zeta", "WZ-IT", "dreipol"];
  const expectedAscending = ["alloq", "Ärger", "dreipol", "Wavect", "WZ-IT", "xmethod", "Zeta"];

  async function pageTitles(sortDirection: "asc" | "desc"): Promise<string[]> {
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let guard = 0; guard < 10; guard++) {
      const res = await exec.list({ limit: 3, sort: "title", sortDirection, cursor }, admin, tdb);
      for (const row of res.rows) seen.push(String(row["title"]));
      if (res.nextCursor === null) break;
      cursor = res.nextCursor;
    }
    return seen;
  }

  test("ignores case and files umlauts under their base letter, across keyset pages", async () => {
    for (const title of titles) await exec.create({ title, rank: 1 }, admin, tdb);
    expect(await pageTitles("asc")).toEqual(expectedAscending);
    expect(await pageTitles("desc")).toEqual([...expectedAscending].reverse());
  });
});
