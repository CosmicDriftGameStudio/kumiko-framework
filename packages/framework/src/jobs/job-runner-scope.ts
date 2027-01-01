import type { JobDefinition } from "@cosmicdrift/kumiko-types/config";
import type { DispatchWriteRef } from "@cosmicdrift/kumiko-types/handlers";
import type { Tracer } from "@cosmicdrift/kumiko-types/observability";
import { errorMessageOf, propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import type { JobType, Queue, Worker } from "bullmq";
import { UnrecoverableError } from "bullmq";
import type { Redis } from "ioredis";
import type { AppContext, JobRunIn, Registry, TenantId } from "../engine/types/index.ts";
import { SYSTEM_TENANT_ID } from "../engine/types/index.ts";
import type { createFallbackLogger } from "../logging/index.ts";
import { scrubLogText } from "../logging/index.ts";
import type {
  EscapeHatchProcessDedup,
  EscapeHatchReportWindow,
} from "../observability/escape-hatch-report.ts";

import type { DistributedLock } from "../pipeline/distributed-lock.ts";
import { jobsActivatedBefore } from "./job-defer.ts";
import type { parseRedisOpts } from "./job-redis-connection.ts";
import { handlerPayloadOf, tenantIdOfJobData } from "./job-run-data.ts";
import { jobSubjectKey } from "./job-run-record.ts";
import type { JobRunner, JobRunnerOptions } from "./job-runner-types.ts";
import { STANDBY_JOB_ID_PREFIX } from "./job-runner-types.ts";

export type JobRunnerScope = {
  readonly registry: Registry;
  readonly context: AppContext;
  readonly options: JobRunnerOptions;
  readonly allJobs: ReadonlyMap<string, JobDefinition>;
  readonly queues: Readonly<Record<JobRunIn, Queue>>;
  readonly consumerLane: JobRunIn | undefined;
  readonly tracer: Tracer;
  readonly errorLogger: ReturnType<typeof createFallbackLogger>;
  readonly sequentialLock: DistributedLock | null;
  readonly tenantCapLock: DistributedLock | null;
  // resolved value (options.getActiveTenantIds ?? defaultGetActiveTenantIds()), never options.getActiveTenantIds
  readonly getActiveTenantIds: (() => Promise<TenantId[]>) | undefined;
  readonly escapeHatchReportWindow: EscapeHatchReportWindow;
  readonly systemCronEscapeHatchDedup: EscapeHatchProcessDedup;
  // The runner API and the dispatcher exist only after construction (attachDispatcher), so they are bound late.
  readonly getSelfRunner: () => JobRunner | undefined;
  readonly getDispatchWriteRef: () => DispatchWriteRef | undefined;
};

export type JobRunnerState = {
  stopping: boolean;
  worker: Worker | null;
  queueDepthTimer: ReturnType<typeof setInterval> | null;
  schedulerSeenTimer: ReturnType<typeof setInterval> | null;
  lockRedis: Redis | null;
};

export type JobRunnerLifecycle = {
  readonly scope: JobRunnerScope;
  readonly state: JobRunnerState;
  // Shared by the queues and the worker.
  readonly redis: {
    readonly connection: ReturnType<typeof parseRedisOpts>;
    readonly prefix: string;
  };
  // A timed-out gate is abandoned, not aborted (the job context carries no AbortSignal); stop()
  // waits for it so it cannot write after the shutdown.
  readonly abandonedBootGates: Set<Promise<void>>;
  readonly onRedisError: (label: string, err: { readonly message: string }) => void;
};

// Resolve the lane for a job — "worker" is the default because that's the
// sensible prod lane (heavy async off the request path). Jobs that opted
// into "api" must have been validated at registry boot already.
export function laneForJob(def: { readonly runIn?: JobRunIn | undefined }): JobRunIn {
  return def.runIn ?? "worker";
}

type CountableJobQueue = {
  getJobs(
    types: JobType[],
  ): Promise<
    readonly { readonly id?: string | undefined; readonly name: string; readonly data: unknown }[]
  >;
};

// Counts active + waiting jobs with this name for this tenant across
// BOTH lane queues. Jobs with the same name should only live in one
// lane (jobDef.runIn is static), but walking both is cheap and avoids
// a subtle bug if someone ever reassigns a job to a different lane
// between deploys while old queue contents are still draining.
// One getJobs per queue reads the requested lists in a single Lua script, so a job
// moving from waiting to active between two separate reads can no longer vanish
// from the count; that gap let a third dispatch pass the cap in CI.
// Only this snapshot is atomic: dispatch and handleEvent hold the tenant-cap lock across the
// check and the following queue.add, otherwise concurrent dispatches could pass together.
// `activatedBefore` serves the defer check, which runs inside the job being counted:
// it counts only active jobs activated before that job, in BullMQ's activation order
// (see jobsActivatedBefore). Counting every active job would let a burst fetched
// together see each other and all defer, again and again; ordering by worker
// timestamps let two jobs of one tenant pass together. Same-name jobs in the other
// lane's queue always count: the limit holds, and a rare double defer retries jittered.
export async function isOverPerTenantLimit(
  scope: { readonly queues: Readonly<Record<JobRunIn, CountableJobQueue>> },
  jobName: string,
  tenantId: string,
  max: number,
  countFilter: { readonly activatedBefore?: { readonly jobId: string | undefined } } = {},
): Promise<boolean> {
  const { queues } = scope;
  const { activatedBefore } = countFilter;
  const types: JobType[] = activatedBefore ? ["active"] : ["active", "waiting", "prioritized"];
  const results = await Promise.all([queues.api.getJobs(types), queues.worker.getJobs(types)]);
  let count = 0;
  for (const list of results) {
    const counted = activatedBefore ? jobsActivatedBefore(list, activatedBefore.jobId) : list;
    for (const j of counted) {
      if (j.name !== jobName) continue;
      if (propertyOf(j.data, "_tenantId") === tenantId) {
        count += 1;
        if (count >= max) return true;
      }
    }
  }
  return false;
}

// Tenant-visible queued state. A callback or subject problem must never fail
// the enqueue; a bad subject config surfaces as a failed run instead.
export async function announceQueued(
  scope: JobRunnerScope,
  jobName: string,
  jobDef: JobDefinition,
  queuedJob: { readonly id?: string | undefined; readonly timestamp: number },
  data: Record<string, unknown>,
): Promise<void> {
  const { options } = scope;
  const bullJobId = queuedJob.id;
  const declaration = jobDef.tenantVisibleRun;
  // skip: job did not opt in, no logger wired, or BullMQ returned no id
  if (!declaration || !options.onJobQueued || bullJobId === undefined) return;
  const tenantId = tenantIdOfJobData(data);
  // skip: tenant-less run — no tenant-scoped query could ever read it
  if (tenantId === SYSTEM_TENANT_ID) return;
  try {
    const subject = jobSubjectKey(
      jobName,
      handlerPayloadOf(data),
      declaration.subjectFields,
      "tenantVisibleRun",
    );
    await options.onJobQueued(jobName, bullJobId, {
      tenantId,
      subject,
      jobCreatedAtMs: queuedJob.timestamp,
    });
  } catch (err) {
    scope.errorLogger.warn("tenant-visible queued state not recorded", {
      job: jobName,
      error: errorMessageOf(err),
    });
  }
}

export async function announceDropped(
  scope: JobRunnerScope,
  jobName: string,
  jobDef: JobDefinition,
  bullJobId: string,
  data: Record<string, unknown>,
): Promise<void> {
  const { options } = scope;
  // skip: job did not opt in or no logger wired
  if (!jobDef.tenantVisibleRun || !options.onJobDropped) return;
  const tenantId = tenantIdOfJobData(data);
  // skip: tenant-less run — announceQueued never recorded a row for it
  if (tenantId === SYSTEM_TENANT_ID) return;
  try {
    await options.onJobDropped(jobName, bullJobId, { tenantId });
  } catch (err) {
    scope.errorLogger.warn("tenant-visible queued state not cleared", {
      job: jobName,
      error: errorMessageOf(err),
    });
  }
}

// Only err.message, never payload or the logs array: job payloads can carry PII.
export function logFailedAttempt(
  scope: JobRunnerScope,
  entry: {
    readonly job: string;
    readonly jobId: string;
    readonly attempt: number;
    readonly finalAttempt: boolean;
    readonly err: unknown;
  },
): void {
  scope.errorLogger.error("job failed", {
    job: entry.job,
    jobId: entry.jobId,
    attempt: entry.attempt,
    // BullMQ never retries an UnrecoverableError, whatever attempts remain.
    final: entry.finalAttempt || entry.err instanceof UnrecoverableError,
    error: scrubLogText(errorMessageOf(entry.err)),
    ...(entry.err instanceof Error && entry.err.stack && { stack: scrubLogText(entry.err.stack) }),
  });
}

export function requireJob(scope: JobRunnerScope, jobName: string): JobDefinition {
  const jobDef = scope.allJobs.get(jobName);
  if (!jobDef) throw new Error(`Unknown job: ${jobName}`);
  return jobDef;
}

const PENDING_JOB_STATES = [
  "waiting",
  "active",
  "prioritized",
  "waiting-children",
  "delayed",
] as const satisfies readonly JobType[];

export async function countPendingJobs(queues: Readonly<Record<JobRunIn, Queue>>): Promise<number> {
  let total = 0;
  for (const queue of Object.values(queues)) {
    // One getJobCounts call is an atomic snapshot; reading delayed separately would miss a deferred
    // job cycling delayed -> active. Schedulers and standby jobs stay delayed; subtracted after.
    // BullMQ answers "waiting" with an extra "paused" count, so the states are picked one by one.
    const counts = await queue.getJobCounts(...PENDING_JOB_STATES);
    total += PENDING_JOB_STATES.reduce((sum, state) => sum + (counts[state] ?? 0), 0);
    // getJobs loads full Job objects just to read .id; fine for test-draining, not a hot loop.
    const delayed = await queue.getJobs(["delayed"]);
    total -= delayed.filter((job) => {
      const id = job.id ?? "";
      return id.startsWith("repeat:") || id.startsWith(STANDBY_JOB_ID_PREFIX);
    }).length;
  }
  return total;
}
