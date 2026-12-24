// @runtime dev

export { isClosedConnectionError } from "../db/closed-connection.ts";
export { createDbConnection } from "../db/connection.ts";
export { knownTablesOfMetas } from "../db/known-table-names.ts";
export { isEventStoreTableName } from "../db/queries/es-maintenance.ts";
export {
  acquireSessionAdvisoryLock,
  createApplicationRole,
  createDatabase,
  databaseExists,
  dropDatabaseIfExists,
  listDatabaseNamesWithPrefix,
  renameDatabase,
  transferDatabaseOwnership,
  transferPublicSchemaOwnership,
  truncateTablesContinueIdentity,
  truncateTablesRestartIdentity,
} from "../db/queries/test-stack.ts";
export type { AnyDb } from "../db/query.ts";
export {
  columnNamesByPublicTable,
  columnNamesOf,
  relationNamesInPublicSchema,
} from "../db/schema-inspection.ts";
export { schemaTableName } from "../db/table-introspection.ts";
export {
  addMissingColumns,
  addMissingIndexes,
  tableToMeta,
  unsafeCreateEntityTable,
  unsafeCreateMissingTables,
  unsafeEnsureEntityTable,
  unsafePushTables,
} from "../db/table-push.ts";
export { SEARCHABLE_FALSE_WHITELIST } from "../engine/boot-validator/entity-list-screens.ts";
export { validateNavBootSubset } from "../engine/boot-validator/index.ts";
export { validateOwnershipBoot } from "../engine/boot-validator/ownership.ts";
export { validateReadModelFieldReadRules } from "../engine/boot-validator/read-model-field-access.ts";
export { featureHasI18nSurface, requiredKeysFromFeature } from "../i18n/required-surface-keys.ts";
export type { Lifecycle } from "../lifecycle/index.ts";
export { getSharedConsumerStates } from "../pipeline/event-dispatcher-admin.ts";
export { createRateLimitResolver } from "../rate-limit/index.ts";
