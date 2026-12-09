import { subjectCiphertextLikePattern } from "../crypto/ciphertext-pattern.ts";
import type { DbRunner } from "../db/connection.ts";
import { executeRawQueryRead } from "../db/queries/raw-sql.ts";
import { deleteMany } from "../db/query.ts";
import { runInSystemRowLevelSecurityScope } from "../db/row-level-security-scope.ts";
import { tableExists } from "../db/schema-inspection.ts";
import { withExecutorManagedWrites } from "../db/tenant-db.ts";
import { snapshotsTable } from "./snapshot.ts";

// Snapshots are rebuildable copies of an aggregate's folded state and may hold the decrypted
// values, so they outlive the erased key. The streams that reached the subject are found the way
// the other erase sweeps find their rows: the event ciphertext names its subject inline.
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
        `SELECT DISTINCT tenant_id::text AS tenant_id, aggregate_type, aggregate_id::text AS aggregate_id
           FROM kumiko_events WHERE payload::text LIKE $1`,
        [`%${subjectCiphertextLikePattern(subjectKey)}`],
      );
      const idsByStream = new Map<
        string,
        { tenantId: string; aggregateType: string; aggregateId: string[] }
      >();
      for (const stream of streams) {
        const key = `${stream.tenant_id}\u0000${stream.aggregate_type}`;
        const group = idsByStream.get(key) ?? {
          tenantId: stream.tenant_id,
          aggregateType: stream.aggregate_type,
          aggregateId: [],
        };
        group.aggregateId.push(stream.aggregate_id);
        idsByStream.set(key, group);
      }
      const managed = withExecutorManagedWrites(db);
      for (const scope of idsByStream.values()) {
        await deleteMany(managed, snapshotsTable, scope);
      }
    },
  );
}
