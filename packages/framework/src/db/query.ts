// Typed query helpers over the Bun.SQL driver: EntityTableMeta in, rows out.
//
// API:
//   selectMany<T>(db, table, where?, opts?) → readonly T[]
//   fetchOne<T>(db, table, where) → T | undefined
//   insertOne<T>(db, table, values) → T | undefined
//   updateMany<T>(db, table, set, where) → readonly T[]
//   deleteMany(db, table, where) → number of deleted rows
//   countWhere(db, table, where?) → number
//   upsertByPk / upsertOnConflict / incrementCounter
//   deleteManyBatched(db, table, where, { limit }) → { deleted, batches }
//   transaction<T>(db, fn) → T
//
// `table` is an EntityTableMeta; the legacy table objects carrying it under a Symbol are accepted too.

import type { AggregateRow, AggregateSpec } from "@cosmicdrift/kumiko-types/aggregate-types";
import type { DbRunner, DbTx } from "@cosmicdrift/kumiko-types/db-connection";
import type {
  ExecutorManagedRunner,
  ExecutorManagedWriteCapability,
  WritableTable,
} from "@cosmicdrift/kumiko-types/executor-brand";
import type { SchemaTable } from "@cosmicdrift/kumiko-types/schema-table-types";
import type { TableColumnRow, TenantDb } from "@cosmicdrift/kumiko-types/tenant-db-types";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import type { SelectOptions, WhereObject } from "@cosmicdrift/kumiko-types/where-clause-types";
import { InternalError } from "../errors/index.ts";
import {
  aggregateDimensionSql,
  aggregateGroupOrderLimitSql,
  aggregateKeyOf,
  aggregateMeasureSql,
  assertValidAggregateLimits,
} from "./aggregate-sql.ts";
import {
  type ClosedConnectionContext,
  isPooledClient,
  isRetryableReadError,
  logClosedConnection,
  poolMaxOf,
} from "./closed-connection.ts";
import { coerceDriverRow } from "./driver-row-coercion.ts";
import { type PreparedValue, prepareValue } from "./driver-value-preparation.ts";
import type { EntityTableMeta } from "./entity-table-meta.ts";
import { executorManagedWriteDenied } from "./executor-managed-tables.ts";
import type { InnerJoinRow, InnerJoinSpec } from "./inner-join-types.ts";
import { extractPgError } from "./pg-error.ts";
import { buildSelectSql } from "./select-sql.ts";
import { quoteIdent } from "./sql-identifier.ts";
import { extractTableInfo, type TableInfo } from "./table-info.ts";
import { asEntityTableMeta, requireEntityTableMeta } from "./table-introspection.ts";
import {
  openSerializedSavepoint,
  runStatementBehindPendingUnits,
} from "./transaction-serialization.ts";
import { buildWhereClause } from "./where-clause.ts";

// table() (dialect) stores the canonical, shadow-proof EntityTableMeta under
// `Symbol.for("kumiko:schema:Meta")`. The column handles on the table object are
// enumerable props, so an entity field named `source`/`columns`/`tableName`/…
// would overwrite the matching meta key — reading the meta from the symbol is
// the only collision-safe path.

export { asEntityTableMeta, requireEntityTableMeta };

// `db` input accepts three shapes:
//   1. Bun.SQL client or transaction handle — native .unsafe (+ .begin on the pool client)
//   2. wrapper exposing the Bun.SQL client under `db.$client`
//   3. wrapper exposing it under `tx.session.client`
// asRawClient extracts a `{unsafe, begin}` surface in every case.
// begin is optional: a Bun.SQL transaction handle cannot start another one (see hasBegin);
// savepoint/release exist only on tx handles.
// A pinned connection from reserve(): every statement runs on the same session,
// which session-level state (advisory locks, BEGIN/COMMIT) depends on.
export type ReservedClient = {
  unsafe: RawClient["unsafe"];
  release: () => unknown;
};

export type RawClient = {
  unsafe: <TRow = unknown>(sql: string, params?: readonly unknown[]) => Promise<readonly TRow[]>;
  begin?: <T>(fn: (tx: DbTx) => Promise<T>) => Promise<T>;
  savepoint?: <T>(fn: (sp: unknown) => Promise<T>) => Promise<T>;
  release?: unknown;
  reserve?: () => Promise<ReservedClient>;
};

export type RawClientWithBegin = RawClient & {
  begin: NonNullable<RawClient["begin"]>;
};

export function hasBegin(client: RawClient): client is RawClientWithBegin {
  // Tx/savepoint handles can keep a begin() that throws; only savepoint() tells them apart from a pool.
  return typeof client.begin === "function" && !hasSavepoint(client);
}

type RawClientWithSavepoint = RawClient & {
  savepoint: NonNullable<RawClient["savepoint"]>;
};

function hasSavepoint(client: RawClient): client is RawClientWithSavepoint {
  return typeof client.savepoint === "function";
}

function isRawClient(value: unknown): value is RawClient {
  return typeof propertyOf(value, "unsafe") === "function";
}

export function asRawClient(db: unknown): RawClient {
  // Direct: Bun.SQL pool / transaction handle. Both
  // expose `.unsafe`; only the pool starts a transaction — a transaction handle uses
  // `.savepoint` for nesting. We only require `.unsafe` here; callers that
  // need `.begin` (e.g. `transaction()`) verify it themselves.
  if (isRawClient(db)) return db;
  // TenantDb (ctx.db) has no unfiltered escape via asRawClient anymore — fail
  // closed instead of silently unwrapping a tenant-scoped handle.
  if (isTenantDbShape(db)) {
    throw new Error(
      "asRawClient: received a tenant-scoped TenantDb (ctx.db). Raw SQL helpers do not apply the " +
        "tenant filter — use a ctx.db.<method>, or ctx.db.unsafeRaw() with escapeHatch: " +
        '{ reason, grants: ["unsafeRaw"] } on the handler/hook (r.systemScope() features: ctx.systemDb.unsafeRaw(reason)).',
    );
  }
  // Wrapper handle: $client = Bun.SQL pool.
  const $client = propertyOf(db, "$client");
  if (isRawClient($client)) return $client;
  // Wrapper transaction handle: session.client = Bun.SQL pool.
  const sessionClient = propertyOf(propertyOf(db, "session"), "client");
  if (isRawClient(sessionClient)) return sessionClient;
  throw new Error(
    "asRawClient: db argument has no .unsafe() — pass a Bun.SQL pool or a transaction handle.",
  );
}

export function runnerCanBeginTransaction(db: unknown): boolean {
  return hasBegin(asRawClient(db));
}

function savepointRunnerOf<TRunner extends DbRunner>(sp: unknown): TRunner {
  // @cast-boundary db-runner savepoint handle → TRunner at the single seam (boundRunner re-wraps savepoint handles with the caller's capability)
  return sp as TRunner;
}

// Postgres aborts the whole transaction once a statement inside it errored
// (25P02 until rollback), even if the JS error was caught. Error confinement
// therefore goes through the driver's own savepoint(), not manual SAVEPOINT
// statements. The callback receives
// the savepoint-scoped tx; run every confined statement on THAT handle.
export function runInSavepoint<T>(
  tx: ExecutorManagedRunner,
  fn: (sp: ExecutorManagedRunner) => Promise<T>,
): Promise<T>;
export function runInSavepoint<T>(tx: unknown, fn: (sp: DbRunner) => Promise<T>): Promise<T>;
export async function runInSavepoint<T, TRunner extends DbRunner>(
  tx: unknown,
  fn: (sp: TRunner) => Promise<T>,
): Promise<T> {
  const raw = asRawClient(tx);
  if (!hasSavepoint(raw)) {
    throw new Error(
      "runInSavepoint: transaction handle has no savepoint() — pass the driver tx (Bun.SQL TransactionSQL).",
    );
  }
  return openSerializedSavepoint(raw, (sp) => fn(savepointRunnerOf<TRunner>(sp)));
}

// Same error-confinement as runInSavepoint, but for call sites that don't
// know whether `db` is a bare pool connection or an active transaction
// (e.g. the CRUD executor, invoked both from a dispatcher tx and directly
// against the pool by seeds/tests). A pool connection has no savepoint() —
// and doesn't need one, since each statement there is its own auto-committed
// unit and a failed statement can't poison anything downstream.
//
// `.savepoint` being present isn't proof the transaction is still open: a
// committed transaction handle still exposes `.savepoint`, and calling it
// fails (Bun.SQL: ERR_POSTGRES_INVALID_TRANSACTION_STATE, Postgres: 25P01)
// since there's no BEGIN left to nest into. That is now a programming error, not something
// to paper over by re-running `fn` without the savepoint's isolation.
const CONNECTION_CLOSED_CODE = "ERR_POSTGRES_CONNECTION_CLOSED";
const SAVEPOINT_ON_COMMITTED_CODES: ReadonlySet<string> = new Set([
  "25P01",
  "ERR_POSTGRES_INVALID_TRANSACTION_STATE",
]);

function isSavepointOnDeadTransactionCode(code: string | undefined): boolean {
  return (
    code !== undefined &&
    (code === CONNECTION_CLOSED_CODE || SAVEPOINT_ON_COMMITTED_CODES.has(code))
  );
}

export function runInSavepointIfSupported<T>(
  db: ExecutorManagedRunner,
  fn: (sp: ExecutorManagedRunner) => Promise<T>,
): Promise<T>;
export function runInSavepointIfSupported<T>(
  db: unknown,
  fn: (sp: DbRunner) => Promise<T>,
): Promise<T>;
export async function runInSavepointIfSupported<T, TRunner extends DbRunner>(
  db: unknown,
  fn: (sp: TRunner) => Promise<T>,
): Promise<T> {
  const raw = asRawClient(db);
  if (!hasSavepoint(raw)) return fn(savepointRunnerOf<TRunner>(db));
  // An error from inside fn must never be remapped, even if it carries a closed-connection code.
  let fnStarted = false;
  try {
    return await openSerializedSavepoint(raw, (sp) => {
      fnStarted = true;
      return fn(savepointRunnerOf<TRunner>(sp));
    });
  } catch (e) {
    const code = extractPgError(e)?.code;
    if (!fnStarted && isSavepointOnDeadTransactionCode(code)) {
      throw new InternalError({
        message:
          code === CONNECTION_CLOSED_CODE
            ? "runInSavepointIfSupported: the transaction handle's connection is gone — the transaction " +
              "already committed (almost always database work in an afterCommit hook) or the connection dropped. " +
              "afterCommit is the default phase of r.hook/postSave/postDelete. Use HookPhases.inTransaction " +
              "for writes that must roll back with the trigger, or ctx.db.outsideTransaction for work that must survive a rollback."
            : "runInSavepointIfSupported: savepoint on a transaction that has already committed — " +
              "this is almost always database work in an afterCommit hook. afterCommit is the default " +
              "phase of r.hook/postSave/postDelete. Use HookPhases.inTransaction for writes that must " +
              "roll back with the trigger, or ctx.db.outsideTransaction for work that must survive a rollback.",
        cause: e instanceof Error ? e : undefined,
      });
    }
    throw e;
  }
}

/**
 * When handlers call `selectMany(ctx.db, …)` instead of `ctx.db.selectMany(…)`,
 * unwrap via asRawClient would bypass TenantDb scoping. Duck-type TenantDb and
 * delegate so reads/writes keep tenant filter + tenantId injection.
 */
type TenantDbDelegate = {
  selectMany<TRow>(
    table: TableLike,
    where?: WhereObject,
    options?: SelectOptions,
  ): Promise<readonly TRow[]>;
  fetchOne<TRow>(table: TableLike, where: WhereObject): Promise<TRow | undefined>;
  insertOne<TRow>(table: TableLike, values: Record<string, unknown>): Promise<TRow | undefined>;
  updateMany<TRow>(
    table: TableLike,
    set: Record<string, unknown>,
    where: WhereObject,
  ): Promise<readonly TRow[]>;
  deleteMany(table: TableLike, where: WhereObject): Promise<number>;
  aggregate(
    table: TableLike,
    spec: AggregateSpec,
    where?: WhereObject,
  ): Promise<readonly AggregateRow[]>;
};

// Duck-types TenantDb: five scoped methods + tenantId, no `.unsafe` of its own.
// A throwing systemScope guard Proxy fails closed here too — intended, not a bug.
function isTenantDbShape(db: unknown): db is TenantDbDelegate {
  if (typeof db !== "object" || db === null) return false;
  if (typeof propertyOf(db, "unsafe") === "function") return false;
  return (
    typeof propertyOf(db, "selectMany") === "function" &&
    typeof propertyOf(db, "fetchOne") === "function" &&
    typeof propertyOf(db, "insertOne") === "function" &&
    typeof propertyOf(db, "updateMany") === "function" &&
    typeof propertyOf(db, "deleteMany") === "function" &&
    "tenantId" in db
  );
}

function tenantDbDelegate(db: unknown): TenantDbDelegate | undefined {
  return isTenantDbShape(db) ? db : undefined;
}

// Fails loudly for helpers that don't delegate to TenantDb (upsert/increment/insertMany) —
// passing one here would otherwise reach asRawClient and throw with a less specific message.
function assertNotTenantScoped(db: unknown, fnName: string): void {
  if (tenantDbDelegate(db) !== undefined) {
    throw new Error(
      `${fnName}: received a tenant-scoped db but this helper does not apply the tenant filter. ` +
        'Pass ctx.db.unsafeRaw() (with escapeHatch: { reason, grants: ["unsafeRaw"] } on the handler/hook) for an ' +
        "explicit cross-tenant op, or use a scoped TenantDb method " +
        "(for an upsert: ctx.db.upsert(table, values, { conflictTarget })).",
    );
  }
}

export type AnyDb = DbRunner | TenantDb;

type AnyRow = Record<string, unknown>;

// Write helpers also receive the bare capability brand (overload 2); the runtime value is always a runner.
type WriteDb = AnyDb | ExecutorManagedWriteCapability;

export type {
  JsonTextMatch,
  OrderByClause,
  SelectOptions,
  WhereObject,
  WhereOperator,
  WhereValue,
} from "@cosmicdrift/kumiko-types/where-clause-types";

// Accepts EITHER. Both have a tableName and field→column mapping.
export type TableLike = SchemaTable | EntityTableMeta;

export function coerceRow<TOut = Record<string, unknown>>(
  row: Record<string, unknown>,
  info: TableInfo,
): TOut {
  // @cast-boundary db-row — the driver row (raw column names/types) becomes the caller's entity row shape here, and only here
  return coerceDriverRow(row, info) as TOut;
}

function coerceRows<TOut>(
  rows: readonly Record<string, unknown>[],
  info: TableInfo,
): readonly TOut[] {
  return rows.map((r) => coerceRow<TOut>(r, info));
}

function assertUnmanagedOrExecutor(db: WriteDb, table: EntityTableMeta, operation: string): void {
  const managedDenied = executorManagedWriteDenied(db, table, operation);
  if (managedDenied) throw managedDenied;
}

// Literals are spliced into the statement; everything else takes the next positional parameter.
function bindValue(prepared: PreparedValue, params: unknown[]): string {
  if (prepared.kind === "literal") return prepared.literal;
  params.push(prepared.bound);
  return `$${params.length}${prepared.sql}`;
}

function assignments(
  info: TableInfo,
  changes: Record<string, unknown>,
  params: unknown[],
): string[] {
  return Object.entries(changes).map(([field, value]) => {
    const col = info.columnOf(field);
    return `${quoteIdent(col)} = ${bindValue(prepareValue(value, info.pgTypeOf(col)), params)}`;
  });
}

function quotedColumnList(columns: readonly string[]): string {
  return columns.map((column) => quoteIdent(column)).join(", ");
}

// Write and other non-retried paths: log when a closed-connection error leaves
// the db layer, rethrow unchanged.
// A plain statement on a transaction waits for savepoints opened before it, see transaction-serialization.
function unsafeBehindPendingUnits<TRow>(
  raw: RawClient,
  sqlText: string,
  params: readonly unknown[],
): Promise<readonly TRow[]> {
  return Promise.resolve(
    runStatementBehindPendingUnits(raw, () => raw.unsafe<TRow>(sqlText, params)),
  );
}

export async function unsafeLoggingClosedConnection<TRow = unknown>(
  db: WriteDb,
  sqlText: string,
  params: readonly unknown[],
  context: ClosedConnectionContext,
): Promise<readonly TRow[]> {
  const raw = asRawClient(db);
  try {
    return await unsafeBehindPendingUnits<TRow>(raw, sqlText, params);
  } catch (err) {
    logClosedConnection(raw, err, 1, context);
    throw err;
  }
}

async function writeReturningRows<TRow>(
  db: WriteDb,
  info: TableInfo,
  sqlText: string,
  params: readonly unknown[],
  operation: string,
): Promise<readonly TRow[]> {
  const raw = await unsafeLoggingClosedConnection<Record<string, unknown>>(db, sqlText, params, {
    operation,
    table: info.name,
  });
  return coerceRows<TRow>(raw, info);
}

// Exported so raw-SQL query modules outside the db layer (e.g. bundled-features'
// db/queries/*.ts) can opt into the same closed-connection and stale-plan retry instead of
// calling asRawClient(db).unsafe(...) directly and losing it.
// READS ONLY — retry re-executes the statement; never pass INSERT/UPDATE/DELETE.
export async function unsafeReadRetrying<TRow>(
  db: AnyDb,
  sqlText: string,
  params: readonly unknown[],
): Promise<readonly TRow[]> {
  const raw = asRawClient(db);
  try {
    return await unsafeBehindPendingUnits<TRow>(raw, sqlText, params);
  } catch (err) {
    if (!isPooledClient(raw) || !isRetryableReadError(err)) {
      logClosedConnection(raw, err, 1);
      throw err;
    }
    // Enough retries to flush every dead pooled connection plus one fresh one; total calls = maxRetries + 1.
    const maxRetries = poolMaxOf(raw) + 1;
    let lastErr: unknown = err;
    for (let attempt = 0; attempt < maxRetries; attempt++) {
      try {
        return await unsafeBehindPendingUnits<TRow>(raw, sqlText, params);
      } catch (retryErr) {
        lastErr = retryErr;
        if (!isRetryableReadError(retryErr)) {
          logClosedConnection(raw, retryErr, attempt + 2);
          throw retryErr;
        }
      }
    }
    logClosedConnection(raw, lastErr, maxRetries + 1);
    throw lastErr;
  }
}

export function selectMany<TTable extends TableLike>(
  db: AnyDb,
  table: TTable,
  where?: WhereObject,
  options?: SelectOptions & { readonly fields?: undefined },
): Promise<readonly TableColumnRow<TTable>[]>;
export function selectMany<TRow = AnyRow>(
  db: AnyDb,
  table: TableLike,
  where?: WhereObject,
  options?: SelectOptions,
): Promise<readonly TRow[]>;
export async function selectMany<TRow = AnyRow>(
  db: AnyDb,
  table: TableLike,
  where?: WhereObject,
  options?: SelectOptions,
): Promise<readonly TRow[]> {
  const scoped = tenantDbDelegate(db);
  if (scoped) {
    return scoped.selectMany<TRow>(table, where, options);
  }
  const info = extractTableInfo(table);
  const { sqlText, values } = buildSelectSql(info, where, options);
  const raw = await unsafeReadRetrying<Record<string, unknown>>(db, sqlText, values);
  return coerceRows<TRow>(raw, info);
}

export function fetchOne<TTable extends TableLike>(
  db: AnyDb,
  table: TTable,
  where: WhereObject,
): Promise<TableColumnRow<TTable> | undefined>;
export function fetchOne<TRow = AnyRow>(
  db: AnyDb,
  table: TableLike,
  where: WhereObject,
): Promise<TRow | undefined>;
export async function fetchOne<TRow = AnyRow>(
  db: AnyDb,
  table: TableLike,
  where: WhereObject,
): Promise<TRow | undefined> {
  const rows = await selectMany<TRow>(db, table, where, { limit: 1 });
  return rows[0];
}

const JOIN_LEFT_ALIAS = "l";
const JOIN_RIGHT_ALIAS = "r";

function requireJoinColumn(info: TableInfo, field: string, role: string): string {
  if (!info.hasColumn(field)) {
    throw new Error(`selectInnerJoin: ${role} "${field}" is not a column of "${info.name}"`);
  }
  return info.columnOf(field);
}

type JoinColumn = { readonly side: "left" | "right"; readonly column: string };

function joinColumns(spec: InnerJoinSpec, left: TableInfo, right: TableInfo): JoinColumn[] {
  const leftColumns = (
    spec.leftFields ??
    requireEntityTableMeta(spec.left, "selectInnerJoin").columns.map((c) => c.name)
  ).map((field) => requireJoinColumn(left, field, "leftFields entry"));
  const rightColumns = (spec.rightFields ?? []).map((field) =>
    requireJoinColumn(right, field, "rightFields entry"),
  );
  return [
    ...leftColumns.map((column) => ({ side: "left" as const, column })),
    ...rightColumns.map((column) => ({ side: "right" as const, column })),
  ];
}

function joinOnClause(on: InnerJoinSpec["on"], left: TableInfo, right: TableInfo): string {
  const pairs = on.map((pair) => {
    const leftColumn = requireJoinColumn(left, pair.left, "on.left");
    const rightColumn = requireJoinColumn(right, pair.right, "on.right");
    const leftRef = `${quoteIdent(JOIN_LEFT_ALIAS)}.${quoteIdent(leftColumn)}`;
    const rightRef = `${quoteIdent(JOIN_RIGHT_ALIAS)}.${quoteIdent(rightColumn)}`;
    return left.pgTypeOf(leftColumn) === right.pgTypeOf(rightColumn)
      ? `${leftRef} = ${rightRef}`
      : `${leftRef}::text = ${rightRef}::text`;
  });
  return pairs.join(" AND ");
}

function joinWhere(spec: InnerJoinSpec, left: TableInfo, right: TableInfo) {
  const conditions: string[] = [];
  const values: unknown[] = [];
  for (const [info, where, alias] of [
    [left, spec.leftWhere, JOIN_LEFT_ALIAS],
    [right, spec.rightWhere, JOIN_RIGHT_ALIAS],
  ] as const) {
    if (!where || Object.keys(where).length === 0) continue;
    const w = buildWhereClause(info, where, values.length + 1, alias);
    conditions.push(w.sqlText);
    values.push(...w.values);
  }
  const sqlText = conditions.length > 0 ? ` WHERE ${conditions.join(" AND ")}` : "";
  return { sqlText, values };
}

export async function selectInnerJoin<
  TLeft = Record<string, unknown>,
  TRight = Record<string, unknown>,
>(db: AnyDb, spec: InnerJoinSpec): Promise<readonly InnerJoinRow<TLeft, TRight>[]> {
  assertNotTenantScoped(db, "selectInnerJoin");
  const leftInfo = extractTableInfo(spec.left);
  const rightInfo = extractTableInfo(spec.right);
  if (spec.limit !== undefined && (!Number.isInteger(spec.limit) || spec.limit < 0)) {
    throw new Error(`selectInnerJoin: limit must be a non-negative integer, got ${spec.limit}`);
  }

  // Positional aliases: a `<side>__<column>` scheme would hit Postgres' 63-byte
  // identifier truncation for long column names.
  const projected = joinColumns(spec, leftInfo, rightInfo);
  if (projected.length === 0) {
    throw new Error("selectInnerJoin: no columns selected");
  }
  const selectList = projected
    .map(
      ({ side, column }, index) =>
        `${quoteIdent(side === "left" ? JOIN_LEFT_ALIAS : JOIN_RIGHT_ALIAS)}.${quoteIdent(column)} AS "c${index}"`,
    )
    .join(", ");
  const onClause = joinOnClause(spec.on, leftInfo, rightInfo);
  const where = joinWhere(spec, leftInfo, rightInfo);
  const limit = spec.limit === undefined ? "" : ` LIMIT ${spec.limit}`;
  const sqlText =
    `SELECT ${selectList} FROM ${quoteIdent(leftInfo.name)} AS ${quoteIdent(JOIN_LEFT_ALIAS)} ` +
    `INNER JOIN ${quoteIdent(rightInfo.name)} AS ${quoteIdent(JOIN_RIGHT_ALIAS)} ON ${onClause}${where.sqlText}${limit}`;

  const raw = await unsafeReadRetrying<Record<string, unknown>>(db, sqlText, where.values);
  return raw.map((row) => {
    const leftRow: Record<string, unknown> = {};
    const rightRow: Record<string, unknown> = {};
    projected.forEach(({ side, column }, index) => {
      (side === "left" ? leftRow : rightRow)[column] = row[`c${index}`];
    });
    return {
      left: coerceRow<TLeft>(leftRow, leftInfo),
      right: coerceRow<TRight>(rightRow, rightInfo),
    };
  });
}

// Bulk INSERT — same shape as insertOne but takes an array of rows and
// produces one multi-VALUES statement. Empty input is a no-op.
export function insertMany<TRow = AnyRow>(
  db: AnyDb,
  table: WritableTable,
  rows: ReadonlyArray<Record<string, unknown>>,
): Promise<readonly TRow[]>;
export function insertMany<TRow = AnyRow>(
  db: ExecutorManagedWriteCapability,
  table: EntityTableMeta,
  rows: ReadonlyArray<Record<string, unknown>>,
): Promise<readonly TRow[]>;
export async function insertMany<TRow = AnyRow>(
  db: WriteDb,
  table: EntityTableMeta,
  rows: ReadonlyArray<Record<string, unknown>>,
): Promise<readonly TRow[]> {
  if (rows.length === 0) return [];
  assertNotTenantScoped(db, "insertMany");
  assertUnmanagedOrExecutor(db, table, "insertMany");
  const info = extractTableInfo(table);
  // Union of all rows' keys, so a field only a later row sets is not dropped; rows that omit it
  // get DEFAULT, like a single insertOne without that key. Keys that aren't table columns are
  // filtered out.
  const fields = [...new Set(rows.flatMap((row) => Object.keys(row)))].filter((k) =>
    info.hasColumn(k),
  );
  if (fields.length === 0) throw new Error("insertMany: empty row object");
  // Above the bind-parameter limit the rows go in several statements; callers that need all or
  // nothing run inside a transaction.
  const rowsPerStatement = Math.floor(MAX_BIND_PARAMETERS / fields.length);
  const inserted: TRow[] = [];
  for (let start = 0; start < rows.length; start += rowsPerStatement) {
    const block = rows.slice(start, start + rowsPerStatement);
    inserted.push(...(await insertRowBlock<TRow>(db, info, fields, block)));
  }
  return inserted;
}

const MAX_BIND_PARAMETERS = 65_535;

async function insertRowBlock<TRow>(
  db: WriteDb,
  info: TableInfo,
  fields: readonly string[],
  rows: ReadonlyArray<Record<string, unknown>>,
): Promise<readonly TRow[]> {
  const cols = fields.map((k) => quoteIdent(info.columnOf(k))).join(", ");
  const params: unknown[] = [];
  const valuesClauses = rows.map((row) => {
    const placeholders = fields.map((field) => {
      if (!Object.hasOwn(row, field)) return "DEFAULT";
      const pgType = info.pgTypeOf(info.columnOf(field));
      return bindValue(prepareValue(row[field], pgType), params);
    });
    return `(${placeholders.join(", ")})`;
  });
  const sqlText = `INSERT INTO ${quoteIdent(info.name)} (${cols}) VALUES ${valuesClauses.join(", ")} RETURNING *`;
  return writeReturningRows<TRow>(db, info, sqlText, params, "insertMany");
}

export function insertOne<TRow = AnyRow>(
  db: AnyDb,
  table: WritableTable,
  values: Record<string, unknown>,
): Promise<TRow | undefined>;
export function insertOne<TRow = AnyRow>(
  db: ExecutorManagedWriteCapability,
  table: EntityTableMeta,
  values: Record<string, unknown>,
): Promise<TRow | undefined>;
export async function insertOne<TRow = AnyRow>(
  db: WriteDb,
  table: EntityTableMeta,
  values: Record<string, unknown>,
): Promise<TRow | undefined> {
  const scoped = tenantDbDelegate(db);
  if (scoped) {
    return scoped.insertOne<TRow>(table, values);
  }
  assertUnmanagedOrExecutor(db, table, "insertOne");
  const info = extractTableInfo(table);
  const entries = insertEntries(info, values);
  if (entries.length === 0) throw new Error("insertOne: empty values object");
  const { sqlPrefix, params } = buildInsertSql(info, entries);
  const sqlText = `${sqlPrefix} RETURNING *`;
  const rows = await writeReturningRows<TRow>(db, info, sqlText, params, "insertOne");
  return rows[0];
}

export function updateMany<TRow = AnyRow>(
  db: AnyDb,
  table: WritableTable,
  set: Record<string, unknown>,
  where: WhereObject,
): Promise<readonly TRow[]>;
export function updateMany<TRow = AnyRow>(
  db: ExecutorManagedWriteCapability,
  table: EntityTableMeta,
  set: Record<string, unknown>,
  where: WhereObject,
): Promise<readonly TRow[]>;
export async function updateMany<TRow = AnyRow>(
  db: WriteDb,
  table: EntityTableMeta,
  set: Record<string, unknown>,
  where: WhereObject,
): Promise<readonly TRow[]> {
  const scoped = tenantDbDelegate(db);
  if (scoped) {
    return scoped.updateMany<TRow>(table, set, where);
  }
  assertUnmanagedOrExecutor(db, table, "updateMany");
  const info = extractTableInfo(table);
  if (Object.keys(set).length === 0) throw new Error("updateMany: empty set object");
  const values: unknown[] = [];
  const setParts = assignments(info, set, values);
  const w = buildWhereClause(info, where, values.length + 1);
  let sqlText = `UPDATE ${quoteIdent(info.name)} SET ${setParts.join(", ")}`;
  if (w.sqlText) {
    sqlText += ` WHERE ${w.sqlText}`;
    values.push(...w.values);
  }
  sqlText += " RETURNING *";
  return writeReturningRows<TRow>(db, info, sqlText, values, "updateMany");
}

export function deleteMany(db: AnyDb, table: WritableTable, where: WhereObject): Promise<number>;
export function deleteMany(
  db: ExecutorManagedWriteCapability,
  table: EntityTableMeta,
  where: WhereObject,
): Promise<number>;
export async function deleteMany(
  db: WriteDb,
  table: EntityTableMeta,
  where: WhereObject,
): Promise<number> {
  const scoped = tenantDbDelegate(db);
  if (scoped) {
    return scoped.deleteMany(table, where);
  }
  assertUnmanagedOrExecutor(db, table, "deleteMany");
  const info = extractTableInfo(table);
  const w = buildWhereClause(info, where, 1);
  let sqlText = `DELETE FROM ${quoteIdent(info.name)}`;
  if (w.sqlText) sqlText += ` WHERE ${w.sqlText}`;
  const result = await unsafeLoggingClosedConnection(db, sqlText, w.values, {
    operation: "deleteMany",
    table: info.name,
  });
  // Bun.SQL reports the affected-row count of a DELETE on the result, no RETURNING needed.
  const count = propertyOf(result, "count");
  if (typeof count !== "number") {
    throw new Error(`deleteMany(${info.name}): the driver result carries no affected-row count`);
  }
  return count;
}

export type InsertEntry = {
  readonly field: string;
  readonly col: string;
  readonly prepared: PreparedValue;
};

export function insertEntries(info: TableInfo, values: Record<string, unknown>): InsertEntry[] {
  return Object.entries(values)
    .filter(([k]) => info.hasColumn(k))
    .map(([k, v]) => {
      const col = info.columnOf(k);
      return { field: k, col, prepared: prepareValue(v, info.pgTypeOf(col)) };
    });
}

// Exported for the shadow-proof regression test: `table.columns` would resolve to the handle of
// a field named `columns` instead of the PK list.
export function resolveConflictColumns(
  table: TableLike,
  info: TableInfo,
  conflictKeys: readonly string[] | undefined,
): readonly string[] {
  if (conflictKeys !== undefined && conflictKeys.length > 0) {
    return conflictKeys.map((field) => info.columnOf(field));
  }
  // Read the shadow-proof meta — `table.columns` directly would be the handle
  // object when an entity has a field named `columns`.
  const meta = asEntityTableMeta(table);
  if (meta) {
    const pks = meta.columns.filter((c) => c.primaryKey).map((c) => c.name);
    if (pks.length > 0) return pks;
  }
  if (info.hasColumn("id")) return [info.columnOf("id")];
  throw new Error("upsert: cannot infer conflict keys — pass conflictKeys explicitly");
}

// Appends bound values to `params`; `skipCols` only applies to the default EXCLUDED set.
export function conflictUpdateParts(
  info: TableInfo,
  entries: readonly InsertEntry[],
  update: Record<string, unknown> | undefined,
  skipCols: ReadonlySet<string>,
  params: unknown[],
): string[] {
  if (update !== undefined) return assignments(info, update, params);
  return entries
    .filter((e) => !skipCols.has(e.col))
    .map((e) => `${quoteIdent(e.col)} = EXCLUDED.${quoteIdent(e.col)}`);
}

export function buildInsertSql(
  info: TableInfo,
  entries: readonly InsertEntry[],
): { sqlPrefix: string; params: unknown[] } {
  if (entries.length === 0) throw new Error("insert: empty values object");
  const cols = entries.map((e) => quoteIdent(e.col)).join(", ");
  const params: unknown[] = [];
  const placeholders = entries.map((e) => bindValue(e.prepared, params)).join(", ");
  const sqlPrefix = `INSERT INTO ${quoteIdent(info.name)} (${cols}) VALUES (${placeholders})`;
  return { sqlPrefix, params };
}

export type UpsertOnConflictOptions = {
  readonly conflictKeys: readonly string[];
  /** Columns to set on conflict. Default: EXCLUDED for every inserted non-key column. */
  readonly update?: Record<string, unknown>;
};

export type DeleteManyBatchedOptions = {
  readonly limit: number;
  readonly maxBatches?: number;
  /** Row id field for the LIMIT subquery. Default `id`. */
  readonly idColumn?: string;
};

export type DeleteManyBatchedResult = {
  readonly deleted: number;
  readonly batches: number;
};

export async function countWhere(
  db: AnyDb,
  table: TableLike,
  where: WhereObject = {},
): Promise<number> {
  const info = extractTableInfo(table);
  let sqlText = `SELECT COUNT(*)::int AS count FROM ${quoteIdent(info.name)}`;
  let values: unknown[] = [];
  if (Object.keys(where).length > 0) {
    const w = buildWhereClause(info, where, 1);
    sqlText += ` WHERE ${w.sqlText}`;
    values = w.values;
  }
  const rows = await unsafeReadRetrying<{ count: number }>(db, sqlText, values);
  return rows[0]?.count ?? 0;
}

export async function aggregateWhere(
  db: AnyDb,
  table: TableLike,
  spec: AggregateSpec,
  where: WhereObject = {},
): Promise<readonly AggregateRow[]> {
  const scoped = tenantDbDelegate(db);
  if (scoped) {
    return scoped.aggregate(table, spec, where);
  }
  const info = extractTableInfo(table);
  const params: unknown[] = [];
  const measureSql = aggregateMeasureSql(info, spec.measure);
  const dimensions = spec.groupBy ?? [];
  const dimensionSql = dimensions.map((dimension, index) =>
    aggregateDimensionSql(info, dimension, index, params),
  );
  assertValidAggregateLimits(spec);

  const selectList = [...dimensionSql, `(${measureSql})::float8 AS value`].join(", ");
  let sqlText = `SELECT ${selectList} FROM ${quoteIdent(info.name)}`;
  if (Object.keys(where).length > 0) {
    const w = buildWhereClause(info, where, params.length + 1);
    sqlText += ` WHERE ${w.sqlText}`;
    params.push(...w.values);
  }
  sqlText += aggregateGroupOrderLimitSql(spec, dimensions.length);

  const raw = await unsafeReadRetrying<Record<string, unknown>>(db, sqlText, params);
  return raw.map((row) => {
    const value = row["value"];
    return {
      keys: dimensions.map((_, index) => aggregateKeyOf(row[`k${index}`])),
      value: value === null || value === undefined ? null : Number(value),
    };
  });
}

export function upsertOnConflict<TRow = AnyRow>(
  db: AnyDb,
  table: WritableTable,
  values: Record<string, unknown>,
  options: UpsertOnConflictOptions,
): Promise<TRow | undefined>;
export function upsertOnConflict<TRow = AnyRow>(
  db: ExecutorManagedWriteCapability,
  table: EntityTableMeta,
  values: Record<string, unknown>,
  options: UpsertOnConflictOptions,
): Promise<TRow | undefined>;
export function upsertOnConflict<TRow = AnyRow>(
  db: WriteDb,
  table: EntityTableMeta,
  values: Record<string, unknown>,
  options: UpsertOnConflictOptions,
): Promise<TRow | undefined> {
  return upsertOnConflictChecked<TRow>(db, table, values, options);
}

// upsertByPk shares this body; the checks inside gate the write, so it needs no overload pair.
async function upsertOnConflictChecked<TRow>(
  db: WriteDb,
  table: EntityTableMeta,
  values: Record<string, unknown>,
  options: UpsertOnConflictOptions,
): Promise<TRow | undefined> {
  assertNotTenantScoped(db, "upsertOnConflict");
  assertUnmanagedOrExecutor(db, table, "upsertOnConflict");
  const info = extractTableInfo(table);
  const entries = insertEntries(info, values);
  const conflictCols = resolveConflictColumns(table, info, options.conflictKeys);
  const conflictSet = new Set(conflictCols);
  const { sqlPrefix, params } = buildInsertSql(info, entries);

  const updateParts = conflictUpdateParts(info, entries, options.update, conflictSet, params);

  if (updateParts.length === 0) {
    throw new Error("upsertOnConflict: nothing to update on conflict");
  }

  const sqlText = `${sqlPrefix} ON CONFLICT (${quotedColumnList(conflictCols)}) DO UPDATE SET ${updateParts.join(", ")} RETURNING *`;
  const rows = await writeReturningRows<TRow>(db, info, sqlText, params, "upsertOnConflict");
  return rows[0];
}

export function upsertByPk<TRow = AnyRow>(
  db: AnyDb,
  table: WritableTable,
  values: Record<string, unknown>,
  updateOnConflict?: Record<string, unknown>,
): Promise<TRow | undefined>;
export function upsertByPk<TRow = AnyRow>(
  db: ExecutorManagedWriteCapability,
  table: EntityTableMeta,
  values: Record<string, unknown>,
  updateOnConflict?: Record<string, unknown>,
): Promise<TRow | undefined>;
export async function upsertByPk<TRow = AnyRow>(
  db: WriteDb,
  table: EntityTableMeta,
  values: Record<string, unknown>,
  updateOnConflict?: Record<string, unknown>,
): Promise<TRow | undefined> {
  assertUnmanagedOrExecutor(db, table, "upsertByPk");
  const info = extractTableInfo(table);
  const conflictKeys = resolveConflictColumns(table, info, undefined);
  const fieldKeys = conflictKeys.map((col) => info.fieldOf(col));
  return upsertOnConflictChecked<TRow>(db, table, values, {
    conflictKeys: fieldKeys,
    ...(updateOnConflict !== undefined ? { update: updateOnConflict } : {}),
  });
}

export type InsertOnConflictDoNothingOptions = { readonly conflictKeys?: readonly string[] };

export function insertOnConflictDoNothing<TRow = AnyRow>(
  db: AnyDb,
  table: WritableTable,
  values: Record<string, unknown>,
  options?: InsertOnConflictDoNothingOptions,
): Promise<TRow | undefined>;
export function insertOnConflictDoNothing<TRow = AnyRow>(
  db: ExecutorManagedWriteCapability,
  table: EntityTableMeta,
  values: Record<string, unknown>,
  options?: InsertOnConflictDoNothingOptions,
): Promise<TRow | undefined>;
export async function insertOnConflictDoNothing<TRow = AnyRow>(
  db: WriteDb,
  table: EntityTableMeta,
  values: Record<string, unknown>,
  options?: InsertOnConflictDoNothingOptions,
): Promise<TRow | undefined> {
  assertNotTenantScoped(db, "insertOnConflictDoNothing");
  assertUnmanagedOrExecutor(db, table, "insertOnConflictDoNothing");
  const info = extractTableInfo(table);
  const entries = insertEntries(info, values);
  const conflictCols = resolveConflictColumns(table, info, options?.conflictKeys);
  const { sqlPrefix, params } = buildInsertSql(info, entries);
  const sqlText = `${sqlPrefix} ON CONFLICT (${quotedColumnList(conflictCols)}) DO NOTHING RETURNING *`;
  const rows = await writeReturningRows<TRow>(
    db,
    info,
    sqlText,
    params,
    "insertOnConflictDoNothing",
  );
  return rows[0];
}

export type IncrementCounterOptions = {
  readonly conflictKeys?: readonly string[];
  /** Extra SET clauses on conflict (e.g. lastUpdatedAt: sql\`NOW()\`). */
  readonly set?: Record<string, unknown>;
};

// Binds in SET order: increments, then `set`. EXCLUDED columns bind nothing.
function counterUpdateParts(
  info: TableInfo,
  entries: readonly InsertEntry[],
  conflictSet: ReadonlySet<string>,
  params: unknown[],
  changes: {
    readonly increments: Record<string, number>;
    readonly set: Record<string, unknown> | undefined;
  },
): string[] {
  const { increments, set = {} } = changes;
  const tableQ = quoteIdent(info.name);
  const incremented = Object.entries(increments).map(([field, delta]) => {
    const column = quoteIdent(info.columnOf(field));
    params.push(delta);
    return `${column} = ${tableQ}.${column} + $${params.length}`;
  });
  const assigned = assignments(info, set, params);
  const untouched = entries.filter(
    (e) => !Object.hasOwn(increments, e.field) && !Object.hasOwn(set, e.field),
  );
  const excluded = conflictUpdateParts(info, untouched, undefined, conflictSet, params);
  return [...incremented, ...assigned, ...excluded];
}

export function incrementCounter<TRow = AnyRow>(
  db: AnyDb,
  table: WritableTable,
  values: Record<string, unknown>,
  increments: Record<string, number>,
  options?: IncrementCounterOptions,
): Promise<TRow | undefined>;
export function incrementCounter<TRow = AnyRow>(
  db: ExecutorManagedWriteCapability,
  table: EntityTableMeta,
  values: Record<string, unknown>,
  increments: Record<string, number>,
  options?: IncrementCounterOptions,
): Promise<TRow | undefined>;
export async function incrementCounter<TRow = AnyRow>(
  db: WriteDb,
  table: EntityTableMeta,
  values: Record<string, unknown>,
  increments: Record<string, number>,
  options: IncrementCounterOptions = {},
): Promise<TRow | undefined> {
  assertNotTenantScoped(db, "incrementCounter");
  assertUnmanagedOrExecutor(db, table, "incrementCounter");
  const info = extractTableInfo(table);
  const entries = insertEntries(info, values);
  const conflictCols = resolveConflictColumns(table, info, options.conflictKeys);
  const conflictSet = new Set(conflictCols);
  const { sqlPrefix, params } = buildInsertSql(info, entries);
  const updateParts = counterUpdateParts(info, entries, conflictSet, params, {
    increments,
    set: options.set,
  });

  if (updateParts.length === 0) {
    throw new Error("incrementCounter: nothing to update on conflict");
  }

  const sqlText = `${sqlPrefix} ON CONFLICT (${quotedColumnList(conflictCols)}) DO UPDATE SET ${updateParts.join(", ")} RETURNING *`;
  const rows = await writeReturningRows<TRow>(db, info, sqlText, params, "incrementCounter");
  return rows[0];
}

export function deleteManyBatched(
  db: AnyDb,
  table: WritableTable,
  where: WhereObject,
  options: DeleteManyBatchedOptions,
): Promise<DeleteManyBatchedResult>;
export function deleteManyBatched(
  db: ExecutorManagedWriteCapability,
  table: EntityTableMeta,
  where: WhereObject,
  options: DeleteManyBatchedOptions,
): Promise<DeleteManyBatchedResult>;
export async function deleteManyBatched(
  db: WriteDb,
  table: EntityTableMeta,
  where: WhereObject,
  options: DeleteManyBatchedOptions,
): Promise<DeleteManyBatchedResult> {
  assertUnmanagedOrExecutor(db, table, "deleteManyBatched");
  const info = extractTableInfo(table);
  const w = buildWhereClause(info, where, 1);
  if (!w.sqlText) {
    throw new Error("deleteManyBatched: where clause required — refusing unbounded batch delete");
  }
  const limit = options.limit;
  if (!Number.isFinite(limit) || limit <= 0) {
    throw new Error("deleteManyBatched: limit must be a positive number");
  }
  const idField = options.idColumn ?? "id";
  const idCol = info.columnOf(idField);
  const tableQ = quoteIdent(info.name);
  const idQ = quoteIdent(idCol);
  const maxBatches = options.maxBatches ?? Number.POSITIVE_INFINITY;

  let deleted = 0;
  let batches = 0;

  while (batches < maxBatches) {
    const limitIdx = w.values.length + 1;
    const params = [...w.values, limit];
    const sqlText = `DELETE FROM ${tableQ} WHERE ${idQ} IN (
      SELECT ${idQ} FROM ${tableQ} WHERE ${w.sqlText} LIMIT $${limitIdx}
    ) RETURNING ${idQ}`;
    const rows = await unsafeLoggingClosedConnection(db, sqlText, params, {
      operation: "deleteManyBatched",
      table: info.name,
    });
    batches++;
    deleted += rows.length;
    if (rows.length < limit) break;
  }

  return { deleted, batches };
}

function beginnableClientOrThrow(db: unknown, caller: string): RawClientWithBegin {
  const raw = asRawClient(db);
  if (!hasBegin(raw)) {
    throw new InternalError({
      message: `${caller}: runner has no begin() — already inside a transaction or savepoint.`,
    });
  }
  return raw;
}

export async function transaction<T>(db: AnyDb, fn: (tx: DbTx) => Promise<T>): Promise<T> {
  return beginnableClientOrThrow(db, "transaction").begin(fn);
}

// A tx/savepoint handle has no begin(); fail closed instead of nesting silently or TypeError-ing.
export async function runInNewTransaction<T>(
  db: unknown,
  fn: (tx: DbRunner) => Promise<T>,
): Promise<T> {
  return beginnableClientOrThrow(db, "runInNewTransaction").begin(fn);
}
