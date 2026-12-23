import { errorMessageOf } from "@cosmicdrift/kumiko-types/type-guards";
import { Worker } from "bullmq";
import { assertNoActiveRowLevelSecurityScope } from "../db/row-level-security-scope.ts";
import type { JobRunIn } from "../engine/types/index.ts";
import { flushEscapeHatchAudits } from "../observability/escape-hatch-report.ts";
import { startQueueDepthPolling } from "./job-queue-depth.ts";
import { STOP_QUEUE_READY_TIMEOUT_MS } from "./job-redis-connection.ts";
import {
  awaitWithin,
  bootRedisTimeoutMsOf,
  enqueueBootJobs,
  runBootGates,
  settleAbandonedBootGates,
} from "./job-runner-boot.ts";
import {
  cronSchedulerIdsForLane,
  startSchedulerSeenRefresh,
  upsertCronSchedulers,
} from "./job-runner-cron.ts";
import { handleJob } from "./job-runner-execution.ts";
import { markSchedulersSeen, removeOrphanJobSchedulers } from "./job-runner-schedulers.ts";
import type { JobRunnerLifecycle } from "./job-runner-scope.ts";

export async function startJobRunner(lifecycle: JobRunnerLifecycle): Promise<void> {
  assertNoActiveRowLevelSecurityScope("JobRunner worker");
  const { consumerLane } = lifecycle.scope;
  // skip: enqueuer-only runner (runLocalJobs=false) — no worker, cron or boot jobs; it only
  // holds the queue-clients for dispatch()/handleEvent().
  if (!consumerLane) return;
  await startWorker(lifecycle, consumerLane);
  await scheduleLaneJobs(lifecycle, consumerLane);
}

async function startWorker(lifecycle: JobRunnerLifecycle, lane: JobRunIn): Promise<void> {
  const { scope, state } = lifecycle;
  state.worker = new Worker(scope.queues[lane].name, (job, token) => handleJob(scope, job, token), {
    ...lifecycle.redis,
    concurrency: 5,
    // Not consuming until the boot gates passed: a job already queued from a previous run
    // must not execute against an unmet boot precondition.
    autorun: false,
  });
  state.worker.on("error", (err) => lifecycle.onRedisError("worker", err));
  // A stop() right after start() must not race the still-connecting worker: close() would reject
  // in-flight commands with no listenable 'error' event. The timeout keeps an unreachable Redis
  // from hanging start() forever.
  const bootRedisTimeoutMs = bootRedisTimeoutMsOf(lifecycle);
  await awaitWithin(
    state.worker.waitUntilReady(),
    bootRedisTimeoutMs,
    `job-runner: Redis not reachable within ${bootRedisTimeoutMs}ms (lane=${lane})`,
  );
  // Ahead of cron/runOnBoot wiring: a failed gate must not leave recurring schedulers behind.
  await runBootGates(lifecycle, lane);
  // Floating on purpose: run() resolves only when the worker closes.
  void state.worker.run().catch((err: unknown) => {
    const log = state.stopping ? scope.errorLogger.debug : scope.errorLogger.error;
    log("worker run loop failed", { error: errorMessageOf(err) });
  });
}

// Only this lane's jobs: the runner on the other lane wires its own, both would double-fire.
async function scheduleLaneJobs(lifecycle: JobRunnerLifecycle, lane: JobRunIn): Promise<void> {
  const { scope, state } = lifecycle;
  const { context, errorLogger } = scope;
  const queue = scope.queues[lane];
  // A tick still running when stop() closes the queues fails on purpose; that is no warning.
  const schedulerLog = {
    info: (msg: string, data?: Record<string, unknown>) =>
      context.log ? context.log.info(msg, data) : errorLogger.debug(msg, data),
    warn: (msg: string, data?: Record<string, unknown>) =>
      (state.stopping ? errorLogger.debug : errorLogger.warn)(msg, data),
  };
  const cron = { scope, log: schedulerLog };
  const expectedSchedulerIds = cronSchedulerIdsForLane(scope, lane);
  // Before the upserts: a seen entry without a scheduler is harmless, a scheduler a concurrent
  // older runner finds without one gets deleted. Best-effort: the refresh tick re-creates.
  await markSchedulersSeen(queue, expectedSchedulerIds).catch((err: unknown) => {
    errorLogger.warn("scheduler seen stamp failed", { error: errorMessageOf(err) });
  });
  await upsertCronSchedulers(cron, lane);
  await removeOrphanJobSchedulers(
    queue,
    expectedSchedulerIds,
    cronSchedulerIdsForLane(scope, lane, true),
    lane,
    schedulerLog,
  );
  await enqueueBootJobs(scope, lane);
  if (context.meter) {
    state.queueDepthTimer = await startQueueDepthPolling(queue, lane, context.meter);
  }
  // Last on purpose: a start() that fails earlier must not leave a timer stamping for a runner that is not running.
  state.schedulerSeenTimer = startSchedulerSeenRefresh(cron, lane, expectedSchedulerIds);
}

export async function stopJobRunner(lifecycle: JobRunnerLifecycle): Promise<void> {
  const { scope, state } = lifecycle;
  const { queues, errorLogger } = scope;
  state.stopping = true;
  clearInterval(state.queueDepthTimer ?? undefined);
  clearInterval(state.schedulerSeenTimer ?? undefined);
  state.queueDepthTimer = null;
  state.schedulerSeenTimer = null;
  if (state.worker) {
    await state.worker.close();
    state.worker = null;
  }
  // BullMQ close() while a Queue's connection is still 'initializing' rejects the in-flight INFO
  // on an emitter without listeners -> unhandled rejection, so wait for readiness first.
  const timeoutMs = Math.min(bootRedisTimeoutMsOf(lifecycle), STOP_QUEUE_READY_TIMEOUT_MS);
  await settleAbandonedBootGates(lifecycle, timeoutMs);
  try {
    await awaitWithin(
      Promise.all([queues.api.waitUntilReady(), queues.worker.waitUntilReady()]),
      timeoutMs,
      `job-runner: Queue not ready within ${timeoutMs}ms during stop()`,
    );
  } catch (err) {
    // close() below still has to run; stopping is already true, so debug matches the other shutdown logs
    errorLogger.debug("queue readiness wait failed during stop()", { error: errorMessageOf(err) });
  }
  await Promise.all([queues.api.close(), queues.worker.close()]);
  await flushEscapeHatchAudits();
  if (state.lockRedis) {
    // quit() drains in-flight commands; disconnect() would cancel them and risk a half-released lock.
    await state.lockRedis.quit();
    state.lockRedis = null;
  }
}
