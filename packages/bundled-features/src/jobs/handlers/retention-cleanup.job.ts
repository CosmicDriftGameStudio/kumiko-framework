import type { DbConnection } from "@cosmicdrift/kumiko-framework/db";
import { type JobHandlerFn, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { requireSystemDb } from "../../shared/index.ts";
import { deleteStaleJobRuns } from "../db/queries/retention.ts";
import {
  JOB_RUN_LOG_SOURCE,
  JOB_RUN_SOURCE,
  signalTenants,
  TENANT_JOB_FAILURE_SOURCE,
  TENANT_JOB_RUN_SOURCE,
} from "../live-sources.ts";

// Single source for the retention window — change here, nowhere else.
export const DEFAULT_JOB_RUN_RETENTION_DAYS = 30;

export function createRetentionCleanupJob(retentionDays: number): JobHandlerFn {
  return async (_payload, ctx) => {
    const systemDb = requireSystemDb(ctx, "jobs:retention-cleanup");
    const db = systemDb.unsafeRaw(
      "store_job_runs retention purges finished runs of every tenant",
    ) as DbConnection; // @cast-boundary db-operator — DbRunner narrows to DbConnection, jobs never run inside a DbTx
    const result = await deleteStaleJobRuns(db, retentionDays);
    const { tenantFailureTenantIds, tenantRunTenantIds, ...counts } = result;
    if (counts.runsDeleted > 0)
      await ctx.services.liveSources?.changed(JOB_RUN_SOURCE, SYSTEM_TENANT_ID);
    if (counts.logsDeleted > 0)
      await ctx.services.liveSources?.changed(JOB_RUN_LOG_SOURCE, SYSTEM_TENANT_ID);
    await signalTenants(ctx, TENANT_JOB_FAILURE_SOURCE, tenantFailureTenantIds);
    await signalTenants(ctx, TENANT_JOB_RUN_SOURCE, tenantRunTenantIds);
    ctx.obs.log?.info?.(`[jobs:retention-cleanup] complete: ${JSON.stringify(counts)}`);
  };
}
