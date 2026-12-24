import { describe, expect, test } from "bun:test";
import { AccessDeniedError, InternalError } from "../../errors/index.ts";
import { testTenantId } from "../../seeding/seed-users.ts";
import { defineUnmanagedTable } from "../entity-table-meta.ts";
import {
  acknowledgeConventionCrossTenant,
  type CreateTenantDbOptions,
  createTenantDb,
  createUncheckedSystemDb,
  scopeTenantDbToTenant,
  type TenantDb,
  withUnsafeRawGrant,
} from "../tenant-db.ts";
import { tenantDbRunner, tenantDbWriteRunner } from "../tenant-db-runner.ts";
import { idColumn, recordingRunner, tenantColumn, unusedRunner } from "./unit-stage.ts";

const noteTable = defineUnmanagedTable({
  tableName: "writes_denied_notes",
  columns: [idColumn, tenantColumn, { name: "title", pgType: "text", notNull: true }],
});
const tenantId = testTenantId(1);
const otherTenant = testTenantId(2);

const deniedDb = (db: CreateTenantDbOptions["db"] = unusedRunner): TenantDb =>
  createTenantDb({
    db,
    tenantId,
    grants: { writesDeniedReason: "without an open transaction" },
  });

describe("TenantDb with writesDeniedReason", () => {
  test("insertOne, updateMany and deleteMany reject without touching the connection", async () => {
    const db = deniedDb();
    await expect(db.insertOne(noteTable, { title: "a" })).rejects.toThrow(InternalError);
    await expect(db.updateMany(noteTable, { title: "b" }, { id: "x" })).rejects.toThrow(
      /ctx\.db\.updateMany: writes are not available without an open transaction/,
    );
    await expect(db.deleteMany(noteTable, { id: "x" })).rejects.toThrow(
      /ctx\.db\.deleteMany: writes are not available/,
    );
  });

  test("reads still reach the connection", async () => {
    const { db, statements } = recordingRunner();
    await deniedDb(db).selectMany(noteTable, {});
    expect(statements).toHaveLength(1);
  });

  test("the runner-based write door is closed, the read door stays open", () => {
    const db = deniedDb();
    expect(() => tenantDbWriteRunner(db, "ctx.db executor create")).toThrow(
      /ctx\.db executor create: writes are not available/,
    );
    expect(tenantDbRunner(db)).toBeDefined();
  });

  const systemDbOf = (db: TenantDb) => createUncheckedSystemDb(db, undefined, () => {});
  test.each<[string, (db: TenantDb) => TenantDb]>([
    [
      "withUnsafeRawGrant",
      (db) => withUnsafeRawGrant(db, { reason: "test grant", grants: ["unsafeRaw"] }),
    ],
    [
      "acknowledgeConventionCrossTenant",
      (db) => acknowledgeConventionCrossTenant(db, "test reason"),
    ],
    [
      "acknowledgeCrossTenant of a system db",
      (db) => systemDbOf(db).acknowledgeCrossTenant("test reason"),
    ],
    ["assertTenantMatch of a system db", (db) => systemDbOf(db).assertTenantMatch(tenantId)],
    ["scopeTenantDbToTenant", (db) => scopeTenantDbToTenant(db, tenantId)],
  ])("stays denied after %s", async (_name, rebind) => {
    const rebound = rebind(deniedDb());
    expect(() => tenantDbWriteRunner(rebound, "write")).toThrow(/writes are not available/);
    await expect(rebound.insertOne(noteTable, { title: "a" })).rejects.toThrow(
      /writes are not available/,
    );
  });

  test("a TenantDb without the grant keeps its write runner", () => {
    const db = createTenantDb({ db: unusedRunner, tenantId });
    expect(tenantDbWriteRunner(db, "write")).toBe(tenantDbRunner(db));
  });
});

test("scopeTenantDbToTenant narrows a system-mode db to the target tenant", async () => {
  const { db, statements } = recordingRunner();
  const systemDb = createTenantDb({
    db,
    tenantId,
    mode: "system",
    reason: "test builds the system-mode source that scopeTenantDbToTenant narrows",
  });
  const scoped = scopeTenantDbToTenant(systemDb, otherTenant);

  expect(scoped.mode).toBe("tenant");
  expect(scoped.tenantId).toBe(otherTenant);
  await scoped.selectMany(noteTable, {});
  expect(statements).toHaveLength(1);
  expect(statements[0]?.sql).toContain("tenant_id");
});

describe("TenantDb.updateMany and the tenant column", () => {
  test("tenant mode rejects tenantId and tenant_id in set before the SQL", async () => {
    const db = createTenantDb({ db: unusedRunner, tenantId });
    await expect(db.updateMany(noteTable, { tenantId: otherTenant }, { id: "x" })).rejects.toThrow(
      AccessDeniedError,
    );
    await expect(
      db.updateMany(noteTable, { tenant_id: otherTenant, title: "b" }, { id: "x" }),
    ).rejects.toThrow(/must not change "tenantId"/);
  });

  test("tenant mode still updates without tenantId in set", async () => {
    const { db, statements } = recordingRunner();
    await createTenantDb({ db, tenantId }).updateMany(noteTable, { title: "b" }, { id: "x" });
    expect(statements).toHaveLength(1);
  });
});
