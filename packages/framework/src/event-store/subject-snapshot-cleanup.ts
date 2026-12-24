import { subjectCiphertextLikePattern } from "../crypto/ciphertext-pattern.ts";
import type { DbRunner } from "../db/connection.ts";
import { withEsMaintenance } from "../db/queries/es-maintenance.ts";
import { executeRawQueryRead } from "../db/queries/raw-sql.ts";
import { deleteMany } from "../db/query.ts";
import { runInSystemRowLevelSecurityScope } from "../db/row-level-security-scope.ts";
import { tableExists } from "../db/schema-inspection.ts";
import { type TenantDb, withExecutorManagedWrites } from "../db/tenant-db.ts";
import { isBoundTenantDb, tenantDbWriteRunner } from "../db/tenant-db-runner.ts";
import { InternalError } from "../errors/index.ts";
import { groupStreamIds } from "./group-stream-ids.ts";
import { snapshotsTable } from "./snapshot.ts";

// Snapshots are rebuildable copies of an aggregate's folded state and may hold the decrypted
// values, so they outlive the erased key. The streams that reached the subject are found the way
// the other erase sweeps find their rows: the event ciphertext names its subject inline. Only the
// events of streams that have a snapshot are text-matched (via events_load_idx), never the whole log.
export async function deleteSnapshotsReachingSubject(
  db: DbRunner,
  subjectKey: string,
): Promise<void> {
  // Snapshot table is created lazily; a fresh database may not have it.
  if (!(await tableExists(db, "kumiko_snapshots"))) return;
  await runInSystemRowLevelSecurityScope(
    "snapshot erase of a forgotten subject spans tenants",
    async () => {
      const streams = await executeRawQueryRead<{
        tenant_id: string;
        aggregate_type: string;
        aggregate_id: string;
      }>(
        db,
        `SELECT DISTINCT s.tenant_id::text AS tenant_id, s.aggregate_type, s.aggregate_id::text AS aggregate_id
           FROM kumiko_snapshots s
           JOIN kumiko_events e
             ON e.aggregate_id = s.aggregate_id
            AND e.tenant_id = s.tenant_id
            AND e.aggregate_type = s.aggregate_type
          WHERE e.payload::text LIKE $1`,
        [`%${subjectCiphertextLikePattern(subjectKey)}`],
      );
      const groups = groupStreamIds(
        streams.map((stream) => ({
          tenantId: stream.tenant_id,
          aggregateType: stream.aggregate_type,
          aggregateId: stream.aggregate_id,
        })),
      );
      await withEsMaintenance(db, async (tx) => {
        const managed = withExecutorManagedWrites(tx);
        for (const scope of groups) {
          await deleteMany(managed, snapshotsTable, scope);
        }
      });
    },
  );
}

// Targeted variant for callers that already know the stream, so no event-log scan is needed.
export async function deleteSnapshotsOfAggregate(
  db: TenantDb | DbRunner,
  stream: {
    readonly tenantId: string;
    readonly aggregateType: string;
    readonly aggregateId: string;
  },
): Promise<void> {
  if (isBoundTenantDb(db) && db.mode === "tenant" && db.tenantId !== stream.tenantId) {
    throw new InternalError({
      message: `deleteSnapshotsOfAggregate: the db handle of tenant ${db.tenantId} cannot delete snapshots of tenant ${stream.tenantId}`,
    });
  }
  const runner = isBoundTenantDb(db) ? tenantDbWriteRunner(db, "deleteSnapshotsOfAggregate") : db;
  if (!(await tableExists(runner, "kumiko_snapshots"))) return;
  await runInSystemRowLevelSecurityScope(
    "snapshot erase of one aggregate whose subject key was destroyed",
    () =>
      withEsMaintenance(runner, async (tx) => {
        await deleteMany(withExecutorManagedWrites(tx), snapshotsTable, {
          tenantId: stream.tenantId,
          aggregateType: stream.aggregateType,
          aggregateId: [stream.aggregateId],
        });
      }),
  );
}
