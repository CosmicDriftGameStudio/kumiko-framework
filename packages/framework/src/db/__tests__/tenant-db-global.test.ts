import { describe, expect, test } from "bun:test";
import type { EntityTableMeta } from "@cosmicdrift/kumiko-types/entity-table-meta-types";
import type { TenancyBrand } from "@cosmicdrift/kumiko-types/tenancy-brand";
import { createEntity } from "../../engine/index.ts";
import { testTenantId } from "../../seeding/seed-users.ts";
import { defineUnmanagedTable, deriveEntityTableMeta } from "../entity-table-meta.ts";
import { buildEntityTable } from "../table-builder.ts";
import { brandWritable, tableNameOf } from "../table-introspection.ts";
import { type CreateTenantDbOptions, createTenantDb, type TenantDb } from "../tenant-db.ts";
import {
  idColumn,
  recordingReporter,
  recordingRunner,
  requiredText,
  unusedRunner,
} from "./unit-stage.ts";

const fields = { name: requiredText };

const tenantEntity = createEntity({
  name: "globalGuardTenantItem",
  table: "fw2855_global_tenant_items",
  fields,
});
const tenantEntityTable = buildEntityTable(tenantEntity);
const tenantMeta = deriveEntityTableMeta({ ...tenantEntity, name: "globalGuardTenantMeta" });

const globalManagedEntity = createEntity({
  name: "globalGuardManagedItem",
  table: "fw2855_global_managed_items",
  tenancy: "global",
  fields,
});
const globalManagedTable = buildEntityTable(globalManagedEntity);

const globalUnmanagedTable = defineUnmanagedTable({
  tableName: "store_fw2855_global_items",
  tenancy: "global",
  columns: [idColumn, { name: "name", pgType: "text", notNull: true }],
});

// Regression coverage for the tenancy-brand type hole: an
// EntityDefinition object literal (bypassing createEntity) must not be
// mis-branded "global" just because it lacks a `tenancy` property at all.
const bareLiteralTable = buildEntityTable({
  name: "globalGuardBareLiteral",
  fields,
});
const explicitTenantLiteralTable = buildEntityTable({
  name: "globalGuardExplicitTenant",
  tenancy: "tenant",
  fields,
});
const explicitGlobalLiteralTable = buildEntityTable({
  name: "globalGuardExplicitGlobal",
  tenancy: "global",
  fields,
});

const own = testTenantId(1);
const REASON = "cross-tenant backfill job";

const tenantDb = (
  db: CreateTenantDbOptions["db"] = unusedRunner,
  grants?: CreateTenantDbOptions["grants"],
) => createTenantDb({ db, tenantId: own, grants });
const globalWrites = (reason: string) => ({ reason, grants: ["globalWrites"] }) as const;

// Type-only assertions — never invoked, checked by the repo typecheck only.
function typeAssertions(tdb: TenantDb): void {
  // @ts-expect-error db.global() on a "tenant"-tenancy table (default tenancy) is a type error.
  tdb.global(tenantEntityTable);

  // @ts-expect-error an object literal without a `tenancy` key must not brand "global".
  tdb.global(bareLiteralTable);

  // @ts-expect-error an explicit `tenancy: "tenant"` literal must not brand "global".
  tdb.global(explicitTenantLiteralTable);

  // Compile-positive: an explicit `tenancy: "global"` literal is reachable through db.global().
  void tdb.global(explicitGlobalLiteralTable).selectMany({ name: "x" });

  // Compile-positive: an unmanaged "global" table is fully writable through db.global().
  void tdb.global(globalUnmanagedTable).insertOne({ name: "x" });

  const managedAccessor = tdb.global(globalManagedTable);
  // @ts-expect-error managed global tables stay executor-only, through db.global() too.
  void managedAccessor.insertOne({ name: "x" });
}
void typeAssertions;

const insertX = (tdb: TenantDb) => tdb.global(globalUnmanagedTable).insertOne({ name: "x" });

describe("TenantDb.global()", () => {
  test("on a tenant-tenancy table throws at runtime when the brand was erased", () => {
    expect(() =>
      tenantDb().global(tenantMeta as unknown as EntityTableMeta & TenancyBrand<"global">),
    ).toThrow(/tenancy: "global"/);
  });

  test("reads on a global table never touch the caller's tenant filter", async () => {
    const { db, statements } = recordingRunner();
    await tenantDb(db).global(globalUnmanagedTable).selectMany({ name: "x" });
    expect(statements).toHaveLength(1);
    expect(statements[0]?.sql).not.toMatch(/tenant_id/i);
  });

  test.each([
    ["no escapeHatch", undefined],
    ["an escapeHatch without a reason", globalWrites("   ")],
  ])("a write with %s rejects before the SQL and reports nothing", async (_name, grant) => {
    const { report, reports } = recordingReporter();
    const tdb = tenantDb(unusedRunner, { globalWrites: grant, report });
    await expect(insertX(tdb)).rejects.toThrow(/escapeHatch/);
    expect(reports).toEqual([]);
  });

  test("a write with an escapeHatch reaches the runner and is reported once", async () => {
    const { db, statements } = recordingRunner([{ id: "x" }]);
    const { report, reports } = recordingReporter();
    await insertX(tenantDb(db, { globalWrites: globalWrites(REASON), report }));
    expect(statements).toHaveLength(1);
    const target = { id: tableNameOf(globalUnmanagedTable), tenantId: own };
    expect(reports).toEqual([["global-write", REASON, target]]);
  });

  test("writes on an executor-managed table reject even with a grant, reads work", async () => {
    const { db, statements } = recordingRunner();
    const tdb = tenantDb(db, { globalWrites: globalWrites(REASON) });
    const erased = tdb.global(brandWritable(globalManagedTable));
    await expect(erased.insertOne({ name: "x" })).rejects.toThrow(/entity executor/);
    await expect(erased.updateMany({ name: "y" }, { id: "x" })).rejects.toThrow(/entity executor/);
    await expect(erased.deleteMany({ id: "x" })).rejects.toThrow(/entity executor/);
    expect(statements).toHaveLength(0);
    await erased.selectMany({ name: "x" });
    expect(statements).toHaveLength(1);
  });

  test("a write with an explicit non-SYSTEM tenantId rejects despite the escapeHatch", async () => {
    const tdb = tenantDb(unusedRunner, { globalWrites: globalWrites(REASON) });
    const insert = tdb.global(globalUnmanagedTable).insertOne({ name: "x", tenantId: own });
    await expect(insert).rejects.toThrow(/SYSTEM/);
  });
});

describe("plain tenant-mode writes on a global-tenancy table", () => {
  // brandWritable on a managed table is deliberate: the runtime guard is under test.
  const erasedTable = brandWritable(globalManagedTable);

  test("updateMany and deleteMany reject instead of silently matching nothing", async () => {
    const update = tenantDb().updateMany(erasedTable, { name: "y" }, { id: "x" });
    await expect(update).rejects.toThrow(/db\.global/);
    await expect(tenantDb().deleteMany(erasedTable, { id: "x" })).rejects.toThrow(/db\.global/);
  });

  test("insertOne with the caller's own tenant rejects before the SQL", async () => {
    await expect(tenantDb().insertOne(erasedTable, { name: "x" })).rejects.toThrow(/SYSTEM/);
  });
});
