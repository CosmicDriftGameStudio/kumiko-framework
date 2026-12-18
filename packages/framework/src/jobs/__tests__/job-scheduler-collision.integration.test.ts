// Real BullMQ: a slot job without a stored scheduler collides (code -10) and must not
// be reported as an existing scheduler.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  createTestRedis,
  type TestRedis,
  testRunQueueNamePrefix,
} from "@cosmicdrift/kumiko-testing/stack";
import { Queue } from "bullmq";
import { upsertJobSchedulerRetryOnCollision } from "../job-runner-helpers.ts";

let testRedis: TestRedis;

beforeAll(async () => {
  testRedis = await createTestRedis();
});

afterAll(async () => {
  await testRedis.cleanup();
});

const REPEAT = { pattern: "0 0 1 1 *", tz: "UTC" };
const TEMPLATE = { name: "far-job", data: {} };

function freshQueue(): Queue {
  const queue = new Queue(testRunQueueNamePrefix("kumiko-test-collision"), {
    connection: { host: testRedis.redis.options.host, port: testRedis.redis.options.port },
  });
  queue.on("error", () => {});
  return queue;
}

describe("upsertJobSchedulerRetryOnCollision against real BullMQ", () => {
  test("a slot job without a stored scheduler still rejects after the retry", async () => {
    const queue = freshQueue();
    try {
      const seeded = await queue.upsertJobScheduler("far-orphan-slot", REPEAT, TEMPLATE);
      const slotJobId = seeded.id;
      expect(slotJobId).toStartWith("repeat:far-orphan-slot:");
      await queue.removeJobScheduler("far-orphan-slot");
      await queue.add("far-job", {}, { jobId: slotJobId, delay: 60_000 });
      expect(await queue.getJobScheduler("far-orphan-slot")).toBeUndefined();

      await expect(
        upsertJobSchedulerRetryOnCollision(queue, "far-orphan-slot", REPEAT, TEMPLATE),
      ).rejects.toMatchObject({ code: -10 });
      expect(await queue.getJobScheduler("far-orphan-slot")).toBeUndefined();
    } finally {
      await queue.close();
    }
  });
});
