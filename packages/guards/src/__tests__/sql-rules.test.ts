import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { guard as accessLogAppendOnly } from "../guard-access-log-append-only";
import { createGuard, findMigrationDml } from "../guard-migration-dml";
import {
  findMigrationHazards,
  findSqlSessionSettings,
  guard as rlsSessionSettings,
} from "../guard-rls-session-settings";
import { findUnsafeArrayParams, check as unsafeArrayParam } from "../guard-unsafe-array-param";
import { messagesOf, rootOf } from "./_rule-stage";
import { memoryProject, useTempDirs } from "./source-fixtures";

const tempDir = useTempDirs();
const MIGRATION = "kumiko/migrations/0042_fix.sql";
const linesOf = (findings: readonly { readonly line: number }[]) =>
  findings.map((finding) => Number(finding.line));

describe("RLS-Session-Settings Guard: strings in code", () => {
  const QUERIES = "/fx/fw/packages/framework/src/db/queries";
  const ES_MAINTENANCE = `${QUERIES}/es-maintenance.ts`;
  const RLS_SCOPE = `${QUERIES}/rls-scope.ts`;
  const SOURCE = "/fx/fw/packages/x/src/a.ts";
  const TEST = "/fx/fw/packages/x/src/__tests__/a.integration.test.ts";
  // Assembled at runtime so this file's own literals never look like a session-level setting.
  const sql = (...parts: string[]) => parts.join(" ");
  const OFF = ["fal", "se"].join("");
  const SC = ["set", "config"].join("_");
  const call = (...args: string[]) => `SELECT ${SC}(${args.join(", ")})`;
  const LOCAL_TENANT = sql("SET", "LOCAL", "kumiko.tenant_id", "=", "'t'");
  const DYNAMIC_NAME = call("$1", "$2", "true");
  const messages = (file: string, statement: string, quote = "`") =>
    messagesOf(rlsSessionSettings, { [file]: `export const q = ${quote}${statement}${quote};` }, [
      rootOf("framework", "/fx/fw", "kumiko-framework"),
    ]);

  test.each([
    [sql("SET", "kumiko.tenant_id", "=", "'t'"), "`"],
    [sql("set", "session", "kumiko.scope", "=", "'system'"), "`"],
    [sql("SET", "SESSION", "kumiko.scope", "TO", "'system'"), "`"],
    [sql("SET", '"kumiko.tenant_id"', "=", "'t'"), "`"],
    [sql("SET", "SESSION", '"kumiko.scope"', "TO", "'system'"), "`"],
    [sql("SET", "kumiko.x", "=", "1"), '"'],
    [sql("SET", "kumiko.x", "=", "\x24{v}"), "`"],
  ])("flags the session-level %s in a test file", (statement, quote) => {
    expect(messages(TEST, statement, quote)).toEqual([
      expect.stringContaining("SET / SET SESSION"),
    ]);
  });

  test.each([
    [TEST, call("'statement_timeout'", "'0'", OFF), "`"],
    [TEST, call("$1", "$2", OFF.toUpperCase()), "`"],
    [TEST, call("'kumiko.scope'", "lower('X')", OFF), "`"],
    [TEST, call("'statement_timeout'", "'0'", "$3"), "`"],
    [TEST, call("'statement_timeout'", "'0'", "isLocal"), "`"],
    [TEST, call("'statement_timeout'", "'0'"), "`"],
    [RLS_SCOPE, call("$1", "$2", "$3"), "`"],
    // Escapes and a backslash-newline, which the text prefilter cannot see.
    [TEST, `SELECT set\\u005fconfig('statement_timeout', '0', ${OFF})`, '"'],
    [TEST, `SELECT set\\_config('statement_timeout', '0', ${OFF})`, '"'],
    [TEST, `SELECT ${SC}('statement_timeout',\\\n '0', ${OFF})`, '"'],
    // Commas and parentheses in a backtick argument do not shift is_local.
    [TEST, call("'x'", "`a,b)`", OFF), '"'],
  ])(
    "flags a set_config in %s whose is_local is not literal true: %s",
    (file, statement, quote) => {
      expect(messages(file, statement, quote)).toEqual([
        expect.stringContaining("literal true as is_local"),
      ]);
    },
  );

  test.each([
    [LOCAL_TENANT, "only rls-scope.ts"],
    [sql("SET", "LOCAL", '"kumiko.tenant_id"', "=", "'t'"), "only rls-scope.ts"],
    [call("'kumiko.tenant_id'", "$1", "true"), "only rls-scope.ts"],
    [DYNAMIC_NAME, "dynamic setting name"],
  ])("flags %s in production code outside rls-scope.ts", (statement, expected) => {
    expect(messages(SOURCE, statement)).toEqual([expect.stringContaining(expected)]);
  });

  test.each([SOURCE, TEST, RLS_SCOPE])(
    "only es-maintenance.ts may write its setting: %s",
    (file) => {
      const only = expect.arrayContaining([expect.stringContaining("only es-maintenance.ts")]);
      const setConfig = call("'kumiko.es_maintenance'", "'on'", "true");
      expect(messages(file, setConfig)).toEqual(only);
      expect(messages(file, sql("SET", "LOCAL", "kumiko.es_maintenance", "=", "'on'"))).toEqual(
        only,
      );
      expect(messages(ES_MAINTENANCE, setConfig)).toEqual([]);
    },
  );

  test("a non-literal is_local is reported in rls-scope.ts too", () => {
    expect(messages(RLS_SCOPE, call("$1", "$2", OFF))).not.toEqual([]);
  });

  test.each([
    [RLS_SCOPE, `${DYNAMIC_NAME}, ${SC}($3, $4, true)`, "`"],
    [RLS_SCOPE, DYNAMIC_NAME, "`"],
    [TEST, DYNAMIC_NAME, "`"],
    [TEST, LOCAL_TENANT, "`"],
    [TEST, call("'kumiko.scope'", "$1", "true"), "`"],
    [TEST, call("'x'", "`a,b)`", "true"), '"'],
    [TEST, "SELECT current_setting('kumiko.es_maintenance', true)", "`"],
    [SOURCE, call("'statement_timeout'", "'0'", "true"), "`"],
    [SOURCE, "SELECT 1", "`"],
    [SOURCE, "Set kumiko.deploy.infraRef to an infra tag", "`"],
    [SOURCE, "SELECT current_setting('kumiko.scope', true)", "`"],
  ])("allows in %s: %s", (file, statement, quote) => {
    expect(messages(file, statement, quote)).toEqual([]);
  });

  const SET_SESSION = ["SET", "SESSION"].join(" ");

  test("a .sql file reports session-level settings with their statement line", () => {
    const source = `CREATE TABLE t (id int);

${SET_SESSION} kumiko.tenant_id = 'x';
SELECT ${SC}('kumiko.scope', 'system', ${OFF});`;
    const found = findSqlSessionSettings(source, "migrations/0001.sql");
    expect(linesOf(found)).toEqual([3, 4, 4]);
    expect(found[0]?.message).toContain("[rls-session-setting]");
  });

  test.each([
    ["any kumiko.* write, even a local one", "SET LOCAL kumiko.scope = 'system';", [1]],
    [
      "nothing in comments, with right lines after them",
      `/* ${SET_SESSION} kumiko.tenant_id = 'x' */
SELECT 1; -- ${SET_SESSION} kumiko.tenant_id = 'y'
${SET_SESSION} kumiko.tenant_id = 'z';`,
      [3],
    ],
    [
      "no policy that only reads the setting",
      `-- ${SET_SESSION} kumiko.tenant_id = 'x' is wrong
CREATE POLICY p ON t USING (tenant_id = NULLIF(current_setting('kumiko.tenant_id', true), '')::uuid);`,
      [],
    ],
  ])("a migration reports %s", (_name, source, lines) => {
    expect(linesOf(findSqlSessionSettings(source, "migrations/0002.sql"))).toEqual(lines);
  });

  test.each([
    `SELECT ${SC}('kumiko.x', 'a;b', true);`,
    `DO $body$ BEGIN PERFORM ${SC}('kumiko.x', 'a;b', true); END $body$;`,
  ])("a semicolon inside a literal or dollar-quoted body splits no statement: %s", (source) => {
    const scopeWriter = "packages/framework/src/db/queries/rls-scope.ts";
    expect(findSqlSessionSettings(source, scopeWriter)).toEqual([]);
  });
});

describe("RLS-Session-Settings Guard: migration hazards", () => {
  test.each([
    [
      "writes to every event-store table",
      "migration-store-write",
      `INSERT INTO kumiko_events (id) VALUES (1);
UPDATE "public"."kumiko_snapshots" SET state = '{}';
delete from only kumiko_archived_streams;
TRUNCATE TABLE audit_log, kumiko_events;`,
    ],
    [
      "a write hidden in a DO block or a CTE",
      "migration-store-write",
      `DO $$ BEGIN UPDATE kumiko_events SET version = version + 1; END $$;
WITH gone AS (DELETE FROM kumiko_events RETURNING id) SELECT count(*) FROM gone;`,
    ],
    [
      "DDL that drops or bypasses the store tables",
      "migration-store-write",
      `DROP TABLE IF EXISTS kumiko_events CASCADE;
COPY "kumiko_snapshots" (id) FROM '/tmp/x.csv';
ALTER TABLE kumiko_archived_streams DISABLE TRIGGER ALL;
ALTER TABLE ONLY public.kumiko_events DROP CONSTRAINT events_pkey;`,
    ],
    [
      "row level security the file weakens and does not restore",
      "migration-rls-weakening",
      `ALTER TABLE "read_orders" DISABLE ROW LEVEL SECURITY;
ALTER TABLE read_items NO FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "kumiko_tenant_isolation" ON "read_orders";`,
    ],
  ])("flags %s, one finding per line", (_name, tag, statements) => {
    const expected = statements
      .split("\n")
      .map((_statement, index) => ({ line: index + 2, tag: `[${tag}]` }));
    const found = findMigrationHazards(`SELECT 1;\n${statements}`, MIGRATION);
    expect(
      found.map(({ line, message }) => ({ line, tag: message.slice(0, message.indexOf("]") + 1) })),
    ).toEqual(expected);
  });

  test.each([
    [
      "a policy recreated on another table",
      `DROP POLICY "kumiko_tenant_isolation" ON "a";
CREATE POLICY "kumiko_tenant_isolation" ON "b" FOR ALL USING (true);`,
      [1],
    ],
    [
      "a CREATE POLICY before the DROP",
      `CREATE POLICY "p" ON "t" FOR ALL USING (true);\nDROP POLICY "p" ON "t";`,
      [2],
    ],
  ])("%s does not excuse the drop", (_name, source, lines) => {
    expect(linesOf(findMigrationHazards(source, MIGRATION))).toEqual(lines);
  });

  test.each(
    Object.entries({
      "reads, comments, other tables and look-alike names": `SELECT * FROM kumiko_events;
-- DELETE FROM kumiko_events;
/* TRUNCATE kumiko_snapshots */ SELECT 1;
UPDATE store_orders SET a = 1;
CREATE INDEX events_idx ON kumiko_events (aggregate_id);
SELECT * FROM read_orders FOR UPDATE;
INSERT INTO store_x SELECT * FROM read_orders ON CONFLICT (id) DO UPDATE SET a = 1;
UPDATE "_kumiko_migrations" SET a = 1;`,
      "DML on read_* and other kumiko_* tables, the Migration-DML Guard's business": `UPDATE read_orders SET a = 1;
DELETE FROM kumiko_pending_rebuilds;`,
      "the generated drop-and-recreate pattern": `DROP POLICY IF EXISTS "kumiko_tenant_isolation" ON "file_refs";
CREATE POLICY "kumiko_tenant_isolation" ON "file_refs" AS PERMISSIVE FOR ALL TO PUBLIC USING (true);
ALTER TABLE "file_refs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "file_refs" FORCE ROW LEVEL SECURITY;
ALTER TABLE "file_refs" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "file_refs" FORCE ROW LEVEL SECURITY;`,
      "other DDL on the store tables": `ALTER TABLE kumiko_events ADD COLUMN extra integer;
DROP TABLE kumiko_events_old;
COPY kumiko_events TO '/tmp/x.csv';
DROP INDEX events_load_idx;`,
      "dropping the extra system read policy, which only narrows access": `DROP POLICY IF EXISTS "kumiko_system_tenant_read" ON "a";`,
    }),
  )("allows %s", (_name, source) => {
    expect(findMigrationHazards(source, MIGRATION)).toEqual([]);
  });

  test("checks only files under migrations/", () => {
    const write = "DELETE FROM kumiko_events;";
    expect(findMigrationHazards(write, MIGRATION)).toHaveLength(1);
    expect(findMigrationHazards(write, "docs/reference/benchmark.sql")).toEqual([]);
  });
});

describe("Migration-DML Guard", () => {
  const UPDATE = "UPDATE read_orders SET total = 0;\n";

  test.each([
    [
      "INSERT, UPDATE, DELETE, TRUNCATE and MERGE on read_* and kumiko_* tables",
      `INSERT INTO read_orders (id) VALUES (1);
UPDATE "public"."read_items" SET a = 1;
delete from only kumiko_pending_rebuilds;
TRUNCATE TABLE audit_log, read_orders;
WITH gone AS (DELETE FROM read_orders RETURNING id) SELECT count(*) FROM gone;
MERGE INTO read_orders AS t USING src ON t.id = src.id WHEN MATCHED THEN DELETE;`,
      [1, 2, 3, 4, 5, 6],
    ],
    [
      "COPY ... FROM, also with a column list over several lines, not COPY ... TO",
      `COPY read_orders FROM stdin;
COPY "public"."read_items" (id, a)
  FROM '/tmp/items.csv' WITH (FORMAT csv);
COPY read_orders TO stdout;`,
      [1, 2],
    ],
    [
      "no reads, other tables or store tables",
      `SELECT * FROM read_orders FOR UPDATE;
UPDATE store_orders SET a = 1;
DELETE FROM kumiko_events;
UPDATE "_kumiko_migrations" SET a = 1;`,
      [],
    ],
    [
      "every statement but the one with a reasoned marker above or on its line",
      `-- kumiko-lint-ignore migration-dml backfill of the new column
UPDATE read_orders SET total = 0;
UPDATE read_orders SET total = 1;
UPDATE read_items SET a = 1; -- kumiko-lint-ignore migration-dml one-off repair`,
      [3],
    ],
    [
      "statements whose marker lacks a reason or names another slug",
      `-- kumiko-lint-ignore migration-dml
UPDATE read_orders SET total = 0;
-- kumiko-lint-ignore raw-sql some reason
UPDATE read_orders SET total = 1;`,
      [2, 4],
    ],
  ])("reports %s", (_name, source, lines) => {
    expect(linesOf(findMigrationDml(source, MIGRATION))).toEqual(lines);
  });

  test("ignores files outside migrations/", () => {
    expect(findMigrationDml(UPDATE, "kumiko/0001.sql")).toEqual([]);
  });

  const FROZEN = { "migrations/0001.sql": 1 };
  const MARKED = `-- kumiko-lint-ignore migration-dml backfill, rebuild takes hours\n${UPDATE}`;

  /** Runs the guard over a repo with `migrations`, frozen at `perFile` when given. */
  function messages(migrations: Record<string, string>, perFile?: Record<string, number>): string {
    const baseline: Record<string, string> =
      perFile === undefined ? {} : { "baseline.json": JSON.stringify({ format: 1, perFile }) };
    const dir = tempDir("migration-dml-", { ...migrations, ...baseline });
    const guard = createGuard({ baselineFile: join(dir, "baseline.json") });
    return messagesOf(guard, { "/x/a.ts": "" }, [rootOf("app", dir)]).join("\n");
  }

  test("is green without hits, with frozen hits and with a marked new migration", () => {
    expect(messages({ "migrations/0001.sql": "SELECT 1;\n" })).toBe("");
    expect(messages({ "migrations/0001.sql": UPDATE }, FROZEN)).toBe("");
    const marked = { "migrations/0001.sql": UPDATE, "migrations/0002.sql": MARKED };
    expect(messages(marked, FROZEN)).toBe("");
  });

  test("asks to freeze first, then fails on every statement over the baseline", () => {
    const twoFiles = { "migrations/0001.sql": UPDATE, "migrations/0002.sql": UPDATE };
    expect(messages({ "migrations/0001.sql": UPDATE })).toContain("--write-baseline");
    expect(messages(twoFiles, FROZEN)).toContain("over baseline");
    expect(messages({ "migrations/0001.sql": UPDATE + UPDATE }, FROZEN)).toContain("over baseline");
  });
});

describe("Access-Log-Append-Only Guard", () => {
  const HOME = "packages/bundled-features/src/audit/access-log.ts";
  const OTHER = "packages/bundled-features/src/x/handlers/y.ts";
  const DECLARATIONS = `
declare const accessLogTable: any;
declare function insertOne(...a: unknown[]): void;
declare function updateMany(...a: unknown[]): void;
declare function deleteMany(...a: unknown[]): void;
`;
  const messages = (file: string, code: string) =>
    messagesOf(accessLogAppendOnly, { [join(process.cwd(), file)]: `${DECLARATIONS}${code}` });

  test.each([
    [OTHER, "export const a = () => insertOne({}, accessLogTable, {});"],
    [OTHER, "export const a = () => updateMany({}, accessLogTable, {}, {});"],
    [HOME, "export const a = () => updateMany({}, accessLogTable, {}, {});"],
    [HOME, "export function other() { deleteMany({}, accessLogTable, {}); }"],
    [OTHER, 'export const q = "DELETE FROM STORE_ACCESS_LOG";'],
    [OTHER, 'export const q = "DELETE FROM store_access_log WHERE 1=1";'],
    [OTHER, "export const q = `UPDATE store_access_log SET x = 1`;"],
  ])("flags in %s: %s", (file, code) => {
    expect(messages(file, code)).toHaveLength(1);
  });

  test.each([
    // At home inserts are free, deletes only in the two cleanup functions.
    [HOME, "export async function pruneExpiredAccessLog() { deleteMany({}, accessLogTable, {}); }"],
    [
      HOME,
      "export const accessLogTenantDestroyHook = async () => { deleteMany({}, accessLogTable, {}); };",
    ],
    [HOME, "export const record = () => insertOne({}, accessLogTable, {});"],
    [OTHER, 'export const q = "SELECT * FROM store_access_log";'],
    ["packages/x/src/__tests__/a.test.ts", 'export const q = "DELETE FROM store_access_log";'],
  ])("allows in %s: %s", (file, code) => {
    expect(messages(file, code)).toEqual([]);
  });
});

describe("Unsafe Array Param check", () => {
  const findingsOf = (source: string) => {
    const project = memoryProject({ "/repo/src/query.ts": source });
    return findUnsafeArrayParams(project.getSourceFileOrThrow("/repo/src/query.ts"));
  };

  test.each([
    `await db.unsafe("SELECT 1 WHERE id = ANY($1) AND tenant = $2", [["a", "b"], tenantId]);`,
    `await tx.unsafe(sql, [[...ids]]);`,
    `await tx.unsafe(sql, [[a, b]!]);`,
    `await tx.unsafe(sql, [[a, b]]!);`,
    `await tx.unsafe(sql, [<string[]>[a, b]]);`,
  ])("flags an array literal as parameter, also behind an assertion: %s", (source) => {
    const findings = findingsOf(source);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.message).toContain("toPostgresArrayLiteral");
  });

  test.each([
    // Spreads bind as scalar parameters.
    `await tx.unsafe(sql, [tenantId, ...ids]);`,
    `await tx.unsafe(SET_SCOPE_SQL, [...scopeSettings(scope)]);`,
    `await db.unsafe("... ANY($1::text[]) AND t = $2", [toPostgresArrayLiteral(ids), tenantId]);`,
    `await db.unsafe("SELECT 1"); other.query(sql, [[1, 2]]);`,
  ])("stays silent for %s", (source) => {
    expect(findingsOf(source)).toEqual([]);
  });

  test("the repo check reports a warning, never a violation, and nothing for clean code", async () => {
    const runOver = (source: string) =>
      unsafeArrayParam.run([
        rootOf("app", tempDir("unsafe-array-param-", { "src/query.ts": source })),
      ]);
    expect(await runOver(`await db.unsafe("... ANY($1)", [["a", "b"]]);\n`)).toMatchObject({
      violations: [],
      warnings: [{ line: 1 }],
      matchedFiles: 1,
    });
    const clean = `await db.unsafe("... ANY($1::text[])", [toPostgresArrayLiteral(ids)]);\n`;
    expect((await runOver(clean)).warnings).toBeUndefined();
  });
});
