// @runtime dev
import type { ColumnMeta, DbConnection } from "@cosmicdrift/kumiko-framework/db";
import type { Registry } from "@cosmicdrift/kumiko-framework/engine";
import {
  addMissingColumns,
  addMissingIndexes,
  columnNamesByPublicTable,
  relationNamesInPublicSchema,
  schemaTableName,
  tableToMeta,
  unsafePushTables,
} from "@cosmicdrift/kumiko-framework/internal/stack-support";

// DDL must not run through the system-scoped `db` of a stack: each scoped statement is its own transaction, which CREATE INDEX CONCURRENTLY rejects.
type DbHolder = { readonly db: DbConnection; readonly unscopedDb?: DbConnection };

function ddlDbOf(stack: DbHolder): DbConnection {
  return stack.unscopedDb ?? stack.db;
}

// biome-ignore lint/suspicious/noConsole: stack-internal status logging
const logInfo = (msg: string): void => console.log(msg);

// Postgres cuts longer identifiers, so the catalog only knows the cut name.
const MAX_IDENTIFIER_LENGTH = 63;
const catalogName = (name: string): string => name.slice(0, MAX_IDENTIFIER_LENGTH);

type LiveSchema = {
  readonly columnsByTable: ReadonlyMap<string, ReadonlySet<string>>;
  readonly relationNames: ReadonlySet<string>;
};

/**
 * Push all implicit-projection tables — one per `r.entity()` — that the
 * registry knows about. setupTestStack already handles explicit
 * projections, MSPs, and `r.storeTable()` declarations in its own loop;
 * implicit projections are the missing piece for a fresh boot.
 *
 * Idempotent via a schema lookup so a persistent dev DB
 * (`KUMIKO_DEV_DB_NAME`) reuses existing tables on reboot. One batched
 * push at the end so drizzle-kit's `generateMigration` runs once over
 * the whole missing set.
 *
 * Lives next to `setupTestStack` because both are stack-bootstrap
 * helpers that legitimately speak the `unsafe*`-DDL layer; the
 * Table-DDL Guard's stack/** allowlist is the single shared exemption
 * site. Apps still declare data via `r.entity()` / `r.storeTable()` and
 * never call this directly.
 */
export async function pushEntityProjectionTables(
  stack: DbHolder,
  registry: Registry,
): Promise<void> {
  const seen = new Set<unknown>();
  const missing: Record<string, unknown> = {};
  const [columnsByTable, relationNames] = await Promise.all([
    columnNamesByPublicTable(ddlDbOf(stack)),
    relationNamesInPublicSchema(ddlDbOf(stack)),
  ]);
  const live: LiveSchema = { columnsByTable, relationNames };

  for (const [projName, proj] of registry.getAllProjections()) {
    if (!proj.isImplicit) continue;
    if (seen.has(proj.table)) continue;
    seen.add(proj.table);
    const physical = schemaTableName(proj.table) ?? tableToMeta(proj.table).tableName;
    if (!live.relationNames.has(catalogName(physical))) {
      missing[projName] = proj.table;
      continue;
    }
    await syncExistingProjectionTable(stack, live, physical, proj.table);
  }

  if (Object.keys(missing).length > 0) {
    await unsafePushTables(ddlDbOf(stack), missing);
  }
}

function isUnsafeToAutoAdd(col: ColumnMeta): boolean {
  return col.notNull && !col.primaryKey && col.defaultSql === undefined;
}

// Backfills columns and indexes a persistent dev DB predates; a required column with no
// default can't be added safely on a table that may hold rows, so that
// stays a boot error instead.
async function syncExistingProjectionTable(
  stack: DbHolder,
  live: LiveSchema,
  physical: string,
  table: unknown,
): Promise<void> {
  const meta = tableToMeta(table);
  const liveColumns = live.columnsByTable.get(catalogName(physical)) ?? new Set<string>();
  const missingIndexes = meta.indexes.filter(
    (idx) => !live.relationNames.has(catalogName(idx.name)),
  );
  const missingColumns = meta.columns.filter((c) => !liveColumns.has(c.name));
  if (missingColumns.length === 0) {
    await addMissingIndexes(ddlDbOf(stack), physical, missingIndexes);
    return;
  }

  const unsafeColumns = missingColumns.filter(isUnsafeToAutoAdd);
  if (unsafeColumns.length > 0) {
    const devDbName = process.env["KUMIKO_DEV_DB_NAME"] ?? "<KUMIKO_DEV_DB_NAME>";
    throw new Error(
      `[kumiko-stack] table "${physical}" is missing required column(s) ` +
        `${unsafeColumns.map((c) => `"${c.name}"`).join(", ")} with no default. ` +
        "The dev server only adds columns it can fill by itself. To keep your data, give the field " +
        "a default or make it optional and start again. If it has to stay required, or you renamed " +
        "it, raise eventVersion and add an eventMigrations step that gives old events a value, then " +
        "generate a migration (`bunx kumiko-schema generate <name>`) and apply it to this database: " +
        `\`DATABASE_URL=postgres://<user>:<password>@<host>:<port>/${devDbName} bun run bin/kumiko.ts schema apply\`. ` +
        `If the data does not matter, drop the database (\`dropdb ${devDbName}\`) and the next ` +
        "start creates it again.",
    );
  }

  logInfo(
    `[kumiko-stack] table ${physical} is missing column(s) ` +
      `${missingColumns.map((c) => `"${c.name}"`).join(", ")} — adding`,
  );
  await addMissingColumns(ddlDbOf(stack), physical, missingColumns);
  await addMissingIndexes(ddlDbOf(stack), physical, missingIndexes);
}
