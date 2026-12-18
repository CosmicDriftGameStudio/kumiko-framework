import type { DbConnection } from "@cosmicdrift/kumiko-framework/db";
import { type JobHandlerFn, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { requireSystemDb } from "../../shared/index.ts";
import { markStaleJobRunsFailed } from "../db/queries/stale-run-sweep.ts";
import { JOB_RUN_SOURCE, signalTenants, TENANT_JOB_RUN_SOURCE } from "../live-sources.ts";

// 24h, not e.g. the 1h cache-TTL used elsewhere in this feature (see
// job-run-logger.ts) — a wrong guess there costs one extra DB lookup, a
// wrong guess here marks a still-running job "failed" and opens
// retry.write.ts's retry gate on it while the original run is still
// executing (concurrent duplicate dispatch). reindexEntity/projectionRebuild
// (registered in this same feature) can legitimately run for hours, so the
// default has to clear any plausible real job, not just be "long".
// Configurable per-app via JobsFeatureOptions.staleRunTimeoutHours.
export const DEFAULT_JOB_RUN_STALE_TIMEOUT_HOURS = 24;

export function createStaleRunSweepJob(
  timeoutHours: number,
  queuedRetentionDays: number,
): JobHandlerFn {
  return async (_payload, ctx) => {
    const systemDb = requireSystemDb(ctx, "jobs:stale-run-sweep");
    const db = systemDb.unsafeRaw(
      "stale-run sweep marks stuck runs of every tenant as failed",
    ) as DbConnection; // @cast-boundary db-operator — DbRunner narrows to DbConnection, jobs never run inside a DbTx
    const result = await markStaleJobRunsFailed(db, timeoutHours, queuedRetentionDays);
    const { changedTenantIds, ...counts } = result;
    if (counts.runsMarkedFailed > 0)
      await ctx.services.liveSources?.changed(JOB_RUN_SOURCE, SYSTEM_TENANT_ID);
    await signalTenants(ctx.services.liveSources, TENANT_JOB_RUN_SOURCE, changedTenantIds);
    ctx.obs.log?.info?.(`[jobs:stale-run-sweep] complete: ${JSON.stringify(counts)}`);
  };
}
