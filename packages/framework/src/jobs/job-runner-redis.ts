import type { JobDefinition } from "@cosmicdrift/kumiko-types/config";
import type { JobsOptions, QueueOptions } from "bullmq";
import { Queue } from "bullmq";
import { Redis, type RedisOptions } from "ioredis";
import type { JobRunIn } from "../engine/types/index.ts";
import type { createFallbackLogger } from "../logging/index.ts";
import { createDistributedLock } from "../pipeline/distributed-lock.ts";
import { RedisKeys } from "../pipeline/redis-keys.ts";
import { isPositiveInt } from "../utils/is-positive-int.ts";
import {
  COMPLETED_JOB_RETENTION_AGE_SEC,
  FAILED_JOB_RETENTION_AGE_SEC,
  maxRetryWindowMs,
} from "./job-runner-helpers.ts";
import { DEFAULT_QUEUE_NAME_PREFIX, queueNameFor } from "./job-runner-schedulers.ts";
import type { JobRunnerState } from "./job-runner-scope.ts";
import type { JobRunnerOptions } from "./job-runner-types.ts";
import { resolveMaxPerTenant } from "./max-per-tenant.ts";

type RedisErrorListener = (label: string, err: { readonly message: string }) => void;

// Queue-wide and age-only: a count would sweep queue-wide and evict perTenant children and boot jobs.
export function resolveJobRetention(
  jobRetention: JobRunnerOptions["jobRetention"],
  allJobs: ReadonlyMap<string, JobDefinition>,
): Pick<JobsOptions, "removeOnComplete" | "removeOnFail"> {
  const positiveAgeSec = (label: "completedAgeSec" | "failedAgeSec", fallback: number) => {
    const resolved = jobRetention?.[label] ?? fallback;
    if (!isPositiveInt(resolved)) {
      throw new Error(
        `job-runner: jobRetention.${label} must be a positive integer, got ${resolved}`,
      );
    }
    return resolved;
  };
  const completedAgeSec = positiveAgeSec("completedAgeSec", COMPLETED_JOB_RETENTION_AGE_SEC);
  const failedAgeSec = positiveAgeSec("failedAgeSec", FAILED_JOB_RETENTION_AGE_SEC);

  // perTenant child dedup (perTenantChildJobId) only holds while the children are still in Redis
  // when a wrapper retry re-derives their ids.
  for (const [name, jobDef] of allJobs) {
    if (!jobDef.perTenant) continue;
    const windowMs = maxRetryWindowMs(jobDef);
    if (windowMs >= completedAgeSec * 1000) {
      throw new Error(
        `job-runner: perTenant job "${name}" has a retry window of ${windowMs}ms, which is >= ` +
          `the completed-job retention (${completedAgeSec}s). Child dedup relies on children ` +
          "staying in Redis for the whole retry window — lower retries/backoff or raise " +
          "jobRetention.completedAgeSec.",
      );
    }
  }
  return { removeOnComplete: { age: completedAgeSec }, removeOnFail: { age: failedAgeSec } };
}

// BullMQ OSS has no `group`, so same-name jobs are serialised with a per-name Redis lock; the
// extra client is only opened for "sequential" jobs or maxPerTenant "skip" caps.
function createJobLocks(
  options: JobRunnerOptions,
  redisOpts: RedisOptions,
  onError: RedisErrorListener,
) {
  const needsLocks = [...options.registry.getAllJobs().values()].some(
    (def) => def.concurrency === "sequential" || resolveMaxPerTenant(def)?.onLimit === "skip",
  );
  if (!needsLocks) return { lockRedis: null, sequentialLock: null, tenantCapLock: null };
  const lockRedis = new Redis(redisOpts);
  // Without a listener a post-close 'error' is unhandled and crashes the process.
  lockRedis.on("error", (err) => onError("lock", err));
  // Scoped by queueNamePrefix like the queues, so runners sharing a Redis don't contend. Sequential
  // locks are also per lane; cap locks are not, because api and worker runners dispatch the same job.
  const scoped = `${options.queueNamePrefix ?? DEFAULT_QUEUE_NAME_PREFIX}:`;
  return {
    lockRedis,
    sequentialLock: createDistributedLock(
      lockRedis,
      `${RedisKeys.lock}seq:${scoped}${options.consumerLane ?? "enqueue"}:`,
    ),
    tenantCapLock: createDistributedLock(lockRedis, `${RedisKeys.lock}cap:${scoped}`),
  };
}

// Every runner holds both lane queues, so dispatch()/handleEvent() reach the target job's lane.
function createJobQueues(
  queueNamePrefix: string,
  queueOptions: QueueOptions,
  onError: RedisErrorListener,
): Readonly<Record<JobRunIn, Queue>> {
  const createQueue = (lane: JobRunIn): Queue => {
    const queue = new Queue(queueNameFor(queueNamePrefix, lane), queueOptions);
    // Same unhandled-'error' hazard as the lock client, via BullMQ's internal ioredis client.
    queue.on("error", (err) => onError("queue", err));
    return queue;
  };
  return { api: createQueue("api"), worker: createQueue("worker") };
}

export function createRunnerConnections(
  options: JobRunnerOptions,
  input: {
    readonly lockRedisOptions: RedisOptions;
    readonly queueOptions: QueueOptions;
    readonly errorLogger: ReturnType<typeof createFallbackLogger>;
  },
) {
  // Filled by start() and emptied by stop().
  const state: JobRunnerState = {
    stopping: false,
    worker: null,
    queueDepthTimer: null,
    schedulerSeenTimer: null,
    lockRedis: null,
  };
  // stop() closes the clients itself, which fires their 'error' listeners with an expected
  // "Connection is closed"; debug keeps those out of error-rate alerts without losing them.
  const onRedisError: RedisErrorListener = (label, err) => {
    const log = state.stopping ? input.errorLogger.debug : input.errorLogger.error;
    log(`${label} redis connection error`, { error: err.message });
  };
  const { lockRedis, ...locks } = createJobLocks(options, input.lockRedisOptions, onRedisError);
  state.lockRedis = lockRedis;
  const queueNamePrefix = options.queueNamePrefix ?? DEFAULT_QUEUE_NAME_PREFIX;
  const queues = createJobQueues(queueNamePrefix, input.queueOptions, onRedisError);
  return { state, locks, queues, onRedisError };
}
