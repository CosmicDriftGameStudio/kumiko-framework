import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { EntityTableMeta } from "../entity-table-meta.ts";
import { snapshotFromMetas } from "../migrate-generator.ts";
import { diffReplayAgainstSnapshot, replayMigrationsDir } from "../replay-migration-sql.ts";

function replayFiles(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), "replay-migration-sql-"));
  try {
    for (const [name, sql] of Object.entries(files)) writeFileSync(join(dir, name), sql);
    return replayMigrationsDir(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// One migration file per argument, applied in argument order.
const replayOf = (...sqls: string[]) =>
  replayFiles(Object.fromEntries(sqls.map((sql, i) => [`000${i + 1}_step.sql`, sql])));

const columnsOf = (replayed: ReturnType<typeof replayOf>, table: string) =>
  [...(replayed.get(table)?.columns ?? [])].sort();

function meta(tableName: string, columns: EntityTableMeta["columns"]): EntityTableMeta {
  return { tableName, source: "managed", indexes: [], columns };
}

const idColumn = { name: "id", pgType: "uuid", notNull: true, primaryKey: true } as const;
const titleColumn = { name: "title", pgType: "text", notNull: false } as const;

const readA = `CREATE TABLE IF NOT EXISTS "read_a" ("id" uuid PRIMARY KEY);`;
const readAWith = (column: string) =>
  `CREATE TABLE IF NOT EXISTS "read_a" ("id" uuid PRIMARY KEY, "${column}" text);`;
const widgets = `CREATE TABLE "widgets" ("id" uuid PRIMARY KEY, "title" text);`;

describe("replayMigrationsDir", () => {
  const cases: Array<[string, string[], string, string[]]> = [
    [
      "reconstructs table+column shape from CREATE TABLE",
      [
        `CREATE TABLE IF NOT EXISTS "read_accounts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "tenant_id" uuid NOT NULL,
  "stripe_customer_id" text
);
CREATE INDEX IF NOT EXISTS "read_accounts_tenant_id_idx" ON "read_accounts" ("tenant_id");`,
      ],
      "read_accounts",
      ["id", "stripe_customer_id", "tenant_id"],
    ],
    [
      "ADD COLUMN extends an already-created table across files",
      [readA, `ALTER TABLE "read_a" ADD COLUMN "title" text;`],
      "read_a",
      ["id", "title"],
    ],
    // The generator never emits IF (NOT) EXISTS on columns, but app authors may hand-edit a
    // generated migration before committing.
    [
      "ADD COLUMN IF NOT EXISTS (hand-edited) still extends the table",
      [readA, `ALTER TABLE "read_a" ADD COLUMN IF NOT EXISTS "title" text;`],
      "read_a",
      ["id", "title"],
    ],
    // publicstatus#0007 adds three columns in ONE statement; the replay only picked up the first.
    [
      "multiple ADD COLUMN clauses in a single ALTER TABLE statement all extend the table",
      [
        readA,
        `ALTER TABLE "read_a"
  ADD COLUMN IF NOT EXISTS "envelope" jsonb NOT NULL,
  ADD COLUMN IF NOT EXISTS "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  ADD COLUMN IF NOT EXISTS "last_rotated_at" timestamp with time zone DEFAULT now() NOT NULL;`,
      ],
      "read_a",
      ["envelope", "id", "last_rotated_at", "metadata"],
    ],
    [
      "mixed ADD + DROP COLUMN clauses in one statement apply in order",
      [
        readAWith("legacy"),
        `ALTER TABLE "read_a" DROP COLUMN IF EXISTS "legacy", ADD COLUMN IF NOT EXISTS "title" text;`,
      ],
      "read_a",
      ["id", "title"],
    ],
    [
      "DROP COLUMN IF EXISTS (hand-edited) still removes the column",
      [readAWith("title"), `ALTER TABLE "read_a" DROP COLUMN IF EXISTS "title";`],
      "read_a",
      ["id"],
    ],
    // CREATE TABLE IF NOT EXISTS is a no-op in Postgres for an existing table; treating it as an
    // overwrite discards an in-between ALTER TABLE, the copy-paste-migration class to catch.
    [
      "CREATE TABLE IF NOT EXISTS for an already-created table is a no-op, not an overwrite",
      [readA, `ALTER TABLE "read_a" ADD COLUMN "title" text;`, readA],
      "read_a",
      ["id", "title"],
    ],
    // The migrate-runner never executes a DESTRUCTIVE marker, but the snapshot already holds the
    // post-drop state, so not replaying it would report a mismatch forever.
    [
      "commented-out destructive DROP COLUMN is replayed as applied",
      [
        readAWith("legacy"),
        `-- DESTRUCTIVE: ALTER TABLE "read_a" DROP COLUMN "legacy";  -- uncomment + ensure backup`,
      ],
      "read_a",
      ["id"],
    ],
    // Real committed migrations do this (publicstatus 0014_marketing-waitlist.sql); failing loud
    // turned a graceful missing-table report into a hard abort.
    [
      "an unquoted CREATE TABLE identifier parses instead of failing loud",
      [`CREATE TABLE widgets ("id" uuid PRIMARY KEY);`],
      "widgets",
      ["id"],
    ],
    [
      "a bare table-level PRIMARY KEY/UNIQUE clause isn't parsed as a column",
      [`CREATE TABLE widgets (id uuid, sku text, name text, UNIQUE (sku), PRIMARY KEY (id));`],
      "widgets",
      ["id", "name", "sku"],
    ],
    // Real committed shape-neutral DDL (kumiko-studio 0002_file_refs_soft_delete.sql,
    // publicstatus 0020_add-monitor-checks.sql) that once threw "unparsed table-DDL statement".
    [
      "shape-neutral ALTER COLUMN/CONSTRAINT clauses don't fail loud",
      [
        `CREATE TABLE IF NOT EXISTS "widgets" ("id" uuid PRIMARY KEY, "title" text);
ALTER TABLE "widgets" ALTER COLUMN "title" SET NOT NULL;
ALTER TABLE "widgets" ALTER COLUMN "title" SET DEFAULT 'untitled';
ALTER TABLE "widgets" ADD CONSTRAINT "widgets_title_check" CHECK (length("title") > 0);
ALTER TABLE "widgets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "widgets" OWNER TO app_user;`,
      ],
      "widgets",
      ["id", "title"],
    ],
    [
      "ALTER TABLE ONLY / IF EXISTS / public. change the named table and create no phantom table",
      [
        `CREATE TABLE IF NOT EXISTS "widgets" ("id" uuid PRIMARY KEY);
ALTER TABLE ONLY "widgets" ADD COLUMN "a" text;
ALTER TABLE IF EXISTS "widgets" ADD COLUMN "b" text;
ALTER TABLE public."widgets" ADD COLUMN "c" text;
ALTER TABLE IF EXISTS ONLY public.widgets ADD COLUMN "d" text;`,
      ],
      "widgets",
      ["a", "b", "c", "d", "id"],
    ],
    [
      "FORCE / NO FORCE ROW LEVEL SECURITY is shape-neutral",
      [
        `CREATE TABLE IF NOT EXISTS "widgets" ("id" uuid PRIMARY KEY, "title" text);
ALTER TABLE "widgets" FORCE ROW LEVEL SECURITY;
ALTER TABLE widgets NO FORCE ROW LEVEL SECURITY;`,
      ],
      "widgets",
      ["id", "title"],
    ],
  ];

  test.each(cases)("%s", (_name, sqls, table, columns) => {
    const replayed = replayOf(...sqls);
    expect([...replayed.keys()]).toEqual([table]);
    expect(columnsOf(replayed, table)).toEqual(columns);
  });

  test("commented-out destructive DROP TABLE is replayed as applied", () => {
    const replayed = replayOf(
      readA,
      `-- DESTRUCTIVE: DROP TABLE IF EXISTS "read_a";  -- uncomment + ensure backup`,
    );
    expect([...replayed.keys()]).toEqual([]);
  });

  test.each([
    [
      "an unparsed ALTER TABLE statement fails loud instead of vanishing",
      `CREATE TABLE IF NOT EXISTS "widgets" ("id" uuid PRIMARY KEY);
ALTER TABLE "widgets" SET SCHEMA "other";`,
    ],
    [
      "schema-qualified CREATE TABLE (public.widgets) fails loud — IDENT rejects '.'",
      "CREATE TABLE public.widgets (id uuid PRIMARY KEY);\n",
    ],
  ])("%s", (_name, sql) => {
    expect(() => replayOf(sql)).toThrow(/unparsed table-DDL statement/);
  });
});

describe("diffReplayAgainstSnapshot", () => {
  const diff = (metas: EntityTableMeta[], ...sqls: string[]) =>
    diffReplayAgainstSnapshot(replayOf(...sqls), snapshotFromMetas(metas));

  test("clean: replayed schema matches snapshot exactly", () => {
    const mismatches = diff([meta("read_a", [idColumn, titleColumn])], readAWith("title"));
    expect(mismatches).toEqual([]);
  });

  // kumiko-studio 0016: the snapshot records store_api_tokens, but the migration file meant to
  // create it is a copy of an earlier one, so the table only ever exists on paper.
  test("misgenerated migration: snapshot expects a table no file actually creates", () => {
    const readAccounts = `CREATE TABLE IF NOT EXISTS "read_accounts" ("id" uuid PRIMARY KEY, "stripe_customer_id" text);`;
    const mismatches = diff(
      [
        meta("read_accounts", [
          idColumn,
          { name: "stripe_customer_id", pgType: "text", notNull: false },
        ]),
        meta("store_api_tokens", [idColumn, { name: "token_hash", pgType: "text", notNull: true }]),
      ],
      readAccounts,
      // bug: this should create store_api_tokens, but it's a copy of 0001
      readAccounts,
    );
    expect(mismatches).toEqual([
      {
        tableName: "store_api_tokens",
        kind: "missing-table",
        detail: 'snapshot expects "store_api_tokens" but no migration file creates it',
      },
    ]);
  });

  test("column drift: migration creates a table with the wrong columns", () => {
    expect(diff([meta("read_a", [idColumn, titleColumn])], readA)).toEqual([
      { tableName: "read_a", kind: "column-drift", detail: "missing columns: title" },
    ]);
  });

  test("unexpected table: migrations create a table the snapshot doesn't know about", () => {
    const orphan = `CREATE TABLE IF NOT EXISTS "orphan" ("id" uuid PRIMARY KEY);`;
    expect(diff([], orphan)).toEqual([
      {
        tableName: "orphan",
        kind: "unexpected-table",
        detail: 'migrations create "orphan" but .snapshot.json has no entry for it',
      },
    ]);
  });
});

describe("replayMigrationsDir: RENAME, CREATE TABLE AS, DO blocks", () => {
  test("ALTER TABLE RENAME TO moves the table with its columns", () => {
    const replayed = replayOf(widgets, `ALTER TABLE "widgets" RENAME TO "gadgets";`);
    expect([...replayed.keys()]).toEqual(["gadgets"]);
    expect(columnsOf(replayed, "gadgets")).toEqual(["id", "title"]);
  });

  const widgetCases: Array<[string, string, string[]]> = [
    [
      "RENAME COLUMN (with and without the COLUMN keyword) renames in place",
      `ALTER TABLE "widgets" RENAME COLUMN "title" TO "name";
ALTER TABLE "widgets" RENAME "name" TO "label";`,
      ["id", "label"],
    ],
    [
      "RENAME CONSTRAINT does not change the shape",
      `ALTER TABLE "widgets" RENAME CONSTRAINT "a" TO "b";`,
      ["id", "title"],
    ],
    [
      "DO block: guarded ADD COLUMN is applied as the intended end state",
      `DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns WHERE table_name = 'widgets' AND column_name = 'color'
  ) THEN
    ALTER TABLE "widgets" ADD COLUMN "color" text;
  END IF;
END
$$;`,
      ["color", "id", "title"],
    ],
    [
      "DO block without table DDL is a no-op, and following statements still apply",
      `DO $tag$ BEGIN UPDATE "widgets" SET title = 'x'; END $tag$;
ALTER TABLE "widgets" ADD COLUMN "after_do" text;`,
      ["after_do", "id", "title"],
    ],
    [
      "DO block with an alphanumeric dollar tag is applied",
      `DO $do1$ BEGIN ALTER TABLE "widgets" ADD COLUMN "color" text; END $do1$;`,
      ["color", "id", "title"],
    ],
  ];

  test.each(widgetCases)("%s", (_name, sql, columns) => {
    expect(columnsOf(replayOf(widgets, sql), "widgets")).toEqual(columns);
  });

  const createAsCases: Array<[string, string, string, string[]]> = [
    [
      "CREATE TABLE AS takes columns from aliases and plain references",
      `CREATE TABLE "widgets_archive" AS SELECT w."id", w.title AS caption, count(*) AS total FROM "widgets" w GROUP BY 1, 2;`,
      "widgets_archive",
      ["caption", "id", "total"],
    ],
    [
      "CREATE TABLE AS directly after a closing quote needs no whitespace",
      `CREATE TABLE "snap"AS SELECT "id" FROM "src";`,
      "snap",
      ["id"],
    ],
    [
      "CREATE TABLE AS with an explicit column list uses that list",
      `CREATE TABLE "pairs" ("a", "b") AS SELECT 1, 2;`,
      "pairs",
      ["a", "b"],
    ],
  ];

  test.each(createAsCases)("%s", (_name, sql, table, columns) => {
    expect(columnsOf(replayOf(widgets, sql), table)).toEqual(columns);
  });

  test("CREATE TABLE AS SELECT * copies the columns of a known source table", () => {
    const replayed = replayOf(widgets, `CREATE TABLE "widgets_copy" AS SELECT * FROM "widgets";`);
    expect(columnsOf(replayed, "widgets_copy")).toEqual(["id", "title"]);
    expect(replayed.get("widgets_copy")?.columnsUnknown).toBeUndefined();
  });

  const mystery = `CREATE TABLE "mystery" AS SELECT * FROM "external_source";`;

  test("CREATE TABLE AS SELECT * from an unknown source only tracks the table", () => {
    expect(replayOf(mystery).get("mystery")?.columnsUnknown).toBe(true);
  });

  test("a snapshot comparison skips column drift for a table with unknown columns", () => {
    const snapshot = snapshotFromMetas([
      meta("mystery", [{ name: "id", pgType: "uuid", notNull: true }]),
    ]);
    expect(diffReplayAgainstSnapshot(replayOf(mystery), snapshot)).toEqual([]);
  });

  test("DO block with a single-quoted body fails loudly instead of being ignored", () => {
    expect(() =>
      replayFiles({
        "0001_init.sql": widgets,
        "0002_quoted.sql": `DO 'BEGIN ALTER TABLE widgets ADD COLUMN color text; END';`,
      }),
    ).toThrow(/0002_quoted: DO block/);
  });

  test("a table name ending in as is not mistaken for CREATE TABLE AS", () => {
    const replayed = replayOf(
      `CREATE TABLE IF NOT EXISTS "read_themas" ("id" uuid PRIMARY KEY, "titel" text NOT NULL);`,
    );
    expect([...replayed.keys()]).toEqual(["read_themas"]);
    expect([...(replayed.get("read_themas")?.columns.keys() ?? [])]).toEqual(["id", "titel"]);
  });
});
