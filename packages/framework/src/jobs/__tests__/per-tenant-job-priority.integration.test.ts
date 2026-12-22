import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import {
  createTestRedis,
  type TestRedis,
  testRunQueueNamePrefix,
} from "@cosmicdrift/kumiko-testing/stack";
import { Queue } from "bullmq";
import { createRegistry, defineFeature } from "../../engine/index.ts";
import type { TenantId } from "../../engine/types/index.ts";
import { createJobRunner } from "../job-runner.ts";
import { purgeRawRedisKeys } from "./purge-raw-redis-keys.ts";

let testRedis: TestRedis;

beforeAll(async () => {
  testRedis = await createTestRedis();
});

afterAll(async () => {
  await testRedis.cleanup();
});

describe("job definition priority", () => {
  test("a perTenant child carries the priority of its definition", async () => {
    const tenants = ["priority-a", "priority-b"] as TenantId[];
    const feature = defineFeature("prio", (r) => {
      r.job({
        name: "bulk",
        trigger: { manual: true },
        perTenant: true,
        priority: 7,
        handler: async () => {},
      });
    });
    const queueNamePrefix = testRunQueueNamePrefix("kumiko-test-priority");
    const { host, port, db } = testRedis.redis.options;
    const runner = createJobRunner({
      registry: createRegistry([feature]),
      context: {},
      redisUrl: `redis://${host}:${port}/${db}`,
      consumerLane: "worker",
      queueNamePrefix,
      getActiveTenantIds: async () => tenants,
    });
    const queue = new Queue(`${queueNamePrefix}-worker`, { connection: { host, port, db } });
    queue.on("error", () => {});

    try {
      await runner.start();
      await runner.dispatch("prio:job:bulk");
      await waitFor(async () => {
        const children = (await queue.getJobs(["completed"])).filter(
          (job) => job.name === "prio:job:bulk",
        );
        expect(children.map((job) => job.opts.priority)).toEqual([7, 7]);
      });
    } finally {
      await queue.close();
      await runner.stop();
      await purgeRawRedisKeys(testRedis.redisUrl, `bull:${queueNamePrefix}-worker:*`);
    }
  });
});
