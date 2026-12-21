import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  createTestDb,
  type TestDb,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import { createEntity, createTextField } from "../../engine/index.ts";
import { testTenantId } from "../../seeding/seed-users.ts";
import { deriveEntityTableMeta } from "../entity-table-meta.ts";
import { createTenantDb } from "../tenant-db.ts";

const entity = createEntity({
  name: "bulkItem",
  table: "bulk_items",
  fields: { name: createTextField({ required: true, personal: false, reason: "test_fixture" }) },
});
const table = deriveEntityTableMeta(entity, { source: "unmanaged" });

let testDb: TestDb;

beforeAll(async () => {
  testDb = await createTestDb();
  await unsafeCreateEntityTable(testDb.db, entity, "bulkItem");
});

afterAll(async () => {
  await testDb.cleanup();
});

describe("TenantDb.insertMany and selectMany offset", () => {
  test("inserts more rows than one statement can bind, all in the own tenant", async () => {
    const tdb = createTenantDb({ db: testDb.db, tenantId: testTenantId(1) });
    // Each row binds at least name and tenantId, so 40_000 rows exceed 65_535 parameters.
    const rows = Array.from({ length: 40_000 }, (_, i) => ({
      name: `row-${String(i).padStart(5, "0")}`,
      tenantId: testTenantId(2),
    }));

    const inserted = await tdb.insertMany(table, rows);

    expect(inserted).toHaveLength(40_000);
    expect(await tdb.count(table)).toBe(40_000);
    const page = await tdb.selectMany(table, {}, { orderBy: { col: "name" }, limit: 2, offset: 3 });
    expect(page.map((row) => row["name"])).toEqual(["row-00003", "row-00004"]);
  });
});
