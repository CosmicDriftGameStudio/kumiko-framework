// discardQueuedJobs empties a runner's lane queues of parked jobs and keeps its cron schedules.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  createTestRedis,
  type TestRedis,
  testRunQueueNamePrefix,
} from "@cosmicdrift/kumiko-testing/stack";
import { Queue } from "bullmq";
import { discardQueuedJobs } from "../discard-queued-jobs.ts";
import { parseRedisOpts } from "../job-runner-helpers.ts";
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
    } finally {
      await queue.close();
      await obliterateJobQueues({ redisUrl: testRedis.redisUrl, queueNamePrefix });
    }
  });
});
