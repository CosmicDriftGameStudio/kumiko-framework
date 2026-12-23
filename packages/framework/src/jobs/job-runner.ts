import type { DispatchWriteRef } from "@cosmicdrift/kumiko-types/handlers";
import type { Tracer } from "@cosmicdrift/kumiko-types/observability";
import { createFallbackLogger } from "../logging/index.ts";
import {
  createEscapeHatchProcessDedup,
  createEscapeHatchReportWindow,
} from "../observability/escape-hatch-report.ts";
import { getFallbackTracer } from "../observability/fallback.ts";
import { registerStandardMetrics } from "../observability/standard-metrics.ts";
import { dispatchJob } from "./job-runner-dispatch.ts";
import { createJobEventTriggers } from "./job-runner-event-triggers.ts";
import { defaultGetActiveTenantIds } from "./job-runner-gates.ts";
import { parseRedisOpts } from "./job-runner-helpers.ts";
import { startJobRunner, stopJobRunner } from "./job-runner-lifecycle.ts";
import { createRunnerConnections, resolveJobRetention } from "./job-runner-redis.ts";
import {
  countPendingJobs,
  type JobRunnerLifecycle,
  type JobRunnerScope,
  laneForJob,
  requireJob,
} from "./job-runner-scope.ts";
import type { JobRunner, JobRunnerOptions } from "./job-runner-types.ts";

export { serializeJobSubject } from "./job-runner-helpers.ts";
export {
  bootJobIdForJobName,
  ORPHAN_SCHEDULER_GRACE_MS,
  schedulerIdForJobName,
} from "./job-runner-schedulers.ts";
export type {
  JobDroppedMeta,
  JobLogEntry,
  JobMeta,
  JobOutcomeMeta,
  JobQueuedMeta,
  JobRunner,
  JobRunnerOptions,
  JobSubjectValue,
} from "./job-runner-types.ts";

const DEFAULT_REDIS_NAMESPACE = { keyPrefix: "", bullmqPrefix: "bull" } as const;

export function createJobRunner(options: JobRunnerOptions): JobRunner {
  const { registry, context, redisUrl, consumerLane } = options;
  const redisOpts = parseRedisOpts(redisUrl);
  // BullMQ rejects an ioredis keyPrefix on its connection, so it gets its own `prefix`; only lockRedis uses keyPrefix.
  const { keyPrefix, bullmqPrefix } = options.redisNamespace ?? DEFAULT_REDIS_NAMESPACE;
  const tracer: Tracer = context.tracer ?? getFallbackTracer();
  const errorLogger = createFallbackLogger("job-runner", context.log);
  // The last-success gauge throws if its metric was never registered; the runner
  // must not depend on buildServer having done it first. Idempotent.
  if (context.meter) registerStandardMetrics(context.meter);
  // Instance-scoped, not module-level: each runner (and each test) audits a system cron's declared hatch once.
  const escapeHatchReportWindow = createEscapeHatchReportWindow();
  const systemCronEscapeHatchDedup = createEscapeHatchProcessDedup([
    "unsafe-raw",
    "global-write",
    "cross-tenant-read",
  ]);
  const getActiveTenantIds =
    options.getActiveTenantIds ??
    defaultGetActiveTenantIds({ registry, context, errorLogger, escapeHatchReportWindow });
  const allJobs = registry.getAllJobs();
  // Before any Redis connection opens, so a misconfigured job fails boot loudly.
  const retention = resolveJobRetention(options.jobRetention, allJobs);

  const redis = { connection: redisOpts, prefix: bullmqPrefix };
  const { state, locks, queues, onRedisError } = createRunnerConnections(options, {
    lockRedisOptions: { ...redisOpts, keyPrefix },
    queueOptions: { ...redis, defaultJobOptions: retention },
    errorLogger,
  });

  // Exposed on the job-handler ctx so a handler can dispatch a follow-up job. Read at execution
  // time only, so it is assigned by then.
  let selfRunner: JobRunner | undefined;
  // Set by attachDispatcher(); JobContext.write/writeAs/queryAs throw until then.
  let dispatchWriteRef: DispatchWriteRef | undefined;

  const scope: JobRunnerScope = {
    registry,
    context,
    options,
    allJobs,
    queues,
    consumerLane,
    tracer,
    errorLogger,
    ...locks,
    getActiveTenantIds,
    escapeHatchReportWindow,
    systemCronEscapeHatchDedup,
    getSelfRunner: () => selfRunner,
    getDispatchWriteRef: () => dispatchWriteRef,
  };
  const lifecycle: JobRunnerLifecycle = {
    scope,
    state,
    redis,
    abandonedBootGates: new Set(),
    onRedisError,
  };

  const runnerApi: JobRunner = {
    start: () => startJobRunner(lifecycle),
    async stopConsuming(): Promise<void> {
      await state.worker?.pause(true);
    },
    stop: () => stopJobRunner(lifecycle),
    dispatch: (jobName, payload, meta) => dispatchJob(scope, jobName, payload, meta),
    ...createJobEventTriggers({ scope, queues, tracer, allJobs }),
    attachDispatcher(ref: DispatchWriteRef): void {
      dispatchWriteRef = ref;
    },
    async isJobPending(jobName: string, jobId: string): Promise<boolean> {
      const jobState = await queues[laneForJob(requireJob(scope, jobName))].getJobState(jobId);
      return jobState !== "completed" && jobState !== "failed" && jobState !== "unknown";
    },
    countPendingJobs: () => countPendingJobs(queues),
  };

  selfRunner = runnerApi;
  return runnerApi;
}
