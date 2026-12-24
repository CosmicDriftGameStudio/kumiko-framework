// Tables the executor manages are written by the executor alone. Every test bypasses the
// compile-time lock on purpose (`brandWritable`), so that only the runtime lock is left.

import { expect, test } from "bun:test";
import { seedRows } from "@cosmicdrift/kumiko-testing/helpers";
import type { DbRunner } from "@cosmicdrift/kumiko-types/db-connection";
import type { EscapeHatchDeclaration } from "@cosmicdrift/kumiko-types/handlers";
import { createEntity, defineFeature } from "../../engine/index.ts";
import { createRegistry } from "../../engine/registry.ts";
import { AccessDeniedError } from "../../errors/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { table as pgTable, text as pgText, uuid as pgUuid } from "../dialect.ts";
import { defineUnmanagedTable } from "../entity-table-meta.ts";
import { isExecutorManagedTable, markExecutorManagedTable } from "../executor-managed-tables.ts";
import {
  asEntityTableMeta,
  deleteMany,
  deleteManyBatched,
  insertOne,
  runInSavepointIfSupported,
  selectMany,
  transaction,
  updateMany,
  upsertOnConflict,
} from "../query.ts";
import { buildEntityTable } from "../table-builder.ts";
import { brandWritable } from "../table-introspection.ts";
import {
  createTenantDataDestroyDb,
  createTenantDb,
  withExecutorManagedWrites,
  withoutExecutorManagedWrites,
} from "../tenant-db.ts";
import { dbStage, plainText } from "./db-stage.ts";

const itemEntity = createEntity({
  name: "managedLockItem",
  table: "read_managed_lock_items",
  fields: { name: plainText },
});
const managedTable = brandWritable(buildEntityTable(itemEntity));

const idColumn = {
  name: "id",
  pgType: "uuid",
  notNull: true,
  primaryKey: true,
  defaultSql: "gen_random_uuid()",
} as const;
const labelColumn = { name: "label", pgType: "text", notNull: true } as const;
const unmanagedTable = defineUnmanagedTable({
  tableName: "store_managed_lock_free",
  columns: [idColumn, { name: "tenant_id", pgType: "uuid", notNull: true }, labelColumn],
});
const globalManagedTable = defineUnmanagedTable({
  tableName: "store_managed_lock_global",
  tenancy: "global",
  columns: [idColumn, labelColumn],
});
markExecutorManagedTable(globalManagedTable);

const stage = dbStage({ entities: [itemEntity], tables: [unmanagedTable, globalManagedTable] });
const { tenantId } = TestUsers.admin;
const reason = "executor-managed-write-lock test";
const unsafeRaw: EscapeHatchDeclaration = { reason, grants: ["unsafeRaw"] };
const globalWrites: EscapeHatchDeclaration = { reason, grants: ["globalWrites"] };

const plant = (...rows: Record<string, unknown>[]) =>
  seedRows(stage.db, managedTable, rows, {
    projectionOnly: "fixture plants a projection row without its event",
  });
const names = async () =>
  (await selectMany<{ name: string }>(stage.db, managedTable, {})).map(({ name }) => name);

async function expectDenied(...writes: readonly Promise<unknown>[]) {
  const outcomes = await Promise.allSettled(writes);
  const areDenied = outcomes.map(
    (outcome) => outcome.status === "rejected" && outcome.reason instanceof AccessDeniedError,
  );
  expect(areDenied).toEqual(writes.map(() => true));
}

test("every free writer refuses a managed table, also in a transaction", async () => {
  await plant({ tenantId, name: "kept" });
  const own = { name: "kept" };
  await expectDenied(
    insertOne(stage.db, managedTable, { tenantId, name: "x" }),
    updateMany(stage.db, managedTable, { name: "y" }, own),
    deleteMany(stage.db, managedTable, own),
    deleteManyBatched(stage.db, managedTable, own, { limit: 10 }),
    upsertOnConflict(stage.db, managedTable, { tenantId, name: "x" }, { conflictKeys: ["id"] }),
  );
  await transaction(stage.db, (tx) =>
    expectDenied(insertOne(tx, managedTable, { tenantId, name: "x" })),
  );
  expect(await names()).toEqual(["kept"]);
});

test("the meta object taken from the table is locked too", async () => {
  const meta = asEntityTableMeta(managedTable);
  if (!meta) throw new Error("the entity table has no meta");
  expect(isExecutorManagedTable(meta)).toBe(true);
  await expectDenied(insertOne(stage.db, brandWritable(meta), { tenantId, name: "x" }));
});

test("a TenantDb refuses managed tables, whatever escape hatch it was granted", async () => {
  await plant({ tenantId, name: "kept" });
  const own = { name: "kept" };
  const tenantDb = createTenantDb({ db: stage.db, tenantId, grants: { unsafeRaw, globalWrites } });
  const globalDb = tenantDb.global(globalManagedTable);
  await expectDenied(
    tenantDb.insertOne(managedTable, { name: "x" }),
    tenantDb.updateMany(managedTable, { name: "y" }, own),
    tenantDb.deleteMany(managedTable, own),
    globalDb.insertOne({ label: "x" }),
    globalDb.updateMany({ label: "y" }, { label: "x" }),
    globalDb.deleteMany({ label: "x" }),
    insertOne(tenantDb.unsafeRawAllTenants(), managedTable, { tenantId, name: "x" }),
  );
  expect(await names()).toEqual(["kept"]);
});

test("a capable runner writes, also in a savepoint and through a TenantDb", async () => {
  const capable = withExecutorManagedWrites(stage.db);
  const add = (db: DbRunner, name: string) => insertOne(db, managedTable, { tenantId, name });

  await add(capable, "direct");
  await transaction(capable, async (tx) => {
    await add(tx, "in-tx");
    await runInSavepointIfSupported(tx, (savepoint) => add(savepoint, "in-savepoint"));
  });
  // Not on `capable`: its system scope would lift row-level security from the TenantDb.
  const capablePool = withExecutorManagedWrites(stage.unscopedDb);
  const tenantDb = createTenantDb({ db: capablePool, tenantId, grants: { unsafeRaw } });
  await tenantDb.insertOne(managedTable, { name: "tenant-db" });
  // The way around the TenantDb stays locked even so.
  await expectDenied(add(tenantDb.unsafeRawAllTenants(), "x"));

  expect(await names()).toEqual(["direct", "in-tx", "in-savepoint", "tenant-db"]);
});

test("wrapping a runner is idempotent and unwrapping returns the inner one", () => {
  const capable = withExecutorManagedWrites(stage.db);
  expect(capable).not.toBe(stage.db);
  expect(withExecutorManagedWrites(capable)).toBe(capable);
  expect(withExecutorManagedWrites(stage.db)).toBe(capable);
  expect(withoutExecutorManagedWrites(capable)).toBe(stage.db);
  expect(withoutExecutorManagedWrites(stage.db)).toBe(stage.db);
});

test("a table registered through r.projection becomes managed", () => {
  const table = pgTable("read_managed_lock_projection", {
    id: pgUuid("id").primaryKey(),
    label: pgText("label").notNull(),
  });
  expect(isExecutorManagedTable(table)).toBe(false);
  createRegistry([
    defineFeature("managedlock", (r) => {
      r.entity(itemEntity);
      r.projection({ name: "item-label", source: "managedLockItem", table, apply: {} });
    }),
  ]);
  expect(isExecutorManagedTable(table)).toBe(true);
});

test("an unmanaged table stays freely writable", async () => {
  const labels = async () =>
    (await selectMany<{ label: string }>(stage.db, unmanagedTable, {})).map(({ label }) => label);
  await insertOne(stage.db, unmanagedTable, { tenantId, label: "free" });
  await updateMany(stage.db, unmanagedTable, { label: "freer" }, { label: "free" });
  await createTenantDb({ db: stage.db, tenantId }).insertOne(unmanagedTable, {
    label: "tenant-db",
  });
  expect((await labels()).sort()).toEqual(["freer", "tenant-db"]);
  expect(await deleteMany(stage.db, unmanagedTable, { label: "freer" })).toBe(1);
  expect(await labels()).toEqual(["tenant-db"]);
});

test("the db that destroys a tenant's data deletes managed rows of that tenant only", async () => {
  await plant(
    { tenantId, name: "own" },
    { tenantId: TestUsers.otherTenant.tenantId, name: "foreign" },
  );
  const destroyDb = createTenantDataDestroyDb({ db: stage.db, tenantId, grants: { unsafeRaw } });

  await deleteMany(destroyDb, managedTable, { name: { in: ["own", "foreign"] } });
  await expectDenied(
    insertOne(destroyDb.unsafeRawAllTenants(), managedTable, { tenantId, name: "x" }),
  );

  expect(await names()).toEqual(["foreign"]);
});
