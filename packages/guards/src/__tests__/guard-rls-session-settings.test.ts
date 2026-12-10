import { describe, expect, test } from "bun:test";
import { Project, type SourceFile } from "ts-morph";
import type { RepoRoot } from "../_lib/roots";
import { findMigrationHazards, findSqlSessionSettings, guard } from "../guard-rls-session-settings";

const frameworkRoot: RepoRoot = {
  name: "kumiko-framework",
  absPath: "/fx/fw",
  kind: "framework",
  manifest: { kind: "framework", sourceRoots: ["packages/*/src"], testGlobs: [] },
  manifestSource: "derived",
};
const roots = [frameworkRoot];

const ES_MAINTENANCE = "/fx/fw/packages/framework/src/db/queries/es-maintenance.ts";
const RLS_SCOPE = "/fx/fw/packages/framework/src/db/queries/rls-scope.ts";
const SOURCE = "/fx/fw/packages/x/src/a.ts";
const TEST = "/fx/fw/packages/x/src/__tests__/a.integration.test.ts";

function run(path: string, sql: string, quote = "`") {
  const project = new Project({ skipAddingFilesFromTsConfig: true, useInMemoryFileSystem: true });
  const sf: SourceFile = project.createSourceFile(path, `export const q = ${quote}${sql}${quote};`);
  return guard.run([sf], roots).violations;
}

// Assembled at runtime so this file's own literals never look like a session-level setting.
const sql = (...parts: string[]) => parts.join(" ");
const OFF = ["fal", "se"].join("");
const SC = ["set", "config"].join("_");
const call = (...args: string[]) => `SELECT ${SC}(${args.join(", ")})`;

describe("RLS-Session-Settings Guard: session-level settings", () => {
  test.each([
    sql("SET", "kumiko.tenant_id", "=", "'t'"),
    sql("set", "session", "kumiko.scope", "=", "'system'"),
    sql("SET", "SESSION", "kumiko.scope", "TO", "'system'"),
  ])("flags %s in a test file", (statement) => {
    const violations = run(TEST, statement);
    expect(violations).toHaveLength(1);
    expect(violations[0]?.message).toContain("SET / SET SESSION");
  });

  test.each([
    call("'statement_timeout'", "'0'", OFF),
    call("$1", "$2", OFF.toUpperCase()),
    call("'kumiko.scope'", "lower('X')", OFF),
    call("'statement_timeout'", "'0'", "$3"),
    call("'statement_timeout'", "'0'", "isLocal"),
    call("'statement_timeout'", "'0'"),
  ])("flags a set_config whose is_local is not literal true: %s", (statement) => {
    const violations = run(TEST, statement);
    expect(violations).toHaveLength(1);
    expect(violations[0]?.message).toContain("literal true as is_local");
  });

  test("flags a set_config spelled with a unicode escape, which the text prefilter cannot see", () => {
    const violations = run(TEST, `SELECT set\\u005fconfig('statement_timeout', '0', ${OFF})`, '"');
    expect(violations).toHaveLength(1);
    expect(violations[0]?.message).toContain("literal true as is_local");
  });

  test("flags a set_config spelled with an identity escape", () => {
    const violations = run(TEST, `SELECT set\\_config('statement_timeout', '0', ${OFF})`, '"');
    expect(violations).toHaveLength(1);
  });

  test("flags a set_config split over a backslash-newline continuation", () => {
    const violations = run(TEST, `SELECT ${SC}('statement_timeout',\\\n '0', ${OFF})`, '"');
    expect(violations).toHaveLength(1);
  });

  test.each([
    sql("SET", '"kumiko.tenant_id"', "=", "'t'"),
    sql("SET", "SESSION", '"kumiko.scope"', "TO", "'system'"),
  ])("flags a quoted setting name: %s", (statement) => {
    const violations = run(TEST, statement);
    expect(violations).toHaveLength(1);
    expect(violations[0]?.message).toContain("SET / SET SESSION");
  });

  test("flags a quoted SET LOCAL in production code", () => {
    const violations = run(SOURCE, sql("SET", "LOCAL", '"kumiko.tenant_id"', "=", "'t'"));
    expect(violations).toHaveLength(1);
    expect(violations[0]?.message).toContain("only rls-scope.ts");
  });

  test("a backtick argument holds commas and parentheses without shifting is_local", () => {
    expect(run(TEST, call("'x'", "`a,b)`", OFF), '"')).toHaveLength(1);
    expect(run(TEST, call("'x'", "`a,b)`", "true"), '"')).toHaveLength(0);
  });

  test("flags a plain string and a template with substitutions", () => {
    expect(run(TEST, sql("SET", "kumiko.x", "=", "1"), '"')).toHaveLength(1);
    // biome-ignore lint/suspicious/noTemplateCurlyInString: "${v}" is the substitution the guard must flag in the generated SQL template
    expect(run(TEST, sql("SET", "kumiko.x", "=", "${v}"))).toHaveLength(1);
  });
});

describe("RLS-Session-Settings Guard: scope writer", () => {
  test("flags a kumiko.* write outside rls-scope.ts in production code", () => {
    for (const statement of [
      sql("SET", "LOCAL", "kumiko.tenant_id", "=", "'t'"),
      call("'kumiko.tenant_id'", "$1", "true"),
    ]) {
      const violations = run(SOURCE, statement);
      expect(violations).toHaveLength(1);
      expect(violations[0]?.message).toContain("only rls-scope.ts");
    }
  });

  test("allows rls-scope.ts to set_config with true and parameters", () => {
    expect(run(RLS_SCOPE, `${call("$1", "$2", "true")}, ${SC}($3, $4, true)`)).toHaveLength(0);
  });

  test("flags a set_config in rls-scope.ts without literal true", () => {
    const violations = run(RLS_SCOPE, call("$1", "$2", "$3"));
    expect(violations).toHaveLength(1);
    expect(violations[0]?.message).toContain("literal true as is_local");
    expect(run(RLS_SCOPE, call("$1", "$2", OFF)).length).toBeGreaterThan(0);
  });
});

describe("RLS-Session-Settings Guard: es_maintenance writer", () => {
  const set = call("'kumiko.es_maintenance'", "'on'", "true");
  const local = sql("SET", "LOCAL", "kumiko.es_maintenance", "=", "'on'");

  test("flags the setting outside es-maintenance.ts, in sources, tests and rls-scope.ts", () => {
    for (const path of [SOURCE, TEST, RLS_SCOPE]) {
      for (const statement of [set, local]) {
        const messages = run(path, statement).map((v) => v.message);
        expect(messages.some((m) => m.includes("only es-maintenance.ts"))).toBe(true);
      }
    }
  });

  test("allows es-maintenance.ts to write it", () => {
    expect(run(ES_MAINTENANCE, set)).toHaveLength(0);
  });

  test("reading the setting is not a write", () => {
    expect(run(TEST, "SELECT current_setting('kumiko.es_maintenance', true)")).toHaveLength(0);
  });
});

describe("RLS-Session-Settings Guard: allowed forms", () => {
  test("a test file may write transaction-local kumiko settings", () => {
    expect(run(TEST, sql("SET", "LOCAL", "kumiko.tenant_id", "=", "'t'"))).toHaveLength(0);
    expect(run(TEST, call("'kumiko.scope'", "$1", "true"))).toHaveLength(0);
  });

  test("a dynamic setting name is flagged in production code, not in tests or rls-scope.ts", () => {
    const statement = call("$1", "$2", "true");
    const violations = run(SOURCE, statement);
    expect(violations).toHaveLength(1);
    expect(violations[0]?.message).toContain("dynamic setting name");
    expect(run(TEST, statement)).toHaveLength(0);
    expect(run(RLS_SCOPE, statement)).toHaveLength(0);
  });

  test("set_config on other settings with true stays allowed", () => {
    expect(run(SOURCE, call("'statement_timeout'", "'0'", "true"))).toHaveLength(0);
  });

  test("unrelated strings and prose mentioning the setting are ignored", () => {
    expect(run(SOURCE, "SELECT 1")).toHaveLength(0);
    expect(run(SOURCE, "Set kumiko.deploy.infraRef to an infra tag")).toHaveLength(0);
    expect(run(SOURCE, "SELECT current_setting('kumiko.scope', true)")).toHaveLength(0);
  });
});

describe("RLS-Session-Settings Guard: .sql files", () => {
  const SET_KEYWORD = ["SET", "SESSION"].join(" ");

  test("flags a session-level SET and a non-local setter with the statement line", () => {
    const sql = `CREATE TABLE t (id int);\n\n${SET_KEYWORD} kumiko.tenant_id = 'x';\nSELECT ${SC}('kumiko.scope', 'system', ${OFF});`;
    const found = findSqlSessionSettings(sql, "migrations/0001.sql");
    expect(found.map((f) => f.line)).toEqual([3, 4, 4]);
    expect(found[0]?.message).toContain("[rls-session-setting]");
  });

  test("flags any kumiko.* write in a migration, even a local one", () => {
    const found = findSqlSessionSettings(
      "SET LOCAL kumiko.scope = 'system';",
      "migrations/0002.sql",
    );
    expect(found).toHaveLength(1);
  });

  test("ignores comments and policy reads of the setting", () => {
    const sql = `-- ${SET_KEYWORD} kumiko.tenant_id = 'x' is wrong\nCREATE POLICY p ON t USING (tenant_id = NULLIF(current_setting('kumiko.tenant_id', true), '')::uuid);`;
    expect(findSqlSessionSettings(sql, "migrations/0003.sql")).toHaveLength(0);
  });
});

const SET_SESSION = ["SET", "SESSION"].join(" ");
const SCOPE_WRITER_SQL = "packages/framework/src/db/queries/rls-scope.ts";

describe("RLS-Session-Settings Guard: unrelated settings and SQL noise", () => {
  test("a semicolon inside a string literal does not split the statement", () => {
    const sql = `SELECT ${SC}('kumiko.x', 'a;b', true);`;
    expect(findSqlSessionSettings(sql, SCOPE_WRITER_SQL)).toEqual([]);
  });

  test("a semicolon inside a dollar-quoted body does not split a statement", () => {
    const sql = `DO $body$ BEGIN PERFORM ${SC}('kumiko.x', 'a;b', true); END $body$;`;
    expect(findSqlSessionSettings(sql, SCOPE_WRITER_SQL)).toEqual([]);
  });

  test("block comments and trailing line comments never match, line numbers stay right", () => {
    const sql = [
      `/* ${SET_SESSION} kumiko.tenant_id = 'x' */`,
      `SELECT 1; -- ${SET_SESSION} kumiko.tenant_id = 'y'`,
      `${SET_SESSION} kumiko.tenant_id = 'z';`,
    ].join("\n");
    expect(findSqlSessionSettings(sql, "m.sql").map((f) => f.line)).toEqual([3]);
  });
});

describe("RLS-Session-Settings Guard: migration hazards", () => {
  const MIGRATION = "kumiko/migrations/0042_fix.sql";
  const messagesOf = (sql: string, rel = MIGRATION) =>
    findMigrationHazards(sql, rel).map((f) => f.message);

  test("flags INSERT, UPDATE, DELETE and TRUNCATE on every event-store table, with the statement line", () => {
    const sql = [
      "SELECT 1;",
      "INSERT INTO kumiko_events (id) VALUES (1);",
      'UPDATE "public"."kumiko_snapshots" SET state = \'{}\';',
      "delete from only kumiko_archived_streams;",
      "TRUNCATE TABLE audit_log, kumiko_events;",
    ].join("\n");
    const found = findMigrationHazards(sql, MIGRATION);
    expect(found.map((f) => f.line)).toEqual([2, 3, 4, 5]);
    expect(found.every((f) => f.message.startsWith("[migration-store-write]"))).toBe(true);
  });

  test("flags a write hidden in a DO block or a CTE", () => {
    expect(
      messagesOf("DO $$ BEGIN UPDATE kumiko_events SET version = version + 1; END $$;"),
    ).toHaveLength(1);
    expect(
      messagesOf(
        "WITH gone AS (DELETE FROM kumiko_events RETURNING id) SELECT count(*) FROM gone;",
      ),
    ).toHaveLength(1);
  });

  test("ignores reads, comments, other tables and look-alike names", () => {
    const sql = [
      "SELECT * FROM kumiko_events;",
      "-- DELETE FROM kumiko_events;",
      "/* TRUNCATE kumiko_snapshots */ SELECT 1;",
      "UPDATE store_orders SET a = 1;",
      "CREATE INDEX events_idx ON kumiko_events (aggregate_id);",
      "SELECT * FROM read_orders FOR UPDATE;",
      "INSERT INTO store_x SELECT * FROM read_orders ON CONFLICT (id) DO UPDATE SET a = 1;",
      'UPDATE "_kumiko_migrations" SET a = 1;',
    ].join("\n");
    expect(messagesOf(sql)).toEqual([]);
  });

  test("leaves DML on read_* and other kumiko_* tables to the Migration-DML Guard", () => {
    expect(
      messagesOf("UPDATE read_orders SET a = 1;\nDELETE FROM kumiko_pending_rebuilds;"),
    ).toEqual([]);
  });

  test("flags DISABLE / NO FORCE ROW LEVEL SECURITY and DROP POLICY the file does not undo", () => {
    const sql = [
      'ALTER TABLE "read_orders" DISABLE ROW LEVEL SECURITY;',
      "ALTER TABLE read_items NO FORCE ROW LEVEL SECURITY;",
      'DROP POLICY IF EXISTS "kumiko_tenant_isolation" ON "read_orders";',
    ].join("\n");
    const found = findMigrationHazards(sql, MIGRATION);
    expect(found.map((f) => f.line)).toEqual([1, 2, 3]);
    expect(found.every((f) => f.message.startsWith("[migration-rls-weakening]"))).toBe(true);
  });

  test("the generated drop-and-recreate pattern passes", () => {
    const sql = [
      'DROP POLICY IF EXISTS "kumiko_tenant_isolation" ON "file_refs";',
      'CREATE POLICY "kumiko_tenant_isolation" ON "file_refs" AS PERMISSIVE FOR ALL TO PUBLIC USING (true);',
      'ALTER TABLE "file_refs" ENABLE ROW LEVEL SECURITY;',
      'ALTER TABLE "file_refs" FORCE ROW LEVEL SECURITY;',
      'ALTER TABLE "file_refs" NO FORCE ROW LEVEL SECURITY;',
      'ALTER TABLE "file_refs" FORCE ROW LEVEL SECURITY;',
    ].join("\n");
    expect(messagesOf(sql)).toEqual([]);
  });

  test("a policy recreated on another table does not excuse the drop", () => {
    const sql = [
      'DROP POLICY "kumiko_tenant_isolation" ON "a";',
      'CREATE POLICY "kumiko_tenant_isolation" ON "b" FOR ALL USING (true);',
    ].join("\n");
    expect(messagesOf(sql)).toHaveLength(1);
  });

  test("a CREATE POLICY before the DROP does not restore it", () => {
    const sql = ['CREATE POLICY "p" ON "t" FOR ALL USING (true);', 'DROP POLICY "p" ON "t";'].join(
      "\n",
    );
    expect(findMigrationHazards(sql, MIGRATION).map((f) => f.line)).toEqual([2]);
  });

  test("flags DROP TABLE, COPY FROM and ALTER TABLE DISABLE TRIGGER / DROP CONSTRAINT on the store tables", () => {
    const sql = [
      "DROP TABLE IF EXISTS kumiko_events CASCADE;",
      "COPY \"kumiko_snapshots\" (id) FROM '/tmp/x.csv';",
      "ALTER TABLE kumiko_archived_streams DISABLE TRIGGER ALL;",
      "ALTER TABLE ONLY public.kumiko_events DROP CONSTRAINT events_pkey;",
    ].join("\n");
    const found = findMigrationHazards(sql, MIGRATION);
    expect(found.map((f) => f.line)).toEqual([1, 2, 3, 4]);
    expect(found.every((f) => f.message.startsWith("[migration-store-write]"))).toBe(true);
  });

  test("other DDL on the store tables stays allowed", () => {
    const sql = [
      "ALTER TABLE kumiko_events ADD COLUMN extra integer;",
      "DROP TABLE kumiko_events_old;",
      "COPY kumiko_events TO '/tmp/x.csv';",
      "DROP INDEX events_load_idx;",
    ].join("\n");
    expect(messagesOf(sql)).toEqual([]);
  });

  test("dropping the extra system read policy for good only narrows access", () => {
    expect(messagesOf('DROP POLICY IF EXISTS "kumiko_system_tenant_read" ON "a";')).toEqual([]);
  });

  test("only files under migrations/ are checked", () => {
    expect(messagesOf("DELETE FROM kumiko_events;", "docs/reference/benchmark.sql")).toEqual([]);
  });
});
