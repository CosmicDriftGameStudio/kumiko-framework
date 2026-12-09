import type {
  ExecutorManagedWriteCapability,
  Writable,
} from "@cosmicdrift/kumiko-types/executor-brand";
import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";

import { AccessDeniedError, InternalError } from "../errors/index.ts";
import { asEntityTableMeta, schemaTableName, tableNameOf } from "./table-introspection.ts";

export type ExecutorManagedEntitySource = {
  readonly entityName: string;
  readonly entity: EntityDefinition;
};

const UNKNOWN_TABLE_NAME = "<unknown>";

const executorManagedTables = new WeakSet<object>();
const executorManagedWriteRunners = new WeakSet<object>();
const entitySourceByTable = new WeakMap<object, ExecutorManagedEntitySource>();
// A second table object with the same physical name (type-erased `table(name: string, …)`) is a
// write handle on the same rows, so the object-identity sets above are not enough on their own.
// Fail-closed: same-named table() handles from different apps in one process share the lock.
const executorManagedTableNames = new Set<string>();
const entityTableNames = new Set<string>();

// Projection tables (r.projection) have no entity source; only entity tables can take a created event.
export function markExecutorManagedTable(
  table: object,
  entitySource?: ExecutorManagedEntitySource,
): void {
  executorManagedTables.add(table);
  const meta = asEntityTableMeta(table);
  if (meta !== undefined) executorManagedTables.add(meta);
  const physicalName = tableNameOf(table);
  if (physicalName !== UNKNOWN_TABLE_NAME) {
    executorManagedTableNames.add(physicalName);
    if (entitySource !== undefined) entityTableNames.add(physicalName);
  }
  if (entitySource !== undefined) {
    entitySourceByTable.set(table, entitySource);
    if (meta !== undefined) entitySourceByTable.set(meta, entitySource);
  }
}

// The name sets are process-wide (a second table() object with the same name must stay locked),
// so a bare meta that declares itself unmanaged must not match through them: entity-derived metas
// are always "managed" and deriveEntityTableMeta refuses "unmanaged" for read_* names, hence only
// a hand-built fixture reaches here. Without this, whichever test registered an entity first
// would decide whether a same-named unmanaged mock table is locked.
function matchesByNameOnly(table: unknown): boolean {
  if (schemaTableName(table) !== undefined) return true;
  return asEntityTableMeta(table)?.source !== "unmanaged";
}

export function isEntitySourcedTable(table: unknown): boolean {
  if (executorManagedEntitySourceOf(table) !== undefined) return true;
  if (!matchesByNameOnly(table)) return false;
  const physicalName = tableNameOf(table);
  return physicalName !== UNKNOWN_TABLE_NAME && entityTableNames.has(physicalName);
}

export function executorManagedEntitySourceOf(
  table: unknown,
): ExecutorManagedEntitySource | undefined {
  if (typeof table !== "object" || table === null) return undefined;
  return entitySourceByTable.get(table);
}

export function isExecutorManagedTable(table: unknown): boolean {
  if (typeof table !== "object" || table === null) return false;
  if (executorManagedTables.has(table)) return true;
  const meta = asEntityTableMeta(table);
  if (meta !== undefined && executorManagedTables.has(meta)) return true;
  if (!matchesByNameOnly(table)) return false;
  const physicalName = tableNameOf(table);
  return physicalName !== UNKNOWN_TABLE_NAME && executorManagedTableNames.has(physicalName);
}

export function registerExecutorManagedWriteRunner(runner: object): void {
  executorManagedWriteRunners.add(runner);
}

// WeakSet.has never reads a property off runner, so a fail-closed guard Proxy stays untouched.
// Bun.SQL clients are callable (tagged templates), so a runner can be a function.
export function hasExecutorManagedWriteCapability(
  runner: unknown,
): runner is ExecutorManagedWriteCapability {
  if (typeof runner !== "object" && typeof runner !== "function") return false;
  return runner !== null && executorManagedWriteRunners.has(runner);
}

export function executorManagedWriteDenied(
  runner: unknown,
  table: unknown,
  operation: string,
): AccessDeniedError | undefined {
  if (!isExecutorManagedTable(table)) return undefined;
  if (hasExecutorManagedWriteCapability(runner)) return undefined;
  const tableName = tableNameOf(table);
  return new AccessDeniedError({
    message:
      `${operation}(${tableName}): "${tableName}" is fed by events (r.entity / r.projection). ` +
      "Write it through the entity executor (r.crud, ctx.dispatch.write, createEventStoreExecutor) or inside a " +
      "projection apply; a direct write drifts from the event stream and a rebuild drops or resurrects the row.",
  });
}

// Unmanaged tables are the Writable ones; callers invoke this only after executorManagedWriteDenied passed without a capable runner.
export function assertWritableTable<T extends object>(table: T): asserts table is T & Writable {
  if (isExecutorManagedTable(table)) {
    throw new InternalError({
      message: `assertWritableTable: "${tableNameOf(table)}" is executor-managed and the runner holds no write capability.`,
    });
  }
}
