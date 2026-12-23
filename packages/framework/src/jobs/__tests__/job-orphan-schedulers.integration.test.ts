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
import { createRegistry, defineFeature, type JobDefinition } from "../../engine/index.ts";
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

const YEARLY = "0 0 1 1 *";
const ORPHAN_NAME = "orphan:job:removed-from-app";
const orphanId = schedulerIdForJobName(ORPHAN_NAME);
const keptId = schedulerIdForJobName("orphan:job:kept");
const EXPIRED_MS = ORPHAN_SCHEDULER_GRACE_MS + 60_000;
const REFRESHING = { schedulerSeenRefreshMs: 50 };

type RunnerOptions = { trigger?: JobDefinition["trigger"]; schedulerSeenRefreshMs?: number };

type Orphans = {
  queue: Queue;
  apiQueue: Queue;
  seenKey: string;
  newRunner(jobName: string, options?: RunnerOptions): ReturnType<typeof createJobRunner>;
  markSeen(schedulerId: string, ageMs: number): Promise<void>;
};

// Own queue prefix per test. Runners are stopped in reverse creation order.
async function withOrphanQueues(run: (orphans: Orphans) => Promise<void>): Promise<void> {
  const prefix = testRunQueueNamePrefix("kumiko-test-orphan");
  const runners: Array<ReturnType<typeof createJobRunner>> = [];
  const openQueue = (lane: "worker" | "api") => {
    const { host, port } = testRedis.redis.options;
    const queue = new Queue(`${prefix}-${lane}`, { connection: { host, port } });
    queue.on("error", () => {});
    return queue;
  };
  const queue = openQueue("worker");
  const apiQueue = openQueue("api");
  const seenKey = queue.toKey("kumiko-scheduler-seen");
  try {
    await run({
      queue,
      apiQueue,
      seenKey,
      newRunner(jobName, { trigger = { cron: YEARLY }, ...options } = {}) {
        const feature = defineFeature("orphan", (r) => {
          r.job({ name: jobName, trigger, handler: async () => {} });
        });
        const runner = createJobRunner({
          registry: createRegistry([feature]),
          context: {} as AppContext,
          redisUrl,
          consumerLane: "worker",
          queueNamePrefix: prefix,
          ...options,
        });
        runners.push(runner);
        return runner;
      },
      async markSeen(schedulerId, ageMs) {
        const client = await queue.client;
        await client.hset(seenKey, { [schedulerId]: String(Date.now() - ageMs) });
      },
    });
  } finally {
    for (const runner of runners.reverse()) await runner.stop();
    await queue.close();
    await apiQueue.close();
    await purgeRawRedisKeys(redisUrl, `bull:${prefix}-worker:*`);
    await purgeRawRedisKeys(redisUrl, `bull:${prefix}-api:*`);
  }
}

async function upsertYearly(queue: Queue, schedulerId: string): Promise<void> {
  await queue.upsertJobScheduler(schedulerId, { pattern: YEARLY }, { name: "ghost", data: {} });
}

async function schedulerKeys(queue: Queue): Promise<string[]> {
  return (await queue.getJobSchedulers()).map((scheduler) => scheduler.key).sort();
}

// Each observed change of the runner's own stamp is one completed refresh tick.
async function waitForRefreshTicks({ queue, seenKey }: Orphans, schedulerId: string) {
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

describe("orphan job schedulers", () => {
  test("an unseen orphan is removed, own and other-lane schedulers stay", async () => {
    const otherLaneId = schedulerIdForJobName("orphan:job:other-lane");
    await withOrphanQueues(async ({ queue, apiQueue, newRunner }) => {
      await upsertYearly(queue, orphanId);
      await upsertYearly(apiQueue, otherLaneId);
      await newRunner("kept").start();
      expect(await schedulerKeys(queue)).toEqual([keptId]);
      expect(await schedulerKeys(apiQueue)).toEqual([otherLaneId]);
    });
  });

  test("an orphan another runner upserted within the grace period stays", async () => {
    await withOrphanQueues(async ({ queue, newRunner, markSeen }) => {
      await upsertYearly(queue, orphanId);
      await markSeen(orphanId, 1000);
      await newRunner("kept").start();
      expect(await schedulerKeys(queue)).toEqual([keptId, orphanId].sort());
    });
  });

  test("an orphan last seen before the grace period is removed with its seen entry", async () => {
    await withOrphanQueues(async ({ queue, seenKey, newRunner, markSeen }) => {
      await upsertYearly(queue, orphanId);
      await markSeen(orphanId, EXPIRED_MS);
      await newRunner("kept").start();
      expect(await schedulerKeys(queue)).toEqual([keptId]);
      const client = await queue.client;
      expect(await client.hexists(seenKey, orphanId)).toBe(0);
      expect(await client.hexists(seenKey, keptId)).toBe(1);
    });
  });

  test("a legacy scheduler id with colons is removed", async () => {
    await withOrphanQueues(async ({ queue, newRunner }) => {
      await upsertYearly(queue, "scheduler-orphan:job:legacy");
      await newRunner("kept").start();
      expect(await schedulerKeys(queue)).toEqual([keptId]);
    });
  });

  test("a failing orphan cleanup does not stop the start or the own registration", async () => {
    await withOrphanQueues(async ({ queue, seenKey, newRunner }) => {
      // WRONGTYPE on the seen hash: both the stamp and the orphan scan fail.
      await (await queue.client).set(seenKey, "not-a-hash");
      await newRunner("kept").start();
      expect(await schedulerKeys(queue)).toEqual([keptId]);
    });
  });

  test("a running runner keeps its schedulers across a mixed-version restart past grace", async () => {
    await withOrphanQueues(async ({ queue, seenKey, newRunner, markSeen }) => {
      const newer = newRunner("kept", REFRESHING);
      const older = newRunner("other", { trigger: { manual: true } });
      await newer.start();
      const client = await queue.client;
      const staleStamp = Date.now() - EXPIRED_MS;
      await markSeen(keptId, EXPIRED_MS);
      await waitFor(async () => Number(await client.hget(seenKey, keptId)) > staleStamp);

      await older.start();

      expect(await schedulerKeys(queue)).toEqual([keptId]);
    });
  });

  test("a refresh tick repairs a failed initial stamp and re-registers a removed job", async () => {
    await withOrphanQueues(async ({ queue, seenKey, newRunner }) => {
      const runner = newRunner("kept", REFRESHING);
      const client = await queue.client;
      // WRONGTYPE on the seen hash makes the initial stamp fail.
      await client.set(seenKey, "not-a-hash");
      await runner.start();

      await client.del(seenKey);
      await queue.removeJobScheduler(keptId);

      await waitFor(async () => (await schedulerKeys(queue)).includes(keptId));
      expect(await schedulerKeys(queue)).toEqual([keptId]);
    });
  });
});

describe("orphan job schedulers while the runner keeps running", () => {
  const NO_WAKE: RunnerOptions = {
    ...REFRESHING,
    trigger: { cron: YEARLY, wakesSleepingApp: false },
  };

  test("a previous version's scheduler survives start, a tick removes it after grace", async () => {
    await withOrphanQueues(async ({ queue, seenKey, newRunner, markSeen }) => {
      await upsertYearly(queue, orphanId);
      await markSeen(orphanId, 1000);

      await newRunner("kept", REFRESHING).start();
      expect(await schedulerKeys(queue)).toEqual([keptId, orphanId].sort());

      // The previous version stopped stamping; its last stamp is now past the grace period.
      await markSeen(orphanId, EXPIRED_MS);

      await waitFor(async () => !(await schedulerKeys(queue)).includes(orphanId));
      expect(await schedulerKeys(queue)).toEqual([keptId]);
      expect(await (await queue.client).hexists(seenKey, orphanId)).toBe(0);
    });
  });

  test("a runner without cron jobs removes an expired foreign scheduler in its tick", async () => {
    await withOrphanQueues(async ({ queue, newRunner, markSeen }) => {
      await upsertYearly(queue, orphanId);
      await markSeen(orphanId, 1000);

      await newRunner("manual-only", { ...REFRESHING, trigger: { manual: true } }).start();
      expect(await schedulerKeys(queue)).toEqual([orphanId]);

      await markSeen(orphanId, EXPIRED_MS);

      await waitFor(async () => (await schedulerKeys(queue)).length === 0);
      expect(await schedulerKeys(queue)).toEqual([]);
    });
  });

  test("an own scheduler removed while the runner runs is re-created by a tick", async () => {
    await withOrphanQueues(async ({ queue, newRunner }) => {
      await newRunner("kept", REFRESHING).start();

      await queue.removeJobScheduler(keptId);

      await waitFor(async () => (await schedulerKeys(queue)).includes(keptId));
      expect(await schedulerKeys(queue)).toEqual([keptId]);
    });
  });

  test("no re-create while another runner holds the lock, re-created once it is gone", async () => {
    await withOrphanQueues(async (orphans) => {
      const { queue, newRunner } = orphans;
      await newRunner("kept", REFRESHING).start();
      const client = await queue.client;
      const lockKey = schedulerRecreateLockKey(queue, "orphan:job:kept");
      await client.set(lockKey, "1", { PX: 60_000 });
      await queue.removeJobScheduler(keptId);

      await waitForRefreshTicks(orphans, keptId);
      expect(await schedulerKeys(queue)).toEqual([]);

      await client.del(lockKey);
      await waitFor(async () => (await schedulerKeys(queue)).includes(keptId));
    });
  });

  test("two runners with different wake flags re-create a missing scheduler once", async () => {
    await withOrphanQueues(async (orphans) => {
      const { queue, newRunner } = orphans;
      const newerId = schedulerIdForJobName("orphan:job:probe", false);
      const older = newRunner("probe", REFRESHING);
      const newer = newRunner("probe", NO_WAKE);
      await older.start();
      await newer.start();
      await queue.removeJobScheduler(newerId);

      await waitFor(async () => (await schedulerKeys(queue)).length === 1);
      await waitForRefreshTicks(orphans, newerId);

      expect(await schedulerKeys(queue)).toHaveLength(1);
    });
  });

  test("an unstamped scheduler upserted after the start sweep is stamped, not removed", async () => {
    await withOrphanQueues(async (orphans) => {
      const { queue, seenKey, newRunner } = orphans;
      const newcomerId = schedulerIdForJobName("orphan:job:newcomer");
      await newRunner("kept", REFRESHING).start();
      const client = await queue.client;
      await upsertYearly(queue, newcomerId);

      await waitFor(async () => (await client.hexists(seenKey, newcomerId)) === 1);
      await waitForRefreshTicks(orphans, keptId);

      expect(await schedulerKeys(queue)).toEqual([keptId, newcomerId].sort());
    });
  });

  test("a scheduler another live runner keeps stamping survives several ticks", async () => {
    await withOrphanQueues(async (orphans) => {
      const { queue, newRunner } = orphans;
      const otherId = schedulerIdForJobName("orphan:job:other");
      const owner = newRunner("kept", REFRESHING);
      const other = newRunner("other", REFRESHING);
      await owner.start();
      await other.start();

      await waitForRefreshTicks(orphans, otherId);

      expect(await schedulerKeys(queue)).toEqual([keptId, otherId].sort());
    });
  });

  test("an older runner's tick leaves the newer runner's other-wake-flag scheduler", async () => {
    await withOrphanQueues(async (orphans) => {
      const { queue, newRunner } = orphans;
      const olderId = schedulerIdForJobName("orphan:job:probe");
      const newerId = schedulerIdForJobName("orphan:job:probe", false);
      const older = newRunner("probe", REFRESHING);
      const newer = newRunner("probe", NO_WAKE);
      await older.start();
      await newer.start();
      expect(await schedulerKeys(queue)).toEqual([newerId]);

      await waitForRefreshTicks(orphans, olderId);

      expect(await schedulerKeys(queue)).toEqual([newerId]);
    });
  });
});

describe("a re-created scheduler beside the other wake flag's scheduler", () => {
  const ownId = schedulerIdForJobName("orphan:job:probe");
  const otherId = schedulerIdForJobName("orphan:job:probe", false);
  const recreated = [{ schedulerId: ownId, otherFlagSchedulerId: otherId }];

  test("yields when the other flag's scheduler appeared between the list and the upsert", async () => {
    await withOrphanQueues(async ({ queue, seenKey, markSeen }) => {
      // The older runner listed, the newer one started and registered its id, then the older
      // upserted its own.
      await upsertYearly(queue, otherId);
      await upsertYearly(queue, ownId);
      await markSeen(ownId, 0);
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
    await withOrphanQueues(async ({ queue }) => {
      await upsertYearly(queue, ownId);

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
  test("of two concurrent claims for one job exactly one wins; another job is free", async () => {
    await withOrphanQueues(async ({ queue }) => {
      const claims = await Promise.all([
        claimSchedulerRecreate(queue, "orphan:job:probe"),
        claimSchedulerRecreate(queue, "orphan:job:probe"),
      ]);
      expect(claims.filter(Boolean)).toHaveLength(1);
      expect(await claimSchedulerRecreate(queue, "orphan:job:other")).toBe(true);
    });
  });
});
