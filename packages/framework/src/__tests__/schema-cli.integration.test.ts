// `kumiko schema` without a database: usage, `generate` and the static checks of `validate`.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { schemaApps, schemaFile, tableMeta, UNREACHABLE_DATABASE } from "./framework-stage.ts";

// CI sets DATABASE_URL to a database shared by all files; with it `validate` would check that too.
const newApp = schemaApps(() => undefined);

const appWithTable = (tableName: string) =>
  newApp({ "schema.ts": schemaFile(tableMeta(tableName)) });

/** An app after `generate init`. */
async function generatedApp(schema = schemaFile(tableMeta("read_widgets"))) {
  const app = newApp({ "schema.ts": schema });
  expect(await app.run("generate init")).toMatchObject({ code: 0, err: "" });
  return app;
}

describe("usage", () => {
  test.each(["", "--help", "-h", "help"])("`schema %s` prints it and exits 0", async (command) => {
    const { code, log, err } = await newApp({}).run(command);
    expect({ code, err }).toEqual({ code: 0, err: "" });
    expect(log).toContain("Subcommands:");
  });

  test("an unknown subcommand exits 1 and names the known ones", async () => {
    const { code, log, err } = await newApp({}).run("cutover");
    expect({ code, log }).toEqual({ code: 1, log: "" });
    expect(err).toContain('Unknown subcommand: "cutover"');
    expect(err).toContain("Allowed: generate | validate | apply | baseline | status");
  });

  test.each(["apply", "status"])("`%s` without DATABASE_URL exits 1", async (command) => {
    const { code, err } = await newApp({}).run(command);
    expect(code).toBe(1);
    expect(err).toContain("DATABASE_URL not set");
  });

  test("`status` without kumiko/migrations exits 0 and asks no database", async () => {
    const { code, log, err } = await newApp({}).run("status", undefined, {
      DATABASE_URL: UNREACHABLE_DATABASE,
    });
    expect({ code, err }).toEqual({ code: 0, err: "" });
    expect(log).toContain("No kumiko/migrations/");
    expect(log).toContain("legacy drizzle path");
  });
});

describe("generate", () => {
  test.each(["--help", "-h"])("%s prints usage and writes nothing", async (help) => {
    const app = appWithTable("tbl_a");
    const { code, log, err } = await app.run(`generate ${help}`);
    expect({ code, err }).toEqual({ code: 0, err: "" });
    expect(log).toContain("Usage: schema generate <name>");
    expect(app.migrations()).toBeNull();
  });

  test.each([
    ["no name", "", "Usage: schema generate <name>"],
    ["a name starting with --", "--evil", 'Invalid migration name "--evil"'],
    ["a name leaving the folder", "../../evil", "Invalid migration name"],
    ["a flag that does not exist", "init --dry-run", "Unrecognized argument(s): --dry-run"],
  ])("%s exits 1 and writes nothing", async (_what, args, message) => {
    const app = appWithTable("tbl_a");
    const { code, err } = await app.run(`generate ${args}`);
    expect(code).toBe(1);
    expect(err).toContain(message);
    // The same command also runs as `kumiko schema`, so usage names no binary.
    expect(err).not.toContain("kumiko-schema");
    expect(app.migrations()).toBeNull();
  });

  test("writes the migration and the snapshot, and nothing more on a second run", async () => {
    const app = appWithTable("tbl_a");
    expect((await app.run("generate add-user-table")).code).toBe(0);
    const written = app.migrations();
    expect(Object.keys(written ?? {})).toEqual([
      "migrations/.snapshot.json",
      "migrations/0001_add-user-table.sql",
    ]);
    expect(written?.["migrations/0001_add-user-table.sql"]).toContain(
      'CREATE TABLE IF NOT EXISTS "tbl_a"',
    );

    const second = await app.run("generate noop");
    expect(second.code).toBe(0);
    expect(second.log).toContain("No schema changes detected");
    expect(app.migrations()).toEqual(written);
  });

  test("a raised eventVersion is recorded, so a later rename needs another one", async () => {
    const personSchema = (nameColumn: string, entityEventVersion: number) =>
      schemaFile(tableMeta("tbl_person", [nameColumn], { source: "managed", entityEventVersion }));
    const init = await generatedApp(personSchema("first_name", 1));

    const raised = newApp({ ...init.migrations(), "schema.ts": personSchema("first_name", 2) });
    expect((await raised.run("generate bump")).code).toBe(0);
    const afterRaise = raised.migrations() ?? {};
    expect(Object.keys(afterRaise)).toEqual(Object.keys(init.migrations() ?? {}));
    const snapshot = JSON.parse(afterRaise["migrations/.snapshot.json"] ?? "");
    expect(snapshot.tables[0].entityEventVersion).toBe(2);

    const renamed = newApp({ ...afterRaise, "schema.ts": personSchema("given_name", 2) });
    const { code, err } = await renamed.run("generate rename");
    expect(code).toBe(1);
    expect(err).toContain("without a raised eventVersion");
    expect(renamed.migrations()).toEqual(afterRaise);
  });
});

describe("generate and validate refuse a schema they cannot use, and write nothing", () => {
  const twice = schemaFile(tableMeta("in_app_messages"), tableMeta("in_app_messages"));

  test.each(["generate init", "validate"])("`%s` without kumiko/schema.ts", async (command) => {
    const app = newApp({});
    const { code, err } = await app.run(command);
    expect(code).toBe(1);
    expect(err).toContain("kumiko/schema.ts");
    expect(err).toContain("is missing");
    expect(app.migrations()).toBeNull();
  });

  test.each(["generate init", "validate"])("`%s` with a table listed twice", async (command) => {
    const app = newApp({ "schema.ts": twice });
    const { code, err } = await app.run(command);
    expect(code).toBe(1);
    expect(err).toContain('"in_app_messages" 2 times');
    expect(app.migrations()).toBeNull();
  });

  test("existing migrations and their snapshot stay as they are", async () => {
    const existing = (await generatedApp()).migrations();
    const app = newApp({ ...existing, "schema.ts": twice });
    const { code, err } = await app.run("generate foo");
    expect(code).toBe(1);
    expect(err).toContain('"in_app_messages" 2 times');
    expect(app.migrations()).toEqual(existing);
  });
});

describe("validate", () => {
  test("a table without a migration is drift and names the command that fixes it", async () => {
    const app = appWithTable("read_widgets");
    const { code, err } = await app.run("validate");
    expect(code).toBe(1);
    for (const part of ["schema drift", "read_widgets", "kumiko-schema generate"]) {
      expect(err).toContain(part);
    }
    expect(app.migrations()).toBeNull();
  });

  test("passes after generate; without FEATURES the boot check is skipped", async () => {
    const { code, log, err } = await (await generatedApp()).run("validate");
    expect({ code, err }).toEqual({ code: 0, err: "" });
    expect(log).toContain("migrations match");
    expect(log).toContain("table/column names match .snapshot.json");
    expect(log).toContain("boot: skipped");
  });

  // Edited by hand after `generate`: the snapshot still matches the schema, the SQL no longer does.
  const fixSql = "Fix (missing-table/column-drift/row-level-security-drift)";
  const fixUnknownTable = "Fix (unexpected-table)";
  test.each([
    {
      edit: "creates another table than the snapshot names",
      file: "migrations/0001_init.sql",
      table: "read_widgets_v2",
      messages: ["migration-content drift", "read_widgets"],
      absent: [],
    },
    {
      edit: "lacks a column the snapshot names",
      file: "migrations/0001_init.sql",
      table: "read_widgets",
      messages: ["missing columns: note", fixSql],
      absent: [fixUnknownTable],
    },
    {
      edit: "creates a table nobody registered",
      file: "migrations/0002_raw.sql",
      table: "marketing_waitlist",
      messages: ["marketing_waitlist", fixUnknownTable, "r.storeTable"],
      absent: [fixSql],
    },
  ])("a migration that $edit is drift", async ({ file, table, messages, absent }) => {
    const app = await generatedApp(schemaFile(tableMeta("read_widgets", ["note"])));
    app.write(file, `CREATE TABLE IF NOT EXISTS "${table}" ("id" uuid PRIMARY KEY);\n`);
    const { code, err } = await app.run("validate");
    expect(code).toBe(1);
    for (const message of messages) expect(err).toContain(message);
    for (const hint of absent) expect(err).not.toContain(hint);
  });

  // By file path, not by package name: the app folder has no node_modules.
  const enginePath = join(import.meta.dir, "../engine/index.ts");
  const appWithFeatures = (features: string) =>
    generatedApp(`import { createEntity, defineFeature } from "${enginePath}";
${schemaFile(tableMeta("read_widgets"))}export const FEATURES = [${features}];`);

  // `fileStorage` of runProdApp has a default, so a missing provider is no reason to fail here.
  const photoFeature = `defineFeature("docs", (r) => {
    r.entity(createEntity({ name: "doc", table: "Docs", fields: { photo: { type: "image" } } }));
  })`;
  test.each([
    ["an empty list", ""],
    ["an image field without FILE_STORAGE_PROVIDER", photoFeature],
  ])("features pass the boot check: %s", async (_what, features) => {
    const app = await appWithFeatures(features);
    const { code, log, err } = await app.run("validate", undefined, {
      FILE_STORAGE_PROVIDER: undefined,
    });
    expect({ code, err }).toEqual({ code: 0, err: "" });
    expect(log).toContain("feature configuration is valid");
  });

  test("a menu entry to a screen that does not exist fails the boot check", async () => {
    const app = await appWithFeatures(`defineFeature("probe", (r) => {
      r.nav({ id: "nav-ghost", label: "Ghost", screen: "probe:screen:ghost" });
    })`);
    const { code, err } = await app.run("validate");
    expect(code).toBe(1);
    for (const part of ["✗ boot [", "probe:screen:ghost", "is not registered"]) {
      expect(err).toContain(part);
    }
  });
});
