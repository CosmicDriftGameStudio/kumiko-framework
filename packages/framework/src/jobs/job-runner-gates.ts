/// <reference types="temporal-polyfill/global" preserve="true" />

import type { JobDefinition } from "@cosmicdrift/kumiko-types/config";
import { errorMessageOf } from "@cosmicdrift/kumiko-types/type-guards";
import type { DbConnection } from "../db/connection.ts";
import { createTenantDb, createUncheckedSystemDb } from "../db/tenant-db.ts";
import { bridgeStub } from "../engine/bridge-stub.ts";
import { createSystemUser } from "../engine/system-user.ts";
import { SYSTEM_TENANT_ID, type TenantId } from "../engine/types/index.ts";
import { InternalError } from "../errors/index.ts";
import { scrubLogText } from "../logging/index.ts";
import { createEscapeHatchReporter } from "../observability/escape-hatch-report.ts";
import { attachOutsideTransaction } from "../pipeline/attach-outside-transaction.ts";
import {
  DEFER_COUNT_KEY,
  deferDelayMs,
  isQueuedRun,
  priorDeferCountOf,
  UNKNOWN_JOB_DEFER_COUNT_KEY,
  UNKNOWN_JOB_MAX_DEFERS,
} from "./job-defer.ts";
import { attemptNumberOf, buildRetryBullOpts, isFinalAttempt } from "./job-retry-policy.ts";
import { type JobRun, prepareJobRun } from "./job-runner-context.ts";
import { ACTIVE_TENANT_IDS_QUERY_NAME, perTenantChildJobId } from "./job-runner-schedulers.ts";
import {
  announceQueued,
  isOverPerTenantLimit,
  type JobRunnerScope,
  laneForJob,
  logFailedAttempt,
} from "./job-runner-scope.ts";
import type { JobInvocation } from "./job-runner-types.ts";
import { resolveMaxPerTenant } from "./max-per-tenant.ts";

// Default lock-TTL for sequential jobs that didn't declare a timeout.
// 5 minutes matches BullMQ's default stalledInterval — long enough for
// any reasonable handler, short enough that a crashed worker recovers
// without manual intervention.
const SEQUENTIAL_DEFAULT_TTL_SEC = 305;
// How long to wait before re-trying a busy sequential lock. Short enough
// to feel responsive, long enough that we don't hammer Redis.
const SEQUENTIAL_RETRY_DELAY_MS = 200;
const UNKNOWN_JOB_DEFER_MS = 1000;

export const PER_TENANT_PREFIX = "_perTenant:";

export function perTenantTargetOf(jobName: string): string | undefined {
  return jobName.startsWith(PER_TENANT_PREFIX)
    ? jobName.slice(PER_TENANT_PREFIX.length)
    : undefined;
}

function missingTenantResolverError(scope: JobRunnerScope, actualName: string): Error {
  if (scope.registry.getQueryHandler(ACTIVE_TENANT_IDS_QUERY_NAME)) {
    return new Error(
      `perTenant job "${actualName}": the tenant feature is mounted but the job runner has no ` +
        "`context.db`: pass a DbConnection in the runner context or supply options.getActiveTenantIds",
    );
  }
  return new Error(
    `perTenant job "${actualName}" requires either options.getActiveTenantIds or the ` +
      `tenant feature mounted (it registers "${ACTIVE_TENANT_IDS_QUERY_NAME}", which the ` +
      "framework uses to resolve active tenants on its own)",
  );
}

function fanOutTenantIds(
  def: JobDefinition,
  activeTenantIds: readonly TenantId[],
): readonly TenantId[] {
  const { onlyTenants } = def;
  if (onlyTenants !== undefined) return activeTenantIds.filter((id) => onlyTenants.includes(id));
  // An app may hold an enabled tenant row for the system tenant; only includeSystemTenant
  // opts a job into running there.
  const customerTenantIds = activeTenantIds.filter((id) => id !== SYSTEM_TENANT_ID);
  return def.includeSystemTenant === true
    ? [...customerTenantIds, SYSTEM_TENANT_ID]
    : customerTenantIds;
}

async function enqueuePerTenantChildren(
  scope: JobRunnerScope,
  bullJob: JobInvocation,
  actualName: string,
): Promise<void> {
  const { getActiveTenantIds } = scope;
  if (!getActiveTenantIds) {
    throw missingTenantResolverError(scope, actualName);
  }
  const actualDef = scope.allJobs.get(actualName);
  if (!actualDef) {
    throw new Error(`Unknown job: ${actualName}`);
  }
  const activeTenantIds = await getActiveTenantIds();
  const tenantIds = fanOutTenantIds(actualDef, activeTenantIds);
  const targetQueue = scope.queues[laneForJob(actualDef)];
  // wrapperJobId is only absent for a Job BullMQ somehow never assigned
  // an id to (not observed in practice) — falling back to a constant
  // there would collide every such run's children onto the same ids
  // and silently swallow later runs as "duplicates", which is worse
  // than the duplicate this is meant to prevent. Skip id-based dedup
  // for that edge case instead: enqueue plainly, same as before.
  const wrapperJobId = bullJob.id;
  const { [UNKNOWN_JOB_DEFER_COUNT_KEY]: _wrapperDefers, ...inheritedData } = bullJob.data;
  for (const tenantId of tenantIds) {
    const childData = { ...inheritedData, _tenantId: tenantId };
    const child = await targetQueue.add(actualName, childData, {
      ...buildRetryBullOpts(actualDef),
      // Dedup over wrapper retries only holds as long as the children
      // stay in Redis for the wrapper's whole retry window — see the
      // COMPLETED_JOB_RETENTION_AGE_SEC invariant check in createJobRunner.
      ...(wrapperJobId !== undefined ? { jobId: perTenantChildJobId(wrapperJobId, tenantId) } : {}),
    });
    await announceQueued(scope, actualName, actualDef, child, childData);
  }
}

// Handle perTenant dispatch jobs — fan out to one job per tenant. The
// fan-out re-enqueues into the lane the actual job is assigned to;
// the _perTenant wrapper itself always lives in the consumer-lane
// (it's picked up by this runner's own worker).
export async function fanOutPerTenantJob(
  scope: JobRunnerScope,
  bullJob: JobInvocation,
  actualName: string,
): Promise<void> {
  // These throws happen before executeJobInSpan, so recordJobFailure never sees them
  // and a drained test stack would stay green over a fan-out that never ran.
  try {
    await enqueuePerTenantChildren(scope, bullJob, actualName);
  } catch (err) {
    // A retry may still succeed, and a succeeding wrapper reports no completion
    // that could clear an earlier failure, so only the final attempt is reported.
    const finalAttempt = isFinalAttempt(bullJob, scope.allJobs.get(actualName) ?? { retries: 0 });
    logFailedAttempt(scope, {
      job: bullJob.name,
      jobId: bullJob.id ?? "unknown",
      attempt: attemptNumberOf(bullJob),
      finalAttempt,
      err,
    });
    if (finalAttempt) {
      await reportPreRunFailure(scope, bullJob.name, bullJob, err);
    }
    throw err;
  }
}

async function reportPreRunFailure(
  scope: JobRunnerScope,
  jobName: string,
  bullJob: JobInvocation,
  err: unknown,
): Promise<void> {
  const message = errorMessageOf(err);
  try {
    await scope.options.onJobFailed?.(jobName, bullJob.id ?? "unknown", message, [
      { level: "error", message, timestamp: Temporal.Now.instant() },
    ]);
  } catch (hookErr) {
    // The caller rethrows the original error; a failing hook (often the same unreachable store) must not replace it as BullMQ's failedReason.
    scope.errorLogger.warn("onJobFailed hook threw while reporting a pre-run failure", {
      job: jobName,
      error: scrubLogText(errorMessageOf(hookErr)),
    });
  }
}

// prepareJobRun and onJobStart throw before the handler span exists, so the
// span's own failure recording never sees them.
export async function startJobRun(
  scope: JobRunnerScope,
  jobDef: JobDefinition,
  bullJob: JobInvocation,
  token: string | undefined,
): Promise<JobRun> {
  try {
    const run = prepareJobRun(scope, jobDef, bullJob, token);
    await scope.options.onJobStart?.(run.jobName, run.jobId, run.meta);
    return run;
  } catch (err) {
    const finalAttempt = isFinalAttempt(bullJob, jobDef);
    logFailedAttempt(scope, {
      job: bullJob.name,
      jobId: bullJob.id ?? "unknown",
      attempt: attemptNumberOf(bullJob),
      finalAttempt,
      err,
    });
    if (finalAttempt) {
      await reportPreRunFailure(scope, bullJob.name, bullJob, err);
    }
    throw err;
  }
}

// During a rolling deploy an old pod picks up jobs only the new version knows. Failing them loses
// a runOnBoot job for good, because its marker says it was enqueued, so they wait for a new pod.
export async function deferUnknownJob(
  scope: JobRunnerScope,
  bullJob: JobInvocation,
  jobName: string,
  token: string | undefined,
): Promise<"deferred" | "run"> {
  if (scope.allJobs.has(jobName) || !isQueuedRun(bullJob, token)) return "run";
  const deferCount = priorDeferCountOf(bullJob.data, UNKNOWN_JOB_DEFER_COUNT_KEY);
  if (deferCount >= UNKNOWN_JOB_MAX_DEFERS) return "run";
  if (deferCount === 0) {
    scope.errorLogger.warn("job is unknown to this version, waiting for a runner that knows it", {
      job: bullJob.name,
      jobId: bullJob.id ?? "unknown",
    });
  }
  await bullJob.updateData?.({ ...bullJob.data, [UNKNOWN_JOB_DEFER_COUNT_KEY]: deferCount + 1 });
  await bullJob.moveToDelayed(Date.now() + deferDelayMs(UNKNOWN_JOB_DEFER_MS, deferCount), token);
  return "deferred";
}

export async function resolveJobDefinitionOrFail(
  scope: JobRunnerScope,
  bullJob: JobInvocation,
): Promise<JobDefinition> {
  const jobName = bullJob.name;
  const jobDef = scope.allJobs.get(jobName);
  if (jobDef) return jobDef;
  const err = new Error(`Unknown job: ${jobName}`);
  // Final regardless of attempts left: a retry cannot make the job exist.
  logFailedAttempt(scope, {
    job: jobName,
    jobId: bullJob.id ?? "unknown",
    attempt: attemptNumberOf(bullJob),
    finalAttempt: true,
    err,
  });
  await reportPreRunFailure(scope, jobName, bullJob, err);
  throw err;
}

// maxPerTenant defer: checked before anything is recorded for this run, so a
// deferred pickup leaves no span, run-log entry or failure trace and does not
// consume an attempt (moveToDelayed + DelayedError, not a retry).
export async function deferOverTenantLimit(
  scope: JobRunnerScope,
  jobDef: JobDefinition,
  bullJob: JobInvocation,
  token: string | undefined,
): Promise<"deferred" | "run"> {
  const maxPerTenant = resolveMaxPerTenant(jobDef);
  const deferTenantId = bullJob.data["_tenantId"];
  if (
    maxPerTenant?.onLimit === "defer" &&
    typeof deferTenantId === "string" &&
    isQueuedRun(bullJob, token) &&
    (await isOverPerTenantLimit(scope, bullJob.name, deferTenantId, maxPerTenant.limit, {
      activatedBefore: { jobId: bullJob.id },
    }))
  ) {
    const deferCount = priorDeferCountOf(bullJob.data, DEFER_COUNT_KEY);
    await bullJob.updateData?.({ ...bullJob.data, [DEFER_COUNT_KEY]: deferCount + 1 });
    await bullJob.moveToDelayed(Date.now() + deferDelayMs(maxPerTenant.deferMs, deferCount), token);
    return "deferred";
  }
  return "run";
}

export type SequentialSlot =
  { readonly kind: "run"; readonly lockToken: string | null } | { readonly kind: "deferred" };

// Sequential gate: try to claim the per-name lock. If another worker
// (or this worker on a different bullJob) holds it, the run is moved to
// delayed in place (caller throws DelayedError): no attempt is spent
// and no new job is created. Re-enqueueing a fresh job per 200 ms try
// left one completed handoff job (kept 24 h) per try, which filled Redis
// when a lock was held for hours. Inline boot-gate runs have no queue
// token, and the registry rejects bootGate + sequential, so they never
// reach this gate.
export async function claimSequentialSlot(
  scope: JobRunnerScope,
  jobDef: JobDefinition,
  bullJob: JobInvocation,
  token: string | undefined,
): Promise<SequentialSlot> {
  const { sequentialLock } = scope;
  if (jobDef.concurrency !== "sequential" || !sequentialLock) {
    return { kind: "run", lockToken: null };
  }
  const ttlSec = jobDef.timeout ? Math.ceil(jobDef.timeout / 1000) + 5 : SEQUENTIAL_DEFAULT_TTL_SEC;
  const lockToken = await sequentialLock.acquire(bullJob.name, { ttlSeconds: ttlSec });
  if (lockToken) return { kind: "run", lockToken };
  if (!isQueuedRun(bullJob, token)) {
    throw new InternalError({
      message: `[jobs] sequential job "${bullJob.name}" ran without a queue token; bootGate cannot combine with concurrency "sequential"`,
    });
  }
  await bullJob.moveToDelayed(Date.now() + SEQUENTIAL_RETRY_DELAY_MS, token);
  return { kind: "deferred" };
}

// Release the sequential lock value-matched (Lua compare-and-delete
// inside DistributedLock). A TTL-expired lock that's been claimed by
// a different owner stays put — releasing it would break sequencing
// for the new owner.
export async function releaseSequentialSlot(
  scope: JobRunnerScope,
  jobName: string,
  lockToken: string | null,
): Promise<void> {
  if (lockToken && scope.sequentialLock) {
    await scope.sequentialLock.release(jobName, lockToken);
  }
}

// Default perTenant fan-out source when options.getActiveTenantIds is absent: the tenant feature's
// query, invoked with a hand-built context because no dispatcher exists at createJobRunner() time.
// It runs with system access by construction.
export function defaultGetActiveTenantIds(
  input: Pick<JobRunnerScope, "registry" | "context" | "errorLogger" | "escapeHatchReportWindow">,
): (() => Promise<TenantId[]>) | undefined {
  const { registry, context } = input;
  const handler = registry.getQueryHandler(ACTIVE_TENANT_IDS_QUERY_NAME);
  const db = context.db as DbConnection | undefined; // @cast-boundary db-operator
  if (!handler || !db) return undefined;
  return async () => {
    const systemUser = createSystemUser(SYSTEM_TENANT_ID);
    const systemModeDb = createTenantDb({
      db,
      tenantId: SYSTEM_TENANT_ID,
      mode: "system",
      reason: "system jobs run without tenant scope and read across tenants by design",
    });
    const reportEscapeHatch = createEscapeHatchReporter({
      handler: ACTIVE_TENANT_IDS_QUERY_NAME,
      tenantId: SYSTEM_TENANT_ID,
      actor: systemUser.id,
      sink: context._escapeHatchAuditSink,
      log: input.errorLogger,
      window: input.escapeHatchReportWindow,
    });
    const result = await handler.handler(
      { type: ACTIVE_TENANT_IDS_QUERY_NAME, payload: {}, user: systemUser },
      {
        db: attachOutsideTransaction(systemModeDb, systemModeDb),
        systemDb: createUncheckedSystemDb(systemModeDb, undefined, reportEscapeHatch),
        registry,
        ...bridgeStub(),
      },
    );
    if (!Array.isArray(result) || result.some((id) => typeof id !== "string")) {
      throw new InternalError({
        message: `${ACTIVE_TENANT_IDS_QUERY_NAME} must return string[] of tenant ids`,
      });
    }
    // @cast-boundary engine-payload — checked to be string[] above; TenantId is a brand
    return result as TenantId[];
  };
}
