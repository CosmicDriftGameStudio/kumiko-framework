// One Redis per suite and one queue prefix per runner. After each test the stage opens every hold
// point and stops what the test started, newest first; the test-run sweep removes the queue keys.

import { afterAll, afterEach, beforeAll, expect } from "bun:test";
import { waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import {
  createTestRedis,
  type TestRedis,
  testRunQueueNamePrefix,
} from "@cosmicdrift/kumiko-testing/stack";
import { Queue, type QueueOptions } from "bullmq";
import { Redis } from "ioredis";
import { createRegistry, defineFeature, type JobDefinition } from "../../engine/index.ts";
import type { FeatureDefinition, JobRunIn } from "../../engine/types/index.ts";
import { createDistributedLock } from "../../pipeline/distributed-lock.ts";
import { RedisKeys } from "../../pipeline/redis-keys.ts";
import { parseRedisOpts } from "../job-redis-connection.ts";
import {
  createJobRunner,
  type JobLogEntry,
  type JobOutcomeMeta,
  type JobRunnerOptions,
} from "../job-runner.ts";
import { queueNameFor } from "../job-runner-schedulers.ts";

export const manual = { manual: true } as const;
export const everySecond = { cron: "* * * * * *" } as const;
export const cronTicks = { delays: [1000, 500, 500, 500, 1000, 1000, 2000, 3000] };

export const sequentialLockPrefix = (queueNamePrefix: string) =>
  `${RedisKeys.lock}seq:${queueNamePrefix}:worker:`;

/** A feature of manual no-op jobs; each entry overrides what its test is about. */
export function jobFeature(featureName: string, jobs: Record<string, Partial<JobDefinition>>) {
  return defineFeature(featureName, (r) => {
    for (const [name, definition] of Object.entries(jobs)) {
      r.job({ name, trigger: manual, handler: async () => {}, ...definition });
    }
  });
}

type SeenRun = { readonly tenantId: string; readonly payload: Record<string, unknown> };

export function createRunLog() {
  const runs: SeenRun[] = [];
  const handler: JobDefinition["handler"] = async (payload, ctx) => {
    runs.push({ tenantId: ctx.systemUser.tenantId, payload });
  };
  return { runs, handler, tenants: () => runs.map(({ tenantId }) => tenantId).sort() };
}

type RunRef = { readonly name: string; readonly jobId: string };

function recordRuns() {
  const events: string[] = [];
  const starts: Array<RunRef & { readonly attempt: number | undefined }> = [];
  const completions: Array<RunRef & { readonly logs: JobLogEntry[] }> = [];
  const failures: Array<RunRef & { error: string; outcome: JobOutcomeMeta | undefined }> = [];
  const hooks = {
    onJobStart: (name, jobId, { attempt }) => {
      events.push("start");
      starts.push({ name, jobId, attempt });
    },
    onJobDeferred: () => {
      events.push("deferred");
    },
    onJobComplete: (name, jobId, _duration, logs) => {
      events.push("complete");
      completions.push({ name, jobId, logs });
    },
    onJobFailed: (name, jobId, error, _logs, outcome) => {
      events.push("failed");
      failures.push({ name, jobId, error, outcome });
    },
  } satisfies Partial<JobRunnerOptions>;
  return {
    hooks,
    events,
    starts,
    completions,
    failures,
    errors: () => failures.map(({ error }) => error),
    attemptsOf: (id: string) => starts.filter((run) => run.jobId === id).map((run) => run.attempt),
  };
}

export type RunnerUnderTest = ReturnType<ReturnType<typeof jobRunnerStage>["makeRunner"]>;

// A picked-up "sequential" job that finds the lock taken goes back to delayed in place.
export const waitForLockLosers = (run: RunnerUnderTest, jobIds: string[]) =>
  waitFor(
    async () => {
      const delayed = await run.queue.getDelayed();
      const lost = delayed.filter(({ attemptsStarted }) => attemptsStarted >= 2);
      expect(lost.map(({ id }) => id).sort()).toEqual([...jobIds].sort());
    },
    { delays: [200, 200, 200, 400, 800, 1600] },
  );

export function jobRunnerStage() {
  let testRedis: TestRedis | undefined;
  const releases: Array<() => void> = [];
  const cleanups: Array<() => Promise<void>> = [];
  const redisUrl = () => {
    if (testRedis === undefined) throw new Error("jobRunnerStage: read before the suite started");
    return testRedis.redisUrl;
  };
  const onTestEnd = (cleanup: () => Promise<void>) => {
    cleanups.push(cleanup);
  };

  beforeAll(async () => {
    testRedis = await createTestRedis();
  });
  afterEach(async () => {
    // First, because stop() waits for running handlers.
    for (const release of releases.splice(0)) release();
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  });
  afterAll(() => testRedis?.cleanup());

  const queuePrefix = () => testRunQueueNamePrefix("jobs");

  function openQueue(prefix: string, lane: JobRunIn = "worker", options?: Partial<QueueOptions>) {
    const connection = parseRedisOpts(redisUrl());
    const queue = new Queue(queueNameFor(prefix, lane), { connection, ...options });
    // A post-close 'error' is otherwise unhandled and bun:test attributes it to the next test.
    queue.on("error", () => {});
    onTestEnd(async () => {
      await queue.waitUntilReady();
      await queue.close();
    });
    return queue;
  }

  // No keyPrefix, unlike the suite's own client: it sees the keys the runner writes.
  function openRedis() {
    const redis = new Redis(redisUrl());
    redis.on("error", () => {});
    onTestEnd(async () => redis.disconnect());
    return redis;
  }

  function makeRunner(
    features: FeatureDefinition | FeatureDefinition[],
    options: Partial<JobRunnerOptions> = {},
  ) {
    const queueNamePrefix = options.queueNamePrefix ?? queuePrefix();
    const { hooks, ...record } = recordRuns();
    const runner = createJobRunner({
      registry: createRegistry([features].flat()),
      context: {},
      redisUrl: redisUrl(),
      consumerLane: "worker",
      ...hooks,
      ...options,
      queueNamePrefix,
    });
    let stopped: Promise<void> | undefined;
    const stop = () => {
      stopped ??= runner.stop();
      return stopped;
    };
    onTestEnd(stop);
    return {
      ...runner,
      ...record,
      stop,
      queueNamePrefix,
      queue: openQueue(queueNamePrefix),
      // "Nothing else ran" only holds once the queues are idle.
      drained: () => waitFor(async () => expect(await runner.countPendingJobs()).toBe(0)),
    };
  }

  return {
    redisUrl,
    onTestEnd,
    queuePrefix,
    openQueue,
    openRedis,
    makeRunner,
    async startRunner(...args: Parameters<typeof makeRunner>) {
      const runner = makeRunner(...args);
      await runner.start();
      return runner;
    },
    /** `wait` inside a handler keeps its job active until the release. */
    holdPoint() {
      const reached = Promise.withResolvers<void>();
      const released = Promise.withResolvers<void>();
      const release = () => released.resolve();
      releases.push(release);
      const wait = () => {
        reached.resolve();
        return released.promise;
      };
      return { wait, reached: reached.promise, release };
    },
    /** Holds the lock a "sequential" job needs and returns its release. */
    async holdSequentialLock(queueNamePrefix: string, jobName: string) {
      const lock = createDistributedLock(openRedis(), sequentialLockPrefix(queueNamePrefix));
      let token: string | null = null;
      await waitFor(async () => {
        token = await lock.acquire(jobName, { ttlSeconds: 30 });
        return token !== null;
      });
      return async () => expect(await lock.release(jobName, token ?? "")).toBe(true);
    },
  };
}
