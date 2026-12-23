// discardQueuedJobs empties a runner's lane queues of parked jobs and keeps its cron schedules.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import {
  createTestRedis,
  type TestRedis,
  testRunQueueNamePrefix,
} from "@cosmicdrift/kumiko-testing/stack";
import { Queue, Worker } from "bullmq";
import { discardQueuedJobs } from "../discard-queued-jobs.ts";
import { parseRedisOpts } from "../job-redis-connection.ts";
import { obliterateJobQueues } from "../obliterate-job-queues.ts";

let testRedis: TestRedis;

beforeAll(async () => {
  testRedis = await createTestRedis();
});

afterAll(async () => {
  await testRedis.cleanup();
});

describe("discardQueuedJobs", () => {
  test("drops delayed and waiting jobs without a worker and keeps the cron scheduler", async () => {
    const queueNamePrefix = testRunQueueNamePrefix("discard-queued");
    const queue = new Queue(`${queueNamePrefix}-worker`, {
      connection: parseRedisOpts(testRedis.redisUrl),
    });
    queue.on("error", () => {});
    try {
      await queue.add("parked", {}, { delay: 60_000 });
      await queue.add("waiting", {});
      await queue.upsertJobScheduler("scheduler-keep", { pattern: "0 * * * *" }, { name: "cron" });
      expect(await queue.getDelayedCount()).toBeGreaterThan(0);

      await discardQueuedJobs({ redisUrl: testRedis.redisUrl, queueNamePrefix });

      const parked = (await queue.getDelayed()).filter((job) => job.name === "parked");
      expect(parked).toHaveLength(0);
      expect(await queue.getWaitingCount()).toBe(0);
      const schedulers = await queue.getJobSchedulers();
      expect(schedulers.map((scheduler) => scheduler.key)).toEqual(["scheduler-keep"]);
      const nextRuns = await queue.getDelayed();
      expect(nextRuns.map((job) => job.repeatJobKey)).toEqual(["scheduler-keep"]);
    } finally {
      await queue.close();
      await obliterateJobQueues({ redisUrl: testRedis.redisUrl, queueNamePrefix });
    }
  });

  test("drops a job that a still running job of the other lane parks after the first pass", async () => {
    const queueNamePrefix = testRunQueueNamePrefix("discard-active");
    const connection = parseRedisOpts(testRedis.redisUrl);
    const apiQueue = new Queue(`${queueNamePrefix}-api`, { connection });
    const workerQueue = new Queue(`${queueNamePrefix}-worker`, { connection });
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const worker = new Worker(
      `${queueNamePrefix}-api`,
      async () => {
        started.resolve();
        await release.promise;
        await workerQueue.add("parked-late", {}, { delay: 60_000 });
      },
      { connection },
    );
    apiQueue.on("error", () => {});
    workerQueue.on("error", () => {});
    worker.on("error", () => {});
    try {
      await workerQueue.add("parked-early", {}, { delay: 60_000 });
      await apiQueue.add("running", {});
      await started.promise;

      const discarded = discardQueuedJobs({ redisUrl: testRedis.redisUrl, queueNamePrefix });
      // The early job is gone once the first pass went through the worker lane.
      await waitFor(async () => expect(await workerQueue.getDelayedCount()).toBe(0));
      release.resolve();
      await discarded;

      expect(await workerQueue.getDelayedCount()).toBe(0);
    } finally {
      release.resolve();
      await worker.close();
      await Promise.all([apiQueue.close(), workerQueue.close()]);
      await obliterateJobQueues({ redisUrl: testRedis.redisUrl, queueNamePrefix });
    }
  });

  test("waits for a job that a worker lane job hands to the api lane after the first pass", async () => {
    const queueNamePrefix = testRunQueueNamePrefix("discard-handoff");
    const connection = parseRedisOpts(testRedis.redisUrl);
    const apiQueue = new Queue(`${queueNamePrefix}-api`, { connection });
    const workerQueue = new Queue(`${queueNamePrefix}-worker`, { connection });
    const workerStarted = Promise.withResolvers<void>();
    const releaseWorker = Promise.withResolvers<void>();
    const apiStarted = Promise.withResolvers<void>();
    const releaseApi = Promise.withResolvers<void>();
    const apiParked = Promise.withResolvers<void>();
    // A drain may remove the job before the api worker picks it up; add it again until one is taken.
    const handOffToApiLane = async (): Promise<void> => {
      for (;;) {
        const job = await apiQueue.add("handoff", {});
        await waitFor(async () => expect(await job.getState()).not.toBe("waiting"));
        if ((await job.getState()) !== "unknown") return;
      }
    };
    const worker = new Worker(
      `${queueNamePrefix}-worker`,
      async () => {
        workerStarted.resolve();
        await releaseWorker.promise;
        await handOffToApiLane();
        await apiStarted.promise;
      },
      { connection },
    );
    const apiWorker = new Worker(
      `${queueNamePrefix}-api`,
      async () => {
        apiStarted.resolve();
        await releaseApi.promise;
        await workerQueue.add("parked-late", {}, { delay: 60_000 });
        apiParked.resolve();
      },
      { connection },
    );
    apiQueue.on("error", () => {});
    workerQueue.on("error", () => {});
    worker.on("error", () => {});
    apiWorker.on("error", () => {});
    try {
      await workerQueue.add("parked-early", {}, { delay: 60_000 });
      await workerQueue.add("running", {});
      await workerStarted.promise;

      const discarded = discardQueuedJobs({ redisUrl: testRedis.redisUrl, queueNamePrefix });
      await waitFor(async () => expect(await workerQueue.getDelayedCount()).toBe(0));
      releaseWorker.resolve();
      await apiStarted.promise;
      await waitFor(async () => expect(await workerQueue.getActiveCount()).toBe(0));
      releaseApi.resolve();
      await discarded;
      await apiParked.promise;

      expect(await workerQueue.getDelayedCount()).toBe(0);
      expect(await apiQueue.getDelayedCount()).toBe(0);
    } finally {
      releaseWorker.resolve();
      releaseApi.resolve();
      apiStarted.resolve();
      await Promise.all([worker.close(), apiWorker.close()]);
      await Promise.all([apiQueue.close(), workerQueue.close()]);
      await obliterateJobQueues({ redisUrl: testRedis.redisUrl, queueNamePrefix });
    }
  });
});
