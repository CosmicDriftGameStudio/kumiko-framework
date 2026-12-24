// The boot check: role attributes plus the policy catalog decide whether "on" or "off" is safe.

import { beforeEach, describe, expect, test } from "bun:test";
import { type KnownTables, knownTablesOf } from "../known-table-names.ts";
import { asRawClient } from "../query.ts";
import { assertRowLevelSecurityBootState } from "../row-level-security-boot-check.ts";
import { unsafePushTables } from "../table-push.ts";
import { dbStage, labelTable } from "./db-stage.ts";

const ITEMS = "store_boot_check_items";
const UNTOUCHED = "store_boot_check_untouched";
const FRAMEWORK = "kumiko_boot_check_items";
const ORPHAN = "read_orphan_items";
const RETIRED = "read_job_runs";
const tableNames = [ITEMS, UNTOUCHED, FRAMEWORK, ORPHAN, RETIRED];
const unmarked = labelTable(ITEMS, { systemRowsReadable: undefined });
const tables = tableNames.map((tableName) => ({ ...unmarked, tableName }));

const known = (has: KnownTables["has"], marked = false): KnownTables => ({
  has,
  readsSystemRows: () => marked,
});
const everything = known(() => true);
const nothing = known(() => false);

const unprotect = (table: string) =>
  `ALTER TABLE "${table}" NO FORCE ROW LEVEL SECURITY, DISABLE ROW LEVEL SECURITY`;
const dropIsolation = `DROP POLICY "kumiko_tenant_isolation" ON "${ITEMS}"`;
const bootMessage = (
  stage: ReturnType<typeof dbStage>,
  mode: "on" | "off",
  knownTables: KnownTables = everything,
) =>
  assertRowLevelSecurityBootState(stage.unscopedDb, mode, knownTables).then(
    () => "boots",
    (error: unknown) => String(error),
  );

describe("over the application role", () => {
  const stage = dbStage({ tables: [] });
  const run = (statement: string) => asRawClient(stage.unscopedDb).unsafe(statement);
  // Every table starts with the policies a push over the application role gives it.
  beforeEach(async () => {
    for (const name of tableNames) await run(`DROP TABLE IF EXISTS "${name}"`);
    await unsafePushTables(stage.unscopedDb, Object.fromEntries(tables.entries()));
  });

  test('"on" boots with every policy applied', async () => {
    expect(await bootMessage(stage, "on")).toBe("boots");
  });

  test.each<[string, string[], RegExp]>([
    [
      "row-level security switched off",
      [unprotect(ITEMS)],
      /store_boot_check_items \(ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY\)/,
    ],
    [
      "a dropped isolation policy",
      [dropIsolation],
      /store_boot_check_items \(policy kumiko_tenant_isolation\)/,
    ],
    [
      "an isolation policy narrowed to SELECT",
      [
        dropIsolation,
        `CREATE POLICY "kumiko_tenant_isolation" ON "${ITEMS}" FOR SELECT USING (true)`,
      ],
      /store_boot_check_items \(policy kumiko_tenant_isolation altered/,
    ],
    [
      "a system read policy on an unmarked table",
      [
        `CREATE POLICY "kumiko_system_tenant_read" ON "${ITEMS}"
          AS PERMISSIVE FOR SELECT TO PUBLIC USING (true)`,
      ],
      /store_boot_check_items \(policy kumiko_system_tenant_read on a table not marked systemRowsReadable/,
    ],
  ])('"on" refuses %s and names only that table', async (_case, ddl, message) => {
    for (const statement of ddl) await run(statement);

    const refusal = await bootMessage(stage, "on");

    expect(refusal).toMatch(message);
    expect(refusal).not.toContain(UNTOUCHED);
  });

  test('"on" refuses a marked table without the system read policy', async () => {
    const marked = known(() => true, true);
    expect(await bootMessage(stage, "on", marked)).toMatch(
      /store_boot_check_items \(policy kumiko_system_tenant_read\)/,
    );
  });

  test('"off" refuses live row-level security and points to the DISABLE migration', async () => {
    const refusal = await bootMessage(stage, "off");
    expect(refusal).toMatch(/store_boot_check_items.*DISABLE ROW LEVEL SECURITY/s);
    expect(refusal).toMatch(/row-level security is still enabled on: .*store_boot_check_items/);
    expect(refusal).toContain("bun kumiko-schema generate");
  });

  describe("groups unprotected tables by their fix", () => {
    const APP = "tables of this app";
    const ORPHANED = "no feature declares";

    test.each([
      [
        "a table of the app",
        ITEMS,
        everything,
        [/tables of this app without it: store_boot_check_items/, /bun kumiko-schema generate/],
        ORPHANED,
      ],
      [
        "a framework table",
        FRAMEWORK,
        everything,
        [/framework tables without it: kumiko_boot_check_items/, /bun kumiko-schema apply/],
        APP,
      ],
      [
        "a table no feature declares",
        ITEMS,
        nothing,
        [
          /no feature declares anymore: store_boot_check_items/,
          /bun kumiko-schema status/,
          /bun \/app\/kumiko\.js schema/,
        ],
        APP,
      ],
      [
        "a retired framework table",
        RETIRED,
        knownTablesOf([]),
        [/no feature declares anymore: read_job_runs/],
        APP,
      ],
    ])("%s", async (_case, table, knownTables, messages, otherGroup) => {
      await run(unprotect(table));
      const refusal = await bootMessage(stage, "on", knownTables);

      for (const message of messages) expect(refusal).toMatch(message);
      expect(refusal).not.toContain(otherGroup);
    });

    test("a table of the app and an orphan each in their own group", async () => {
      await run(unprotect(ITEMS));
      await run(unprotect(ORPHAN));
      const refusal = await bootMessage(
        stage,
        "on",
        known((name) => name === ITEMS),
      );

      expect(refusal).toMatch(/tables of this app without it: store_boot_check_items \([^)]*\)\./);
      expect(refusal).toMatch(/no feature declares anymore: read_orphan_items/);
    });

    test("a live kumiko_ table is known without any feature, a retired one is not", () => {
      const frameworkOnly = knownTablesOf([]);
      expect(frameworkOnly.has("kumiko_events")).toBe(true);
      expect(frameworkOnly.has(RETIRED)).toBe(false);
    });
  });
});

describe("over a superuser", () => {
  const stage = dbStage({ applicationRole: false, tables });

  test('"on" is refused, "off" boots without row-level security', async () => {
    expect(await bootMessage(stage, "on")).toMatch(/SUPERUSER/);
    expect(await bootMessage(stage, "off")).toBe("boots");
  });
});
