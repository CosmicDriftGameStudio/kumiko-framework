export { isTimestamptzType } from "./aggregate-sql.ts";
export { applyEntityEvent } from "./apply-entity-event.ts";
export { assertExistsIn } from "./assert-exists-in.ts";
export {
  nullBlindIndexesForSubject,
  type OwnedRecordSubject,
  recordEventsOwnedExclusivelyByTenant,
  recordRowExistsInTenant,
  recordRowOwningTenantId,
  recordSubjectsOwnedByUser,
  subjectRowExistsInTenant,
} from "./blind-index-cleanup.ts";
export { BUN_SQL_CONNECTION_ERROR_CODES } from "./bun-sql-connection-codes.ts";
export { collectTableMetas } from "./collect-table-metas.ts";
export { seedConfigValues } from "./config-seed.ts";
export type {
  DbConnection,
  DbRow,
  DbRunner,
  DbTx,
} from "./connection.ts";
export {
  createDbConnection,
  DEFAULT_OUTSIDE_TRANSACTION_POOL_MAX,
  dbConnectionOptionsFromEnv,
  outsideTransactionPoolOptionsFromEnv,
  serverTimeoutOptionsFromEnv,
} from "./connection.ts";
export { decodeCursor, decodeKeysetCursor, encodeCursor, encodeKeysetCursor } from "./cursor.ts";
export type { SchemaTable } from "./dialect.ts";
export {
  bigint,
  boolean,
  extractTableName,
  index,
  instant,
  integer,
  jsonb,
  primaryKey,
  serial,
  sql,
  table,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "./dialect.ts";
export { instantToTimestamptzParam } from "./driver-value-preparation.ts";
export {
  collectEncryptedFieldNames,
  configuredEntityFieldEncryption,
  configureEntityFieldEncryption,
  decryptEntityFieldValues,
} from "./entity-field-encryption.ts";
export { entityTableFromRegistry } from "./entity-table-from-registry.ts";
export type {
  ColumnMeta,
  EntityTableMeta,
} from "./entity-table-meta.ts";
export {
  defineUnmanagedTable,
  deriveEntityTableMeta,
} from "./entity-table-meta.ts";
export type {
  EventStoreExecutor,
  WritePurpose,
} from "./event-store-executor.ts";
export {
  createEventStoreExecutor,
  entityEventName,
  WritePurposes,
} from "./event-store-executor.ts";
export { enumerateFeatureTableSources } from "./feature-table-sources.ts";
export { type KnownTables, knownTablesOf } from "./known-table-names.ts";
export { answerListAggregate } from "./list-aggregate-labels.ts";
export {
  generateMigration,
  loadSnapshotJson,
  writeSnapshotJson,
} from "./migrate-generator.ts";
export { runMigrationsFromDir } from "./migrate-runner.ts";
export { type MoneyRead, rehydrateMoney } from "./money.ts";
export {
  extractPgError,
  isUndefinedTable,
  isUniqueViolation,
} from "./pg-error.ts";
export {
  insertProjectedEntityRow,
  type ProjectedEntityTarget,
  type ProjectedEntityValues,
  patchProjectedEntityRow,
} from "./projected-entity-row.ts";
export { createTenantDb, type PublicCreateTenantDbOptions } from "./public-tenant-db.ts";
export { acquireNamespacedAdvisoryLock } from "./queries/advisory-lock.ts";
export { queryDatabaseNow, readDatabaseNow } from "./queries/database-now.ts";
export { enableEsMaintenance, withEsMaintenance } from "./queries/es-maintenance.ts";
export { listEventTenantIds } from "./queries/event-tenants.ts";
export { toPostgresArrayLiteral } from "./queries/postgres-array-literal.ts";
export { executeRawQuery } from "./queries/raw-sql.ts";
export {
  tryWithSessionAdvisoryLock,
  withSessionAdvisoryLock,
} from "./queries/session-advisory-lock.ts";
export {
  alignLiveRowVersionsWithStreams,
  type LiveRowVersionAlignResult,
} from "./queries/shadow-swap.ts";
export type {
  JsonTextMatch,
  SelectOptions,
  WhereObject,
} from "./query.ts";
export {
  aggregateWhere,
  asEntityTableMeta,
  asRawClient,
  countWhere,
  deleteMany,
  deleteManyBatched,
  fetchOne,
  incrementCounter,
  insertMany,
  insertOnConflictDoNothing,
  insertOne,
  requireEntityTableMeta,
  runInSavepointIfSupported,
  runnerCanBeginTransaction,
  selectInnerJoin,
  selectMany,
  transaction,
  unsafeReadRetrying,
  updateMany,
  upsertByPk,
  upsertOnConflict,
} from "./query.ts";
export { seedReferenceData } from "./reference-data.ts";
export { renderTablesDdl } from "./render-ddl.ts";
export { ROW_LEVEL_SECURITY_MODES, type RowLevelSecurityMode } from "./render-rls-ddl.ts";
export {
  assertRowLevelSecurityBootState,
  assertRowLevelSecurityTableState,
} from "./row-level-security-boot-check.ts";
export { rowLevelSecurityModeOf } from "./row-level-security-connection.ts";
export type { RowLevelSecurityScope } from "./row-level-security-scope.ts";
export {
  assertNoActiveRowLevelSecurityScope,
  outsideRowLevelSecurityScope,
} from "./row-level-security-scope.ts";
export { tableExists } from "./schema-inspection.ts";
export {
  buildBaseColumns,
  buildEntityTable,
  declareGlobalTenancy,
  type EntityColumnRow,
  type EntityExecutorOf,
  type EntityRow,
  type EntityTable,
  type ExecutorManagedRunner,
  physicalColumnName,
  type WritableSchemaTable,
  type WritableTable,
} from "./table-builder.ts";
export { extractTableInfo, type TableInfo } from "./table-info.ts";
export { isSchemaTable } from "./table-introspection.ts";
export type {
  ConnectionTenantDb,
  ExecutorManagedTenantDb,
  OutsideTransactionContext,
  TenantDb,
  UncheckedSystemDb,
} from "./tenant-db.ts";
export {
  bindAppProjectionRegistry,
  castTenantRows,
  createSystemDbView,
  createTenantDataDestroyDb,
  hasOutsideTransactionDb,
  hasSystemDb,
  requireOutsideTransactionDb,
  requireSystemDb,
  scopeTenantDbToTenant,
} from "./tenant-db.ts";
export { runInOwnSavepoint, runInOwnTransaction } from "./tenant-db-scoped-rebind.ts";
export {
  purgeTenantRefRows,
  TENANT_REF_PURGE_REASON,
  type TenantRefTarget,
  tenantRefTargetsOf,
} from "./tenant-ref-purge.ts";
