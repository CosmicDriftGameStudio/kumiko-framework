import type { JobDefinition } from "@cosmicdrift/kumiko-types/config";
import { errorMessageOf } from "@cosmicdrift/kumiko-types/type-guards";
import type { JobRunIn } from "../engine/types/index.ts";
import {
  BOOT_REDIS_TIMEOUT_MS,
  STOP_QUEUE_READY_TIMEOUT_MS,
  timeoutReject,
} from "./job-redis-connection.ts";
import { buildRetryBullOpts } from "./job-retry-policy.ts";
import { handleJob } from "./job-runner-execution.ts";
import { PER_TENANT_PREFIX } from "./job-runner-gates.ts";
import { bootJobIdForJobName } from "./job-runner-schedulers.ts";
import { type JobRunnerLifecycle, type JobRunnerScope, laneForJob } from "./job-runner-scope.ts";

// A gate without an explicit `timeout` may legitimately run long (migration-style
// checks), so it is never rejected; a hang just must not stay silent.
const BOOT_GATE_SLOW_WARN_MS = 60_000;

export async function awaitWithin(
  work: Promise<unknown>,
  timeoutMs: number,
  message: string,
): Promise<void> {
  const timeout = timeoutReject(timeoutMs, message);
  try {
    await Promise.race([work, timeout.promise]);
  } finally {
    timeout.cancel();
  }
}

export function bootRedisTimeoutMsOf(lifecycle: JobRunnerLifecycle): number {
  return lifecycle.scope.options.bootRedisTimeoutMs ?? BOOT_REDIS_TIMEOUT_MS;
}

// Boot gates run inline and are awaited, so a throwing gate rejects start() and aborts the boot
// before the process reports ready. Enqueuing them would only fail a queue job.
export async function runBootGates(lifecycle: JobRunnerLifecycle, lane: JobRunIn): Promise<void> {
  for (const [name, jobDef] of lifecycle.scope.allJobs) {
    if (laneForJob(jobDef) !== lane || !jobDef.bootGate) continue;
    await runBootGate(lifecycle, name, jobDef);
  }
}

async function runBootGate(
  lifecycle: JobRunnerLifecycle,
  name: string,
  jobDef: JobDefinition,
): Promise<void> {
  const { scope, abandonedBootGates } = lifecycle;
  const gateTimeout =
    jobDef.timeout !== undefined
      ? timeoutReject(
          jobDef.timeout,
          `job-runner: boot gate "${name}" did not finish within ${jobDef.timeout}ms`,
        )
      : undefined;
  const slowWarnTimer =
    gateTimeout === undefined
      ? setTimeout(() => {
          scope.errorLogger.warn("boot gate still running, no timeout configured", {
            gate: name,
            afterMs: BOOT_GATE_SLOW_WARN_MS,
          });
        }, BOOT_GATE_SLOW_WARN_MS)
      : undefined;
  const gateRun = handleJob(scope, {
    id: bootJobIdForJobName(name),
    name,
    data: {},
    attemptsMade: 0,
    retryable: false,
  });
  const gateSettled = gateRun.then(
    () => undefined,
    () => undefined,
  );
  abandonedBootGates.add(gateSettled);
  void gateSettled.then(() => abandonedBootGates.delete(gateSettled));
  try {
    await Promise.race([gateRun, ...(gateTimeout ? [gateTimeout.promise] : [])]);
  } catch (err) {
    // Open worker connections would turn the aborted boot into a hanging process.
    await lifecycle.state.worker?.close();
    lifecycle.state.worker = null;
    // A failed start() may never be followed by stop(); the abandoned gate must not keep writing
    // to DB/Redis while the process shuts down.
    const maxWaitMs = Math.min(bootRedisTimeoutMsOf(lifecycle), STOP_QUEUE_READY_TIMEOUT_MS);
    await settleAbandonedBootGates(lifecycle, maxWaitMs);
    throw err;
  } finally {
    gateTimeout?.cancel();
    if (slowWarnTimer !== undefined) clearTimeout(slowWarnTimer);
  }
}

// Bounded: a gate that never returns must not block shutdown as well.
export async function settleAbandonedBootGates(
  lifecycle: JobRunnerLifecycle,
  maxWaitMs: number,
): Promise<void> {
  const { scope, abandonedBootGates } = lifecycle;
  // skip: no timed-out gate left behind
  if (abandonedBootGates.size === 0) return;
  try {
    await awaitWithin(
      Promise.all(abandonedBootGates),
      maxWaitMs,
      "job-runner: abandoned boot gate still running at stop()",
    );
  } catch (err) {
    scope.errorLogger.warn("abandoned boot gate did not finish before stop()", {
      error: errorMessageOf(err),
    });
  }
}

// A hash of its own marks enqueued boot jobs: the job hash is age-bound by retention, so it would
// re-run a "once per dataset" boot job. Order matters: HEXISTS, add(), HSET — a crash between
// add() and HSET dedupes on the job id next boot, HSET-first could lose the job forever.
export async function enqueueBootJobs(scope: JobRunnerScope, lane: JobRunIn): Promise<void> {
  const queue = scope.queues[lane];
  const bootEnqueuedKey = queue.toKey("kumiko-boot-enqueued");
  for (const [name, jobDef] of scope.allJobs) {
    if (laneForJob(jobDef) !== lane || !jobDef.runOnBoot) continue;
    const bootJobId = bootJobIdForJobName(name);
    const client = await queue.client;
    if (await client.hexists(bootEnqueuedKey, bootJobId)) continue;
    await queue.add(
      jobDef.perTenant ? `${PER_TENANT_PREFIX}${name}` : name,
      {},
      { jobId: bootJobId, ...buildRetryBullOpts(jobDef) },
    );
    await client.hset(bootEnqueuedKey, { [bootJobId]: 1 });
  }
}
