// Real BullMQ: a slot job without a stored scheduler collides (code -10) and must not
// be reported as an existing scheduler.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  createTestRedis,
  type TestRedis,
  testRunQueueNamePrefix,
} from "@cosmicdrift/kumiko-testing/stack";
import { Queue, type QueueOptions } from "bullmq";
import { upsertJobSchedulerRetryOnCollision } from "../job-runner-schedulers.ts";

let testRedis: TestRedis;

beforeAll(async () => {
  testRedis = await createTestRedis();
});

afterAll(async () => {
  await testRedis.cleanup();
});

const REPEAT = { pattern: "0 0 1 1 *", tz: "UTC" };
const TEMPLATE = { name: "far-job", data: {} };

function freshQueue(settings?: QueueOptions["settings"]): Queue {
  const queue = new Queue(testRunQueueNamePrefix("kumiko-test-collision"), {
    connection: { host: testRedis.redis.options.host, port: testRedis.redis.options.port },
    ...(settings !== undefined && { settings }),
  });
  queue.on("error", () => {});
  return queue;
}

describe("upsertJobSchedulerRetryOnCollision against real BullMQ", () => {
  test("stores the scheduler when the retry resolves a free slot", async () => {
    // Fixed slots instead of the wall clock: the first upsert hits the taken one, the second a free one.
    const takenSlot = Date.now() + 3_600_000;
    const slots = [takenSlot, takenSlot + 3_600_000];
    let nextSlot = 0;
    const queue = freshQueue({ repeatStrategy: () => slots[nextSlot++] });
    const waits: number[] = [];
    try {
      await queue.add("far-job", {}, { jobId: `repeat:retry-slot:${takenSlot}`, delay: 60_000 });

      await upsertJobSchedulerRetryOnCollision(
        queue,
        "retry-slot",
        REPEAT,
        TEMPLATE,
        async (ms) => {
          waits.push(ms);
        },
      );

      expect(waits).toEqual([1000]);
      expect(await queue.getJobScheduler("retry-slot")).toMatchObject({
        key: "retry-slot",
        ...REPEAT,
      });
    } finally {
      await queue.close();
    }
  });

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
