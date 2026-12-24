// What `schema generate` and `schema apply` do to the policies of a database that is older than the
// app: one from before row-level security was on, and one that still lets a table's system rows
// be read. Neither may be left to the complaint of the boot check.

import { describe, expect, test } from "bun:test";
import { testDatabaseUrl } from "@cosmicdrift/kumiko-testing/helpers";
import { applicationRoleUrlOf } from "@cosmicdrift/kumiko-testing/stack";
import {
  databaseUrlOf,
  schemaApps,
  schemaFile,
  tableMeta,
} from "../../__tests__/framework-stage.ts";
import { dbStage } from "../../db/__tests__/db-stage.ts";
import { assertRowLevelSecurityBootState } from "../../db/index.ts";
import { readRowLevelSecurityState } from "../../db/queries/rls-catalog.ts";
import { asRawClient } from "../../db/query.ts";

const FRAMEWORK_TABLES = ["kumiko_events", "kumiko_archived_streams", "kumiko_snapshots"];
const SYSTEM_READ_POLICY = "kumiko_system_tenant_read";
const ISOLATION_POLICY = "kumiko_tenant_isolation";

const protectedSchema = (...metas: readonly ReturnType<typeof tableMeta>[]): string =>
  `${schemaFile(...metas)}export const ROW_LEVEL_SECURITY = "on";\n`;

const stage = dbStage();
const newApp = schemaApps(() => applicationRoleUrlOf(testDatabaseUrl(), stage.testDb.dbName));
const stateOf = (table: string) => readRowLevelSecurityState(stage.unscopedDb, "public", table);

// The create functions skip existing tables, so only the re-apply path can heal these.
describe("framework tables created before row-level security was on", () => {
  const newProtectedApp = () => newApp({ "schema.ts": protectedSchema(), "migrations/.keep": "" });
  const bootCheck = () =>
    assertRowLevelSecurityBootState(stage.unscopedDb, "on", {
      has: () => true,
      readsSystemRows: () => false,
    });

  async function stripRowLevelSecurity(): Promise<void> {
    const raw = asRawClient(stage.unscopedDb);
    for (const table of FRAMEWORK_TABLES) {
      await raw.unsafe(`DROP POLICY IF EXISTS ${ISOLATION_POLICY} ON "${table}"`);
      await raw.unsafe(`DROP POLICY IF EXISTS ${SYSTEM_READ_POLICY} ON "${table}"`);
      await raw.unsafe(`ALTER TABLE "${table}" NO FORCE ROW LEVEL SECURITY`);
      await raw.unsafe(`ALTER TABLE "${table}" DISABLE ROW LEVEL SECURITY`);
    }
    await expect(bootCheck()).rejects.toThrow(/kumiko_events/);
  }
  async function expectHealed(): Promise<void> {
    for (const table of FRAMEWORK_TABLES) {
      expect(await stateOf(table)).toMatchObject({ enabled: true, forced: true });
    }
    await bootCheck();
  }

  test("validate reports the missing policies, apply heals them, a second apply changes nothing", async () => {
    const app = newProtectedApp();
    await stripRowLevelSecurity();

    const { code, log, err } = await app.run("validate");
    expect(code).toBe(1);
    const reported = `${log}\n${err}`.split("\n").filter((l) => l.includes("row-level security"));
    for (const part of ["✗ row-level security", "bun kumiko-schema apply", ...FRAMEWORK_TABLES]) {
      expect(reported.join("\n")).toContain(part);
    }

    expect((await app.run("apply")).code).toBe(0);
    await expectHealed();
    const healed = await app.run("validate");
    expect(healed).toMatchObject({ code: 0, log: expect.stringContaining("✓ row-level security") });

    expect((await app.run("apply")).code).toBe(0);
    await expectHealed();
  });

  test("the prod image's apply (no kumiko/schema.ts, features passed) heals in the runtime's default mode", async () => {
    await stripRowLevelSecurity();
    const prodImage = newApp({ "migrations/.keep": "" });
    expect((await prodImage.run("apply", { features: [], kmsSlots: [] })).code).toBe(0);
    await expectHealed();
  });

  test("an explicit rowLevelSecurity option wins over the schema file", async () => {
    const app = newProtectedApp();
    await stripRowLevelSecurity();
    expect((await app.run("apply", { rowLevelSecurity: "off" })).code).toBe(0);
    expect(await stateOf("kumiko_events")).toMatchObject({ enabled: false, forced: false });
    expect((await app.run("apply")).code).toBe(0);
    await expectHealed();
  });

  test("validate does not check the connected role: a superuser on protected tables is green", async () => {
    const asSuperuser = { DATABASE_URL: databaseUrlOf(stage.testDb) };
    const { code, log } = await newProtectedApp().run("validate", undefined, asSuperuser);
    expect(code).toBe(0);
    expect(log).toContain("✓ row-level security");
  });

  test("validate on a database without any table is green", async () => {
    const withoutTables = { DATABASE_URL: databaseUrlOf({ dbName: "postgres" }) };
    const { code } = await newProtectedApp().run("validate", undefined, withoutTables);
    expect(code).toBe(0);
  });
});

test("a table that stops being systemRowsReadable loses the system read policy through generate and apply", async () => {
  const table = "store_upgrade_items";
  const schemaWith = (marker: { readonly systemRowsReadable?: true }) => {
    const { columns } = tableMeta(table);
    const tenantId = { name: "tenant_id", pgType: "uuid", notNull: true };
    const meta = tableMeta(table, [], { source: "unmanaged", ...marker });
    return { "schema.ts": protectedSchema({ ...meta, columns: [...columns, tenantId] }) };
  };
  const policyNames = async () =>
    ((await stateOf(table))?.policies ?? []).map((policy) => policy.name).sort();

  const marked = newApp(schemaWith({ systemRowsReadable: true }));
  expect((await marked.run("generate init")).code).toBe(0);
  expect((await marked.run("apply")).code).toBe(0);
  expect(await policyNames()).toEqual([SYSTEM_READ_POLICY, ISOLATION_POLICY]);

  const unmarked = newApp({ ...schemaWith({}), ...marked.migrations() });
  expect((await unmarked.run("generate unmark")).code).toBe(0);
  const [, unmarkSql] =
    Object.entries(unmarked.migrations() ?? {}).find(([file]) => file.endsWith("_unmark.sql")) ??
    [];
  expect(unmarkSql).toContain(`DROP POLICY IF EXISTS "${SYSTEM_READ_POLICY}" ON "${table}"`);
  expect((await unmarked.run("apply")).code).toBe(0);
  expect(await policyNames()).toEqual([ISOLATION_POLICY]);
});
