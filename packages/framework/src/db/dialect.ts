// Native dialect — replaces drizzle-orm/pg-core re-exports.
//
// Produces table objects that simultaneously expose:
//   1. EntityTableMeta shape (source/columns/indexes) for the query helpers'
//      extractTableInfo + the migrate-runner's renderTableDdl
//   2. drizzle-compatible Symbol metadata so callers that introspect
//      Symbol.for("kumiko:schema:Name") / Symbol.for("kumiko:schema:Columns") keep
//      working (no caller updates needed)
//   3. Top-level column-handle properties (table.id, table.tenantId, ...)
//      so legacy code that does `table[field].name` still resolves to the
//      snake_case SQL column name.
//
// The framework no longer imports drizzle-orm at runtime — schema-files
// use only this module.

import type { WritableSchemaTable } from "@cosmicdrift/kumiko-types/executor-brand";
import {
  type ColumnHandle,
  KUMIKO_COLUMNS_SYMBOL,
  KUMIKO_META_SYMBOL,
  KUMIKO_NAME_SYMBOL,
  type SchemaTable,
} from "@cosmicdrift/kumiko-types/schema-table-types";
import type { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import type { ColumnMeta, EntityTableMeta, IndexMeta, PgType } from "./entity-table-meta.ts";
import { brandWritable, schemaTableName } from "./table-introspection.ts";

export type { ColumnHandle, SchemaTable } from "@cosmicdrift/kumiko-types/schema-table-types";

// Public type aliases — historical compat for callers that used to import
// these from drizzle-orm/pg-core. TableColumns is the new SchemaTable union.
export type TableColumns<_T = unknown> = SchemaTable;

function isNumericPgType(t: PgType): t is `numeric(${number},${number})` {
  return t.startsWith("numeric(");
}

export function pgTypeToSqlType(pgType: PgType): string {
  // numeric(p,s) carries its precision/scale in the type string — already valid SQL.
  return isNumericPgType(pgType) ? pgType : SQL_TYPE_BY_PG_TYPE[pgType];
}

const SQL_TYPE_BY_PG_TYPE: Record<Exclude<PgType, `numeric(${number},${number})`>, string> = {
  uuid: "uuid",
  text: "text",
  boolean: "boolean",
  integer: "integer",
  "double precision": "double precision",
  bigint: "bigint",
  serial: "serial",
  bigserial: "bigserial",
  jsonb: "jsonb",
  timestamptz: "timestamp with time zone",
  "timestamptz(3)": "timestamp(3) with time zone",
  date: "date",
};

function _toSnakeCase(name: string): string {
  return name.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`).replace(/^_/, "");
}

// ---- Column builder ----
//
// Returned by uuid()/text()/etc. Chainable: notNull/primaryKey/default/unique.
// Internal state captured in the builder; finalised when handed to table().
// `name` is set explicitly on the first call (uuid("user_id")) and may be
// overridden by `withCamel(jsField)` so the handle exposes both the SQL name
// AND the JS field-name for type inference.

type ColumnFinal = {
  readonly sqlName: string;
  readonly pgType: PgType;
  readonly notNull: boolean;
  readonly primaryKey: boolean;
  readonly unique: boolean;
  readonly identity: boolean;
  readonly defaultSql?: string;
  readonly bigintJsMode?: "number" | "bigint";
};

export type ColumnBuilder<TValue = unknown> = {
  readonly __column: true;
  readonly finalise: () => ColumnFinal;
  notNull(): ColumnBuilder<TValue>;
  primaryKey(): ColumnBuilder<TValue>;
  default(
    value: TValue | SqlExpression | readonly unknown[] | number | string | boolean | null,
  ): ColumnBuilder<TValue>;
  defaultRandom(): ColumnBuilder<TValue>;
  defaultNow(): ColumnBuilder<TValue>;
  generatedAlwaysAsIdentity(): ColumnBuilder<TValue>;
  unique(name?: string): ColumnBuilder<TValue>;
  $type<T>(): ColumnBuilder<T>;
  $onUpdate(fn: () => unknown): ColumnBuilder<TValue>;
};

function quotedSqlString(text: string): string {
  return `'${text.replace(/'/g, "''")}'`;
}

// undefined = no SQL default.
function literalDefault(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (value === null) return "NULL";
  if (typeof value === "string") return quotedSqlString(value);
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
    return String(value);
  }
  if (isSqlExpression(value)) return value.text;
  if (typeof value === "function") return undefined; // function-defaults stay JS-side
  // Object/array → jsonb literal
  const serialised = JSON.stringify(value);
  return serialised === undefined ? undefined : `${quotedSqlString(serialised)}::jsonb`;
}

// TValue is never inferred from the factory's declared return type, so a factory that forgets its
// type argument fails to compile instead of silently typing the column from its own annotation.
function buildColumn<TValue = never>(
  sqlName: string,
  pgType: PgType,
  opts?: { bigintJsMode?: "number" | "bigint" },
): ColumnBuilder<NoInfer<TValue>> {
  let notNull = false;
  let primaryKey = false;
  let unique = false;
  let identity = false;
  let defaultSql: string | undefined;

  const builder: ColumnBuilder<TValue> = {
    __column: true,
    finalise(): ColumnFinal {
      return {
        sqlName,
        pgType,
        notNull,
        primaryKey,
        unique,
        identity,
        ...(defaultSql !== undefined && { defaultSql }),
        ...(opts?.bigintJsMode !== undefined && { bigintJsMode: opts.bigintJsMode }),
      };
    },
    notNull() {
      notNull = true;
      return builder;
    },
    primaryKey() {
      primaryKey = true;
      notNull = true;
      return builder;
    },
    default(value: unknown) {
      defaultSql = literalDefault(value);
      return builder;
    },
    defaultRandom() {
      defaultSql = "gen_random_uuid()";
      return builder;
    },
    defaultNow() {
      defaultSql = "now()";
      return builder;
    },
    generatedAlwaysAsIdentity() {
      identity = true;
      defaultSql = undefined;
      return builder;
    },
    unique(_name?: string) {
      unique = true;
      return builder;
    },
    $type<T>() {
      return builder as unknown as ColumnBuilder<T>;
    },
    $onUpdate(_fn: () => unknown) {
      // Runtime $onUpdate is a no-op in the schema layer — the framework's
      // event-driven projection write path sets modified_at explicitly.
      return builder;
    },
  };
  return builder;
}

// ---- Column factories ----

export function uuid(name: string): ColumnBuilder<string> {
  return buildColumn<string>(name, "uuid");
}

export function text(name: string): ColumnBuilder<string> {
  return buildColumn<string>(name, "text");
}

export function boolean(name: string): ColumnBuilder<boolean> {
  return buildColumn<boolean>(name, "boolean");
}

export function integer(name: string): ColumnBuilder<number> {
  return buildColumn<number>(name, "integer");
}

export function doublePrecision(name: string): ColumnBuilder<number> {
  return buildColumn<number>(name, "double precision");
}

export function serial(name: string): ColumnBuilder<number> {
  return buildColumn<number>(name, "serial");
}

export function bigint(name: string, opts?: { mode?: "bigint" | "number" }): ColumnBuilder<bigint> {
  const jsMode = opts?.mode === "number" ? "number" : "bigint";
  return buildColumn<bigint>(name, "bigint", { bigintJsMode: jsMode });
}

export function bigserial(
  name: string,
  _opts?: { mode?: "bigint" | "number" },
): ColumnBuilder<bigint> {
  return buildColumn<bigint>(name, "bigserial");
}

export function jsonb(name: string): ColumnBuilder<Record<string, unknown>> {
  return buildColumn<Record<string, unknown>>(name, "jsonb");
}

// timestamptz without precision; the options are accepted and ignored.
export function timestamp(
  name: string,
  _opts?: { withTimezone?: boolean; mode?: "string" | "date" },
): ColumnBuilder<Temporal.Instant | string> {
  return buildColumn<Temporal.Instant | string>(name, "timestamptz");
}

export function instant(
  name: string,
  opts?: { precision?: 0 | 1 | 2 | 3 | 4 | 5 | 6 },
): ColumnBuilder<Temporal.Instant> {
  const pgType: PgType = opts?.precision === 3 ? "timestamptz(3)" : "timestamptz";
  return buildColumn<Temporal.Instant>(name, pgType);
}

// PG `date` — no time-of-day, no timezone. Calendar-day fields (invoice
// date, lease term) round-trip as Temporal.PlainDate, never through an
// Instant — that detour is exactly what made `type:"date"` TZ-dependent on
// both read and write.
export function plainDate(name: string): ColumnBuilder<Temporal.PlainDate> {
  return buildColumn<Temporal.PlainDate>(name, "date");
}

// Real numeric(precision, scale) column — exact decimal storage (interest
// rates, percentages, ratios). pg returns numeric as a STRING; coerceRow
// parses it back to JS number on read (safe ≤ 2^53). Precision/scale live in
// the pgType string, so DDL render + coercion need no extra metadata.
export const decimalColumn = (
  name: string,
  precision: number,
  scale: number,
): ColumnBuilder<number> => buildColumn<number>(name, `numeric(${precision},${scale})`);

// moneyAmount kept as a customType-style API but produces a bigint column.
// bigintJsMode "bigint" — entity-table-meta renders money as bigint, and the
// table-builder↔meta lockstep guard fails on a number-mode column. (Precision
// past 2^53 is the underlying motivation, not the immediate breakage.)
export const moneyAmount = (name: string): ColumnBuilder<bigint> =>
  buildColumn<bigint>(name, "bigint", { bigintJsMode: "bigint" });

// ---- Index + primaryKey helpers ----

export type IndexBuilder = {
  readonly __index: true;
  on(...cols: ColumnHandle[]): IndexBuilderWithCols;
};

export type IndexBuilderWithCols = {
  readonly __index: true;
  readonly name: string;
  readonly unique: boolean;
  readonly columns: readonly string[];
  where(expr: SqlExpression): IndexBuilderWithCols;
  readonly whereSql?: string;
};

function makeIndex(name: string, unique: boolean): IndexBuilder {
  return {
    __index: true,
    on(...cols: ColumnHandle[]): IndexBuilderWithCols {
      const colNames = cols.map((c) => c.name);
      let whereSql: string | undefined;
      const finalised: IndexBuilderWithCols = {
        __index: true,
        name,
        unique,
        columns: colNames,
        get whereSql() {
          return whereSql;
        },
        where(expr: SqlExpression) {
          whereSql = expr.text;
          return finalised;
        },
      };
      return finalised;
    },
  };
}

export function index(name: string): IndexBuilder {
  return makeIndex(name, false);
}

export function uniqueIndex(name: string): IndexBuilder {
  return makeIndex(name, true);
}

export type PrimaryKeyDescriptor = {
  readonly __pk: true;
  readonly columns: readonly string[];
  readonly name?: string;
};

export function primaryKey(opts: {
  columns: readonly ColumnHandle[];
  name?: string;
}): PrimaryKeyDescriptor {
  return {
    __pk: true,
    columns: opts.columns.map((c) => c.name),
    ...(opts.name !== undefined && { name: opts.name }),
  };
}

// ---- sql template ----
//
// A constrained sql template tag. Returns a SqlExpression carrying the
// composed text + params. Used in DEFAULT expressions in schema files
// (sql`now()`, sql`gen_random_uuid()`, sql`0`).
//
// Limits: no nested SqlExpression composition (drizzle's recursive
// `sql\`${other}\``) — schema-files use single-level expressions only.

// Unforgeable via JSON — a client-supplied jsonb value can fake `kind:
// "sql-expr"` but can never carry a Symbol, so isSqlExpression() (db/driver-value-preparation.ts)
// can't be tricked into treating request data as a raw SQL literal. The same
// brand gate is enforced here in the schema DSL (sql`...` interpolation +
// literalDefault) and in entity-table-meta's declared-index WHERE — a duck-typed
// `{ kind: "sql-expr" }` from a client-controlled schema definition is never
// spliced into SQL text anywhere.
export const SQL_EXPR_BRAND: unique symbol = Symbol("sql-expr");

export type SqlExpression = {
  readonly kind: "sql-expr";
  readonly text: string;
  readonly params: readonly unknown[];
  readonly [SQL_EXPR_BRAND]: true;
};

export function isSqlExpression(value: unknown): value is SqlExpression {
  return (
    typeof value === "object" &&
    value !== null &&
    SQL_EXPR_BRAND in value &&
    "text" in value &&
    typeof value.text === "string"
  );
}

export function sql(strings: TemplateStringsArray, ...values: readonly unknown[]): SqlExpression {
  const interpolated = values.map((v) => (isSqlExpression(v) ? v.text : String(v)));
  const text = strings.map((part, i) => `${part ?? ""}${interpolated[i] ?? ""}`).join("");
  return { kind: "sql-expr", text, params: [], [SQL_EXPR_BRAND]: true };
}

sql.raw = (text: string): SqlExpression => ({
  kind: "sql-expr",
  text,
  params: [],
  [SQL_EXPR_BRAND]: true,
});

// ---- table() — the schema-table factory ----
//
// Produces a SchemaTable with:
//   - EntityTableMeta shape (source/tableName/columns/indexes)
//   - Drizzle Symbol metadata for compat with the introspection in db/table-info.ts
//   - Top-level column-handle properties (table.fieldName → ColumnHandle)
//
// Second arg is an object whose keys are JS field-names; values are
// ColumnBuilder. Third arg is the constraints/index callback receiving
// a record of ColumnHandle (so existing `(t) => ({ idx: index(...).on(t.col) })`
// patterns work).

export type ColumnMap = Record<string, ColumnBuilder<unknown>>;

type IndexOrPk = IndexBuilderWithCols | PrimaryKeyDescriptor;

function isPrimaryKeyDescriptor(value: IndexOrPk): value is PrimaryKeyDescriptor {
  return "__pk" in value && value.__pk === true;
}

function isIndexBuilderWithCols(value: IndexOrPk): value is IndexBuilderWithCols {
  return "__index" in value && value.__index === true;
}

// `read_*` tables are event-fed projections: only the executor-managed projection runner may
// write them, so the literal prefix withholds the Writable brand and plain-runner writes fail to compile.
export function table<TCols extends ColumnMap>(
  tableName: `read_${string}`,
  cols: TCols,
  optsFn?: (
    t: { [K in keyof TCols]: ColumnHandle },
  ) => Record<string, IndexOrPk> | ReadonlyArray<IndexOrPk>,
): SchemaTable;
export function table<TCols extends ColumnMap>(
  tableName: string,
  cols: TCols,
  optsFn?: (
    t: { [K in keyof TCols]: ColumnHandle },
  ) => Record<string, IndexOrPk> | ReadonlyArray<IndexOrPk>,
): WritableSchemaTable;
export function table<TCols extends ColumnMap>(
  tableName: string,
  cols: TCols,
  optsFn?: (
    t: { [K in keyof TCols]: ColumnHandle },
  ) => Record<string, IndexOrPk> | ReadonlyArray<IndexOrPk>,
): SchemaTable {
  const finals = Object.entries(cols).map(
    ([field, builder]) => [field, builder.finalise()] as const,
  );
  const handles: Record<string, ColumnHandle> = Object.fromEntries(
    finals.map(([field, final]) => [field, columnHandleOf(final)]),
  );
  // Per-column .unique() → single-column unique index
  const uniqueColumnIndexes: IndexMeta[] = finals
    .filter(([, final]) => final.unique)
    .map(([, final]) => ({
      name: `${tableName}_${final.sqlName}_unique`,
      columns: [final.sqlName],
      unique: true,
    }));

  const constraints = Object.values(
    optsFn ? optsFn(handles as { [K in keyof TCols]: ColumnHandle }) : [],
  ).filter(Boolean);
  const declaredIndexes = constraints.filter(isIndexBuilderWithCols).map(
    (value): IndexMeta => ({
      name: value.name,
      columns: value.columns,
      ...(value.unique && { unique: true }),
      ...(value.whereSql !== undefined && { whereSql: value.whereSql }),
    }),
  );
  const primaryKeyDescriptor = constraints.filter(isPrimaryKeyDescriptor).at(-1);

  const base: EntityTableMeta = {
    tableName,
    columns: finals.map(([, final]) => columnMetaOf(final)),
    indexes: [...uniqueColumnIndexes, ...declaredIndexes],
    ...(primaryKeyDescriptor && {
      compositePrimaryKey: {
        name: primaryKeyDescriptor.name ?? `${tableName}_pk`,
        columns: primaryKeyDescriptor.columns,
      },
    }),
    source: "unmanaged",
  };
  // Layer the column handles + symbols onto the EntityTableMeta-shaped object so introspection works.
  const out: SchemaTable = Object.assign({}, base, handles, {
    [KUMIKO_NAME_SYMBOL]: tableName,
    [KUMIKO_COLUMNS_SYMBOL]: handles,
    [KUMIKO_META_SYMBOL]: base,
  });
  return brandWritable(out);
}

function columnHandleOf(final: ColumnFinal): ColumnHandle {
  return {
    name: final.sqlName,
    pgType: final.pgType,
    getSQLType: () => pgTypeToSqlType(final.pgType),
  };
}

function columnMetaOf(final: ColumnFinal): ColumnMeta {
  return {
    name: final.sqlName,
    pgType: final.pgType,
    notNull: final.notNull,
    ...(final.primaryKey && { primaryKey: true }),
    ...(final.identity && { identity: true }),
    ...(final.defaultSql !== undefined && { defaultSql: final.defaultSql }),
    ...(final.bigintJsMode !== undefined && { bigintJsMode: final.bigintJsMode }),
  };
}

/** Reads the `kumiko:schema:Name` symbol from a table object.
 *  Throws with `context` in the message so callers don't have to duplicate the guard. */
export function extractTableName(table: unknown, context = "extractTableName"): string {
  if (typeof table !== "object" || table === null) {
    throw new Error(`${context}: table is not an object`);
  }
  const name = schemaTableName(table);
  if (name === undefined) {
    throw new Error(`${context}: table missing kumiko:schema:Name symbol`);
  }
  return name;
}
