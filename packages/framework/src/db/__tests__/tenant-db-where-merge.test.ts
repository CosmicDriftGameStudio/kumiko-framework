import { describe, expect, test } from "bun:test";
import { createEntity, SYSTEM_TENANT_ID } from "../../engine/index.ts";
import { testTenantId } from "../../seeding/seed-users.ts";
import type { TableColumns } from "../dialect.ts";
import { deriveEntityTableMeta } from "../entity-table-meta.ts";
import { brandWritable } from "../table-introspection.ts";
import { createTenantDb, type TenantDb } from "../tenant-db.ts";
import { plainText, recordingRunner, requiredText } from "./unit-stage.ts";

// A caller-supplied `where.tenantId` must never override the enforced tenant scope.

const entity = createEntity({
  name: "mergeItem",
  table: "merge_items",
  fields: { name: requiredText },
});
const table = deriveEntityTableMeta(entity, { source: "unmanaged" });

const own = testTenantId(1);
const foreign = testTenantId(2);

/** The one statement `run` sends through a TenantDb of the own tenant. */
async function statementOf(run: (tdb: TenantDb) => Promise<unknown>) {
  const { db, statements } = recordingRunner();
  await run(createTenantDb({ db, tenantId: own }));
  expect(statements).toHaveLength(1);
  return { sql: statements[0]?.sql ?? "", params: statements[0]?.params ?? [] };
}

type Where = Parameters<TenantDb["selectMany"]>[1];
const selectWhere = (where: Where) => statementOf((tdb) => tdb.selectMany(table, where));

describe("tenant-db WHERE merge: the caller cannot override the tenant scope", () => {
  test("selectMany ignores a foreign where.tenantId and keeps the IN-scope filter", async () => {
    const { sql, params } = await selectWhere({ tenantId: foreign });
    expect(sql).toMatch(/tenant_id" IN /i);
    expect(params).toContain(own);
    expect(params).not.toContain(foreign);
  });

  test("another where predicate is applied alongside the scope", async () => {
    const { sql, params } = await selectWhere({ name: "needle" });
    expect(sql).toMatch(/tenant_id" IN /i);
    expect(params).toContain("needle");
    expect(params).toContain(own);
  });
});

describe("tenant-db WHERE merge: narrowing within the enforced scope", () => {
  test.each<[string, unknown, string[]]>([
    ["= own narrows to own only (excludes SYSTEM reference rows)", own, [own]],
    ["= [own, SYSTEM] keeps both", [own, SYSTEM_TENANT_ID], [own, SYSTEM_TENANT_ID]],
    ["{ in: [own] } narrows to own only, like the plain list", { in: [own] }, [own]],
    [
      "{ in: [foreign] } falls back to the full scope without leaking",
      { in: [foreign] },
      [own, SYSTEM_TENANT_ID],
    ],
    ["{ eq: own } narrows to own only", { eq: own }, [own]],
    ["{ ne: SYSTEM } keeps excluding SYSTEM", { ne: SYSTEM_TENANT_ID }, [own]],
    ["{ notIn: [own] } never leaks own or foreign", { notIn: [own] }, [SYSTEM_TENANT_ID]],
    ["mixed [own, foreign] drops the foreign id", [own, foreign], [own]],
  ])("where.tenantId %s", async (_name, tenantId, bound) => {
    const { params } = await selectWhere({ tenantId });
    const tenantIds = [own, SYSTEM_TENANT_ID, foreign];
    expect(tenantIds.filter((id) => params.includes(id))).toEqual(bound);
  });

  test("empty { in: [] } never widens to the full scope", async () => {
    const { sql, params } = await selectWhere({ tenantId: { in: [] } });
    expect(params).not.toContain(own);
    expect(params).not.toContain(SYSTEM_TENANT_ID);
    expect(sql).toMatch(/FALSE|1 = 0|1=0|IN \(\)/i);
  });
});

// Direct-write stores keep tenantId as a snake_case column-meta entry, not as a
// `table.tenantId` property; a property check once took them for tenant-less.
describe("tenant-db WHERE merge: tables that declare tenantId as a field", () => {
  const metaEntity = createEntity({
    name: "merge-meta-item",
    table: "merge_meta_items",
    fields: { tenantId: requiredText, name: plainText },
  });
  const metaTable = brandWritable(deriveEntityTableMeta(metaEntity));

  test("selectMany still applies the tenant scope", async () => {
    // selectMany types the branded EntityTable shape only, reads normalize both at runtime.
    const columns = metaTable as unknown as TableColumns;
    const { sql, params } = await statementOf((tdb) => tdb.selectMany(columns, { name: "needle" }));
    expect(sql).toMatch(/tenant_id" IN /i);
    expect(params).toContain(own);
    expect(params).not.toContain(foreign);
  });

  test.each<[string, RegExp, (tdb: TenantDb) => Promise<unknown>]>([
    ["updateMany", /UPDATE/i, (tdb) => tdb.updateMany(table, { name: "x" }, { tenantId: foreign })],
    ["deleteMany", /DELETE/i, (tdb) => tdb.deleteMany(table, { tenantId: foreign })],
    [
      "updateMany on a table with tenantId as a field",
      /UPDATE/i,
      (tdb) => tdb.updateMany(metaTable, { name: "x" }, { tenantId: foreign }),
    ],
  ])("%s forces the own tenantId on a foreign where.tenantId", async (_name, verb, write) => {
    const { sql, params } = await statementOf(write);
    expect(sql).toMatch(verb);
    expect(params).toContain(own);
    expect(params).not.toContain(foreign);
  });
});
