// projection-rebuild aborts instead of silently NULLing an already-populated
// blind-index column when this process has no blind-index key configured.
// See assertNoBlindIndexLoss in db/queries/shadow-swap.ts.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { resetBlindIndexKeyForTests } from "@cosmicdrift/kumiko-testing/helpers";
import {
  createTestDb,
  type TestDb,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import {
  computeBlindIndex,
  configureBlindIndexKey,
  decodeBlindIndexKey,
} from "../../crypto/index.ts";
import { createEventStoreExecutor } from "../../db/event-store-executor.ts";
import { withEsMaintenance } from "../../db/queries/es-maintenance.ts";
import { asRawClient } from "../../db/query.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import { createTenantDb, type TenantDb } from "../../db/tenant-db.ts";
import {
  createEntity,
  createRegistry,
  createTextField,
  defineFeature,
} from "../../engine/index.ts";
import { createProjectionStateTable, rebuildProjection } from "../../pipeline/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";

const TEST_KEY_B64 = Buffer.alloc(32, 9).toString("base64");
const TEST_KEY = decodeBlindIndexKey(TEST_KEY_B64);

const personEntity = createEntity({
  name: "person",
  table: "read_bidx_guard_persons",
  fields: {
    email: createTextField({ required: true, personal: "self", find: "exact" }),
  },
});
const personFeature = defineFeature("bidxguardtest", (r) => {
  r.entity(personEntity);
});
const personTable = buildEntityTable(personEntity);
const implicitName = "bidxguardtest:projection:person-entity";

const admin = TestUsers.admin;
let testDb: TestDb;
let tdb: TenantDb;
const registry = createRegistry([personFeature]);
const crud = createEventStoreExecutor(personTable, personEntity, { entityName: "person" });

beforeAll(async () => {
  testDb = await createTestDb();
  await unsafeCreateEntityTable(testDb.db, personEntity, "person");
  await createProjectionStateTable(testDb.db);
  tdb = createTenantDb({ db: testDb.db, tenantId: admin.tenantId });
});

afterAll(async () => {
  await testDb.cleanup();
});

beforeEach(async () => {
  await withEsMaintenance(testDb.db, (tx) =>
    asRawClient(tx).unsafe(
      `TRUNCATE kumiko_events, read_bidx_guard_persons, kumiko_projections RESTART IDENTITY CASCADE`,
    ),
  );
  configureBlindIndexKey(TEST_KEY_B64);
});

afterEach(() => {
  resetBlindIndexKeyForTests();
});

async function rawRow(id: string): Promise<Record<string, unknown>> {
  const rows = await asRawClient(testDb.db).unsafe<Record<string, unknown>>(
    `SELECT * FROM read_bidx_guard_persons WHERE id = $1`,
    [id],
  );
  const row = rows[0];
  if (!row) throw new Error(`no row for ${id}`);
  return row;
}

describe("projection-rebuild blind-index loss guard", () => {
  test("populated bidx column + no key in this process → rebuild throws, live table untouched", async () => {
    const created = await crud.create({ email: "marc@example.com" }, admin, tdb);
    if (!created.isSuccess) throw new Error("create failed");
    const before = await rawRow(String(created.data.id));
    expect(before["email_bidx"]).toBe(computeBlindIndex(TEST_KEY, "marc@example.com"));

    resetBlindIndexKeyForTests();
    await expect(rebuildProjection(implicitName, { db: testDb.db, registry })).rejects.toThrow(
      /KUMIKO_BLIND_INDEX_KEY/,
    );

    const after = await rawRow(String(created.data.id));
    expect(after).toEqual(before);
  });

  test("populated bidx column + a DIFFERENT key in this process → rebuild throws, live table untouched", async () => {
    const created = await crud.create({ email: "marc@example.com" }, admin, tdb);
    if (!created.isSuccess) throw new Error("create failed");
    const before = await rawRow(String(created.data.id));

    resetBlindIndexKeyForTests();
    configureBlindIndexKey(Buffer.alloc(32, 7).toString("base64"));
    await expect(rebuildProjection(implicitName, { db: testDb.db, registry })).rejects.toThrow(
      /differs from the replayed one/,
    );

    expect(await rawRow(String(created.data.id))).toEqual(before);
  });

  test("populated bidx column + key configured → rebuild succeeds, bidx recomputed", async () => {
    const created = await crud.create({ email: "marc@example.com" }, admin, tdb);
    if (!created.isSuccess) throw new Error("create failed");

    await rebuildProjection(implicitName, { db: testDb.db, registry });

    const after = await rawRow(String(created.data.id));
    expect(after["email_bidx"]).toBe(computeBlindIndex(TEST_KEY, "marc@example.com"));
  });

  test("plaintext install (bidx column all NULL, no key) → rebuild does not throw, bidx stays null", async () => {
    resetBlindIndexKeyForTests();
    const created = await crud.create({ email: "marc@example.com" }, admin, tdb);
    if (!created.isSuccess) throw new Error("create failed");
    expect((await rawRow(String(created.data.id)))["email_bidx"]).toBeNull();

    await rebuildProjection(implicitName, { db: testDb.db, registry });

    expect((await rawRow(String(created.data.id)))["email_bidx"]).toBeNull();
  });
});
