import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import type { DbConnection } from "./connection.ts";
import { pgTypeToSqlType } from "./dialect.ts";
import type { ColumnMeta, EntityTableMeta, IndexMeta } from "./entity-table-meta.ts";
import {
  alterTableAddColumn,
  applyTableRowLevelSecurity,
  createIndexIfNotExists,
  executeDdlStatement,
} from "./queries/ddl.ts";
import { renderTableDdl, renderTablesDdl } from "./render-ddl.ts";
import type { RowLevelSecurityMode } from "./render-rls-ddl.ts";
import { rowLevelSecurityModeOf } from "./row-level-security-connection.ts";
import { relationNamesInPublicSchema, tableExists } from "./schema-inspection.ts";
import { buildEntityTable, toTableName } from "./table-builder.ts";
import { asEntityTableMeta } from "./table-introspection.ts";

/**
 * Bypass: creates an entity-table directly without going through the
 * full registry. Reserved for framework-internal meta-tables and
 * test setup — apps declare data via `r.entity(...)`.
 */
export async function unsafeCreateEntityTable(
  db: DbConnection,
  entity: EntityDefinition,
  entityName?: string,
): Promise<void> {
  const table = buildEntityTable({ ...entity, name: entityName ?? "entity" });
  await unsafePushTables(db, { [entityName ?? "entity"]: table });
}

export async function unsafeEnsureEntityTable(
  db: DbConnection,
  entity: EntityDefinition,
  entityName?: string,
): Promise<boolean> {
  const resolvedName = entity.table ?? toTableName(entityName ?? "entity");
  if (await tableExists(db, `public.${resolvedName}`)) return false;
  await unsafeCreateEntityTable(db, entity, entityName);
  return true;
}

// Tables produced by the native dialect already carry EntityTableMeta-shape
// (source/columns/indexes). renderTableDdl converts that to CREATE TABLE +
// CREATE INDEX statements executed via db/queries/test-stack.
export function tableToMeta(table: unknown): EntityTableMeta {
  const meta = asEntityTableMeta(table);
  if (!meta) throw new Error("unsafePushTables: argument is not a SchemaTable / EntityTableMeta");
  return meta;
}

/** Applies ALTER TABLE ADD COLUMN for exactly the given columns. */
export async function addMissingColumns(
  db: DbConnection,
  tableName: string,
  columns: readonly ColumnMeta[],
): Promise<void> {
  for (const col of columns) {
    const type = renderColumnType(col);
    const notNull = col.notNull && !col.primaryKey ? " NOT NULL" : "";
    const defaultClause = col.defaultSql !== undefined ? ` DEFAULT ${col.defaultSql}` : "";
    await alterTableAddColumn(db, tableName, col.name, type, defaultClause, notNull);
  }
}

/** CREATE [UNIQUE] INDEX IF NOT EXISTS for exactly the given indexes. */
export async function addMissingIndexes(
  db: DbConnection,
  tableName: string,
  indexes: readonly IndexMeta[],
): Promise<void> {
  for (const idx of indexes) {
    const kind = idx.unique ? "UNIQUE INDEX" : "INDEX";
    const colList = idx.columns.map((c) => `"${c}"`).join(", ");
    await createIndexIfNotExists(db, kind, idx.name, tableName, colList, idx.whereSql);
  }
}

/**
 * Re-applies the row-level security DDL on a table that already exists. The create functions of
 * framework tables skip the push for existing tables, so databases created before row-level
 * security was switched on would never get the policies. Idempotent; no-op unless the mode is "on".
 */
export async function ensureTableRowLevelSecurity(db: DbConnection, table: unknown): Promise<void> {
  if (rowLevelSecurityModeOf(db) === "on") await applyTableRowLevelSecurity(db, tableToMeta(table));
}

/**
 * Bypass: pushes table definitions to the database directly. Produces
 * CREATE TABLE IF NOT EXISTS + CREATE INDEX statements via renderTableDdl
 * and executes them via db/queries/test-stack. Idempotent re-runs are safe.
 *
 * Reserved for framework-internal meta-tables + test setup. App-defined
 * entities go through `kumiko schema apply` (committed SQL files).
 */
export async function unsafePushTables(
  db: DbConnection,
  tables: Record<string, unknown>,
  prevTables?: Record<string, unknown>,
  options: { readonly rowLevelSecurity?: RowLevelSecurityMode } = {},
): Promise<void> {
  const rowLevelSecurity = options.rowLevelSecurity ?? rowLevelSecurityModeOf(db);
  const prevMetas = new Map<string, EntityTableMeta>();
  if (prevTables) {
    for (const [key, table] of Object.entries(prevTables)) {
      const meta = tableToMeta(table);
      prevMetas.set(key, meta);
    }
  }

  for (const [key, table] of Object.entries(tables)) {
    const meta = tableToMeta(table);
    const prev = prevMetas.get(key);

    if (prev) {
      const prevCols = new Set(prev.columns.map((c) => c.name));
      const newCols = meta.columns.filter((c) => !prevCols.has(c.name));
      await addMissingColumns(db, meta.tableName, newCols);
      const prevIdxNames = new Set(prev.indexes.map((i) => i.name));
      await addMissingIndexes(
        db,
        meta.tableName,
        meta.indexes.filter((i) => !prevIdxNames.has(i.name)),
      );
    } else {
      const statements = renderTableDdl(meta);
      for (const stmt of statements) {
        await executeDdlStatement(db, stmt);
      }
    }
    if (rowLevelSecurity === "on") await applyTableRowLevelSecurity(db, meta);
  }
}

// One round trip for all missing tables. Only for a database without a parallel pusher: the lock
// and the policy shape check of applyTableRowLevelSecurity are skipped.
export async function unsafeCreateMissingTables(
  db: DbConnection,
  metas: readonly EntityTableMeta[],
  options: { readonly rowLevelSecurity?: RowLevelSecurityMode } = {},
): Promise<void> {
  const rowLevelSecurity = options.rowLevelSecurity ?? rowLevelSecurityModeOf(db);
  const existing = await relationNamesInPublicSchema(db);
  const missing = metas.filter((meta) => !existing.has(meta.tableName));
  // skip: nothing to create
  if (missing.length === 0) return;
  await executeDdlStatement(db, renderTablesDdl(missing, { rowLevelSecurity }).join("\n"));
}

// Idempotent bootstrap for a framework meta-table that several boot paths create.
export async function pushTableIfMissing(
  db: DbConnection,
  fullyQualifiedName: string,
  tables: Record<string, unknown>,
): Promise<void> {
  // skip: table already exists — bootstrap runs from multiple paths
  if (await tableExists(db, fullyQualifiedName)) return;
  await unsafePushTables(db, tables);
}

function renderColumnType(col: ColumnMeta): string {
  return pgTypeToSqlType(col.pgType);
}
