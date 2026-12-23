// Build-time, DB-free replay: reads the checked-in `kumiko/migrations/*.sql`
// files in sequence order and reconstructs the table/column shape they
// actually produce — then that gets diffed against `.snapshot.json`.
//
// Catches the class of bug where a migration file's *content* silently
// drifts from what its filename/snapshot-entry claims (e.g. a copy-paste
// from an earlier migration): `kumiko schema validate`'s other checks only
// compare ENTITY_METAS ↔ snapshot, never the committed SQL bytes against
// either. Reuses `loadMigrationsFromDir`'s statement-splitting so the replay
// sees exactly what the real runner would execute.

import type { Snapshot } from "./migrate-generator.ts";
import { loadMigrationsFromDir } from "./migrate-runner.ts";
import {
  applyRowLevelSecurityStatement,
  IDENT,
  type MutableReplayedRowLevelSecurity,
  type ReplayedRowLevelSecurity,
  replayedOnlyRowLevelSecurityDrift,
  rowLevelSecurityDrift,
  TABLE_REF,
} from "./replay-rls.ts";

// Migration files comment out destructive ops (DROP TABLE/COLUMN) as
// `-- DESTRUCTIVE: <stmt>;  -- uncomment + ensure backup` so the real
// migrate-runner never executes them unattended. For replay purposes the
// snapshot represents the INTENDED end state, so a commented-out drop must
// still count as applied here — otherwise a table/column the snapshot
// already omits shows up as "unexpected" forever. splitSqlStatements (the
// real runner's splitter) strips `--`-comments outright, which would erase
// these markers before they ever reach applyStatement.
const DESTRUCTIVE_MARKER = /^--\s*DESTRUCTIVE:\s*(.+?;)/i;

function expandDestructiveMarkers(sqlText: string): string {
  return sqlText
    .split("\n")
    .map((line) => DESTRUCTIVE_MARKER.exec(line.trim())?.[1] ?? line)
    .join("\n");
}

export type ReplayedTable = {
  readonly columns: ReadonlySet<string>;
  // CREATE TABLE ... AS SELECT * from a source the replay can't resolve: the column set is
  // unknown, so only the table's presence is compared.
  readonly columnsUnknown?: boolean;
  readonly rowLevelSecurity?: ReplayedRowLevelSecurity;
};

type MutableReplayedTable = {
  columns: Set<string>;
  columnsUnknown?: boolean;
  rowLevelSecurity?: MutableReplayedRowLevelSecurity;
};

export type ReplayedSchema = ReadonlyMap<string, ReplayedTable>;

// Splits a parenthesized column-list body on top-level commas — depth-aware
// so commas inside `numeric(10,2)` or `DEFAULT gen_random_uuid()` don't
// fracture a column definition.
function splitTopLevel(body: string): readonly string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const ch of body) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      parts.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim().length > 0) parts.push(current);
  return parts;
}

function parseColumnNames(body: string): Set<string> {
  const columnName = new RegExp(`^${IDENT}`);
  return new Set(
    splitTopLevel(body)
      .map((part) => part.trim())
      // table-constraint or LIKE clause, not a column
      .filter((part) => !/^(CONSTRAINT|PRIMARY|UNIQUE|CHECK|FOREIGN|EXCLUDE|LIKE)\b/i.test(part))
      .flatMap((part) => part.match(columnName)?.[1] ?? []),
  );
}

// Clauses that can appear inside an ALTER TABLE body which do NOT change the
// table/column shape this replay tracks (presence only, not types/
// constraints/RLS/ownership) — recognized explicitly so they don't fall
// through to the fail-loud check as "unparsed". RENAME TO / RENAME COLUMN
// are not listed here: they change identity and are applied explicitly.
const SHAPE_NEUTRAL_ALTER_CLAUSE_RE = new RegExp(
  [
    `ALTER COLUMN\\s+${IDENT}\\s+TYPE\\b`, // int/bigint-catchup fixes
    `ALTER COLUMN\\s+${IDENT}\\s+(SET|DROP)\\s+NOT NULL\\b`,
    `ALTER COLUMN\\s+${IDENT}\\s+(SET DEFAULT\\b|DROP DEFAULT\\b)`,
    `(ADD|DROP)\\s+CONSTRAINT\\s+${IDENT}`,
    `RENAME\\s+CONSTRAINT\\s+${IDENT}\\s+TO\\s+${IDENT}`,
    `\\b(ENABLE|DISABLE|(NO\\s+)?FORCE)\\s+ROW LEVEL SECURITY\\b`,
    `^OWNER TO\\b`,
  ].join("|"),
  "gi",
);

function lastIdentifierSegment(expression: string): string | undefined {
  const match = expression.trim().match(new RegExp(`(?:^|\\.)${IDENT}$`));
  return match?.[1];
}

// One select item as CREATE TABLE AS materializes it: the alias, else the last segment of a
// plain column reference. `*` copies the single FROM table when the replay knows it.
// undefined means the item's columns cannot be told.
function selectItemColumns(
  schema: ReadonlyMap<string, MutableReplayedTable>,
  item: string,
  fromClause: string,
): Iterable<string> | undefined {
  if (/(^|\.)\*$/.test(item)) {
    const source = fromClause.match(new RegExp(`^\\s*${IDENT}\\s*(?:;|$)`))?.[1];
    const sourceTable = source === undefined ? undefined : schema.get(source);
    return sourceTable?.columnsUnknown ? undefined : sourceTable?.columns;
  }
  const alias = item.match(new RegExp(`\\bAS\\s+${IDENT}\\s*$`, "i"))?.[1];
  const name = alias ?? lastIdentifierSegment(item);
  return name === undefined ? undefined : [name];
}

function selectListColumns(
  schema: ReadonlyMap<string, MutableReplayedTable>,
  query: string,
): { readonly columns: Set<string>; readonly columnsUnknown: boolean } {
  const statement = query.trim();
  const list = statement.replace(/^SELECT\s+(?:DISTINCT\s+)?/i, "");
  if (list === statement) return { columns: new Set(), columnsUnknown: true };
  const fromAt = topLevelKeywordIndex(list, "FROM");
  const fromClause = fromAt === -1 ? "" : list.slice(fromAt + 4);
  const items = splitTopLevel(fromAt === -1 ? list : list.slice(0, fromAt)).map((item) =>
    selectItemColumns(schema, item.trim(), fromClause),
  );
  return {
    columns: new Set(items.flatMap((columns) => [...(columns ?? [])])),
    columnsUnknown: items.includes(undefined),
  };
}

function topLevelKeywordIndex(text: string, keyword: string): number {
  let depth = 0;
  const keywordRe = new RegExp(`^${keyword}\\b`, "i");
  for (let i = 0; i < text.length; i++) {
    const ch = text.charAt(i);
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (depth === 0 && /\s/.test(text.charAt(i - 1) || " ") && keywordRe.test(text.slice(i))) {
      return i;
    }
  }
  return -1;
}

// A DO block's conditions can't be evaluated here; its table DDL is applied as written, since
// guarded blocks (IF NOT EXISTS ... THEN ALTER TABLE ...) express the intended end state.
function doBlockTableStatements(statement: string, file: string): readonly string[] {
  const body = statement.match(
    /^DO\s+(?:LANGUAGE\s+\w+\s+)?(\$(?:[A-Za-z_]\w*)?\$)([\s\S]*)\1/i,
  )?.[2];
  if (body === undefined) {
    throw new Error(
      `${file}: DO block without a recognizable dollar-quoted body — refusing to guess its table DDL`,
    );
  }
  return body
    .split(";")
    .map((chunk) => chunk.match(/\b(?:CREATE|ALTER|DROP)\s+TABLE\b[\s\S]*$/i)?.[0])
    .filter((ddl): ddl is string => ddl !== undefined)
    .map((ddl) => `${ddl.trim()};`);
}

type Schema = Map<string, MutableReplayedTable>;

const emptyTable = (): MutableReplayedTable => ({ columns: new Set() });

// Each apply* below returns whether it recognized the statement.
function applyCreateTableAs(schema: Schema, statement: string): boolean {
  const [, ifNotExists, name, columnList, query] =
    statement.match(
      new RegExp(
        `^CREATE\\s+(?:UNLOGGED\\s+)?TABLE\\s+(IF NOT EXISTS\\s+)?${IDENT}(?:\\s*\\(([^)]*)\\)\\s*|(?<=")\\s*|\\s+)AS\\b([\\s\\S]*)$`,
        "i",
      ),
    ) ?? [];
  if (name === undefined || query === undefined) return false;
  if (ifNotExists !== undefined && schema.has(name)) return true;
  const explicitColumns = columnList === undefined ? undefined : parseColumnNames(columnList);
  const selected = selectListColumns(schema, query);
  schema.set(name, {
    columns: explicitColumns ?? selected.columns,
    ...(explicitColumns === undefined && selected.columnsUnknown && { columnsUnknown: true }),
  });
  return true;
}

function applyCreateTable(schema: Schema, statement: string): boolean {
  const [, ifNotExists, name, body] =
    statement.match(
      new RegExp(`^CREATE TABLE\\s+(IF NOT EXISTS\\s+)?${IDENT}\\s*\\(([\\s\\S]*)\\);?\\s*$`, "i"),
    ) ?? [];
  if (name === undefined || body === undefined) return false;
  // IF NOT EXISTS on an existing table is a no-op in Postgres: overwriting would drop columns a
  // later ALTER added and report false drift. A bare CREATE still overwrites, so that drift shows.
  if (ifNotExists === undefined || !schema.has(name)) {
    schema.set(name, { columns: parseColumnNames(body) });
  }
  return true;
}

function applyDropTable(schema: Schema, statement: string): boolean {
  const name = statement.match(new RegExp(`^DROP TABLE\\s+(?:IF EXISTS\\s+)?${IDENT}`, "i"))?.[1];
  if (name === undefined) return false;
  schema.delete(name);
  return true;
}

// ADD/DROP COLUMN: one statement can carry several clauses, applied in statement order. A body
// with no recognized clause (e.g. SET SCHEMA) returns false so the caller fails loud.
function applyColumnClauses(table: MutableReplayedTable, alterBody: string): boolean {
  const clauses = alterBody.matchAll(
    new RegExp(`(ADD|DROP)\\s+COLUMN\\s+(?:IF (?:NOT )?EXISTS\\s+)?${IDENT}`, "gi"),
  );
  let recognized = false;
  for (const [, verb, name] of clauses) {
    if (verb === undefined || name === undefined) continue;
    recognized = true;
    if (verb.toUpperCase() === "ADD") table.columns.add(name);
    else table.columns.delete(name);
  }
  return recognized || alterBody.match(SHAPE_NEUTRAL_ALTER_CLAUSE_RE) !== null;
}

function applyAlterTable(schema: Schema, statement: string): boolean {
  const [, tableName, alterBody] =
    statement.match(
      new RegExp(
        `^ALTER TABLE\\s+(?:IF EXISTS\\s+)?(?:ONLY\\s+)?${TABLE_REF}\\s+([\\s\\S]*?);?\\s*$`,
        "i",
      ),
    ) ?? [];
  if (tableName === undefined || alterBody === undefined) return false;

  const newTableName = alterBody.match(new RegExp(`^RENAME\\s+TO\\s+${IDENT}\\s*;?$`, "i"))?.[1];
  if (newTableName !== undefined) {
    const renamed = schema.get(tableName) ?? emptyTable();
    schema.delete(tableName);
    schema.set(newTableName, renamed);
    return true;
  }
  const table = schema.getOrInsertComputed(tableName, emptyTable);
  const [, from, to] =
    alterBody.match(
      new RegExp(`^RENAME\\s+(?:COLUMN\\s+)?${IDENT}\\s+TO\\s+${IDENT}\\s*;?$`, "i"),
    ) ?? [];
  if (from !== undefined && to !== undefined) {
    table.columns.delete(from);
    table.columns.add(to);
    return true;
  }
  return applyColumnClauses(table, alterBody);
}

function applyStatement(
  schema: Schema,
  statement: string,
  context: { readonly file: string },
): void {
  if (/^DO\b/i.test(statement)) {
    for (const nested of doBlockTableStatements(statement, context.file))
      applyStatement(schema, nested, context);
    // skip: DO block fully handled above
    return;
  }
  const recognized =
    applyCreateTableAs(schema, statement) ||
    applyCreateTable(schema, statement) ||
    applyDropTable(schema, statement) ||
    applyAlterTable(schema, statement);
  // CREATE INDEX and the like leave the shape alone, but unrecognized table DDL must fail loud:
  // a misleading drift report is worse than pointing at the unparsed statement.
  if (!recognized && /^(CREATE|ALTER|DROP)\s+TABLE\b/i.test(statement)) {
    const prefix = statement.slice(0, 200).replace(/\s+/g, " ").trim();
    throw new Error(
      `replayMigrationsDir: unparsed table-DDL statement in ${context.file} — ` +
        `starts with CREATE/ALTER/DROP TABLE but matched none of the replay's ` +
        `recognized patterns (CREATE TABLE, DROP TABLE, ALTER TABLE ADD/DROP ` +
        `COLUMN, RENAME TO/COLUMN, CREATE TABLE AS, DO blocks, ALTER COLUMN ... TYPE, SET/DROP NOT NULL, SET/DROP DEFAULT, ` +
        `ADD/DROP CONSTRAINT, ENABLE/DISABLE/[NO] FORCE ROW LEVEL SECURITY, OWNER TO — ` +
        `optionally-quoted identifiers). Likely genuinely unparsed hand-written ` +
        `DDL. Statement: ${prefix}${statement.length > 200 ? "…" : ""}`,
    );
  }
}

// Reads `<migrationsDir>/*.sql` in sequence order and replays every
// CREATE/ALTER/DROP TABLE statement to reconstruct the resulting schema.
// Reuses the real runner's file-discovery + statement-splitting
// (loadMigrationsFromDir) instead of a second copy, so any future change to
// sub-directory handling, numeric sort order, or the .sql filter can't
// silently drift between the runner and this replay.
export function replayMigrationsDir(migrationsDir: string): ReplayedSchema {
  const schema = new Map<string, MutableReplayedTable>();
  const migrations = loadMigrationsFromDir(migrationsDir, expandDestructiveMarkers);
  for (const migration of migrations) {
    for (const statement of migration.statements) {
      applyStatement(schema, statement, { file: migration.id });
      applyRowLevelSecurityStatement(schema, statement, { file: migration.id });
    }
  }
  return schema;
}

export type ReplayMismatch = {
  readonly tableName: string;
  readonly kind: "missing-table" | "unexpected-table" | "column-drift" | "row-level-security-drift";
  readonly detail: string;
};

function rowLevelSecurityMismatches(
  replayed: ReplayedSchema,
  snapshot: Snapshot,
): readonly ReplayMismatch[] {
  const specs = snapshot.rowLevelSecurity ?? {};
  return snapshot.tables.flatMap(({ tableName }) => {
    const table = replayed.get(tableName);
    // A missing table is already reported as missing-table.
    if (!table) return [];
    const spec = Object.hasOwn(specs, tableName) ? specs[tableName] : undefined;
    const detail =
      spec === undefined
        ? replayedOnlyRowLevelSecurityDrift(table.rowLevelSecurity)
        : rowLevelSecurityDrift(table.rowLevelSecurity, tableName, spec);
    return detail === undefined
      ? []
      : [{ tableName, kind: "row-level-security-drift" as const, detail }];
  });
}

function tableShapeMismatch(
  meta: Snapshot["tables"][number],
  table: ReplayedTable | undefined,
): ReplayMismatch | undefined {
  const { tableName } = meta;
  if (!table) {
    return {
      tableName,
      kind: "missing-table",
      detail: `snapshot expects "${tableName}" but no migration file creates it`,
    };
  }
  if (table.columnsUnknown) return undefined;
  const expected = new Set(meta.columns.map((c) => c.name));
  const missing = [...expected].filter((c) => !table.columns.has(c));
  const extra = [...table.columns].filter((c) => !expected.has(c));
  const parts = [
    ...(missing.length > 0 ? [`missing columns: ${missing.join(", ")}`] : []),
    ...(extra.length > 0 ? [`unexpected columns: ${extra.join(", ")}`] : []),
  ];
  if (parts.length === 0) return undefined;
  return { tableName, kind: "column-drift", detail: parts.join("; ") };
}

// Compares what the migration files actually produce (`replayed`) against
// what `.snapshot.json` claims (`snapshot`) — the check that would have
// caught kumiko-studio's 0016 misgeneration (snapshot correct, SQL wrong).
export function diffReplayAgainstSnapshot(
  replayed: ReplayedSchema,
  snapshot: Snapshot,
): readonly ReplayMismatch[] {
  const snapshotTableNames = new Set(snapshot.tables.map((t) => t.tableName));
  return [
    ...snapshot.tables.flatMap(
      (meta) => tableShapeMismatch(meta, replayed.get(meta.tableName)) ?? [],
    ),
    ...rowLevelSecurityMismatches(replayed, snapshot),
    ...[...replayed.keys()]
      .filter((tableName) => !snapshotTableNames.has(tableName))
      .map((tableName) => ({
        tableName,
        kind: "unexpected-table" as const,
        detail: `migrations create "${tableName}" but .snapshot.json has no entry for it`,
      })),
  ];
}
