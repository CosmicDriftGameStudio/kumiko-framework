import { afterAll, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { EntityTableMeta } from "../entity-table-meta.ts";
import {
  type GenerateMigrationOutput,
  generateMigration,
  loadSnapshotJson,
  writeSnapshotJson,
} from "../migrate-generator.ts";
import { describeRowLevelSecurityDifference } from "../queries/rls-catalog.ts";
import { renderTableDdl, renderTablesDdl } from "../render-ddl.ts";
import {
  isTableRowLevelSecurityRecord,
  type RowLevelSecurityMode,
  renderCreatePolicy,
  renderDisableRowLevelSecurity,
  renderEnableRowLevelSecurity,
  renderRowLevelSecurityFlags,
  renderTableRowLevelSecurityDdl,
  rowLevelSecurityByTable,
  tenantRowLevelSecurityFor,
} from "../render-rls-ddl.ts";
import { tableMeta, tenantColumn, withTempDir } from "./unit-stage.ts";

const tenantTable = (tableName: string, overrides: Partial<EntityTableMeta> = {}) =>
  tableMeta(tableName, [tenantColumn], overrides);
const textTenantColumn = { ...tenantColumn, pgType: "text" } as const;
const items = tenantTable("store_items");
const globalTable = tableMeta("store_global");

const policyNamed = (name: string) =>
  ({ name, command: "ALL", kind: "PERMISSIVE", rolesSql: "PUBLIC", using: "true" }) as const;

describe("renderTableRowLevelSecurityDdl", () => {
  const SYSTEM = "00000000-0000-4000-8000-000000000000";
  const currentTenant = "NULLIF(current_setting('kumiko.tenant_id', true), '')";
  const isolation =
    `"tenant_id" = ${currentTenant}::uuid ` + "OR current_setting('kumiko.scope', true) = 'system'";
  const isolationPolicy = [
    `DROP POLICY IF EXISTS "kumiko_tenant_isolation" ON "store_items";`,
    `CREATE POLICY "kumiko_tenant_isolation" ON "store_items" AS PERMISSIVE FOR ALL TO PUBLIC ` +
      `USING (${isolation}) WITH CHECK (${isolation});`,
  ];
  const systemReadPolicy = [
    `DROP POLICY IF EXISTS "kumiko_system_tenant_read" ON "store_items";`,
    `CREATE POLICY "kumiko_system_tenant_read" ON "store_items" AS PERMISSIVE FOR SELECT ` +
      `TO PUBLIC USING ("tenant_id" = '${SYSTEM}'::uuid AND ${currentTenant} IS NOT NULL);`,
  ];
  const enableAndForce = [
    `ALTER TABLE "store_items" ENABLE ROW LEVEL SECURITY;`,
    `ALTER TABLE "store_items" FORCE ROW LEVEL SECURITY;`,
  ];

  test("an unmarked table gets the isolation policy and no system read policy", () => {
    expect(renderTableRowLevelSecurityDdl(items)).toEqual([...isolationPolicy, ...enableAndForce]);
  });

  test("a table with readable system rows gets both, before ENABLE and FORCE", () => {
    const marked = tenantTable("store_items", { systemRowsReadable: true });
    expect(renderTableRowLevelSecurityDdl(marked)).toEqual([
      ...isolationPolicy,
      ...systemReadPolicy,
      ...enableAndForce,
    ]);
  });

  test("casts to text for a text tenant_id", () => {
    const statements = renderTableRowLevelSecurityDdl(
      tableMeta("store_text", [textTenantColumn], { systemRowsReadable: true }),
    );
    expect(statements[1]).toContain(`::text OR current_setting`);
    expect(statements[3]).toContain(`'${SYSTEM}'::text AND`);
    expect(statements.join("\n")).not.toContain("::uuid");
  });

  test("renders nothing for a table without tenant_id", () => {
    expect(renderTableRowLevelSecurityDdl(globalTable)).toEqual([]);
    expect(tenantRowLevelSecurityFor(globalTable)).toBeUndefined();
  });

  test("quotes table names containing a double quote", () => {
    const statements = renderTableRowLevelSecurityDdl(tenantTable('odd"name'));
    expect(statements).toHaveLength(4);
    expect(statements.every((s) => s.includes(`"odd""name"`))).toBe(true);
  });
});

describe("renderTableDdl with rowLevelSecurity", () => {
  test("on appends the policy statements to the plain DDL", () => {
    expect(renderTableDdl(items, { rowLevelSecurity: "on" })).toEqual([
      ...renderTableDdl(items),
      ...renderTableRowLevelSecurityDdl(items),
    ]);
  });

  test("without option and with off the output is the plain DDL", () => {
    const plain = renderTableDdl(items);
    expect(plain).toHaveLength(1);
    expect(renderTableDdl(items, { rowLevelSecurity: "off" })).toEqual(plain);
    expect(renderTablesDdl([items, globalTable])).toEqual([
      ...plain,
      ...renderTableDdl(globalTable),
    ]);
  });

  test("renderTablesDdl passes the mode to every table", () => {
    const shared = tenantTable("store_shared", { systemRowsReadable: true });
    const statements = renderTablesDdl([items, globalTable, shared], { rowLevelSecurity: "on" });
    expect(statements.filter((s) => s.startsWith("CREATE POLICY"))).toHaveLength(3);
  });
});

describe("policy helpers", () => {
  test("rowLevelSecurityByTable keeps only tables with a spec", () => {
    const byTable = rowLevelSecurityByTable([tenantTable("b"), globalTable, tenantTable("a")]);
    expect(Object.keys(byTable)).toEqual(["b", "a"]);
  });

  test("renderCreatePolicy omits missing USING and WITH CHECK", () => {
    expect(
      renderCreatePolicy('public."t"', {
        name: "p",
        command: "UPDATE",
        kind: "RESTRICTIVE",
        rolesSql: "app_role",
      }),
    ).toBe(`CREATE POLICY "p" ON public."t" AS RESTRICTIVE FOR UPDATE TO app_role;`);
  });

  test("renderRowLevelSecurityFlags renders both directions", () => {
    expect(renderRowLevelSecurityFlags('"t"', { enabled: false, forced: false })).toEqual([
      `ALTER TABLE "t" DISABLE ROW LEVEL SECURITY;`,
      `ALTER TABLE "t" NO FORCE ROW LEVEL SECURITY;`,
    ]);
  });

  test("enable drops policies that vanished from the new spec", () => {
    const previous = { policies: [policyNamed("old"), policyNamed("kept")] };
    const next = { policies: [policyNamed("kept")] };
    const statements = renderEnableRowLevelSecurity('"t"', next, previous);
    expect(statements[0]).toBe(`DROP POLICY IF EXISTS "old" ON "t";`);
    expect(statements.filter((s) => s.startsWith("CREATE POLICY"))).toHaveLength(1);
    expect(statements.slice(-2)).toEqual([
      `ALTER TABLE "t" ENABLE ROW LEVEL SECURITY;`,
      `ALTER TABLE "t" FORCE ROW LEVEL SECURITY;`,
    ]);
  });

  test("disable drops policies and unforces before disabling", () => {
    expect(renderDisableRowLevelSecurity('"t"', { policies: [policyNamed("p")] })).toEqual([
      `DROP POLICY IF EXISTS "p" ON "t";`,
      `ALTER TABLE "t" NO FORCE ROW LEVEL SECURITY;`,
      `ALTER TABLE "t" DISABLE ROW LEVEL SECURITY;`,
    ]);
  });
});

describe("generateMigration with row level security", () => {
  // The SQL header carries the time, and one test compares two migrations byte by byte.
  beforeEach(() => setSystemTime(new Date("2026-01-01T00:00:00.000Z")));
  afterAll(() => setSystemTime());

  const orders = tenantTable("store_orders");

  function generate(
    metas: readonly EntityTableMeta[],
    prev: Pick<GenerateMigrationOutput, "snapshot"> | null,
    rowLevelSecurity?: RowLevelSecurityMode,
  ) {
    const prevSnapshot = prev?.snapshot ?? null;
    return generateMigration({
      metas,
      prevSnapshot,
      name: "step",
      sequenceNumber: 2,
      rowLevelSecurity,
    });
  }

  test("off is byte-identical to calling without the option and writes no snapshot key", () => {
    const plain = generate([items, globalTable], null);
    const off = generate([items, globalTable], null, "off");
    expect(off.sqlContent).toBe(plain.sqlContent);
    expect(off.snapshot).toEqual(plain.snapshot);
    expect(Object.hasOwn(off.snapshot, "rowLevelSecurity")).toBe(false);
    expect(off.rowLevelSecurityChanges).toEqual([]);
    expect(plain.sqlContent).not.toContain("POLICY");
  });

  test("on writes an RLS section for every tenant table of the initial migration", () => {
    const { snapshot, sqlContent } = generate([items, globalTable, orders], null, "on");
    expect(sqlContent).toContain("-- === Row level security ===");
    expect(sqlContent).toContain("-- store_items");
    expect(sqlContent).toContain("-- store_orders");
    expect(sqlContent).not.toContain("-- store_global\n");
    expect(sqlContent).toContain(`ALTER TABLE "store_items" FORCE ROW LEVEL SECURITY;`);
    expect(Object.keys(snapshot.rowLevelSecurity ?? {})).toEqual(["store_items", "store_orders"]);
    expect(Object.keys(snapshot).at(-1)).toBe("rowLevelSecurity");
    expect(sqlContent.indexOf("-- === New tables ===")).toBeLessThan(
      sqlContent.indexOf("-- === Row level security ==="),
    );
  });

  test("on to on without changes detects no schema changes", () => {
    const second = generate([items], generate([items], null, "on"), "on");
    expect(second.rowLevelSecurityChanges).toEqual([]);
    expect(second.sqlContent).toContain("-- No schema changes detected.");
  });

  test("off to on enables RLS on the existing table", () => {
    const second = generate([items], generate([items], null, "off"), "on");
    expect(second.rowLevelSecurityChanges.map((c) => c.kind)).toEqual(["enable"]);
    expect(second.sqlContent).toContain(`ALTER TABLE "store_items" ENABLE ROW LEVEL SECURITY;`);
    expect(second.sqlContent).not.toContain("No schema changes");
  });

  test("on to off disables RLS with a warning, and in one section", () => {
    const second = generate([items], generate([items], null, "on"), "off");
    expect(second.rowLevelSecurityChanges.map((c) => c.kind)).toEqual(["disable"]);
    expect(second.sqlContent).toContain("-- WARN: row level security switched off");
    expect(second.sqlContent).toContain(
      `DROP POLICY IF EXISTS "kumiko_tenant_isolation" ON "store_items";`,
    );
    expect(second.sqlContent).toContain(`ALTER TABLE "store_items" NO FORCE ROW LEVEL SECURITY;`);
    expect(second.sqlContent).toContain(`ALTER TABLE "store_items" DISABLE ROW LEVEL SECURITY;`);
    expect(second.sqlContent).not.toContain("(pre)");
    expect(Object.hasOwn(second.snapshot, "rowLevelSecurity")).toBe(false);
  });

  test("a recreated managed table enables RLS again", () => {
    const managed = { source: "managed" } as const;
    const extraColumn = { name: "extra", pgType: "text", notNull: true } as const;
    const first = generate([tenantTable("read_items", managed)], null, "on");
    const after = tableMeta("read_items", [tenantColumn, extraColumn], managed);
    const { rowLevelSecurityChanges, sqlContent } = generate([after], first, "on");
    expect(sqlContent).toContain(`DROP TABLE IF EXISTS "read_items";`);
    expect(rowLevelSecurityChanges).toHaveLength(1);
    expect(rowLevelSecurityChanges[0]).toMatchObject({ kind: "enable", tableName: "read_items" });
    expect(rowLevelSecurityChanges[0]).not.toHaveProperty("previous");
    expect(sqlContent).toContain(`ALTER TABLE "read_items" FORCE ROW LEVEL SECURITY;`);
  });

  test("a changed spec drops the policy that disappeared", () => {
    const { snapshot } = generate([items], null, "on");
    const current = snapshot.rowLevelSecurity?.["store_items"]?.policies ?? [];
    const rowLevelSecurity = {
      store_items: { policies: [...current, policyNamed("legacy_policy")] },
    };
    const stale = { snapshot: { ...snapshot, rowLevelSecurity } };
    const { sqlContent } = generate([items], stale, "on");
    expect(sqlContent).toContain(`DROP POLICY IF EXISTS "legacy_policy" ON "store_items";`);
    expect(sqlContent).not.toContain(`CREATE POLICY "legacy_policy"`);
  });

  test("a tenant_id type change drops the old policies before ALTER COLUMN TYPE", () => {
    const first = generate([tableMeta("store_items", [textTenantColumn])], null, "on");
    const sql = generate([items], first, "on").sqlContent;
    const dropAt = sql.indexOf(`DROP POLICY IF EXISTS "kumiko_tenant_isolation" ON "store_items";`);
    const alterAt = sql.indexOf(`ALTER COLUMN "tenant_id" TYPE`);
    expect(alterAt).toBeGreaterThan(-1);
    expect(dropAt).toBeGreaterThan(-1);
    expect(dropAt).toBeLessThan(alterAt);
    expect(sql).toContain("-- === Row level security (pre) ===");
    expect(sql).toContain(`CREATE POLICY "kumiko_tenant_isolation" ON "store_items"`);
  });

  test("a dropped table produces no RLS statements", () => {
    const second = generate([items], generate([items, orders], null, "on"), "on");
    expect(second.diff.droppedTables).toEqual(["store_orders"]);
    expect(second.rowLevelSecurityChanges).toEqual([]);
    expect(second.sqlContent).not.toContain("Row level security");
  });

  test("the snapshot survives writeSnapshotJson and loadSnapshotJson", () => {
    const { snapshot } = generate([items], null, "on");
    const loaded = withTempDir((dir) => {
      const path = join(dir, "snapshot.json");
      writeSnapshotJson(path, snapshot);
      return loadSnapshotJson(path);
    });
    expect(loaded).toEqual(snapshot);
  });

  test("a malformed rowLevelSecurity block makes loadSnapshotJson throw", () => {
    const rowLevelSecurity = { store_items: { policies: [{ name: "p", command: "TRUNCATE" }] } };
    withTempDir((dir) => {
      const path = join(dir, "snapshot.json");
      writeFileSync(path, JSON.stringify({ version: 1, tables: [], rowLevelSecurity }));
      expect(() => loadSnapshotJson(path)).toThrow(/malformed/);
    });
  });
});

describe("isTableRowLevelSecurityRecord", () => {
  test("accepts generated specs", () => {
    expect(isTableRowLevelSecurityRecord(rowLevelSecurityByTable([items]))).toBe(true);
    expect(isTableRowLevelSecurityRecord({})).toBe(true);
  });

  const withPolicy = (policy: object) => ({ a: { policies: [policy] } });
  test.each<[string, unknown]>([
    ["non-object", 5],
    ["entry without policies", { a: {} }],
    ["unknown command", withPolicy({ ...policyNamed("p"), command: "TRUNCATE" })],
    ["unknown kind", withPolicy({ ...policyNamed("p"), kind: "MAYBE" })],
    ["non-string using", withPolicy({ ...policyNamed("p"), using: 1 })],
    ["missing name", withPolicy({ command: "ALL", kind: "PERMISSIVE", rolesSql: "x" })],
  ])("rejects %s", (_label, value) => {
    expect(isTableRowLevelSecurityRecord(value)).toBe(false);
  });
});

describe("describeRowLevelSecurityDifference", () => {
  const policy = policyNamed("p");
  const expected = { enabled: true, forced: true, policies: [policy] };

  type Actual = Parameters<typeof describeRowLevelSecurityDifference>[1];

  test.each<[string, Actual, string | undefined]>([
    ["equal states", structuredClone(expected), undefined],
    ["no table", undefined, "table missing"],
    ["another flag", { ...expected, forced: false }, "forced true -> false"],
    ["no policy", { ...expected, policies: [] }, "policy p missing"],
    [
      "another expression",
      { ...expected, policies: [{ ...policy, using: "false" }] },
      "policy p differs in using",
    ],
    [
      "an extra policy",
      { ...expected, policies: [policy, policyNamed("extra")] },
      "unexpected policy extra",
    ],
  ])("%s", (_name, actual, difference) => {
    expect(describeRowLevelSecurityDifference(expected, actual)).toBe(difference);
  });
});
