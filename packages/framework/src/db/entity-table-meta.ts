// EntityTableMeta — plain-data schema meta for a read-model table.
// Single source of truth instead of a married drizzle pgTable builder.
//
// Phase 3a (Drizzle-Replacement Plan): type + generator exist in parallel
// with buildEntityTable. Consumers stay on EntityTable (via adapter
// `entityTableMetaToEntityTable`) until Phase 4 moves the query API to Bun.sql.
//
// Two sources:
//   1. **Managed** — EntityDefinition via deriveEntityTableMeta(name, entity).
//      Standard path with base columns (id, tenant_id, version, inserted_at,
//      modified_at, inserted_by_id, modified_by_id, optional softDelete cols),
//      automatic tenant_id index, audit-capable. Defaults to source: "managed".
//   2. **Unmanaged** — defineUnmanagedTable(input), or
//      deriveEntityTableMeta(..., { source: "unmanaged" }) when you still want
//      entity-shaped base columns. Escape hatch: no forced audit trail for the
//      hand-built path; app author owns tenant scoping / versioning. Prefer a
//      `store_` table name — `read_` is reserved for managed projections (#1208/#1220).

import type { Writable } from "@cosmicdrift/kumiko-types/executor-brand";
import type { EntityDefinition, EntityIndexDef } from "@cosmicdrift/kumiko-types/fields";
import type { EntityRelations } from "@cosmicdrift/kumiko-types/relations";
import type { EntityTenancy, TenancyBrand } from "@cosmicdrift/kumiko-types/tenancy-brand";
import { collectPiiEncryptedFields, isRecordKeyedField } from "../crypto/index.ts";
import type { FeatureDefinition } from "../engine/types/index.ts";

import { isSqlExpression } from "./dialect.ts";
import { fieldToColumnMeta } from "./entity-column-meta.ts";
import { autoIndexedReferenceFieldNames } from "./entity-table-indexes.ts";
import type {
  BuildEntityTableMetaOptions,
  ColumnMeta,
  EntityTableMeta,
  IndexMeta,
  UnmanagedTableInput,
} from "./entity-table-meta-types.ts";
import {
  READ_MODEL_PREFIX,
  SOFT_DELETE_LIVE_ROW_PREDICATE,
  toSnakeCase,
  toTableName,
} from "./table-builder.ts";
import { brandWritable } from "./table-introspection.ts";

export type {
  BuildEntityTableMetaOptions,
  ColumnMeta,
  CompositePrimaryKeyMeta,
  EntityTableMeta,
  IndexMeta,
  PgType,
  UnmanagedTableInput,
} from "./entity-table-meta-types.ts";

// Standard base columns for event-sourced read-model tables. Mirrors
// `buildBaseColumns()` from table-builder.ts (drizzle variant).
function fullBaseColumns(idType: "uuid" | "serial", softDelete: boolean): readonly ColumnMeta[] {
  const idCol: ColumnMeta =
    idType === "uuid"
      ? {
          name: "id",
          pgType: "uuid",
          notNull: true,
          defaultSql: "gen_random_uuid()",
          primaryKey: true,
        }
      : { name: "id", pgType: "serial", notNull: true, primaryKey: true };

  const cols: ColumnMeta[] = [
    idCol,
    { name: "tenant_id", pgType: "uuid", notNull: true },
    { name: "version", pgType: "integer", notNull: true, defaultSql: "1" },
    { name: "inserted_at", pgType: "timestamptz", notNull: true, defaultSql: "now()" },
    { name: "modified_at", pgType: "timestamptz", notNull: false },
    { name: "inserted_by_id", pgType: "text", notNull: false },
    { name: "modified_by_id", pgType: "text", notNull: false },
  ];

  if (softDelete) {
    cols.push(
      { name: "is_deleted", pgType: "boolean", notNull: true, defaultSql: "false" },
      { name: "deleted_at", pgType: "timestamptz", notNull: false },
      { name: "deleted_by_id", pgType: "text", notNull: false },
    );
  }
  return cols;
}

export function resolveTableName(
  entityName: string,
  entity: EntityDefinition,
  featureName: string | undefined,
): string {
  const baseName = entity.table ?? toTableName(entityName);
  if (!featureName) return baseName;
  if (baseName.startsWith(READ_MODEL_PREFIX)) {
    return `${READ_MODEL_PREFIX}${featureName}_${baseName.slice(READ_MODEL_PREFIX.length)}`;
  }
  return `${featureName}_${baseName}`;
}

/**
 * Derive EntityTableMeta from an EntityDefinition (base columns + field DDL).
 * Defaults to `source: "managed"` (rebuildable projection). For direct-write
 * stores pass `{ source: "unmanaged" }` and use a non-`read_` table name
 * (convention: `store_*`) — or build columns by hand with `defineUnmanagedTable`.
 *
 * Named `derive*` (not `build*Meta`) so it is not mistaken for the unmanaged
 * escape hatch.
 */
export function deriveEntityTableMeta(
  entity: EntityDefinition,
  options: BuildEntityTableMetaOptions & { readonly source: "unmanaged" },
): EntityTableMeta & Writable;
export function deriveEntityTableMeta(
  entity: EntityDefinition,
  options?: BuildEntityTableMetaOptions,
): EntityTableMeta;
export function deriveEntityTableMeta(
  entity: EntityDefinition,
  options?: BuildEntityTableMetaOptions,
): EntityTableMeta {
  const entityName = entity.name;
  const tableName = resolveTableName(entityName, entity, options?.featureName);
  const source = options?.source ?? "managed";
  const idType = entity.idType ?? "uuid";
  if (source === "unmanaged") assertUnmanagedRules(entityName, entity, tableName, idType);

  const layout = collectEntityColumns(entity, idType);
  const indexes: IndexMeta[] = [
    { name: `${tableName}_tenant_id_idx`, columns: ["tenant_id"] },
    ...foreignKeyIndexes(tableName, entity, options?.relations, layout.fieldNameToSnake),
    ...blindIndexIndexes(tableName, layout.bidxSnakeByFieldSnake),
    ...declaredIndexes(tableName, entity, layout),
  ];

  const piiSubjectFields = collectPiiEncryptedFields(entity);
  const meta: EntityTableMeta = {
    tableName,
    columns: layout.columns,
    indexes,
    source,
    ...(piiSubjectFields.length > 0 && { piiSubjectFields }),
    ...(entity.tenancy === "global" && { tenancy: "global" as const }),
    ...(entity.systemRowsReadable === true && { systemRowsReadable: true as const }),
  };
  return source === "unmanaged" ? brandWritable(meta) : meta;
}

type EntityColumnLayout = {
  readonly columns: readonly ColumnMeta[];
  readonly fieldNameToSnake: ReadonlyMap<string, string>;
  readonly bidxSnakeByFieldSnake: ReadonlyMap<string, string>;
};

function assertUnmanagedRules(
  entityName: string,
  entity: EntityDefinition,
  tableName: string,
  idType: "uuid" | "serial",
): void {
  assertUnmanagedTableName(tableName, "deriveEntityTableMeta");
  if (idType === "serial") assertRecordSubjectsShreddable(entityName, entity);
}

// Unmanaged direct-write stores bypass validateRecordOwnedSubjects (it only walks
// feature.entities), yet encryptForDirectWrite still keys recordOwned and
// whenAbsent: "self" fields as `record:<entity>:<id>`; forgetSubject requires a UUID,
// so the value could never be shredded.
function assertRecordSubjectsShreddable(entityName: string, entity: EntityDefinition): void {
  const recordOwnedField = Object.entries(entity.fields).find(([, field]) =>
    isRecordKeyedField(field),
  );
  if (recordOwnedField) {
    throw new Error(
      `deriveEntityTableMeta("${entityName}", { source: "unmanaged" }): field "${recordOwnedField[0]}" is recordOwned (or whenAbsent: "self") but the entity declares idType: "serial" — the record subject key is "record:${entityName}:<id>" and forgetSubject validates that id as a UUID, so this field could never be shredded. Use idType: "uuid", or give the field a different personal stance.`,
    );
  }
}

// A field column with a base column's pg name overrides it in place (last wins,
// like `{ ...base, ...fields }`): user-session declares `tenantId` for access
// control, fileRef `insertedAt` for sort/filter flags; the DB column is unchanged.
function collectEntityColumns(
  entity: EntityDefinition,
  idType: "uuid" | "serial",
): EntityColumnLayout {
  const colByName = new Map<string, ColumnMeta>();
  for (const c of fullBaseColumns(idType, entity.softDelete === true)) colByName.set(c.name, c);

  const fieldNameToSnake = new Map<string, string>();
  const bidxSnakeByFieldSnake = new Map<string, string>();
  for (const [name, field] of Object.entries(entity.fields)) {
    const fieldCols = fieldToColumnMeta(name, field, entity);
    for (const c of fieldCols) colByName.set(c.name, c);
    // Multi-column fields map to their primary column when its name IS the
    // field's snake (text+bidx, money+currency), so explicit indexes keep resolving.
    const primary = fieldCols[0];
    if (primary && primary.name === toSnakeCase(name)) fieldNameToSnake.set(name, primary.name);
    const bidxCol = fieldCols.find((c) => c.name.endsWith("_bidx"));
    if (primary && bidxCol) bidxSnakeByFieldSnake.set(primary.name, bidxCol.name);
  }
  // Map insertion order keeps base columns first (overrides stay in place), then new field columns.
  return { columns: [...colByName.values()], fieldNameToSnake, bidxSnakeByFieldSnake };
}

function foreignKeyIndexes(
  tableName: string,
  entity: EntityDefinition,
  relations: EntityRelations | undefined,
  fieldNameToSnake: ReadonlyMap<string, string>,
): IndexMeta[] {
  const fkSnakeNames = new Set<string>();
  for (const [name, field] of Object.entries(entity.fields)) {
    if (field.type === "file" || field.type === "image") fkSnakeNames.add(toSnakeCase(name));
  }
  for (const name of autoIndexedReferenceFieldNames(entity)) {
    fkSnakeNames.add(fieldNameToSnake.get(name) ?? toSnakeCase(name));
  }
  for (const rel of Object.values(relations ?? {})) {
    if (rel.type === "belongsTo") {
      fkSnakeNames.add(fieldNameToSnake.get(rel.foreignKey) ?? toSnakeCase(rel.foreignKey));
    }
  }
  return [...fkSnakeNames].map((snake) => ({
    name: `${tableName}_${snake}_idx`,
    columns: [snake],
  }));
}

// The query compiler's OR rewrite hits the bidx column on every equality lookup.
function blindIndexIndexes(
  tableName: string,
  bidxSnakeByFieldSnake: ReadonlyMap<string, string>,
): IndexMeta[] {
  return [...bidxSnakeByFieldSnake.values()].map((bidxSnake) => ({
    name: `${tableName}_${bidxSnake}_idx`,
    columns: [bidxSnake],
  }));
}

function declaredIndexes(
  tableName: string,
  entity: EntityDefinition,
  layout: EntityColumnLayout,
): IndexMeta[] {
  return (entity.indexes ?? []).flatMap((def) =>
    declaredIndexWithBidxCounterpart(tableName, entity, def, layout),
  );
}

// `def.where` is a SqlExpression renderable via `.text`; unknown where-shapes
// stay needsManualWhere.
function declaredIndexWithBidxCounterpart(
  tableName: string,
  entity: EntityDefinition,
  def: EntityIndexDef,
  layout: EntityColumnLayout,
): IndexMeta[] {
  const cols = def.columns.map(
    (fieldName) => layout.fieldNameToSnake.get(fieldName) ?? toSnakeCase(fieldName),
  );
  const suffix = def.unique === true ? "unique" : "idx";
  const indexName = def.name ?? `${tableName}_${cols.join("_")}_${suffix}`;
  const explicitWhereSql = sqlExpressionText(def.where);
  // Soft-deleted rows keep their value, so a full unique index would
  // permanently block reuse; kept in lock-step with table-builder.ts.
  const whereSql =
    explicitWhereSql ??
    (def.where === undefined && def.unique === true && entity.softDelete === true
      ? SOFT_DELETE_LIVE_ROW_PREDICATE
      : undefined);
  const declared: IndexMeta = {
    name: indexName,
    columns: cols,
    ...(def.unique === true && { unique: true }),
    ...(whereSql !== undefined && { whereSql }),
    ...(def.where !== undefined && explicitWhereSql === undefined && { needsManualWhere: true }),
  };
  if (def.unique !== true || def.where !== undefined) return [declared];
  const counterpart = bidxUniqueCounterpart(
    indexName,
    cols,
    entity.softDelete === true,
    layout.bidxSnakeByFieldSnake,
  );
  return counterpart ? [declared, counterpart] : [declared];
}

// Unique index over lookupable columns gets a partial bidx counterpart so
// uniqueness also holds for encrypted rows; IS NOT NULL because bidx is NULL
// for erased/key-less rows.
function bidxUniqueCounterpart(
  indexName: string,
  cols: readonly string[],
  softDelete: boolean,
  bidxSnakeByFieldSnake: ReadonlyMap<string, string>,
): IndexMeta | undefined {
  const bidxCols = cols.map((c) => bidxSnakeByFieldSnake.get(c) ?? c);
  const notNullParts = bidxCols.filter((c, i) => c !== cols[i]).map((c) => `"${c}" IS NOT NULL`);
  if (notNullParts.length === 0) return undefined;
  // Soft-deleted rows keep their bidx hash, so without the live-row predicate a
  // restored row could not reuse a value a soft-deleted sibling still holds.
  const whereParts = softDelete ? [...notNullParts, SOFT_DELETE_LIVE_ROW_PREDICATE] : notNullParts;
  return {
    name: `${indexName}_bidx`,
    columns: bidxCols,
    unique: true,
    whereSql: whereParts.join(" AND "),
  };
}

function sqlExpressionText(where: unknown): string | undefined {
  return isSqlExpression(where) ? where.text : undefined;
}

// Validates that a backing Drizzle table (declared via `r.entity({ name, ...def,
// backingTable })`) is a SUPERSET of the field-derived meta: every column the
// entity fields produce must exist on the table with the same pgType +
// notNull. Ride-along columns/indexes the table adds on top (envelope,
// uniqueIndex, …) are exactly the point — they pass. A field with no matching
// physical column, or a type/nullability mismatch, is real authoring drift
// (the table and the entity disagree on a shared column) → throw. Catches the
// inverse of the bug this whole mechanism fixes.
export function assertBackingTableSuperset(
  entityName: string,
  fieldMeta: EntityTableMeta,
  tableMeta: EntityTableMeta,
): void {
  const tableCols = columnsByNameMeta(tableMeta);
  for (const fieldCol of fieldMeta.columns) {
    const tableCol = tableCols.get(fieldCol.name);
    if (!tableCol) {
      throw new Error(
        `r.entity({ name: "${entityName}", …, backingTable }): the backing table ` +
          `"${tableMeta.tableName}" is missing column "${fieldCol.name}" that the ` +
          "entity field declares. The table must be a superset of the entity's " +
          "fields — add the column to the table or remove the field.",
      );
    }
    if (tableCol.pgType !== fieldCol.pgType || tableCol.notNull !== fieldCol.notNull) {
      throw new Error(
        `r.entity({ name: "${entityName}", …, backingTable }): column "${fieldCol.name}" ` +
          `disagrees between entity field (${fieldCol.pgType}, ` +
          `notNull=${fieldCol.notNull}) and backing table "${tableMeta.tableName}" ` +
          `(${tableCol.pgType}, notNull=${tableCol.notNull}). Align them.`,
      );
    }
  }
}

function columnsByNameMeta(meta: EntityTableMeta): Map<string, ColumnMeta> {
  const m = new Map<string, ColumnMeta>();
  for (const c of meta.columns) m.set(c.name, c);
  return m;
}

/**
 * Hand-built EntityTableMeta for direct-write stores (no entity base columns).
 * Prefer a `store_*` table name; `read_` is reserved for managed projections.
 *
 * Escape hatch, not a shortcut: no audit trail, no automatic tenant_id index,
 * no softDelete — the app author owns tenant-scoping and retention for this
 * table. Justify WHY in the call site; reviewers should scrutinize every new
 * unmanaged table.
 */
export function defineUnmanagedTable<const T extends EntityTenancy = "tenant">(
  input: UnmanagedTableInput & { readonly tenancy?: T },
): EntityTableMeta & TenancyBrand<T> & Writable {
  assertUnmanagedTableName(input.tableName, "defineUnmanagedTable");
  if (input.tenancy === "global" && input.columns.some((c) => c.name === "tenant_id")) {
    throw new Error(
      `defineUnmanagedTable("${input.tableName}"): tenancy: "global" unmanaged tables must not ` +
        "have a tenant_id column — a global table's rows carry the system tenant, not a per-row " +
        "tenant identity.",
    );
  }
  return brandWritable({
    tableName: input.tableName,
    columns: input.columns,
    indexes: input.indexes ?? [],
    ...(input.compositePrimaryKey !== undefined && {
      compositePrimaryKey: input.compositePrimaryKey,
    }),
    source: "unmanaged",
    ...(input.tenancy === "global" && { tenancy: "global" as const }),
    ...(input.systemRowsReadable === true && { systemRowsReadable: true as const }),
    // @cast-boundary phantom-brand — TenancyBrand<T> is a phantom marker with no runtime representation.
  } as EntityTableMeta & TenancyBrand<T>);
}

const FRAMEWORK_TABLE_PREFIX = "kumiko_";

function assertUnmanagedTableName(tableName: string, via: string): void {
  // kumiko_events/_snapshots/_archived_streams are locked by name; an app table under the same
  // prefix would collide with them and with framework state tables (kumiko_pending_rebuilds, …).
  if (tableName.startsWith(FRAMEWORK_TABLE_PREFIX) || tableName === "_kumiko_migrations") {
    throw new Error(
      `${via}("${tableName}"): the "${FRAMEWORK_TABLE_PREFIX}" prefix is reserved for framework ` +
        "tables (event store, rebuild and migration state). Pick another name " +
        '(convention: "store_<name>").',
    );
  }
  if (tableName.startsWith("read_")) {
    throw new Error(
      `${via}("${tableName}"): the "read_" prefix is reserved for managed ` +
        `r.entity()/r.projection() tables. Unmanaged direct-write stores need a ` +
        `distinct name (convention: "store_${tableName.slice("read_".length)}"). ` +
        `See #1208/#1220.`,
    );
  }
}

// Reference data rows live on the system tenant by definition, so tenant reads need them.
export function entityReadsSystemRows(
  feature: Pick<FeatureDefinition, "referenceData">,
  entityName: string,
  entity: EntityDefinition,
): boolean {
  return (
    entity.systemRowsReadable === true ||
    (feature.referenceData ?? []).some((def) => def.entityName === entityName)
  );
}
