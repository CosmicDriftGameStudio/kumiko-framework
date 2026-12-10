import { type DbConnection, type DbRunner, openUnboundedSiblingPool } from "../db/connection.ts";
import { MIGRATION_ADVISORY_LOCK_KEY } from "../db/migrate-runner.ts";
import { acquireNamespacedAdvisoryLock } from "../db/queries/advisory-lock.ts";
import { tableExists } from "../db/schema-inspection.ts";
import { ensureTableRowLevelSecurity, pushTableIfMissing } from "../db/table-push.ts";

const SIBLING_POOL_CLOSE_TIMEOUT_SECONDS = 5;

// Two concurrent boots would race on CREATE TABLE (pg_type unique violation). Same shape as
// createPendingRebuildsTable: the lock transaction pins a connection, so the DDL runs on a
// sibling pool.
export async function ensureDeadLetterTable(
  db: DbConnection,
  qualifiedName: string,
  pushKey: string,
  table: unknown,
): Promise<void> {
  // skip: table already exists — bootstrap called from multiple paths
  if (await tableExists(db, qualifiedName)) {
    await ensureTableRowLevelSecurity(db, table);
    return;
  }
  const sibling = openUnboundedSiblingPool(db);
  const ddlDb = sibling?.client ?? db;
  try {
    await db.begin(async (lockTx: DbRunner) => {
      await acquireNamespacedAdvisoryLock(
        lockTx,
        MIGRATION_ADVISORY_LOCK_KEY,
        `${qualifiedName}:ddl`,
      );
      await pushTableIfMissing(ddlDb, qualifiedName, { [pushKey]: table });
    });
  } finally {
    await sibling?.close(SIBLING_POOL_CLOSE_TIMEOUT_SECONDS);
  }
}
