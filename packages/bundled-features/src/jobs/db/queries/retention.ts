// Job-run retention: store_job_runs/store_job_run_logs are
// direct-write stores now, not event-sourced projections — nothing else
// purges them, so without this query they grow forever with the run count
// instead of the runtime. Not the retention-cleanup executor: that executor
// is entity/tenant-scoped and jobRun has neither (system-scoped direct-write
// store). Each table is purged by its own timestamp column independently —
// run_id isn't a real FK constraint (see job-run-table.ts), so there is no
// ordering requirement between the two deletes.
//
// deleteManyBatched (typed query API, no raw SQL in this file) chunks each
// delete so a large backlog doesn't hold one lock for the whole sweep.

import type { DbConnection } from "@cosmicdrift/kumiko-framework/db";
import { deleteManyBatched, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { jobRunLogsTable, jobRunsTable } from "../../job-run-table.ts";
import { tenantJobFailuresTable } from "../../tenant-job-failure-table.ts";
import { tenantJobRunsTable } from "../../tenant-job-run-table.ts";

const RETENTION_DELETE_BATCH_SIZE = 500;

export type JobRunRetentionResult = {
  readonly runsDeleted: number;
  readonly logsDeleted: number;
  readonly tenantFailuresDeleted: number;
  readonly tenantRunsDeleted: number;
  // Tenants that lost failure records or run rows, for the live signal.
  readonly tenantFailureTenantIds: readonly string[];
  readonly tenantRunTenantIds: readonly string[];
};

// deleteManyBatched reports a count only, so the tenants are read first (one row per tenant).
async function tenantsMatching(
  db: DbConnection,
  table: typeof tenantJobRunsTable | typeof tenantJobFailuresTable,
  where: Record<string, unknown>,
): Promise<readonly string[]> {
  const rows = await selectMany<{ tenantId: string }>(db, table, where, {
    distinctOn: ["tenantId"],
  });
  return rows.map((row) => row.tenantId);
}

export async function deleteStaleJobRuns(
  db: DbConnection,
  retentionDays: number,
): Promise<JobRunRetentionResult> {
  const cutoff = Temporal.Now.instant().subtract({ hours: retentionDays * 24 });

  const logsResult = await deleteManyBatched(
    db,
    jobRunLogsTable,
    { timestamp: { lt: cutoff } },
    { limit: RETENTION_DELETE_BATCH_SIZE },
  );
  const runsResult = await deleteManyBatched(
    db,
    jobRunsTable,
    { insertedAt: { lt: cutoff } },
    { limit: RETENTION_DELETE_BATCH_SIZE },
  );

  // Same window for the tenant-visible failure records: the run
  // they point at is gone by now, and a job whose subject never ran again
  // would otherwise keep its record forever.
  const failureWhere = { failedAt: { lt: cutoff } };
  const failureTenants = await tenantsMatching(db, tenantJobFailuresTable, failureWhere);
  const tenantFailuresResult = await deleteManyBatched(db, tenantJobFailuresTable, failureWhere, {
    limit: RETENTION_DELETE_BATCH_SIZE,
  });

  // Only finished rows: active ones are the stale sweep's business, and a
  // still-running job older than the window must not vanish from the tenant.
  const runWhere = { status: { in: ["completed", "failed"] }, updatedAt: { lt: cutoff } };
  const runTenants = await tenantsMatching(db, tenantJobRunsTable, runWhere);
  const tenantRunsResult = await deleteManyBatched(db, tenantJobRunsTable, runWhere, {
    limit: RETENTION_DELETE_BATCH_SIZE,
  });

  return {
    runsDeleted: runsResult.deleted,
    logsDeleted: logsResult.deleted,
    tenantFailuresDeleted: tenantFailuresResult.deleted,
    tenantRunsDeleted: tenantRunsResult.deleted,
    tenantFailureTenantIds: tenantFailuresResult.deleted > 0 ? failureTenants : [],
    tenantRunTenantIds: tenantRunsResult.deleted > 0 ? runTenants : [],
  };
}
