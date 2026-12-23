import { describe, expect, test } from "bun:test";
import { createEntity, createTextField } from "../../engine/index.ts";
import { testTenantId } from "../../seeding/seed-users.ts";
import type { DbRunner } from "../connection.ts";
import type { TableColumns } from "../dialect.ts";
import { deriveEntityTableMeta } from "../entity-table-meta.ts";
import { brandWritable } from "../table-introspection.ts";
import { createTenantDb } from "../tenant-db.ts";

// Tenant-isolation: a caller-supplied `where.tenantId` must NEVER override the
// enforced tenant scope. These tests drive the real query-builder against a
// recording fake runner and assert on the emitted SQL + bound values — no
// Postgres needed because the bug lives entirely in the WHERE-object merge.

const entity = createEntity({
  name: "mergeItem",
  table: "merge_items",
  fields: { name: createTextField({ required: true, personal: false, reason: "test_fixture" }) },
});
const table = deriveEntityTableMeta(entity, { source: "unmanaged" });

const own = testTenantId(1);
const foreign = testTenantId(2);

type Captured = { sql: string; values: readonly unknown[] };

function recordingDb(captured: Captured[]): DbRunner {
  return {
    unsafe: async (sql: string, values: readonly unknown[]) => {
      captured.push({ sql, values });
      return Object.assign([] as unknown[], { count: 0 });
    },
    begin: async () => {
      throw new Error("begin not used in these tests");
    },
  } as DbRunner;
}

const SYSTEM = "00000000-0000-4000-8000-000000000000";

function recordingTenantDb() {
  const captured: Captured[] = [];
  const tdb = createTenantDb({ db: recordingDb(captured), tenantId: own });
  return { tdb, captured };
}

type TenantDbUnderTest = ReturnType<typeof recordingTenantDb>["tdb"];

async function selectWhere(where: Parameters<TenantDbUnderTest["selectMany"]>[1]) {
  const { tdb, captured } = recordingTenantDb();
  await tdb.selectMany(table, where);
  return captured;
}

describe("tenant-db WHERE merge — caller cannot override tenant scope", () => {
  test("selectMany ignores a foreign where.tenantId and keeps the IN-scope filter", async () => {
    const captured = await selectWhere({ tenantId: foreign });

    expect(captured).toHaveLength(1);
    // The enforced scope is an IN over [own, SYSTEM_TENANT_ID]; the foreign id
    // must not appear as a sole-equality predicate (the pre-fix bug).
    expect(captured[0]?.sql).toMatch(/tenant_id" IN /i);
    expect(captured[0]?.values).toContain(own);
    expect(captured[0]?.values).not.toContain(foreign);
  });

  test.each<[string, RegExp, (tdb: TenantDbUnderTest) => Promise<unknown>]>([
    ["updateMany", /UPDATE/i, (tdb) => tdb.updateMany(table, { name: "x" }, { tenantId: foreign })],
    ["deleteMany", /DELETE/i, (tdb) => tdb.deleteMany(table, { tenantId: foreign })],
  ])("%s forces own tenantId even when where.tenantId is foreign", async (_, verb, write) => {
    const { tdb, captured } = recordingTenantDb();

    await write(tdb);

    const statement = captured.find((c) => verb.test(c.sql));
    expect(statement).toBeDefined();
    expect(statement?.values).toContain(own);
    expect(statement?.values).not.toContain(foreign);
  });

  test("a non-tenantId where predicate is still applied alongside the scope", async () => {
    const captured = await selectWhere({ name: "needle" });

    expect(captured[0]?.sql).toMatch(/tenant_id" IN /i);
    expect(captured[0]?.values).toContain("needle");
    expect(captured[0]?.values).toContain(own);
  });
});

describe("tenant-db WHERE merge — narrowing within the enforced scope", () => {
  test.each<[string, unknown, string[], string[]]>([
    ["= own narrows to own only (excludes SYSTEM reference rows)", own, [own], [SYSTEM]],
    ["= [own, SYSTEM] keeps both", [own, SYSTEM], [own, SYSTEM], []],
    ["{ in: [own] } narrows to own only, like the plain list", { in: [own] }, [own], [SYSTEM]],
    [
      "{ in: [foreign] } falls back to the full scope without leaking",
      { in: [foreign] },
      [own, SYSTEM],
      [foreign],
    ],
    ["{ eq: own } narrows to own only", { eq: own }, [own], [SYSTEM]],
    ["{ ne: SYSTEM } keeps excluding SYSTEM", { ne: SYSTEM }, [own], [SYSTEM]],
    ["{ notIn: [own] } never leaks own or foreign", { notIn: [own] }, [SYSTEM], [own, foreign]],
    ["mixed [own, foreign] drops the foreign id", [own, foreign], [own], [foreign]],
  ])("where.tenantId %s", async (_, tenantId, bound, absent) => {
    const captured = await selectWhere({ tenantId });

    for (const id of bound) expect(captured[0]?.values).toContain(id);
    for (const id of absent) expect(captured[0]?.values).not.toContain(id);
  });

  test("empty { in: [] } never widens to the full scope", async () => {
    const captured = await selectWhere({ tenantId: { in: [] } });

    expect(captured[0]?.values).not.toContain(own);
    expect(captured[0]?.values).not.toContain(SYSTEM);
    expect(captured[0]?.sql).toMatch(/FALSE|1 = 0|1=0|IN \(\)/i);
  });
});

// Root-cause regression for the cross-tenant leak fixed in hasTenantColumn:
// unmanaged direct-write stores (deriveEntityTableMeta, e.g. userSessionTable,
// apiTokenTable) store tenantId as a snake_case column-meta entry, not a
// direct `table.tenantId` property — a naive property check silently treated
// them as tenant-less and skipped the WHERE-scope entirely.
describe("tenant-db WHERE merge — unmanaged EntityTableMeta tables (deriveEntityTableMeta)", () => {
  const unmanagedEntity = createEntity({
    name: "merge-meta-item",
    table: "merge_meta_items",
    fields: {
      tenantId: createTextField({ required: true, personal: false, reason: "test_fixture" }),
      name: createTextField({ personal: false, reason: "test_fixture" }),
    },
  });
  const unmanagedTable = brandWritable(deriveEntityTableMeta(unmanagedEntity));

  test("selectMany still applies the tenant scope (pre-fix: no WHERE at all)", async () => {
    const { tdb, captured } = recordingTenantDb();

    // selectMany's Table param types the branded-EntityTable shape only;
    // EntityTableMeta reads work identically at runtime (both normalize via
    // asEntityTableMeta) — same unbranded-view cast as `table` above.
    await tdb.selectMany(unmanagedTable as unknown as TableColumns, { name: "needle" });

    expect(captured[0]?.sql).toMatch(/tenant_id" IN /i);
    expect(captured[0]?.values).toContain(own);
    expect(captured[0]?.values).not.toContain(foreign);
  });

  test("updateMany still forces own tenantId (pre-fix: no scope on writes either)", async () => {
    const { tdb, captured } = recordingTenantDb();

    await tdb.updateMany(unmanagedTable, { name: "x" }, { tenantId: foreign });

    const update = captured.find((c) => /UPDATE/i.test(c.sql));
    expect(update?.values).toContain(own);
    expect(update?.values).not.toContain(foreign);
  });
});
