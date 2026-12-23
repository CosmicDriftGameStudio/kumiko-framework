import { describe, expect, test } from "bun:test";
import type { EntityTableMeta } from "@cosmicdrift/kumiko-types/entity-table-meta-types";
import type { EscapeHatchReporter, EscapeHatchTarget } from "@cosmicdrift/kumiko-types/handlers";
import type { TenancyBrand } from "@cosmicdrift/kumiko-types/tenancy-brand";
import { createEntity, createTextField } from "../../engine/index.ts";
import { AccessDeniedError } from "../../errors/index.ts";
import { testTenantId } from "../../seeding/seed-users.ts";
import type { DbRunner } from "../connection.ts";
import { defineUnmanagedTable, deriveEntityTableMeta } from "../entity-table-meta.ts";
import { buildEntityTable } from "../table-builder.ts";
import { brandWritable, tableNameOf } from "../table-introspection.ts";
import {
  createTenantDb,
  createUncheckedSystemDb,
  type TenantDb,
  withUnsafeRawGrant,
} from "../tenant-db.ts";
import { unscopedRunner } from "./unscoped-runner.ts";

// db.global()'s runtime + write-gate behaviour. No Postgres needed —
// the stub runner throws on first touch, so a test that reaches it fails loudly
// instead of silently "passing" on an accidental real write.
function stubRunner(unsafe: (sql: string) => Promise<unknown[]>): DbRunner {
  return {
    unsafe,
    begin: async () => {
      throw new Error("begin not used in this test");
    },
  } as DbRunner;
}

const unreachableRunner = () =>
  stubRunner(async () => {
    throw new Error("db.global(): must not touch the DB runner here");
  });

function recordingRunner(rows: unknown[] = []) {
  const statements: string[] = [];
  const db = stubRunner(async (sql) => {
    statements.push(sql);
    return rows;
  });
  return { db, statements };
}

const nameField = () =>
  createTextField({ required: true, personal: false, reason: "test_fixture" });

const tenantEntity = createEntity({
  name: "globalGuardTenantItem",
  table: "fw2855_global_tenant_items",
  fields: { name: nameField() },
});
const tenantEntityTable = buildEntityTable(tenantEntity);
const tenantMeta = deriveEntityTableMeta({ ...tenantEntity, name: "globalGuardTenantMeta" });

const globalManagedEntity = createEntity({
  name: "globalGuardManagedItem",
  table: "fw2855_global_managed_items",
  tenancy: "global",
  fields: { name: nameField() },
});
const globalManagedTable = buildEntityTable(globalManagedEntity);

const globalUnmanagedTable = defineUnmanagedTable({
  tableName: "store_fw2855_global_items",
  tenancy: "global",
  columns: [
    { name: "id", pgType: "uuid", notNull: true, primaryKey: true },
    { name: "name", pgType: "text", notNull: true },
  ],
});

// Regression coverage for the tenancy-brand type hole: an
// EntityDefinition object literal (bypassing createEntity) must not be
// mis-branded "global" just because it lacks a `tenancy` property at all.
const bareLiteralTable = buildEntityTable({
  name: "globalGuardBareLiteral",
  fields: { name: nameField() },
});
const explicitTenantLiteralTable = buildEntityTable({
  name: "globalGuardExplicitTenant",
  tenancy: "tenant",
  fields: { name: nameField() },
});
const explicitGlobalLiteralTable = buildEntityTable({
  name: "globalGuardExplicitGlobal",
  tenancy: "global",
  fields: { name: nameField() },
});

const own = testTenantId(1);
const globalWriterDb = (db: DbRunner, report?: EscapeHatchReporter) =>
  createTenantDb({
    db,
    tenantId: own,
    mode: "tenant",
    grants: {
      globalWrites: { reason: "cross-tenant backfill job", grants: ["globalWrites"] },
      report,
    },
  });

const rawGrantDb = (db: DbRunner, reason = "granted", report?: EscapeHatchReporter) =>
  createTenantDb({
    db,
    tenantId: own,
    mode: "tenant",
    grants: { unsafeRaw: { reason, grants: ["unsafeRaw"] }, report },
  });

const plainDb = (db: DbRunner = unreachableRunner()) => createTenantDb({ db, tenantId: own });

function recordingReporter() {
  const calls: Array<{ kind: string; reason: string; target: EscapeHatchTarget | undefined }> = [];
  const report: EscapeHatchReporter = (kind, reason, target) => {
    calls.push({ kind, reason, target });
  };
  return { report, calls };
}

// Type-only assertions — never invoked, checked by the repo typecheck only.
function typeAssertions(tdb: TenantDb): void {
  // @ts-expect-error db.global() on a "tenant"-tenancy table (default tenancy) is a type error.
  tdb.global(tenantEntityTable);

  // @ts-expect-error an EntityDefinition object literal without a `tenancy` key must not brand "global".
  tdb.global(bareLiteralTable);

  // @ts-expect-error an explicit `tenancy: "tenant"` literal must not brand "global".
  tdb.global(explicitTenantLiteralTable);

  // Compile-positive: an explicit `tenancy: "global"` literal is reachable through db.global().
  void tdb.global(explicitGlobalLiteralTable).selectMany({ name: "x" });

  // Compile-positive: an unmanaged "global" table is fully writable through db.global().
  void tdb.global(globalUnmanagedTable).insertOne({ name: "x" });

  const managedAccessor = tdb.global(globalManagedTable);
  // @ts-expect-error managed global tables stay executor-only — no write methods through db.global() either.
  void managedAccessor.insertOne({ name: "x" });
}
void typeAssertions;

const insertX = (tdb: TenantDb) => tdb.global(globalUnmanagedTable).insertOne({ name: "x" });

describe("TenantDb.global()", () => {
  test("on a tenant-tenancy table throws AccessDeniedError at runtime (erased/unbranded table)", () => {
    const tdb = plainDb();
    expect(() =>
      tdb.global(tenantMeta as unknown as EntityTableMeta & TenancyBrand<"global">),
    ).toThrow(/tenancy: "global"/);
  });

  test("reads on a global table never touch the caller's tenant filter", async () => {
    const { db, statements } = recordingRunner();
    await plainDb(db).global(globalUnmanagedTable).selectMany({ name: "x" });
    expect(statements).toHaveLength(1);
    expect(statements[0]).not.toMatch(/tenant_id/i);
  });

  test("write without escapeHatch rejects before touching the runner", async () => {
    await expect(insertX(plainDb())).rejects.toThrow(/escapeHatch/);
  });

  test("write with an empty-reason escapeHatch rejects before touching the runner", async () => {
    const tdb = createTenantDb({
      db: unreachableRunner(),
      tenantId: own,
      mode: "tenant",
      grants: { globalWrites: { reason: "   ", grants: ["globalWrites"] } },
    });
    await expect(insertX(tdb)).rejects.toThrow(/escapeHatch/);
  });

  test("write with a non-empty escapeHatch reason reaches the runner", async () => {
    const { db, statements } = recordingRunner([{ id: "x" }]);
    await insertX(globalWriterDb(db));
    expect(statements).toHaveLength(1);
  });

  test("writes on an executor-managed entity table reject even with a grant, reads still work", async () => {
    const { db, statements } = recordingRunner();
    const erased = globalWriterDb(db).global(brandWritable(globalManagedTable));
    await expect(erased.insertOne({ name: "x" })).rejects.toThrow(/entity executor/);
    await expect(erased.updateMany({ name: "y" }, { id: "x" })).rejects.toThrow(/entity executor/);
    await expect(erased.deleteMany({ id: "x" })).rejects.toThrow(/entity executor/);
    expect(statements).toHaveLength(0);
    await erased.selectMany({ name: "x" });
    expect(statements).toHaveLength(1);
  });

  test("write with an escapeHatch reports global-write once with the grant's reason", async () => {
    const { report, calls } = recordingReporter();
    await insertX(globalWriterDb(recordingRunner([{ id: "x" }]).db, report));
    expect(calls).toEqual([
      {
        kind: "global-write",
        reason: "cross-tenant backfill job",
        target: { id: tableNameOf(globalUnmanagedTable), tenantId: own },
      },
    ]);
  });

  test("denied global write (no grant) reports nothing", async () => {
    const { report, calls } = recordingReporter();
    const tdb = createTenantDb({
      db: unreachableRunner(),
      tenantId: own,
      mode: "tenant",
      grants: { report },
    });
    await expect(insertX(tdb)).rejects.toThrow();
    expect(calls).toEqual([]);
  });

  test("write with an explicit non-SYSTEM tenantId rejects even with a valid escapeHatch", async () => {
    const table = globalWriterDb(unreachableRunner()).global(globalUnmanagedTable);
    await expect(table.insertOne({ name: "x", tenantId: own })).rejects.toThrow(/SYSTEM/);
  });

  test("tenant-mode updateMany/deleteMany on a global-tenancy table reject instead of silently matching nothing", async () => {
    const tdb = plainDb();
    const erasedTable = brandWritable(globalManagedTable);
    const update = tdb.updateMany(erasedTable, { name: "y" }, { id: "x" });
    await expect(update).rejects.toThrow(/db\.global/);
    await expect(tdb.deleteMany(erasedTable, { id: "x" })).rejects.toThrow(/db\.global/);
  });

  test("plain (non-global) insertOne on a global-tenancy managed table (has tenant_id) with a foreign tenant rejects before touching the runner", async () => {
    // brandWritable on a managed table is deliberate: the runtime guard is under test.
    const insert = plainDb().insertOne(brandWritable(globalManagedTable), { name: "x" });
    await expect(insert).rejects.toThrow(/SYSTEM/);
  });
});

describe("TenantDb.unsafeRaw()", () => {
  test("without a grant throws AccessDeniedError without touching the runner", () => {
    const tdb = plainDb();
    expect(() => tdb.unsafeRawAllTenants()).toThrow(AccessDeniedError);
  });

  test("with a valid grant returns the underlying DbRunner", () => {
    const rawDb = unreachableRunner();
    expect(unscopedRunner(rawGrantDb(rawDb).unsafeRawAllTenants())).toBe(rawDb);
  });

  test("with a valid grant reports unsafe-raw once with the declared reason", () => {
    const { report, calls } = recordingReporter();
    rawGrantDb(unreachableRunner(), "granted", report).unsafeRawAllTenants();
    expect(calls).toEqual([{ kind: "unsafe-raw", reason: "granted", target: undefined }]);
  });

  test("without a grant reports nothing", () => {
    const { report, calls } = recordingReporter();
    const tdb = createTenantDb({
      db: unreachableRunner(),
      tenantId: own,
      mode: "tenant",
      grants: { report },
    });
    expect(() => tdb.unsafeRawAllTenants()).toThrow(AccessDeniedError);
    expect(calls).toEqual([]);
  });
});

describe("withUnsafeRawGrant", () => {
  test("rebinding to a grant makes unsafeRaw work", () => {
    const rawDb = unreachableRunner();
    const tdb = plainDb(rawDb);
    expect(() => tdb.unsafeRawAllTenants()).toThrow(AccessDeniedError);

    const rebound = withUnsafeRawGrant(tdb, {
      reason: "narrower hook grant",
      grants: ["unsafeRaw"],
    });
    expect(unscopedRunner(rebound.unsafeRawAllTenants())).toBe(rawDb);
  });

  test("rebinding to undefined makes unsafeRaw throw, even if the original had a grant", () => {
    const rawDb = unreachableRunner();
    const tdb = rawGrantDb(rawDb, "handler grant");
    expect(unscopedRunner(tdb.unsafeRawAllTenants())).toBe(rawDb);

    const rebound = withUnsafeRawGrant(tdb, undefined);
    expect(() => rebound.unsafeRawAllTenants()).toThrow(AccessDeniedError);
  });

  test("passes an object not built by createTenantDb through unchanged", () => {
    const notATenantDb = { some: "stub" } as unknown as TenantDb;
    expect(withUnsafeRawGrant(notATenantDb, { reason: "x", grants: ["unsafeRaw"] })).toBe(
      notATenantDb,
    );
  });
});

describe("UncheckedSystemDb.unsafeRaw", () => {
  test("throws on an empty or whitespace-only reason", () => {
    const sysDb = createUncheckedSystemDb(plainDb());
    expect(() => sysDb.unsafeRaw("")).toThrow();
    expect(() => sysDb.unsafeRaw("   ")).toThrow();
  });

  test("returns the underlying DbRunner for a non-empty reason", () => {
    const rawDb = unreachableRunner();
    const sysDb = createUncheckedSystemDb(plainDb(rawDb));
    expect(unscopedRunner(sysDb.unsafeRaw("cleanup job"))).toBe(rawDb);
  });

  test("reports unsafe-raw once with the reason", () => {
    const { report, calls } = recordingReporter();
    createUncheckedSystemDb(plainDb(), undefined, report).unsafeRaw("cleanup job");
    expect(calls).toEqual([{ kind: "unsafe-raw", reason: "cleanup job", target: undefined }]);
  });
});

describe("unsafeRaw gate inheritance", () => {
  const denyingGate = (): never => {
    throw new AccessDeniedError({ message: "public_intake_required" });
  };

  type Callback = (tx: DbRunner) => unknown;
  type Driver = {
    begin: (cb: Callback) => Promise<DbRunner>;
    transaction: (cb: Callback) => Promise<DbRunner>;
    reserve: () => Promise<DbRunner>;
  };

  // Mirrors the driver surface that hands out derived handles: begin/transaction/
  // beginDistributed take a callback, reserve resolves to a connection.
  function driverWithDerivedHandles(): DbRunner {
    const handle = { unsafe: async () => [] } as unknown as DbRunner;
    return {
      unsafe: async () => [],
      begin: async (cb: Callback) => cb(handle),
      transaction: async (cb: Callback) => cb(handle),
      beginDistributed: async (_name: string, cb: Callback) => cb(handle),
      reserve: async () => handle,
    } as unknown as DbRunner;
  }

  const systemDb = (db: DbRunner, grants?: Parameters<typeof createTenantDb>[0]["grants"]) =>
    createTenantDb({
      db,
      tenantId: own,
      mode: "system",
      reason: "test builds a system-mode handle to compare with tenant mode",
      grants,
    });

  const cases: Array<[string, (driver: Driver) => Promise<DbRunner>]> = [
    ["begin() handle is gated", (driver) => driver.begin(async (tx) => tx)],
    ["transaction() handle is gated", (driver) => driver.transaction(async (tx) => tx)],
    ["reserve() connection is gated", (driver) => driver.reserve()],
  ];

  test.each(cases)("%s", async (_name, derive) => {
    const tdb = systemDb(driverWithDerivedHandles(), {
      unsafeRaw: { reason: "test: derived handles keep the gate", grants: ["unsafeRaw"] },
      personalDataGate: denyingGate,
    });
    const derived = await derive(tdb.unsafeRawAllTenants() as unknown as Driver);
    const outcome = await systemDb(derived)
      .insertOne(brandWritable(tenantEntityTable), { name: "x" })
      .then(
        () => "inserted",
        (e: unknown) => (e instanceof AccessDeniedError ? "denied" : e),
      );
    expect(outcome).toBe("denied");
  });
});
