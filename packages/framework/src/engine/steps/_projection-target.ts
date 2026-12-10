import { isEntitySourcedTable } from "../../db/executor-managed-tables.ts";
import { tableNameOf } from "../../db/table-introspection.ts";
import { AccessDeniedError } from "../../errors/index.ts";

const EVENT_STORE_TABLE_PREFIX = "kumiko_";

// The boot check only walks a pipeline built from a dummy payload, so a closure that branches on
// the payload can reach a table it never showed there; this is the check that holds at run time.
export function assertProjectionStepTarget(table: unknown, stepKind: string): void {
  const tableName = tableNameOf(table);
  if (isEntitySourcedTable(table)) {
    throw new AccessDeniedError({
      message: `${stepKind}("${tableName}"): "${tableName}" is an r.entity table fed by events. Mutate it through r.step.aggregate.*; a direct write drifts from the event stream.`,
    });
  }
  if (tableName.startsWith(EVENT_STORE_TABLE_PREFIX)) {
    throw new AccessDeniedError({
      message: `${stepKind}("${tableName}"): "${tableName}" belongs to the event store and is written only by event-store primitives.`,
    });
  }
}
