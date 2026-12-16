import { type JobContext, parseTenantId } from "@cosmicdrift/kumiko-framework/engine";

// Store tables the jobs queries read; queries list them in liveSources and the run logger signals them after each write.
export const JOB_RUN_SOURCE = "store_job_runs";
export const JOB_RUN_LOG_SOURCE = "store_job_run_logs";
export const TENANT_JOB_RUN_SOURCE = "store_tenant_job_runs";
export const TENANT_JOB_FAILURE_SOURCE = "store_tenant_job_failures";

// One signal per tenant for a store table a job just changed; without an SSE broker the service
// is absent and nothing is sent.
export async function signalTenants(
  ctx: Pick<JobContext, "services">,
  sourceName: string,
  tenantIds: readonly string[],
): Promise<void> {
  for (const tenantId of tenantIds) {
    const parsed = parseTenantId(tenantId);
    if (parsed !== null) await ctx.services.liveSources?.changed(sourceName, parsed);
  }
}
