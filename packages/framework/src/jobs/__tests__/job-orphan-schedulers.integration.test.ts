// A cron job removed from the app must not keep firing from a leftover BullMQ
// job scheduler in Redis; schedulers of registered jobs and of the other lane
// stay untouched.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import {
  createTestRedis,
  type TestRedis,
  testRunQueueNamePrefix,
} from "@cosmicdrift/kumiko-testing/stack";
import { Queue } from "bullmq";
import { createRegistry, defineFeature } from "../../engine/index.ts";
import type { AppContext } from "../../engine/types/index.ts";
import {
  createJobRunner,
  ORPHAN_SCHEDULER_GRACE_MS,
  schedulerIdForJobName,
} from "../job-runner.ts";
import {
  claimSchedulerRecreate,
  removeRecreatedSchedulersBesideOtherFlag,
  schedulerRecreateLockKey,
} from "../job-runner-schedulers.ts";
import { purgeRawRedisKeys } from "./purge-raw-redis-keys.ts";

let testRedis: TestRedis;
let redisUrl: string;

beforeAll(async () => {
  testRedis = await createTestRedis();
  redisUrl = `redis://${testRedis.redis.options.host}:${testRedis.redis.options.port}/${testRedis.redis.options.db}`;
});

afterAll(async () => {
  await testRedis.cleanup();
});

function uniquePrefix(): string {
  return testRunQueueNamePrefix("kumiko-test-orphan");
}

function rawQueue(queueNamePrefix: string, lane: "worker" | "api"): Queue {
  const queue = new Queue(`${queueNamePrefix}-${lane}`, {
    connection: { host: testRedis.redis.options.host, port: testRedis.redis.options.port },
  });
  queue.on("error", () => {});
  return queue;
}

async function schedulerKeys(queue: Queue): Promise<string[]> {
  return (await queue.getJobSchedulers()).map((scheduler) => scheduler.key).sort();
}

const ORPHAN_NAME = "orphan:job:removed-from-app";
const template = { name: "ghost", data: {} };

type OrphanSetup = {
  prefix: string;
  keptId: string;
  workerQueue: Queue;
  apiQueue: Queue;
  seenKey: string;
  markSeen(schedulerId: string, ageMs: number): Promise<void>;
};

async function withOrphanRunner(
  seed: (setup: OrphanSetup) => Promise<void>,
  verify: (setup: OrphanSetup) => Promise<void>,
): Promise<void> {
  const prefix = uniquePrefix();
  const feature = defineFeature("orphan", (r) => {
    r.job({ name: "kept", trigger: { cron: "0 0 1 1 *" }, handler: async () => {} });
  });
  const workerQueue = rawQueue(prefix, "worker");
  const apiQueue = rawQueue(prefix, "api");
  const seenKey = workerQueue.toKey("kumiko-scheduler-seen");
  const setup: OrphanSetup = {
    prefix,
    keptId: schedulerIdForJobName("orphan:job:kept"),
    workerQueue,
    apiQueue,
    seenKey,
    async markSeen(schedulerId, ageMs) {
      const client = await workerQueue.client;
      await client.hset(seenKey, { [schedulerId]: String(Date.now() - ageMs) });
    },
  };
  const runner = createJobRunner({
    registry: createRegistry([feature]),
    context: {} as AppContext,
    redisUrl,
    consumerLane: "worker",
    queueNamePrefix: prefix,
  });
  try {
    await seed(setup);
    await runner.start();
    await verify(setup);
  } finally {
    await runner.stop();
    await workerQueue.close();
    await apiQueue.close();
    await purgeRawRedisKeys(redisUrl, `bull:${prefix}-worker:*`);
    await purgeRawRedisKeys(redisUrl, `bull:${prefix}-api:*`);
  }
}

describe("orphan job schedulers", () => {
  test("an unseen orphan is removed, own and other-lane schedulers stay", async () => {
    const otherLaneId = schedulerIdForJobName("orphan:job:other-lane");
    await withOrphanRunner(
      async (s) => {
        await s.workerQueue.upsertJobScheduler(
          schedulerIdForJobName(ORPHAN_NAME),
          { pattern: "0 0 1 1 *" },
          template,
        );
        await s.apiQueue.upsertJobScheduler(otherLaneId, { pattern: "0 0 1 1 *" }, template);
      },
      async (s) => {
        expect(await schedulerKeys(s.workerQueue)).toEqual([s.keptId]);
        expect(await schedulerKeys(s.apiQueue)).toEqual([otherLaneId]);
      },
    );
  });

  test("an orphan another runner upserted within the grace period stays", async () => {
    const orphanId = schedulerIdForJobName(ORPHAN_NAME);
    await withOrphanRunner(
      async (s) => {
        await s.workerQueue.upsertJobScheduler(orphanId, { pattern: "0 0 1 1 *" }, template);
        await s.markSeen(orphanId, 1000);
      },
      async (s) => {
        expect(await schedulerKeys(s.workerQueue)).toEqual([s.keptId, orphanId].sort());
      },
    );
  });

  test("an orphan last seen before the grace period is removed with its seen entry", async () => {
    const orphanId = schedulerIdForJobName(ORPHAN_NAME);
    await withOrphanRunner(
      async (s) => {
        await s.workerQueue.upsertJobScheduler(orphanId, { pattern: "0 0 1 1 *" }, template);
        await s.markSeen(orphanId, ORPHAN_SCHEDULER_GRACE_MS + 60_000);
      },
      async (s) => {
        expect(await schedulerKeys(s.workerQueue)).toEqual([s.keptId]);
        const client = await s.workerQueue.client;
        expect(await client.hexists(s.seenKey, orphanId)).toBe(0);
        expect(await client.hexists(s.seenKey, s.keptId)).toBe(1);
      },
    );
  });

  test("a legacy scheduler id with colons is removed", async () => {
    const legacyId = "scheduler-orphan:job:legacy";
    await withOrphanRunner(
      async (s) => {
        await s.workerQueue.upsertJobScheduler(legacyId, { pattern: "0 0 1 1 *" }, template);
      },
      async (s) => {
        expect(await schedulerKeys(s.workerQueue)).toEqual([s.keptId]);
      },
    );
  });

  test("a failing orphan cleanup does not stop the start, the own scheduler is still registered", async () => {
    await withOrphanRunner(
      async (s) => {
        // WRONGTYPE on the seen hash: both the stamp and the orphan scan fail.
        const client = await s.workerQueue.client;
        await client.set(s.seenKey, "not-a-hash");
      },
      async (s) => {
        expect(await schedulerKeys(s.workerQueue)).toEqual([s.keptId]);
      },
    );
  });

  test("a running runner keeps its schedulers alive across a mixed-version restart longer than the grace period", async () => {
    const prefix = uniquePrefix();
    const withKept = defineFeature("orphan", (r) => {
      r.job({ name: "kept", trigger: { cron: "0 0 1 1 *" }, handler: async () => {} });
    });
    const withoutKept = defineFeature("orphan", (r) => {
      r.job({ name: "other", trigger: { manual: true }, handler: async () => {} });
    });
    const keptId = schedulerIdForJobName("orphan:job:kept");
    const newer = createJobRunner({
      registry: createRegistry([withKept]),
      context: {} as AppContext,
      redisUrl,
      consumerLane: "worker",
      queueNamePrefix: prefix,
      schedulerSeenRefreshMs: 50,
    });
    const older = createJobRunner({
      registry: createRegistry([withoutKept]),
      context: {} as AppContext,
      redisUrl,
      consumerLane: "worker",
      queueNamePrefix: prefix,
    });
    const workerQueue = rawQueue(prefix, "worker");
    const seenKey = workerQueue.toKey("kumiko-scheduler-seen");
    try {
      await newer.start();
      const client = await workerQueue.client;
      const staleStamp = Date.now() - ORPHAN_SCHEDULER_GRACE_MS - 60_000;
      await client.hset(seenKey, { [keptId]: String(staleStamp) });
      await waitFor(async () => Number(await client.hget(seenKey, keptId)) > staleStamp);

      await older.start();

      expect(await schedulerKeys(workerQueue)).toEqual([keptId]);
    } finally {
      await older.stop();
      await newer.stop();
      await workerQueue.close();
      await purgeRawRedisKeys(redisUrl, `bull:${prefix}-worker:*`);
      await purgeRawRedisKeys(redisUrl, `bull:${prefix}-api:*`);
    }
  });

  test("a failed initial stamp is repaired by the next refresh tick, which re-registers a scheduler removed meanwhile", async () => {
    const prefix = uniquePrefix();
    const feature = defineFeature("orphan", (r) => {
      r.job({ name: "kept", trigger: { cron: "0 0 1 1 *" }, handler: async () => {} });
    });
    const keptId = schedulerIdForJobName("orphan:job:kept");
    const runner = createJobRunner({
      registry: createRegistry([feature]),
      context: {} as AppContext,
      redisUrl,
      consumerLane: "worker",
      queueNamePrefix: prefix,
      schedulerSeenRefreshMs: 50,
    });
    const workerQueue = rawQueue(prefix, "worker");
    const seenKey = workerQueue.toKey("kumiko-scheduler-seen");
    try {
      const client = await workerQueue.client;
      // WRONGTYPE on the seen hash makes the initial stamp fail.
      await client.set(seenKey, "not-a-hash");
      await runner.start();

      await client.del(seenKey);
      await workerQueue.removeJobScheduler(keptId);

      await waitFor(async () => (await schedulerKeys(workerQueue)).includes(keptId));
      expect(await schedulerKeys(workerQueue)).toEqual([keptId]);
    } finally {
      await runner.stop();
      await workerQueue.close();
      await purgeRawRedisKeys(redisUrl, `bull:${prefix}-worker:*`);
      await purgeRawRedisKeys(redisUrl, `bull:${prefix}-api:*`);
    }
  });
});

describe("orphan job schedulers while the runner keeps running", () => {
  function runnerWithCronJob(
    prefix: string,
    jobName: string,
    wakesSleepingApp = true,
  ): ReturnType<typeof createJobRunner> {
    const feature = defineFeature("orphan", (r) => {
      r.job({
        name: jobName,
        trigger: wakesSleepingApp
          ? { cron: "0 0 1 1 *" }
          : { cron: "0 0 1 1 *", wakesSleepingApp: false },
        handler: async () => {},
      });
    });
    return createJobRunner({
      registry: createRegistry([feature]),
      context: {} as AppContext,
      redisUrl,
      consumerLane: "worker",
      queueNamePrefix: prefix,
      schedulerSeenRefreshMs: 50,
    });
  }

  // Each observed change of the runner's own stamp is one completed refresh tick.
  async function waitForRefreshTicks(queue: Queue, seenKey: string, schedulerId: string) {
    const client = await queue.client;
    const observedStamps = new Set<string>();
    await waitFor(
      async () => {
        const stamp = await client.hget(seenKey, schedulerId);
        if (stamp !== null) observedStamps.add(stamp);
        return observedStamps.size >= 4;
      },
      { delays: Array.from({ length: 80 }, () => 50) },
    );
  }

  test("a scheduler of the previous version survives the start and is removed by a refresh tick once its grace period ran out", async () => {
    const prefix = uniquePrefix();
    const runner = runnerWithCronJob(prefix, "kept");
    const keptId = schedulerIdForJobName("orphan:job:kept");
    const orphanId = schedulerIdForJobName(ORPHAN_NAME);
    const workerQueue = rawQueue(prefix, "worker");
    const seenKey = workerQueue.toKey("kumiko-scheduler-seen");
    try {
      const client = await workerQueue.client;
      await workerQueue.upsertJobScheduler(orphanId, { pattern: "0 0 1 1 *" }, template);
      await client.hset(seenKey, { [orphanId]: String(Date.now() - 1000) });

      await runner.start();
      expect(await schedulerKeys(workerQueue)).toEqual([keptId, orphanId].sort());

      // The previous version stopped stamping; its last stamp is now older than the grace period.
      await client.hset(seenKey, {
        [orphanId]: String(Date.now() - ORPHAN_SCHEDULER_GRACE_MS - 60_000),
      });

      await waitFor(async () => !(await schedulerKeys(workerQueue)).includes(orphanId));
      expect(await schedulerKeys(workerQueue)).toEqual([keptId]);
      expect(await client.hexists(seenKey, orphanId)).toBe(0);
    } finally {
      await runner.stop();
      await workerQueue.close();
      await purgeRawRedisKeys(redisUrl, `bull:${prefix}-worker:*`);
      await purgeRawRedisKeys(redisUrl, `bull:${prefix}-api:*`);
    }
  });

  test("a runner without any cron job removes an expired foreign scheduler in its refresh tick", async () => {
    const prefix = uniquePrefix();
    const feature = defineFeature("orphan", (r) => {
      r.job({ name: "manual-only", trigger: { manual: true }, handler: async () => {} });
    });
    const runner = createJobRunner({
      registry: createRegistry([feature]),
      context: {} as AppContext,
      redisUrl,
      consumerLane: "worker",
      queueNamePrefix: prefix,
      schedulerSeenRefreshMs: 50,
    });
    const orphanId = schedulerIdForJobName(ORPHAN_NAME);
    const workerQueue = rawQueue(prefix, "worker");
    const seenKey = workerQueue.toKey("kumiko-scheduler-seen");
    try {
      const client = await workerQueue.client;
      await workerQueue.upsertJobScheduler(orphanId, { pattern: "0 0 1 1 *" }, template);
      await client.hset(seenKey, { [orphanId]: String(Date.now() - 1000) });

      await runner.start();
      expect(await schedulerKeys(workerQueue)).toEqual([orphanId]);

      await client.hset(seenKey, {
        [orphanId]: String(Date.now() - ORPHAN_SCHEDULER_GRACE_MS - 60_000),
      });

      await waitFor(async () => (await schedulerKeys(workerQueue)).length === 0);
      expect(await schedulerKeys(workerQueue)).toEqual([]);
    } finally {
      await runner.stop();
      await workerQueue.close();
      await purgeRawRedisKeys(redisUrl, `bull:${prefix}-worker:*`);
      await purgeRawRedisKeys(redisUrl, `bull:${prefix}-api:*`);
    }
  });

  test("an own scheduler removed from Redis while the runner keeps running is re-created by a refresh tick", async () => {
    const prefix = uniquePrefix();
    const runner = runnerWithCronJob(prefix, "kept");
    const keptId = schedulerIdForJobName("orphan:job:kept");
    const workerQueue = rawQueue(prefix, "worker");
    try {
      await runner.start();

      await workerQueue.removeJobScheduler(keptId);

      await waitFor(async () => (await schedulerKeys(workerQueue)).includes(keptId));
      expect(await schedulerKeys(workerQueue)).toEqual([keptId]);
    } finally {
      await runner.stop();
      await workerQueue.close();
      await purgeRawRedisKeys(redisUrl, `bull:${prefix}-worker:*`);
      await purgeRawRedisKeys(redisUrl, `bull:${prefix}-api:*`);
    }
  });

  test("a missing scheduler is not re-created while another runner holds the re-create lock, and is once the lock is gone", async () => {
    const prefix = uniquePrefix();
    const runner = runnerWithCronJob(prefix, "kept");
    const keptId = schedulerIdForJobName("orphan:job:kept");
    const workerQueue = rawQueue(prefix, "worker");
    const seenKey = workerQueue.toKey("kumiko-scheduler-seen");
    try {
      await runner.start();
      const client = await workerQueue.client;
      const lockKey = schedulerRecreateLockKey(workerQueue, "orphan:job:kept");
      await client.set(lockKey, "another-runner", "PX", 60_000);
      await workerQueue.removeJobScheduler(keptId);

      await waitForRefreshTicks(workerQueue, seenKey, keptId);
      expect(await schedulerKeys(workerQueue)).toEqual([]);

      await client.del(lockKey);
      await waitFor(async () => (await schedulerKeys(workerQueue)).includes(keptId));
    } finally {
      await runner.stop();
      await workerQueue.close();
      await purgeRawRedisKeys(redisUrl, `bull:${prefix}-worker:*`);
      await purgeRawRedisKeys(redisUrl, `bull:${prefix}-api:*`);
    }
  });

  test("two runners with different wake flags re-creating the same missing scheduler leave exactly one", async () => {
    const prefix = uniquePrefix();
    const older = runnerWithCronJob(prefix, "probe");
    const newer = runnerWithCronJob(prefix, "probe", false);
    const workerQueue = rawQueue(prefix, "worker");
    const seenKey = workerQueue.toKey("kumiko-scheduler-seen");
    const newerId = schedulerIdForJobName("orphan:job:probe", false);
    try {
      await older.start();
      await newer.start();
      await workerQueue.removeJobScheduler(newerId);

      await waitFor(async () => (await schedulerKeys(workerQueue)).length === 1);
      await waitForRefreshTicks(workerQueue, seenKey, newerId);

      expect(await schedulerKeys(workerQueue)).toHaveLength(1);
    } finally {
      await newer.stop();
      await older.stop();
      await workerQueue.close();
      await purgeRawRedisKeys(redisUrl, `bull:${prefix}-worker:*`);
      await purgeRawRedisKeys(redisUrl, `bull:${prefix}-api:*`);
    }
  });

  test("a scheduler without a seen entry, upserted after the start sweep, is stamped by a refresh tick instead of removed", async () => {
    const prefix = uniquePrefix();
    const runner = runnerWithCronJob(prefix, "kept");
    const keptId = schedulerIdForJobName("orphan:job:kept");
    const newcomerId = schedulerIdForJobName("orphan:job:newcomer");
    const workerQueue = rawQueue(prefix, "worker");
    const seenKey = workerQueue.toKey("kumiko-scheduler-seen");
    try {
      await runner.start();
      const client = await workerQueue.client;
      await workerQueue.upsertJobScheduler(newcomerId, { pattern: "0 0 1 1 *" }, template);

      await waitFor(async () => (await client.hexists(seenKey, newcomerId)) === 1);
      await waitForRefreshTicks(workerQueue, seenKey, keptId);

      expect(await schedulerKeys(workerQueue)).toEqual([keptId, newcomerId].sort());
    } finally {
      await runner.stop();
      await workerQueue.close();
      await purgeRawRedisKeys(redisUrl, `bull:${prefix}-worker:*`);
      await purgeRawRedisKeys(redisUrl, `bull:${prefix}-api:*`);
    }
  });

  test("a scheduler another live runner keeps stamping survives several refresh ticks", async () => {
    const prefix = uniquePrefix();
    const owner = runnerWithCronJob(prefix, "kept");
    const other = runnerWithCronJob(prefix, "other");
    const keptId = schedulerIdForJobName("orphan:job:kept");
    const otherId = schedulerIdForJobName("orphan:job:other");
    const workerQueue = rawQueue(prefix, "worker");
    const seenKey = workerQueue.toKey("kumiko-scheduler-seen");
    try {
      await owner.start();
      await other.start();

      await waitForRefreshTicks(workerQueue, seenKey, otherId);

      expect(await schedulerKeys(workerQueue)).toEqual([keptId, otherId].sort());
    } finally {
      await other.stop();
      await owner.stop();
      await workerQueue.close();
      await purgeRawRedisKeys(redisUrl, `bull:${prefix}-worker:*`);
      await purgeRawRedisKeys(redisUrl, `bull:${prefix}-api:*`);
    }
  });

  test("an older runner's refresh tick leaves the scheduler a newer runner registered with the other wake flag", async () => {
    const prefix = uniquePrefix();
    const older = runnerWithCronJob(prefix, "probe");
    const newer = runnerWithCronJob(prefix, "probe", false);
    const olderId = schedulerIdForJobName("orphan:job:probe");
    const newerId = schedulerIdForJobName("orphan:job:probe", false);
    const workerQueue = rawQueue(prefix, "worker");
    const seenKey = workerQueue.toKey("kumiko-scheduler-seen");
    try {
      await older.start();
      await newer.start();
      expect(await schedulerKeys(workerQueue)).toEqual([newerId]);

      await waitForRefreshTicks(workerQueue, seenKey, olderId);

      expect(await schedulerKeys(workerQueue)).toEqual([newerId]);
    } finally {
      await newer.stop();
      await older.stop();
      await workerQueue.close();
      await purgeRawRedisKeys(redisUrl, `bull:${prefix}-worker:*`);
      await purgeRawRedisKeys(redisUrl, `bull:${prefix}-api:*`);
    }
  });
});

describe("a re-created scheduler beside the other wake flag's scheduler", () => {
  const ownId = schedulerIdForJobName("orphan:job:probe");
  const otherId = schedulerIdForJobName("orphan:job:probe", false);
  const recreated = [{ schedulerId: ownId, otherFlagSchedulerId: otherId }];

  async function withQueue(run: (queue: Queue) => Promise<void>): Promise<void> {
    const prefix = uniquePrefix();
    const queue = rawQueue(prefix, "worker");
    try {
      await run(queue);
    } finally {
      await queue.close();
      await purgeRawRedisKeys(redisUrl, `bull:${prefix}-worker:*`);
    }
  }

  test("yields when the other flag's scheduler appeared between the list and the upsert", async () => {
    await withQueue(async (queue) => {
      // The older runner listed, the newer one started and registered its id, then the older upserted its own.
      await queue.upsertJobScheduler(otherId, { pattern: "0 0 1 1 *" }, template);
      await queue.upsertJobScheduler(ownId, { pattern: "0 0 1 1 *" }, template);
      const seenKey = queue.toKey("kumiko-scheduler-seen");
      await (await queue.client).hset(seenKey, { [ownId]: String(Date.now()) });
      const logged: string[] = [];

      const yielded = await removeRecreatedSchedulersBesideOtherFlag(queue, recreated, "worker", {
        info: (msg) => logged.push(msg),
        warn: () => {},
      });

      expect(yielded).toEqual([ownId]);
      expect(await schedulerKeys(queue)).toEqual([otherId]);
      expect(await (await queue.client).hexists(seenKey, ownId)).toBe(0);
      expect(logged).toHaveLength(1);
    });
  });

  test("keeps the scheduler when the other flag's id does not exist", async () => {
    await withQueue(async (queue) => {
      await queue.upsertJobScheduler(ownId, { pattern: "0 0 1 1 *" }, template);

      const yielded = await removeRecreatedSchedulersBesideOtherFlag(queue, recreated, "worker", {
        info: () => {},
        warn: () => {},
      });

      expect(yielded).toEqual([]);
      expect(await schedulerKeys(queue)).toEqual([ownId]);
    });
  });
});

describe("claimSchedulerRecreate", () => {
  test("of two concurrent claims for the same job exactly one wins; another job is independent", async () => {
    const prefix = uniquePrefix();
    const queue = rawQueue(prefix, "worker");
    try {
      const claims = await Promise.all([
        claimSchedulerRecreate(queue, "orphan:job:probe", "runner-a"),
        claimSchedulerRecreate(queue, "orphan:job:probe", "runner-b"),
      ]);
      expect(claims.filter(Boolean)).toHaveLength(1);
      expect(await claimSchedulerRecreate(queue, "orphan:job:other", "runner-b")).toBe(true);
    } finally {
      await queue.close();
      await purgeRawRedisKeys(redisUrl, `bull:${prefix}-worker:*`);
    }
  });
});
