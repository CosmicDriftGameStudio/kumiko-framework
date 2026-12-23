import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withEnv } from "@cosmicdrift/kumiko-testing/helpers";
import { type BunTestDb, createTestDb } from "../db/__tests__/query/bun-test-db.ts";
import { tableExists } from "../db/index.ts";
import { asRawClient } from "../db/query.ts";
import type { SchemaCliOut } from "../schema-cli/shared.ts";
import { runSchemaCli } from "../schema-cli.ts";

import { ensureTemporalPolyfill } from "../time/polyfill.ts";

async function run(argv: string[], cwd: string) {
  const logs: string[] = [];
  const errs: string[] = [];
  const out: SchemaCliOut = { log: (l) => logs.push(l), err: (l) => errs.push(l) };
  const code = await runSchemaCli(argv, cwd, out);
  return { code, logs, errs, log: logs.join("\n"), err: errs.join("\n") };
}

function freshAppCwd(): string {
  const dir = join(
    tmpdir(),
    `kumiko-schema-cli-test-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  );
  mkdirSync(dir, { recursive: true });
  mkdirSync(join(dir, "kumiko"), { recursive: true });
  return dir;
}

function writeSchemaFile(appCwd: string, tableName: string, extraField?: string): void {
  const extra = extraField ? `, { name: "${extraField}", pgType: "text", notNull: false }` : "";
  const content = `export const ENTITY_METAS = [
  {
    tableName: "${tableName}",
    source: "unmanaged",
    indexes: [],
    columns: [
      { name: "id", pgType: "uuid", notNull: true, primaryKey: true, defaultSql: "gen_random_uuid()" }${extra}
    ],
  },
];
`;
  writeFileSync(join(appCwd, "kumiko/schema.ts"), content);
}

function writeVersionedEntitySchemaFile(
  appCwd: string,
  nameColumn: string,
  entityEventVersion: number,
): void {
  const content = `export const ENTITY_METAS = [
  {
    tableName: "tbl_person",
    source: "managed",
    entityEventVersion: ${entityEventVersion},
    indexes: [],
    columns: [
      { name: "id", pgType: "uuid", notNull: true, primaryKey: true, defaultSql: "gen_random_uuid()" },
      { name: "${nameColumn}", pgType: "text", notNull: false }
    ],
  },
];
`;
  writeFileSync(join(appCwd, "kumiko/schema.ts"), content);
}

const migrationsIn = (appCwd: string) => join(appCwd, "kumiko/migrations");

function generatedApp(appCwd: string, tableName: string, name = "init", extraField?: string) {
  writeSchemaFile(appCwd, tableName, extraField);
  return run(["generate", name], appCwd);
}

const UNREACHABLE_DB = "postgresql://placeholder:placeholder@localhost:1/placeholder";

describe("runSchemaCli — no-DB paths", () => {
  let appCwd: string;
  beforeEach(() => {
    appCwd = freshAppCwd();
  });

  test.each<[string, string[]]>([
    ["no subcommand", []],
    ["--help", ["--help"]],
    ["-h", ["-h"]],
    ["help", ["help"]],
  ])("%s prints usage and exits 0", async (_name, argv) => {
    const res = await run(argv, appCwd);
    expect(res.code).toBe(0);
    expect(res.log).toContain("Subcommands:");
    expect(res.errs).toHaveLength(0);
  });

  test("unknown subcommand exits 1 and reports it on stderr", async () => {
    const res = await run(["cutover"], appCwd);
    expect(res.code).toBe(1);
    expect(res.err).toContain('Unknown subcommand: "cutover"');
    expect(res.err).toContain("Allowed: generate | validate | apply | baseline | status");
    expect(res.logs).toHaveLength(0);
  });

  test("generate without name exits 1 with neutral usage wording", async () => {
    const res = await run(["generate"], appCwd);
    expect(res.code).toBe(1);
    expect(res.err).toContain("Usage: schema generate <name>");
    expect(res.err).not.toContain("kumiko-schema");
  });

  test.each<[string]>([["--help"], ["-h"]])(
    "generate %s prints usage, exits 0, writes no migration",
    async (helpArg) => {
      writeSchemaFile(appCwd, "tbl_a");
      const res = await run(["generate", helpArg], appCwd);
      expect(res.code).toBe(0);
      expect(res.log).toContain("Usage: schema generate <name>");
      expect(res.errs).toHaveLength(0);
      expect(existsSync(migrationsIn(appCwd))).toBe(false);
    },
  );

  // --dry-run: there is no such flag.
  test.each<[string, string[], string]>([
    ["a name starting with --", ["--evil"], 'Invalid migration name "--evil"'],
    ["path separators (traversal)", ["../../evil"], "Invalid migration name"],
    ["<name> --dry-run", ["init", "--dry-run"], "Unrecognized argument(s): --dry-run"],
  ])("generate rejects %s: exit 1, no migration", async (_name, args, message) => {
    writeSchemaFile(appCwd, "tbl_a");
    const res = await run(["generate", ...args], appCwd);
    expect(res.code).toBe(1);
    expect(res.err).toContain(message);
    expect(existsSync(migrationsIn(appCwd))).toBe(false);
  });

  test("generate with a hyphenated name still works", async () => {
    const res = await generatedApp(appCwd, "tbl_a", "add-user-table");
    expect(res.code).toBe(0);
    expect(existsSync(join(appCwd, "kumiko/migrations/0001_add-user-table.sql"))).toBe(true);
  });

  test("generate with missing schema.ts exits 1", async () => {
    const res = await run(["generate", "init"], appCwd);
    expect(res.code).toBe(1);
    expect(res.err).toContain("kumiko/schema.ts");
    expect(res.err).toContain("is missing");
  });

  test("generate writes 0001_<name>.sql + .snapshot.json and exits 0", async () => {
    const res = await generatedApp(appCwd, "tbl_a");
    expect(res.code).toBe(0);

    const migrationsDir = migrationsIn(appCwd);
    expect(existsSync(migrationsDir)).toBe(true);
    const files = readdirSync(migrationsDir);
    expect(files).toContain("0001_init.sql");
    expect(files).toContain(".snapshot.json");
    const sql = readFileSync(join(migrationsDir, "0001_init.sql"), "utf8");
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS "tbl_a"');
  });

  test("generate second time without schema changes prints skip + exits 0", async () => {
    await generatedApp(appCwd, "tbl_a");

    const res = await run(["generate", "noop"], appCwd);
    expect(res.code).toBe(0);
    expect(res.log).toContain("No schema changes detected");
    expect(readdirSync(migrationsIn(appCwd))).not.toContain("0002_noop.sql");
  });

  // Each step runs in its own app dir with the migrations carried over: the runtime caches the
  // imported kumiko/schema.ts per path, so a rewritten schema in the same dir would not reload.
  test("an eventVersion bump without schema change records the version, so a later unversioned rename is refused", async () => {
    const generateIn = async (
      nameColumn: string,
      entityEventVersion: number,
      migrationName: string,
      carryFrom?: string,
    ) => {
      const dir = freshAppCwd();
      if (carryFrom !== undefined) {
        cpSync(migrationsIn(carryFrom), migrationsIn(dir), { recursive: true });
      }
      writeVersionedEntitySchemaFile(dir, nameColumn, entityEventVersion);
      const res = await run(["generate", migrationName], dir);
      return { ...res, dir, migrationsDir: migrationsIn(dir) };
    };

    const init = await generateIn("first_name", 1, "init");
    expect(init.code).toBe(0);

    const bump = await generateIn("first_name", 2, "bump", init.dir);
    expect(bump.code).toBe(0);
    expect(readdirSync(bump.migrationsDir)).not.toContain("0002_bump.sql");
    const snapshot = JSON.parse(readFileSync(join(bump.migrationsDir, ".snapshot.json"), "utf8"));
    expect(snapshot.tables[0].entityEventVersion).toBe(2);

    const rename = await generateIn("given_name", 2, "rename", bump.dir);
    expect(rename.code).toBe(1);
    expect(rename.err).toContain("without a raised eventVersion");
    expect(readdirSync(rename.migrationsDir)).not.toContain("0002_rename.sql");
  });

  test.each<[string]>([["apply"], ["status"]])(
    "%s without DATABASE_URL exits 1",
    async (command) => {
      await withEnv({ DATABASE_URL: undefined }, async () => {
        const res = await run([command], appCwd);
        expect(res.code).toBe(1);
        expect(res.err).toContain("DATABASE_URL not set");
      });
    },
  );

  test("status without kumiko/migrations exits 0 (legacy drizzle path)", async () => {
    await withEnv({ DATABASE_URL: UNREACHABLE_DB }, async () => {
      const res = await run(["status"], appCwd);
      expect(res.code).toBe(0);
      expect(res.log).toContain("legacy drizzle path");
    });
  });
});

function writeDuplicateTableSchemaFile(appCwd: string, tableName: string): void {
  const entry = `{ tableName: "${tableName}", source: "unmanaged", indexes: [], columns: [{ name: "id", pgType: "uuid", notNull: true, primaryKey: true }] }`;
  writeFileSync(
    join(appCwd, "kumiko/schema.ts"),
    `export const ENTITY_METAS = [${entry}, ${entry}];\n`,
  );
}

const WIDGETS_METAS = `export const ENTITY_METAS = [
  { tableName: "read_widgets", source: "unmanaged", indexes: [],
    columns: [{ name: "id", pgType: "uuid", notNull: true, primaryKey: true, defaultSql: "gen_random_uuid()" }] },
];
`;

// Absolute file import, not the package name: appCwd is a bare tmpdir without node_modules.
const ENGINE_SRC = join(import.meta.dir, "../engine/index.ts");

async function generatedFeatureApp(appCwd: string, imports: string, features: string) {
  writeFileSync(join(appCwd, "kumiko/schema.ts"), `${imports}${WIDGETS_METAS}${features}`);
  await run(["generate", "init"], appCwd);
}

describe("runSchemaCli — validate (static CI gate, no DB)", () => {
  let appCwd: string;
  let prevDbUrl: string | undefined;
  beforeEach(() => {
    appCwd = freshAppCwd();
    // CI exports DATABASE_URL for the whole run; with it validate would also check the live row-level
    // security of a database other test files share, and these tests would depend on its state.
    prevDbUrl = process.env["DATABASE_URL"];
    delete process.env["DATABASE_URL"];
  });
  afterEach(() => {
    if (prevDbUrl !== undefined) process.env["DATABASE_URL"] = prevDbUrl;
  });

  test("ENTITY_METAS listing a table twice → exit 1 naming the table", async () => {
    writeDuplicateTableSchemaFile(appCwd, "in_app_messages");
    const res = await run(["validate"], appCwd);
    expect(res.code).toBe(1);
    expect(res.err).toContain('"in_app_messages" 2 times');
  });

  test("generate with a table listed twice → exit 1, writes no migration and no snapshot", async () => {
    writeDuplicateTableSchemaFile(appCwd, "in_app_messages");
    const res = await run(["generate", "init"], appCwd);
    expect(res.code).toBe(1);
    expect(res.err).toContain('"in_app_messages" 2 times');
    expect(existsSync(migrationsIn(appCwd))).toBe(false);
  });

  test("generate with a table listed twice leaves an existing snapshot and migrations untouched", async () => {
    // Module cache: a rewritten schema.ts at the same path would not reload, so seed the
    // existing migrations from a separate healthy app dir.
    const healthyCwd = freshAppCwd();
    await generatedApp(healthyCwd, "tbl_a");
    const migrationsDir = migrationsIn(appCwd);
    cpSync(migrationsIn(healthyCwd), migrationsDir, { recursive: true });
    const snapshotBefore = readFileSync(join(migrationsDir, ".snapshot.json"), "utf8");
    const filesBefore = readdirSync(migrationsDir).sort();

    writeDuplicateTableSchemaFile(appCwd, "in_app_messages");
    const res = await run(["generate", "foo"], appCwd);

    expect(res.code).toBe(1);
    expect(res.err).toContain('"in_app_messages" 2 times');
    expect(readFileSync(join(migrationsDir, ".snapshot.json"), "utf8")).toBe(snapshotBefore);
    expect(readdirSync(migrationsDir).sort()).toEqual(filesBefore);
  });

  test("missing schema.ts exits 1", async () => {
    const res = await run(["validate"], appCwd);
    expect(res.code).toBe(1);
    expect(res.err).toContain("kumiko/schema.ts");
  });

  test("entity with no generated migration → schema drift, exit 1 (the tags-class bug)", async () => {
    writeSchemaFile(appCwd, "read_widgets");
    const res = await run(["validate"], appCwd);
    expect(res.code).toBe(1);
    expect(res.err).toContain("schema drift");
    expect(res.err).toContain("read_widgets");
    expect(res.err).toContain("kumiko-schema generate");
  });

  test("after generate (in sync) → exit 0, reports migrations match", async () => {
    await generatedApp(appCwd, "read_widgets");
    const res = await run(["validate"], appCwd);
    expect(res.code).toBe(0);
    expect(res.log).toContain("migrations match");
    expect(res.log).toContain("table/column names match .snapshot.json");
  });

  async function validateAfterWriting(file: string, sql: string, extraField?: string) {
    await generatedApp(appCwd, "read_widgets", "init", extraField);
    writeFileSync(join(migrationsIn(appCwd), file), sql);
    return run(["validate"], appCwd);
  }

  // The kumiko-studio 0016 incident: a migration hand-edited after `generate` leaves the snapshot
  // matching ENTITY_METAS (layer 1 green) while the .sql no longer produces what it claims.
  test("migration file edited after generate to not match its snapshot entry → drift, exit 1", async () => {
    const res = await validateAfterWriting(
      "0001_init.sql",
      `-- oops: hand-edited to the wrong table name after the snapshot was written
CREATE TABLE IF NOT EXISTS "read_widgets_v2" ("id" uuid PRIMARY KEY);
`,
    );
    expect(res.code).toBe(1);
    expect(res.err).toContain("migration-content drift");
    expect(res.err).toContain("read_widgets");
  });

  test("migration file missing a column its snapshot entry claims → column-drift hint, not unexpected-table", async () => {
    const res = await validateAfterWriting(
      "0001_init.sql",
      `-- oops: hand-edited to drop the "note" column the snapshot still claims
CREATE TABLE IF NOT EXISTS "read_widgets" ("id" uuid PRIMARY KEY);
`,
      "note",
    );
    expect(res.code).toBe(1);
    expect(res.err).toContain("missing columns: note");
    expect(res.err).toContain("Fix (missing-table/column-drift/row-level-security-drift)");
    expect(res.err).not.toContain("Fix (unexpected-table)");
  });

  test("migration creates a table with no snapshot entry → unexpected-table hint points at r.storeTable, not hand-fix", async () => {
    const res = await validateAfterWriting(
      "0002_raw.sql",
      `-- hand-written table outside the entity system, never registered via r.storeTable
CREATE TABLE IF NOT EXISTS "marketing_waitlist" ("id" uuid PRIMARY KEY);
`,
    );
    expect(res.code).toBe(1);
    expect(res.err).toContain("marketing_waitlist");
    expect(res.err).toContain("Fix (unexpected-table)");
    expect(res.err).toContain("r.storeTable");
    expect(res.err).not.toContain("Fix (missing-table/column-drift/row-level-security-drift)");
  });

  test("no FEATURES export → validateBoot skipped (drift still checked)", async () => {
    await generatedApp(appCwd, "read_widgets");
    const res = await run(["validate"], appCwd);
    expect(res.code).toBe(0);
    expect(res.log).toContain("boot: skipped");
  });

  test("FEATURES present (empty) → validateBoot runs and passes", async () => {
    await generatedFeatureApp(appCwd, "", "export const FEATURES = [];\n");
    const res = await run(["validate"], appCwd);
    expect(res.code).toBe(0);
    expect(res.log).toContain("feature configuration is valid");
  });

  test("file fields without FILE_STORAGE_PROVIDER pass: runProdApp's fileStorage option defaults it", async () => {
    await generatedFeatureApp(
      appCwd,
      `import { createEntity, defineFeature } from "${ENGINE_SRC}";\n`,
      `export const FEATURES = [
  defineFeature("docs", (r) => {
    r.entity({ name: "doc", ...createEntity({ table: "Docs", fields: { photo: { type: "image" } } }) });
  }),
];
`,
    );
    await withEnv({ FILE_STORAGE_PROVIDER: undefined }, async () => {
      const res = await run(["validate"], appCwd);
      expect(res.err).not.toContain("FILE_STORAGE_PROVIDER");
      expect(res.log).toContain("feature configuration is valid");
      expect(res.code).toBe(0);
    });
  });

  test("FEATURES with a bad nav→screen ref → validateBoot fails, exit 1 (512/1)", async () => {
    await generatedFeatureApp(
      appCwd,
      `import { defineFeature } from "${ENGINE_SRC}";\n`,
      `export const FEATURES = [
  defineFeature("probe", (r) => {
    r.nav({ id: "nav-ghost", label: "Ghost", screen: "probe:screen:ghost" });
  }),
];
`,
    );
    const res = await run(["validate"], appCwd);
    expect(res.code).toBe(1);
    expect(res.err).toContain("✗ boot [");
    expect(res.err).toContain("probe:screen:ghost");
    expect(res.err).toContain("is not registered");
  });
});

describe("runSchemaCli — DB-backed paths", () => {
  let testDb: BunTestDb;
  let dbUrl: string;
  let prevDbUrl: string | undefined;

  beforeAll(async () => {
    await ensureTemporalPolyfill();
    testDb = await createTestDb();
    const baseUrl =
      process.env["TEST_DATABASE_URL"] ??
      process.env["DATABASE_URL"] ??
      "postgresql://kumiko:kumiko@localhost:15432/kumiko_test";
    dbUrl = baseUrl.replace(/\/[^/]+$/, `/${testDb.dbName}`);
    prevDbUrl = process.env["DATABASE_URL"];
    process.env["DATABASE_URL"] = dbUrl;
  });

  afterAll(async () => {
    if (prevDbUrl !== undefined) process.env["DATABASE_URL"] = prevDbUrl;
    else delete process.env["DATABASE_URL"];
    await testDb?.cleanup();
  });

  let appCwd: string;
  beforeEach(() => {
    appCwd = freshAppCwd();
  });
  afterEach(() => {
    rmSync(appCwd, { recursive: true, force: true });
  });

  async function expectNothingPending() {
    const status = await run(["status"], appCwd);
    expect(status.code).toBe(0);
    expect(status.log).toContain("0 pending");
  }

  async function appliedApp(tableName: string, name: string, extraField?: string) {
    await generatedApp(appCwd, tableName, name, extraField);
    await run(["apply"], appCwd);
  }

  const dbSql = (statement: string) => asRawClient(testDb.db).unsafe(statement);

  test("apply runs pending migrations, status reports 0 pending → exit 0", async () => {
    await generatedApp(appCwd, "tbl_apply_ok", "apply_ok");

    const applied = await run(["apply"], appCwd);
    expect(applied.code).toBe(0);
    expect(applied.log).toContain("Applied 1");
    await expectNothingPending();
  });

  test("apply creates the framework-infra tables on a greenfield DB", async () => {
    // Regression-pin: a brand-new app (no legacy-drizzle cutover) only had its
    // entity-read tables after `apply`, so runProdApp's first event-store access
    // hit "relation kumiko_events does not exist". `apply` now ensures the
    // framework-infra tables (idempotent) so a greenfield deploy boots.
    //
    // createTestDb's beforeAll already materialized kumiko_events/_snapshots/
    // _archived_streams via createEventsTable — without dropping all five infra
    // tables first, 3/5 assertions would be tautological (green even if `apply`
    // never created them). Drop → assert-absent reproduces greenfield in the
    // shared DB; apply recreates them, so the end-state matches the other tests.
    const infraTables = [
      "public.kumiko_events",
      "public.kumiko_snapshots",
      "public.kumiko_archived_streams",
      "public.kumiko_event_consumers",
      "public.kumiko_projections",
    ];
    await asRawClient(testDb.db).unsafe(
      `DROP TABLE IF EXISTS "kumiko_events", "kumiko_snapshots", "kumiko_archived_streams", ` +
        `"kumiko_event_consumers", "kumiko_projections" CASCADE`,
    );
    for (const table of infraTables) {
      expect(await tableExists(testDb.db, table)).toBe(false);
    }

    await appliedApp("tbl_infra", "infra_test");

    for (const table of infraTables) {
      expect(await tableExists(testDb.db, table)).toBe(true);
    }
  });

  test("status with pending migrations exits 1 (regression-pin: CI-gating signal)", async () => {
    await generatedApp(appCwd, "tbl_pending", "pending_test");

    const status = await run(["status"], appCwd);
    expect(status.code).toBe(1);
    expect(status.log).toContain("1 pending");
  });

  test("apply on already-applied migrations is idempotent + exits 0", async () => {
    await appliedApp("tbl_idem", "idem_test");

    const res = await run(["apply"], appCwd);
    expect(res.code).toBe(0);
    expect(res.log).toContain("already applied");
  });

  test("baseline marks migrations applied without running SQL", async () => {
    await generatedApp(appCwd, "tbl_baseline", "baseline_test");

    const res = await run(["baseline"], appCwd);
    expect(res.code).toBe(0);
    expect(res.log).toContain("Marked 1 migration(s) as applied");
    await expectNothingPending();
  });

  test("validate with DATABASE_URL checks the live row-level security state of the app's tables", async () => {
    await appliedApp("tbl_validate_live", "validate_live", "tenant_id");

    const ok = await run(["validate"], appCwd);
    expect(ok.code).toBe(0);
    expect(ok.log).toContain("row-level security: live database matches");

    await dbSql(
      `ALTER TABLE "tbl_validate_live" NO FORCE ROW LEVEL SECURITY, DISABLE ROW LEVEL SECURITY`,
    );
    try {
      const gap = await run(["validate"], appCwd);
      expect(gap.code).toBe(1);
      expect(gap.err).toContain("✗ row-level security");
      expect(gap.err).toContain("tbl_validate_live (ENABLE ROW LEVEL SECURITY");
    } finally {
      await dbSql(`DROP TABLE "tbl_validate_live"`);
    }
  });

  test("validate on a database shared with another app ignores that app's unprotected tables", async () => {
    await appliedApp("tbl_validate_shared", "validate_shared", "tenant_id");
    await dbSql(`CREATE TABLE "tbl_other_app" ("id" uuid PRIMARY KEY, "tenant_id" uuid NOT NULL)`);
    try {
      const res = await run(["validate"], appCwd);
      expect(res.code).toBe(0);
      expect(res.log).toContain("tables of other apps sharing the database are not checked");
      expect(res.err).not.toContain("tbl_other_app");
    } finally {
      await dbSql(`DROP TABLE "tbl_other_app"`);
      await dbSql(`DROP TABLE "tbl_validate_shared"`);
    }
  });

  test("validate with an unreachable DATABASE_URL fails instead of skipping the live check", async () => {
    await generatedApp(appCwd, "tbl_validate_unreachable", "validate_unreachable");

    await withEnv({ DATABASE_URL: UNREACHABLE_DB }, async () => {
      const res = await run(["validate"], appCwd);
      expect(res.code).toBe(1);
      expect(res.err).toContain("✗ row-level security");
    });
  });
});
