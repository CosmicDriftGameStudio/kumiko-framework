import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { sleep } from "@cosmicdrift/kumiko-testing/helpers";
import {
  createTestRedis,
  type TestRedis,
  testRunQueueNamePrefix,
} from "@cosmicdrift/kumiko-testing/stack";
import { Queue } from "bullmq";
import { createRegistry, defineFeature } from "../../engine/index.ts";
import type { AppContext, Registry } from "../../engine/types/index.ts";
import { createPrometheusMeter } from "../../observability/index.ts";
import { registerStandardMetrics } from "../../observability/standard-metrics.ts";
import { createJobRunner } from "../job-runner.ts";
import { startQueueDepthPolling } from "../job-runner-helpers.ts";
import { purgeRawRedisKeys } from "./purge-raw-redis-keys.ts";

let testRedis: TestRedis;
let redisUrl: string;

const testFeature = defineFeature("test-queue-depth", (r) => {
  r.job({ name: "noop", trigger: { manual: true }, handler: async () => {} });
});

beforeAll(async () => {
  testRedis = await createTestRedis();
  redisUrl = `redis://${testRedis.redis.options.host}:${testRedis.redis.options.port}/${testRedis.redis.options.db}`;
});

afterAll(async () => {
  await testRedis.cleanup();
});

describe("job-runner — kumiko_job_queue_depth", () => {
  test("start() polls BullMQ counts into the gauge, stop() tears the poller down", async () => {
    const registry: Registry = createRegistry([testFeature]);
    const meter = createPrometheusMeter();
    registerStandardMetrics(meter);
    const context: AppContext = { meter };
    const queueNamePrefix = testRunQueueNamePrefix("kumiko-test-qd");

    const runner = createJobRunner({
      registry,
      context,
      redisUrl,
      consumerLane: "worker",
      queueNamePrefix,
    });

    try {
      await runner.start();

      const snapshot = meter.snapshot().get("kumiko_job_queue_depth");
      expect(snapshot).toBeDefined();
      const waitingSlot = snapshot?.slots.find(
        (s) => s.labels?.["lane"] === "worker" && s.labels?.["state"] === "waiting",
      );
      expect(waitingSlot).toBeDefined();
      expect((waitingSlot as { value: number }).value).toBe(0);
      // BullMQ's fresh Worker connection is still settling right after
      // start() returns (no boot/cron job here to have already warmed it
      // up, unlike every other scenario in this suite) — stop() immediately
      // after start() races the Worker's own connection teardown and throws
      // an unrelated "Connection is closed" from ioredis. Production runners
      // live far longer than this; the race is a test-only artifact of
      // start()+stop() with zero work in between.
      await sleep(50);
    } finally {
      await runner.stop();
      await purgeRawRedisKeys(testRedis.redisUrl, `bull:${queueNamePrefix}-worker:*`);
    }
  });

  test("a waiting job with a priority shows up as backlog under state prioritized", async () => {
    const meter = createPrometheusMeter();
    registerStandardMetrics(meter);
    const queueName = `${testRunQueueNamePrefix("kumiko-test-qd")}-worker`;
    const { host, port, db } = testRedis.redis.options;
    const queue = new Queue(queueName, { connection: { host, port, db } });

    try {
      await queue.add("noop", {}, { priority: 5 });
      clearInterval(await startQueueDepthPolling(queue, "worker", meter));

      const slot = meter
        .snapshot()
        .get("kumiko_job_queue_depth")
        ?.slots.find((s) => s.labels?.["state"] === "prioritized");
      expect((slot as { value: number } | undefined)?.value).toBe(1);
    } finally {
      await queue.close();
      await purgeRawRedisKeys(testRedis.redisUrl, `bull:${queueName}:*`);
    }
  });

  test("enqueuer-only runner (no consumerLane) never polls — no gauge slots", async () => {
    const registry: Registry = createRegistry([testFeature]);
    const meter = createPrometheusMeter();
    registerStandardMetrics(meter);
    const context: AppContext = { meter };
    const queueNamePrefix = testRunQueueNamePrefix("kumiko-test-qd");

    const runner = createJobRunner({ registry, context, redisUrl, queueNamePrefix });
    try {
      await runner.start();
      const snapshot = meter.snapshot().get("kumiko_job_queue_depth");
      expect(snapshot?.slots.length ?? 0).toBe(0);
    } finally {
      await runner.stop();
    }
  });
});
