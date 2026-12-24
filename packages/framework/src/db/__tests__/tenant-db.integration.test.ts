// What a TenantDb reads and writes: its own tenant's rows, the shared system rows read-only,
// and nothing of another tenant. Runs once per layer, so neither can hide a hole in the other.

import { beforeEach, describe, expect, test } from "bun:test";
import { seedRow, seedRows } from "@cosmicdrift/kumiko-testing/helpers";
import { createEntity, SYSTEM_TENANT_ID } from "../../engine/index.ts";
import { AccessDeniedError } from "../../errors/index.ts";
import { TestUsers, testTenantId } from "../../seeding/seed-users.ts";
import { table as pgTable, serial, text, timestamp } from "../dialect.ts";
import { deriveEntityTableMeta } from "../entity-table-meta.ts";
import { asRawClient, selectMany } from "../query.ts";
import {
  createTenantDb,
  createUncheckedSystemDb,
  type TenantDbGrants,
  withUnsafeRawGrant,
} from "../tenant-db.ts";
import {
  dbStage,
  globalLabelTable,
  labelsIn,
  labelsOf,
  requiredText,
  seedRowPerTenant,
  TENANT_LAYERS,
  tenantDbOf,
} from "./db-stage.ts";

const { admin, otherTenant } = TestUsers;
const itemEntity = createEntity({
  name: "tenantDbItem",
  table: "tenant_db_items",
  systemRowsReadable: true,
  fields: { label: requiredText, status: { ...requiredText, default: "draft" } },
  softDelete: true,
});
const items = deriveEntityTableMeta(itemEntity, { source: "unmanaged" });
const jobRuns = pgTable("tdb_job_runs", {
  id: serial("id").primaryKey(),
  label: text("label").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});
const globals = globalLabelTable("store_tdb_globals");

const rowOf = (label: string, tenantId: string, status = "draft") => ({ label, tenantId, status });
const OWN = rowOf("own", admin.tenantId);
const FOREIGN = rowOf("foreign", otherTenant.tenantId);
const SYSTEM = rowOf("system", SYSTEM_TENANT_ID);
const OWN_ID = { tenantId: admin.tenantId };
const FOREIGN_ID = { tenantId: otherTenant.tenantId };
const own = { label: "own" };
const status = "changed";

describe.each(TENANT_LAYERS)("$layer", ({ applicationRole }) => {
  const stage = dbStage({ applicationRole, tables: [items, jobRuns, globals] });
  const ownDb = () => tenantDbOf(stage.db, admin);
  const foreignDb = () => tenantDbOf(stage.db, otherTenant);
  const systemDb = () =>
    createTenantDb({
      db: stage.db,
      tenantId: admin.tenantId,
      mode: "system",
      reason: "test proves system mode reads and writes across tenants",
    });
  /** All rows of all tenants, past the TenantDb. */
  async function stored() {
    const rows = await selectMany<typeof OWN>(stage.db, items, {}, { orderBy: { col: "label" } });
    return rows.map((row) => rowOf(row.label, row.tenantId, row.status));
  }
  beforeEach(() => seedRowPerTenant(stage.db, items));

  describe("tenant mode", () => {
    test.each([
      ["own rows and system rows", admin, {}, ["own", "own 2", "system"]],
      ["the same for another tenant", otherTenant, {}, ["foreign", "system"]],
      ["those of a condition", admin, { status: "active" }, ["own 2"]],
      ["not the foreign row by name", admin, { label: "foreign" }, []],
      ["its own, asked for a foreign tenantId", otherTenant, OWN_ID, ["foreign", "system"]],
      ["no system rows, asked for its own tenantId", otherTenant, FOREIGN_ID, ["foreign"]],
    ])("select, count and fetchOne: %s", async (_case, user, where, visible) => {
      await ownDb().insertOne(items, { label: "own 2", status: "active" });
      const db = tenantDbOf(stage.db, user);

      expect(await labelsIn(db, items, where)).toEqual(visible);
      expect(await db.count(items, where)).toBe(visible.length);
      const [first] = visible;
      const row = await db.fetchOne(items, { label: first ?? "foreign", ...where });
      expect(row?.["label"]).toBe(first);
    });

    test.each(["foreign", "system"])("changes and deletes no %s row", async (label) => {
      const [row] = await selectMany<{ id: string }>(stage.db, items, { label });

      for (const where of [{ label }, { id: row?.id }]) {
        expect(await ownDb().updateMany(items, { status }, where)).toEqual([]);
        await ownDb().deleteMany(items, where);
      }

      expect(await stored()).toEqual([FOREIGN, OWN, SYSTEM]);
    });

    test("changes and deletes its own rows, also when asked for a foreign tenantId", async () => {
      expect(await ownDb().updateMany(items, { status }, own)).toMatchObject([{ status }]);
      expect(await stored()).toEqual([FOREIGN, { ...OWN, status }, SYSTEM]);

      await ownDb().updateMany(items, { status: "again" }, FOREIGN_ID);
      expect(await stored()).toEqual([FOREIGN, { ...OWN, status: "again" }, SYSTEM]);

      await ownDb().deleteMany(items, FOREIGN_ID);
      expect(await stored()).toEqual([FOREIGN, SYSTEM]);
    });

    test("an insert lands in the own tenant, whatever tenantId it carries", async () => {
      expect(await ownDb().insertOne(items, { label: "new" })).toMatchObject(
        rowOf("new", admin.tenantId),
      );
      const forged = rowOf("forged", testTenantId(999));
      expect(await ownDb().insertOne(items, forged)).toMatchObject({ tenantId: admin.tenantId });
    });

    test("inserts more rows than one statement can bind, all in the own tenant", async () => {
      // Each row binds at least label and tenantId, so 40_000 rows exceed 65_535 parameters.
      const rows = Array.from({ length: 40_000 }, (_, i) =>
        rowOf(`row-${String(i).padStart(5, "0")}`, otherTenant.tenantId, "bulk"),
      );

      expect(await ownDb().insertMany(items, rows)).toHaveLength(40_000);

      expect(await ownDb().count(items, { status: "bulk" })).toBe(40_000);
      const page = { orderBy: { col: "label" }, limit: 2, offset: 3 };
      expect(await ownDb().selectMany(items, { status: "bulk" }, page)).toMatchObject([
        { label: "row-00003", tenantId: admin.tenantId },
        { label: "row-00004", tenantId: admin.tenantId },
      ]);
    });

    test("an update without a condition is refused before it reaches a row", async () => {
      const { updateMany } = ownDb();
      await expect(Reflect.apply(updateMany, undefined, [items, { status }])).rejects.toThrow(
        /without where would mass-update/,
      );
      expect(await stored()).toEqual([FOREIGN, OWN, SYSTEM]);
    });

    test("exposes its tenantId", () => {
      expect(tenantDbOf(stage.db, { tenantId: testTenantId(42) }).tenantId).toBe(testTenantId(42));
    });

    test("a raw select answers with the listed columns only", async () => {
      const rows = asRawClient(stage.db).unsafe(
        `SELECT id, label FROM "tenant_db_items" WHERE label = $1`,
        ["own"],
      );
      expect(await rows).toEqual([{ id: expect.any(String), label: "own" }]);
    });
  });

  describe("system mode", () => {
    test("reads, changes and deletes the rows of every tenant", async () => {
      expect(await labelsIn(systemDb(), items)).toEqual(["foreign", "own", "system"]);
      expect(await systemDb().count(items)).toBe(3);

      const changed = await systemDb().updateMany(items, { status }, { label: "foreign" });
      expect(changed).toMatchObject([{ ...FOREIGN, status }]);

      await systemDb().deleteMany(items, { label: "foreign" });
      expect(await stored()).toEqual([OWN, SYSTEM]);
    });

    test("an insert takes the own tenantId unless it names another", async () => {
      expect(await systemDb().insertOne(items, { label: "x" })).toMatchObject({
        tenantId: admin.tenantId,
      });
      const other = rowOf("y", testTenantId(99));
      expect(await systemDb().insertOne(items, other)).toMatchObject(other);
    });

    test("scopedTo holds it to one tenant again", async () => {
      const scoped = createUncheckedSystemDb(systemDb()).scopedTo(admin.tenantId);

      expect(await labelsIn(scoped, items)).toEqual(["own", "system"]);
      expect(await scoped.insertOne(items, rowOf("new", otherTenant.tenantId))).toMatchObject({
        tenantId: admin.tenantId,
      });
    });
  });

  test("a table without tenantId is neither filtered nor given one", async () => {
    await seedRows(stage.db, jobRuns, [{ label: "a" }, { label: "b" }]);
    const labels = async (where = {}) =>
      (await ownDb().selectMany(jobRuns, where)).map(({ label }) => label).sort();

    const row = await ownDb().insertOne(jobRuns, { label: "c" });
    expect(row).toEqual({ id: 3, label: "c", createdAt: expect.any(Temporal.Instant) });
    expect(await labels()).toEqual(["a", "b", "c"]);
    expect(await labels({ label: "b" })).toEqual(["b"]);

    await ownDb().updateMany(jobRuns, { label: "changed" }, { id: 3 });
    expect(await labels({ id: 3 })).toEqual(["changed"]);
    await ownDb().deleteMany(jobRuns, { id: 3 });
    expect(await labels()).toEqual(["a", "b"]);
  });

  describe("global()", () => {
    const grants: TenantDbGrants = {
      globalWrites: { reason: "test writes a global table", grants: ["globalWrites"] },
    };
    const grantedDb = () => createTenantDb({ db: stage.db, tenantId: admin.tenantId, grants });
    const values = { label: "new" };

    test("every tenant reads the same rows", async () => {
      await seedRows(stage.db, globals, [{ label: "match" }, { label: "match" }, { label: "no" }]);
      const matches = await ownDb().global(globals).selectMany({ label: "match" });

      expect(matches).toHaveLength(2);
      expect(await foreignDb().global(globals).selectMany({ label: "match" })).toEqual(matches);
      expect(await ownDb().global(globals).fetchOne({ label: "no" })).toMatchObject({
        label: "no",
      });
    });

    test("a write needs the grant, also from a hook of a granted handler", async () => {
      const rawGrant = { reason: "test hook reads raw", grants: ["unsafeRaw"] } as const;
      const refused = [ownDb(), withUnsafeRawGrant(grantedDb(), rawGrant)];
      for (const db of refused) {
        await expect(db.global(globals).insertOne(values)).rejects.toThrow(AccessDeniedError);
      }
      expect(await labelsOf(stage.db, globals)).toEqual([]);
    });

    test("with the grant it inserts, changes and deletes", async () => {
      const db = grantedDb().global(globals);

      expect(await db.insertOne(values)).toMatchObject(values);
      expect(await db.updateMany({ label: "changed" }, values)).toMatchObject([
        { label: "changed" },
      ]);
      await db.deleteMany({ label: "changed" });

      expect(await db.selectMany()).toEqual([]);
    });
  });
});

describe("an abort signal", () => {
  const stage = dbStage({ tables: [items] });
  const dbWith = (signal: AbortSignal) =>
    createTenantDb({ db: stage.db, tenantId: admin.tenantId, signal });
  const aborted = { name: "AbortError" };

  test("stops every verb before its statement", async () => {
    await seedRow(stage.db, items, OWN);
    const db = dbWith(AbortSignal.abort());

    await expect(db.selectMany(items)).rejects.toMatchObject(aborted);
    await expect(db.insertOne(items, { label: "new" })).rejects.toMatchObject(aborted);
    await expect(db.updateMany(items, { status }, own)).rejects.toMatchObject(aborted);
    await expect(db.deleteMany(items, own)).rejects.toMatchObject(aborted);
    expect(await selectMany(stage.db, items)).toMatchObject([OWN]);
  });

  test("between two writes keeps the first and stops the second", async () => {
    const controller = new AbortController();
    const db = dbWith(controller.signal);
    await db.insertOne(items, { label: "first" });

    controller.abort();

    await expect(db.insertOne(items, { label: "second" })).rejects.toMatchObject(aborted);
    expect(await labelsOf(stage.db, items)).toEqual(["first"]);
  });

  test("rejects parallel reads with its reason, never synchronously or unhandled", async () => {
    const reason = new DOMException("client gone", "AbortError");
    const db = dbWith(AbortSignal.abort(reason));
    const unhandled: unknown[] = [];
    const onUnhandled = (error: unknown) => unhandled.push(error);
    process.on("unhandledRejection", onUnhandled);
    try {
      const read = async () => (await db.selectMany(items)).length;
      // A throw while the array is built would leave the two reads before it without a handler.
      const reads = Promise.all([read(), read(), db.count(items), db.fetchOne(items, {})]);

      expect(await reads.catch((error: unknown) => error)).toBe(reason);

      // unhandledRejection fires after the microtask queue drains.
      await new Promise((resolve) => setImmediate(resolve));
      expect(unhandled).toStrictEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });
});
