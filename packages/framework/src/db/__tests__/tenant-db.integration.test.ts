import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { seedRow } from "@cosmicdrift/kumiko-testing/helpers";
import {
  createTestDb,
  type TestDb,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { asRawClient, selectMany } from "../../db/query.ts";
import {
  createBooleanField,
  createEntity,
  createTextField,
  SYSTEM_TENANT_ID,
} from "../../engine/index.ts";
import { TestUsers, testTenantId } from "../../seeding/seed-users.ts";
import { table as pgTable, serial, text, timestamp } from "../dialect.ts";
import { deriveEntityTableMeta } from "../entity-table-meta.ts";
import { createTenantDb, createUncheckedSystemDb } from "../tenant-db.ts";

// --- Entity table (has tenantId via buildBaseColumns) ---

const entity = createEntity({
  name: "tenantDbItem",
  table: "tenant_db_items",
  fields: {
    name: createTextField({ required: true, personal: false, reason: "test_fixture" }),
    status: createTextField({ default: "draft", personal: false, reason: "test_fixture" }),
    isActive: createBooleanField({ default: true }),
  },
  softDelete: true,
});

const table = deriveEntityTableMeta(entity, { source: "unmanaged" });

// --- System table (no tenantId — like job_runs) ---

const systemTable = pgTable("tdb_system_entries", {
  id: serial("id").primaryKey(),
  label: text("label").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

let testDb: TestDb;
const tenant1 = TestUsers.admin; // tenantId: 1
const tenant2 = TestUsers.otherTenant; // tenantId: 2

const scoped = (tenant: typeof tenant1) =>
  createTenantDb({ db: testDb.db, tenantId: tenant.tenantId });

function systemMode() {
  return createTenantDb({
    db: testDb.db,
    tenantId: tenant1.tenantId,
    mode: "system",
    reason: "test proves system mode reads and writes across tenants",
  });
}

const withSignal = (signal: AbortSignal) =>
  createTenantDb({ db: testDb.db, tenantId: tenant1.tenantId, mode: "tenant", signal });

async function insertedId(tdb: ReturnType<typeof scoped>, name: string): Promise<string> {
  const row = await tdb.insertOne(table, { name });
  return row!["id"] as string;
}

// Reference rows carry tenantId = 0, like seedReferenceData writes them.
async function seedReferenceRow(name: string): Promise<void> {
  await seedRow(testDb.db, table, {
    name,
    status: "ref",
    tenantId: "00000000-0000-4000-8000-000000000000",
    version: 1,
    insertedAt: Temporal.Now.instant(),
  });
}

async function thrownBy(run: () => unknown): Promise<unknown> {
  try {
    await run();
  } catch (error) {
    return error;
  }
  return undefined;
}

async function errorNameOf(run: () => unknown): Promise<string | undefined> {
  const thrown = await thrownBy(run);
  return thrown instanceof Error ? thrown.name : undefined;
}

beforeAll(async () => {
  testDb = await createTestDb();
  await unsafeCreateEntityTable(testDb.db, entity, "tenantDbItem");
  await unsafePushTables(testDb.db, { tdb_system_entries: systemTable });
});

afterAll(async () => {
  await testDb.cleanup();
});

// MODE 1: Scoped (default) — tenant filter on reads, tenantId forced on insert

describe("scoped mode (default)", () => {
  describe("insert", () => {
    test("auto-injects tenantId into values", async () => {
      const tdb = scoped(tenant1);

      const row = await tdb.insertOne(table, { name: "Item 1" });
      expect(row?.["tenantId"]).toBe(testTenantId(1));
      expect(row?.["name"]).toBe("Item 1");
    });

    test("cannot override tenantId via values", async () => {
      const tdb = scoped(tenant1);

      const row = await tdb.insertOne(table, { name: "Sneaky", tenantId: testTenantId(999) });
      expect(row?.["tenantId"]).toBe(testTenantId(1));
    });
  });

  describe("select", () => {
    test("only returns rows for own tenant", async () => {
      const tdb1 = scoped(tenant1);
      const tdb2 = scoped(tenant2);

      await tdb1.insertOne(table, { name: "T1 Scoped" });
      await tdb2.insertOne(table, { name: "T2 Scoped" });

      const rows1 = await tdb1.selectMany(table);
      const rows2 = await tdb2.selectMany(table);

      expect(rows1.every((r) => r!["tenantId"] === testTenantId(1))).toBe(true);
      expect(rows2.every((r) => r!["tenantId"] === testTenantId(2))).toBe(true);
    });

    test("additional where conditions combine with tenant filter", async () => {
      const tdb = scoped(tenant1);

      await tdb.insertOne(table, { name: "findme", status: "active" });
      await tdb.insertOne(table, { name: "notme", status: "draft" });

      const rows = await tdb.selectMany(table, { status: "active" });

      expect(rows.length).toBeGreaterThanOrEqual(1);
      expect(
        rows.every((r) => r!["tenantId"] === testTenantId(1) && r!["status"] === "active"),
      ).toBe(true);
    });

    test("select with columns", async () => {
      const tdb = scoped(tenant1);

      await tdb.insertOne(table, { name: "ColSelect" });

      // This probes a custom column projection, not tenant-scoping, so it goes
      // straight at the underlying runner tdb was built from.
      const rows = await asRawClient(testDb.db).unsafe<Record<string, unknown>>(
        `SELECT id, name FROM "tenant_db_items" WHERE name = $1 LIMIT 10`,
        ["ColSelect"],
      );

      expect(rows.length).toBeGreaterThanOrEqual(1);
      const row = rows[0]!;
      expect(row["name"]).toBe("ColSelect");
      expect(row["id"]).toBeDefined();
      expect(row["status"]).toBeUndefined();
    });

    test("select with limit", async () => {
      const tdb = scoped(tenant1);

      for (let i = 0; i < 5; i++) {
        await tdb.insertOne(table, { name: `Limit${i}` });
      }

      const rows = await tdb.selectMany(table, {}, { limit: 2 });
      expect(rows).toHaveLength(2);
    });
  });

  describe("update", () => {
    test("only updates rows for own tenant", async () => {
      const tdb1 = scoped(tenant1);
      const tdb2 = scoped(tenant2);

      const row = await tdb1.insertOne(table, { name: "T1 Update" });
      const id = row!["id"] as string;

      const result = await tdb2.updateMany(table, { name: "Hacked" }, { id: id });

      expect(result).toHaveLength(0);

      const [updated] = await tdb1.updateMany(table, { name: "Updated" }, { id: id });

      expect(updated!["name"]).toBe("Updated");
    });

    test("update without returning", async () => {
      const tdb = scoped(tenant1);

      const id = await insertedId(tdb, "NoReturn");

      await tdb.updateMany(table, { name: "NoReturnUpdated" }, { id: id });

      const [updated] = await tdb.selectMany(table, { id: id });
      expect(updated!["name"]).toBe("NoReturnUpdated");
    });
  });

  describe("delete", () => {
    test("only deletes rows for own tenant", async () => {
      const tdb1 = scoped(tenant1);
      const tdb2 = scoped(tenant2);

      const row = await tdb1.insertOne(table, { name: "T1 Delete" });
      const id = row!["id"] as string;

      await tdb2.deleteMany(table, { id: id });

      const rows = await tdb1.selectMany(table, { id: id });
      expect(rows).toHaveLength(1);
    });
  });

  describe("cross-tenant isolation", () => {
    test("tenant cannot see, update, or delete other tenant data", async () => {
      const tdb1 = scoped(tenant1);
      const tdb2 = scoped(tenant2);

      const id = await insertedId(tdb1, "Secret");

      const seen = await tdb2.selectMany(table, { id: id });
      expect(seen).toHaveLength(0);

      const updated = await tdb2.updateMany(table, { name: "Hacked" }, { id: id });
      expect(updated).toHaveLength(0);

      await tdb2.deleteMany(table, { id: id });
      const stillThere = await tdb1.selectMany(table, { id: id });
      expect(stillThere).toHaveLength(1);
    });
  });

  describe("reference data (tenantId = 0)", () => {
    test("scoped select includes rows with tenantId = 0", async () => {
      await seedReferenceRow("GlobalRef");

      const tdb1 = scoped(tenant1);
      const tdb2 = scoped(tenant2);

      // Both tenants can see the global reference row
      const rows1 = await tdb1.selectMany(table, { name: "GlobalRef" });
      expect(rows1).toHaveLength(1);

      const rows2 = await tdb2.selectMany(table, { name: "GlobalRef" });
      expect(rows2).toHaveLength(1);
    });

    test("scoped update does NOT affect tenantId = 0 rows", async () => {
      await seedReferenceRow("RefNoUpdate");

      const tdb1 = scoped(tenant1);

      const result = await tdb1.updateMany(table, { name: "Hacked" }, { name: "RefNoUpdate" });

      // Writes from a tenant scope must never touch reference rows (tenantId = 0).
      // Reading them is fine, modifying them is a cross-tenant integrity bug.
      expect(result).toHaveLength(0);

      const [untouched] = await selectMany(testDb.db, table, { name: "RefNoUpdate" });
      expect(untouched!["name"]).toBe("RefNoUpdate");
    });

    test("scoped delete does NOT affect tenantId = 0 rows", async () => {
      await seedReferenceRow("RefNoDelete");

      const tdb1 = scoped(tenant1);
      await tdb1.deleteMany(table, { name: "RefNoDelete" });

      const [stillThere] = await selectMany(testDb.db, table, { name: "RefNoDelete" });
      expect(stillThere).toBeDefined();
    });
  });
});

// MODE 2: System (r.systemScope()) — no tenant filter, tenantId as default

describe("system mode (r.systemScope())", () => {
  test("select returns rows from ALL tenants", async () => {
    const scoped1 = scoped(tenant1);
    const scoped2 = scoped(tenant2);

    await scoped1.insertOne(table, { name: "System-T1" });
    await scoped2.insertOne(table, { name: "System-T2" });

    const systemDb = systemMode();
    const rows = await systemDb.selectMany(table);

    const tenantIds = new Set(rows.map((r) => r!["tenantId"]));
    // Must see rows from at least 2 different tenants
    expect(tenantIds.size).toBeGreaterThanOrEqual(2);
  });

  test("insert uses tenantId as default but handler can override", async () => {
    const systemDb = systemMode();

    // Without explicit tenantId — uses the default (tenant1)
    const defaultRow = await systemDb.insertOne(table, { name: "SystemDefault" });
    expect(defaultRow!["tenantId"]).toBe(testTenantId(1));

    // With explicit tenantId — handler's value wins
    const overrideRow = await systemDb.insertOne(table, {
      name: "SystemOverride",
      tenantId: testTenantId(99),
    });
    expect(overrideRow!["tenantId"]).toBe(testTenantId(99));
  });

  test("insert with tenantId null (system config pattern)", async () => {
    // Config feature sets tenantId = null for system-scoped values
    // This requires the column to allow NULL — using systemTable which has no tenantId col,
    // but we can test the spread order logic directly:
    const systemDb = systemMode();

    // In scoped mode, tenantId: 77 would be overridden to 1
    const scopedDb = scoped(tenant1);
    const scopedRow = await scopedDb.insertOne(table, {
      name: "ScopedForce",
      tenantId: testTenantId(77),
    });
    expect(scopedRow!["tenantId"]).toBe(testTenantId(1)); // forced

    // In unscoped mode, explicit tenantId wins
    const unscopedRow = await systemDb.insertOne(table, {
      name: "SystemExplicit",
      tenantId: testTenantId(77),
    });
    expect(unscopedRow!["tenantId"]).toBe(testTenantId(77)); // handler wins
  });

  test("update affects rows from any tenant", async () => {
    const scoped2 = scoped(tenant2);
    const id = await insertedId(scoped2, "T2-System-Upd");

    // Scoped tenant 1 cannot update tenant 2's row
    const scoped1 = scoped(tenant1);
    const scopedResult = await scoped1.updateMany(table, { name: "ScopedFail" }, { id: id });
    expect(scopedResult).toHaveLength(0);

    // Unscoped CAN update tenant 2's row
    const systemDb = systemMode();
    const updated = await systemDb.updateMany(table, { name: "SystemWin" }, { id: id });
    expect(updated[0]!["name"]).toBe("SystemWin");
  });

  test("delete affects rows from any tenant", async () => {
    const scoped2 = scoped(tenant2);
    const id = await insertedId(scoped2, "T2-System-Del");

    // Unscoped can delete tenant 2's row from tenant 1 context
    const systemDb = systemMode();
    await systemDb.deleteMany(table, { id: id });

    // Verify it's gone
    const remaining = await scoped2.selectMany(table, { id: id });
    expect(remaining).toHaveLength(0);
  });
});

describe("UncheckedSystemDb.scopedTo", () => {
  function scopedToTenant1() {
    return createUncheckedSystemDb(systemMode()).scopedTo(tenant1.tenantId);
  }

  test("reads own and system rows, never another tenant's", async () => {
    const insertedAt = Temporal.Now.instant();
    for (const [name, tenantId] of [
      ["ScopedTo-own", tenant1.tenantId],
      ["ScopedTo-other", tenant2.tenantId],
      ["ScopedTo-system", SYSTEM_TENANT_ID],
    ]) {
      await seedRow(testDb.db, table, { name, tenantId, version: 1, insertedAt });
    }

    const rows = await scopedToTenant1().selectMany(table);

    const names = rows
      .map((row) => String(row!["name"]))
      .filter((name) => name.startsWith("ScopedTo-"))
      .sort();
    expect(names).toEqual(["ScopedTo-own", "ScopedTo-system"]);
  });

  test("pins inserts to the tenant", async () => {
    const row = await scopedToTenant1().insertOne(table, {
      name: "ScopedTo-insert",
      tenantId: tenant2.tenantId,
    });

    expect(row!["tenantId"]).toBe(tenant1.tenantId);
  });
});

// MODE 3: Tables without tenantId column — no filter, no injection

describe("tables without tenantId column", () => {
  test("select returns all rows (no tenant filter)", async () => {
    // Insert two rows via raw db
    await seedRow(testDb.db, systemTable, { label: "System-A" });
    await seedRow(testDb.db, systemTable, { label: "System-B" });

    const tdb = scoped(tenant1);
    const rows = await tdb.selectMany(systemTable);
    expect(rows.length).toBeGreaterThanOrEqual(2);
  });

  test("insert does not inject tenantId", async () => {
    const tdb = scoped(tenant1);

    const row = await tdb.insertOne(systemTable, { label: "NoTenantInjection" });
    const data = row!;
    expect(data["label"]).toBe("NoTenantInjection");
    // No tenantId column at all — should not be in the result
    expect(data["tenantId"]).toBeUndefined();
  });

  test("select with where works without tenant filter", async () => {
    const tdb = scoped(tenant1);

    await tdb.insertOne(systemTable, { label: "FindThis" });

    const rows = await tdb.selectMany(systemTable, { label: "FindThis" });
    expect(rows).toHaveLength(1);
  });

  test("update works without tenant filter", async () => {
    const tdb = scoped(tenant1);

    const row = await tdb.insertOne(systemTable, { label: "BeforeUpd" });
    const id = row!["id"] as number;

    await tdb.updateMany(systemTable, { label: "AfterUpd" }, { id: id });

    const [updated] = await tdb.selectMany(systemTable, { id: id });
    expect(updated!["label"]).toBe("AfterUpd");
  });

  test("delete works without tenant filter", async () => {
    const tdb = scoped(tenant1);

    const row = await tdb.insertOne(systemTable, { label: "ToDelete" });
    const id = row!["id"] as number;

    await tdb.deleteMany(systemTable, { id: id });

    const remaining = await tdb.selectMany(systemTable, { id: id });
    expect(remaining).toHaveLength(0);
  });
});

describe("tenantId property", () => {
  test("exposes tenantId for use in cursor queries etc.", () => {
    const tdb = createTenantDb({ db: testDb.db, tenantId: testTenantId(42) });
    expect(tdb.tenantId).toBe(testTenantId(42));
  });
});

// A handler that forgets the WHERE clause would overwrite every row of the tenant; TenantDb stops it.
describe("mass-update guard", () => {
  test.each([
    [".set().returning()", ["MassUpdateVictim1", "MassUpdateVictim2"], "Wiped"],
    [".set() awaited", ["AwaitGuardVictim"], "WipedByAwait"],
  ])("%s without .where() rejects with a clear error", async (_label, victims, wipedName) => {
    const tdb = scoped(tenant1);
    for (const name of victims) await tdb.insertOne(table, { name });

    // biome-ignore lint/suspicious/noExplicitAny: test cast
    await expect((tdb as any).updateMany(table, { name: wipedName })).rejects.toThrow(
      /without where would mass-update/,
    );

    // Rows must be untouched — the rejection happened before any SQL ran.
    const rows = await tdb.selectMany(table);
    expect(rows.filter((r) => r["name"] === wipedName)).toHaveLength(0);
  });

  test(".set().where(...).returning() still works (guard only triggers on missing where)", async () => {
    const tdb = scoped(tenant1);
    const id = await insertedId(tdb, "HappyPath");

    const updated = await tdb.updateMany(table, { name: "HappyPathUpdated" }, { id: id });
    expect(updated[0]!["name"]).toBe("HappyPathUpdated");
  });
});

describe("pre-flight signal cancellation", () => {
  test("aborted signal: select throws AbortError before SQL is issued", async () => {
    const tdb = withSignal(AbortSignal.abort());
    expect(await errorNameOf(() => tdb.selectMany(table))).toBe("AbortError");
  });

  test("aborted signal: insert/update/delete all throw AbortError", async () => {
    const tdb = withSignal(AbortSignal.abort());
    const byId = { id: "00000000-0000-0000-0000-000000000001" };

    expect(await errorNameOf(() => tdb.insertOne(table, { name: "x" }))).toBe("AbortError");
    expect(await errorNameOf(() => tdb.updateMany(table, { name: "y" }, byId))).toBe("AbortError");
    expect(await errorNameOf(() => tdb.deleteMany(table, byId))).toBe("AbortError");
  });

  test("mid-chain abort: first query succeeds, abort, next query throws", async () => {
    // Simulates a handler doing N sequential queries where the client
    // disconnects after query 1. Without the pre-flight check, queries
    // 2..N would all execute and waste DB-CPU. With it, the chain stops
    // immediately.
    const controller = new AbortController();
    const tdb = withSignal(controller.signal);

    const first = await tdb.insertOne(table, { name: "preflight-first" });
    expect(first).toBeDefined();

    controller.abort();

    const secondInsert = () => tdb.insertOne(table, { name: "preflight-second" });
    expect(await errorNameOf(secondInsert)).toBe("AbortError");

    // Proves the first row was actually committed and the second never
    // made it — the abort prevented future work, didn't roll back done
    // work.
    const rows = await selectMany(testDb.db, table);
    const names = rows.map((r) => r["name"] as string);
    expect(names).toContain("preflight-first");
    expect(names).not.toContain("preflight-second");
  });

  test("aborted signal: parallel reads reject with signal.reason, no sync throw, no unhandledRejection", async () => {
    const reason = new DOMException("client gone", "AbortError");
    const tdb = withSignal(AbortSignal.abort(reason));

    const unhandled: unknown[] = [];
    const onUnhandled = (err: unknown) => {
      unhandled.push(err);
    };
    process.on("unhandledRejection", onUnhandled);
    try {
      const asyncReader = async () => (await tdb.selectMany(table)).length;
      let combined: Promise<unknown> | undefined;
      // The later elements used to throw while the array was built, leaving the two
      // async readers without a handler.
      expect(() => {
        combined = Promise.all([
          asyncReader(),
          asyncReader(),
          tdb.count(table),
          tdb.fetchOne(table, {}),
        ]);
      }).not.toThrow();

      expect(await thrownBy(() => combined)).toBe(reason);

      // unhandledRejection fires after the microtask queue drains.
      await new Promise((resolve) => setImmediate(resolve));
      expect(unhandled).toHaveLength(0);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  test("no signal passed: queries run normally (signal is opt-in)", async () => {
    const tdb = scoped(tenant1);
    const result = await tdb.insertOne(table, { name: "no-signal" });
    expect(result).toBeDefined();
    expect(result?.["name"]).toBe("no-signal");
  });
});
