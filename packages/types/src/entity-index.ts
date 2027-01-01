/** Composite index on an entity. Columns are referenced by field name
 *  (camelCase). `buildEntityTable` maps them to snake_case column names and
 *  names the index by convention:
 *
 *    <table>_<col1>_<col2>_idx          (non-unique)
 *    <table>_<col1>_<col2>_unique       (unique)
 *
 *  A `name` override is allowed to avoid migration churn when refactoring
 *  existing code.
 *
 *  Single-column indexes over `tenantId` are redundant because
 *  `buildEntityTable` creates them automatically; boot validation warns about
 *  them unless `{ unique: true }`, which expresses a semantic 1:1 constraint
 *  rather than a performance hint. */
export type EntityIndexDef = {
  readonly columns: readonly [string, ...string[]];
  readonly unique?: boolean;
  readonly name?: string;
  /**
   * Optional SQL fragment for a partial index — `CREATE [UNIQUE] INDEX
   * ... WHERE <condition>`. This is PostgreSQL's pattern for indexing only
   * rows that meet specified conditions; a typical example is export-job
   * idempotency: `UNIQUE(userId) WHERE status IN ('pending', 'running')`.
   *
   * Callers build the fragment with the drizzle-orm `sql\`...\`` tagged
   * template. table-builder.ts emits `.where(def.where)` on the Drizzle
   * IndexBuilder. It applies to both unique and non-unique indexes; a
   * non-unique partial index can target a status subset instead of the full
   * table.
   */
  readonly where?: unknown;
};
