import type { JobDefinition } from "@cosmicdrift/kumiko-types/config";
import type { Tracer } from "@cosmicdrift/kumiko-types/observability";
import type { Queue } from "bullmq";
import { requestContext } from "../api/request-context.ts";
import { buildRetryBullOpts } from "./job-retry-policy.ts";
import { captureTraceContext, stampGatedWriteOrigin, TRACE_CONTEXT_KEY } from "./job-run-data.ts";
import { PER_TENANT_PREFIX } from "./job-runner-gates.ts";
import {
  announceDropped,
  announceQueued,
  isOverPerTenantLimit,
  type JobRunnerScope,
  laneForJob,
  requireJob,
} from "./job-runner-scope.ts";
import { acquireTenantCapLock } from "./job-runner-tenant-cap-lock.ts";
import type { JobMeta } from "./job-runner-types.ts";
import { resolveMaxPerTenant } from "./max-per-tenant.ts";

// case "sequential" is rejected at boot — see createJobRunner. Once the OSS-compatible
// implementation lands (per-name Redis lock), re-add the dispatch branch here.
export async function applyConcurrencyMode(
  scope: JobRunnerScope,
  targetQueue: Queue,
  jobName: string,
  jobDef: JobDefinition,
  bullOpts: Record<string, unknown>,
): Promise<"skipped" | undefined> {
  switch (jobDef.concurrency ?? "parallel") {
    case "skip": {
      const active = await targetQueue.getActive();
      const waiting = await targetQueue.getJobs(["waiting", "prioritized"]);
      const isRunning = [...active, ...waiting].some((j) => j.name === jobName);
      return isRunning ? "skipped" : undefined;
    }
    case "replace": {
      const waiting = await targetQueue.getJobs(["waiting", "prioritized"]);
      for (const j of waiting) {
        if (j.name === jobName && j.id) {
          await j.remove();
          await announceDropped(scope, jobName, jobDef, j.id, j.data);
        }
      }
      return undefined;
    }
    case "debounce": {
      bullOpts["debounce"] = { id: jobName, ttl: jobDef.debounceMs ?? 5000 };
      return undefined;
    }
    default:
      return undefined;
  }
}

// Fills bullOpts from the job definition and meta, and returns the job data with the _-prefixed meta.
export function buildEnqueueInputs(
  tracer: Tracer,
  jobDef: JobDefinition,
  payload: Record<string, unknown> | undefined,
  meta: JobMeta | undefined,
  bullOpts: Record<string, unknown>,
): Record<string, unknown> {
  Object.assign(bullOpts, buildRetryBullOpts(jobDef));
  if (jobDef.timeout) bullOpts["timeout"] = jobDef.timeout;
  if (meta?.priority !== undefined) bullOpts["priority"] = meta.priority;
  if (meta?.jobId !== undefined) bullOpts["jobId"] = meta.jobId;

  const data: Record<string, unknown> = { ...payload };
  if (meta?.triggeredById !== undefined) data["_triggeredById"] = meta.triggeredById;
  if (meta?.payload !== undefined) data["_payload"] = meta.payload;
  // Carry the enqueuing span context into the worker so job.execute shows as a child of the caller.
  const traceCtx = captureTraceContext(tracer);
  if (traceCtx) data[TRACE_CONTEXT_KEY] = traceCtx;
  // The worker re-enters requestContext.run with this value so writes during the job stamp the
  // same correlation as the HTTP request that scheduled it.
  const reqCtx = requestContext.get();
  if (reqCtx?.correlationId) data["_correlationId"] = reqCtx.correlationId;
  stampGatedWriteOrigin(data);
  return data;
}

export async function dispatchJob(
  scope: JobRunnerScope,
  jobName: string,
  payload?: Record<string, unknown>,
  meta?: JobMeta,
): Promise<string> {
  const jobDef = requireJob(scope, jobName);
  // The job's declared lane, not the runner's consumer lane: an api-runner may enqueue a
  // worker-lane job and vice versa.
  const targetQueue = scope.queues[laneForJob(jobDef)];

  // perTenant: dispatch the fan-out wrapper instead
  if (jobDef.perTenant) {
    const perTenantData: Record<string, unknown> = { ...(payload ?? {}) };
    stampGatedWriteOrigin(perTenantData);
    const job = await targetQueue.add(
      `${PER_TENANT_PREFIX}${jobName}`,
      perTenantData,
      buildRetryBullOpts(jobDef),
    );
    return job.id ?? "unknown";
  }

  // maxPerTenant runs before the concurrency mode: over the limit nothing else matters. Without a
  // `_tenantId` in the payload the guard is inactive; perTenant fan-out children do carry it.
  const maxPerTenant = resolveMaxPerTenant(jobDef);
  const capTenantId =
    maxPerTenant?.onLimit === "skip"
      ? (payload as { _tenantId?: string } | undefined)?._tenantId // @cast-boundary dynamic-key
      : undefined;
  const releaseCapLock =
    capTenantId === undefined ? undefined : await acquireTenantCapLock(scope, jobName, capTenantId);
  try {
    if (
      maxPerTenant !== undefined &&
      capTenantId !== undefined &&
      (await isOverPerTenantLimit(scope, jobName, capTenantId, maxPerTenant.limit))
    ) {
      return "skipped:max-per-tenant";
    }

    const bullOpts: Record<string, unknown> = {};
    const mode = await applyConcurrencyMode(scope, targetQueue, jobName, jobDef, bullOpts);
    if (mode === "skipped") return "skipped";
    const data = buildEnqueueInputs(scope.tracer, jobDef, payload, meta, bullOpts);

    const job = await targetQueue.add(jobName, data, bullOpts);
    await announceQueued(scope, jobName, jobDef, job, data);
    return job.id ?? "unknown";
  } finally {
    await releaseCapLock?.();
  }
}
