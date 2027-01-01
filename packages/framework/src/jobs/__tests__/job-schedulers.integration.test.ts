// The BullMQ job schedulers behind cron and maintenance triggers: a removed job must not keep
// firing from a leftover scheduler, those of registered jobs, live runners and other lanes stay.

import { describe, expect, setSystemTime, test } from "bun:test";
import { waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import type { Queue } from "bullmq";
import { createRegistry, defineFeature, type JobDefinition } from "../../engine/index.ts";
import {
  type JobRunnerOptions,
  ORPHAN_SCHEDULER_GRACE_MS,
  schedulerIdForJobName,
} from "../job-runner.ts";
import { PER_TENANT_PREFIX } from "../job-runner-gates.ts";
import { resolveJobRetention } from "../job-runner-redis.ts";
import {
  claimSchedulerRecreate,
  removeRecreatedSchedulersBesideOtherFlag,
  schedulerRecreateLockKey,
  stampSchedulerIfStillListed,
  upsertJobSchedulerRetryOnCollision,
} from "../job-runner-schedulers.ts";
import type { MaintenanceWindow } from "../maintenance-window.ts";
import { jobFeature, jobRunnerStage, manual } from "./job-runner-stage.ts";

const stage = jobRunnerStage();
const YEARLY = "0 0 1 1 *";
const PAST_GRACE = ORPHAN_SCHEDULER_GRACE_MS + 60_000;
const WITHIN_GRACE = ORPHAN_SCHEDULER_GRACE_MS - 60_000;
const refreshing = { schedulerSeenRefreshMs: 50 };

const orphan = schedulerIdForJobName("cron:job:removed-from-app");
const kept = schedulerIdForJobName("cron:job:kept");
const probe = schedulerIdForJobName("cron:job:probe");
const probeNoWake = schedulerIdForJobName("cron:job:probe", false);

const schedulerKeys = async (queue: Queue) =>
  (await queue.getJobSchedulers()).map(({ key }) => key).sort();

const waitForSchedulers = (queue: Queue, expected: string[]) =>
  waitFor(async () => expect(await schedulerKeys(queue)).toEqual(expected));

async function openScene() {
  const queueNamePrefix = stage.queuePrefix();
  const queue = stage.openQueue(queueNamePrefix);
  const redis = await queue.client;
  const seenKey = queue.toKey("kumiko-scheduler-seen");
  return {
    queueNamePrefix,
    queue,
    redis,
    seenKey,
    start: (jobName: string, job: Partial<JobDefinition>, options?: Partial<JobRunnerOptions>) =>
      stage.startRunner(jobFeature("cron", { [jobName]: { trigger: { cron: YEARLY }, ...job } }), {
        queueNamePrefix,
        ...options,
      }),
    seenIds: async () => Object.keys(await redis.hgetall(seenKey)).sort(),
    async leaveScheduler(id: string, seenMsAgo?: number, target = queue) {
      await target.upsertJobScheduler(id, { pattern: YEARLY }, { name: "ghost", data: {} });
      if (seenMsAgo === undefined) return;
      await redis.hset(seenKey, { [id]: String(Date.now() - seenMsAgo) });
    },
    // Each observed change of a runner's own stamp is one completed refresh tick.
    async refreshTicks(id: string) {
      const stamps = new Set<string>();
      await waitFor(
        async () => {
          const stamp = await redis.hget(seenKey, id);
          if (stamp !== null) stamps.add(stamp);
          return stamps.size >= 4;
        },
        { delays: Array.from({ length: 80 }, () => 50) },
      );
    },
  };
}

describe("orphans at the start of a runner", () => {
  test.each<[string, string, number | undefined, string[]]>([
    ["never stamped is removed", orphan, undefined, [kept]],
    ["under a legacy id with colons is removed", "scheduler-cron:job:old", undefined, [kept]],
    ["stamped past the grace period is removed", orphan, PAST_GRACE, [kept]],
    ["stamped within the grace period stays", orphan, WITHIN_GRACE, [kept, orphan]],
  ])("a scheduler %s", async (_name, id, seenMsAgo, remaining) => {
    const { queue, queueNamePrefix, ...scene } = await openScene();
    const apiQueue = stage.openQueue(queueNamePrefix, "api");
    await scene.leaveScheduler(id, seenMsAgo);
    await scene.leaveScheduler("scheduler-other-lane", undefined, apiQueue);
    await scene.start("kept", {});
    expect(await schedulerKeys(queue)).toEqual(remaining);
    expect(await scene.seenIds()).toEqual(remaining);
    expect(await schedulerKeys(apiQueue)).toEqual(["scheduler-other-lane"]);
  });

  test("a failing stamp and cleanup stop no start; a later tick repairs both", async () => {
    const { queue, redis, seenKey, ...scene } = await openScene();
    // WRONGTYPE on the seen hash: both the stamp and the orphan scan fail.
    await redis.set(seenKey, "not-a-hash");
    await scene.start("kept", {}, refreshing);
    expect(await schedulerKeys(queue)).toEqual([kept]);

    await redis.del(seenKey);
    await queue.removeJobScheduler(kept);
    await waitForSchedulers(queue, [kept]);
    await waitFor(async () => expect(await scene.seenIds()).toEqual([kept]));
  });

  test("an older version starting past grace keeps a running runner's scheduler", async () => {
    const { queue, redis, seenKey, ...scene } = await openScene();
    await scene.start("kept", {}, refreshing);
    const stale = Date.now() - PAST_GRACE;
    await redis.hset(seenKey, { [kept]: String(stale) });
    await waitFor(async () => Number(await redis.hget(seenKey, kept)) > stale);
    await scene.start("other", { trigger: manual });
    expect(await schedulerKeys(queue)).toEqual([kept]);
  });
});

describe("stampSchedulerIfStillListed", () => {
  const now = 2_000_000;

  test("writes no stamp for a scheduler that was removed after the listing", async () => {
    const { queue, redis, seenKey, ...scene } = await openScene();
    await scene.leaveScheduler(orphan);
    await queue.removeJobScheduler(orphan);
    await stampSchedulerIfStillListed(queue, orphan, now);
    expect(await redis.hget(seenKey, orphan)).toBeNull();
  });

  test("stamps a listed scheduler that has none", async () => {
    const { queue, redis, seenKey, ...scene } = await openScene();
    await scene.leaveScheduler(orphan);
    await stampSchedulerIfStillListed(queue, orphan, now);
    expect(await redis.hget(seenKey, orphan)).toBe(String(now));
  });

  test("keeps the stamp another runner wrote first", async () => {
    const { queue, redis, seenKey, ...scene } = await openScene();
    await scene.leaveScheduler(orphan);
    await redis.hset(seenKey, { [orphan]: "1000" });
    await stampSchedulerIfStillListed(queue, orphan, now);
    expect(await redis.hget(seenKey, orphan)).toBe("1000");
  });
});

describe("refresh ticks of a running runner", () => {
  test.each<[string, Partial<JobDefinition>, string[]]>([
    ["with a cron job", {}, [kept]],
    ["without one", { trigger: manual }, []],
  ])("a runner %s removes a foreign scheduler once it is past grace", async (_name, job, own) => {
    const { queue, ...scene } = await openScene();
    await scene.leaveScheduler(orphan, 1000);
    await scene.start("kept", job, refreshing);
    expect(await schedulerKeys(queue)).toEqual([...own, orphan]);
    // The previous version stopped stamping; its last stamp is now past the grace period.
    await scene.leaveScheduler(orphan, PAST_GRACE);
    await waitForSchedulers(queue, own);
    await waitFor(async () => expect(await scene.seenIds()).toEqual(own));
  });

  test("a live runner's scheduler and a stamped newcomer survive the same ticks", async () => {
    const { queue, ...scene } = await openScene();
    const newcomer = schedulerIdForJobName("cron:job:newcomer");
    const other = schedulerIdForJobName("cron:job:other");
    await scene.start("kept", {}, refreshing);
    await scene.start("other", {}, refreshing);
    await scene.leaveScheduler(newcomer);
    await scene.leaveScheduler(orphan, PAST_GRACE);
    await waitFor(async () => expect(await scene.seenIds()).toEqual([kept, newcomer, other]));
    await scene.refreshTicks(kept);
    await scene.refreshTicks(other);
    expect(await schedulerKeys(queue)).toEqual([kept, newcomer, other]);
  });

  test("a missing own scheduler is re-created only when no other runner has the lock", async () => {
    const { queue, redis, ...scene } = await openScene();
    await scene.start("kept", {}, refreshing);
    const lockKey = schedulerRecreateLockKey(queue, "cron:job:kept");
    await redis.set(lockKey, "1", { PX: 60_000 });
    await queue.removeJobScheduler(kept);
    await scene.refreshTicks(kept);
    expect(await schedulerKeys(queue)).toEqual([]);
    await redis.del(lockKey);
    await waitForSchedulers(queue, [kept]);
  });

  test("runners with different wake flags keep, and re-create, a single scheduler", async () => {
    const { queue, ...scene } = await openScene();
    await scene.start("probe", {}, refreshing);
    await scene.start("probe", { trigger: { cron: YEARLY, wakesSleepingApp: false } }, refreshing);
    expect(await schedulerKeys(queue)).toEqual([probeNoWake]);
    await scene.refreshTicks(probe);
    expect(await schedulerKeys(queue)).toEqual([probeNoWake]);

    await queue.removeJobScheduler(probeNoWake);
    await waitFor(async () => expect(await schedulerKeys(queue)).toHaveLength(1));
    await scene.refreshTicks(probeNoWake);
    expect(await schedulerKeys(queue)).toHaveLength(1);
  });

  test.each([
    ["yields to the other wake flag's scheduler", [probe, probeNoWake], [probe], [probeNoWake]],
    ["stays when that one does not exist", [probe], [], [probe]],
  ])("a re-created scheduler %s", async (_name, existing, yielded, remaining) => {
    const { queue, ...scene } = await openScene();
    // The older runner listed, the newer one registered its id, then the older upserted its own.
    for (const id of existing) await scene.leaveScheduler(id, 0);
    const recreated = [{ schedulerId: probe, otherFlagSchedulerId: probeNoWake }];
    const logged: string[] = [];
    const log = { info: (message: string) => logged.push(message), warn: () => {} };
    const removed = await removeRecreatedSchedulersBesideOtherFlag(queue, recreated, "worker", log);
    expect(removed).toEqual(yielded);
    expect(logged).toHaveLength(yielded.length);
    expect(await schedulerKeys(queue)).toEqual(remaining);
    expect(await scene.seenIds()).toEqual(remaining);
  });

  test("of two concurrent re-create claims for one job one wins; another job is free", async () => {
    const { queue } = await openScene();
    const claims = await Promise.all([
      claimSchedulerRecreate(queue, "cron:job:probe"),
      claimSchedulerRecreate(queue, "cron:job:probe"),
    ]);
    expect(claims.sort()).toEqual([false, true]);
    expect(await claimSchedulerRecreate(queue, "cron:job:other")).toBe(true);
  });
});

// The waker of sleeping shared apps skips the `scheduler-nowake-` ids.
describe("schedulers that do not wake a sleeping app", () => {
  const sweep = { trigger: { cron: "0 * * * *", wakesSleepingApp: false } } as const;
  const feature = jobFeature("sleepy", { sweep, tidy: { trigger: { maintenance: true } } });
  const sweepId = "scheduler-nowake-sleepy-job-sweep";
  const tidyId = "scheduler-sleepy-job-tidy";

  test("carry the nowake id and replace the one of the previous id at once", async () => {
    const { queue, queueNamePrefix, ...scene } = await openScene();
    // An older runner has just stamped it.
    await scene.leaveScheduler(schedulerIdForJobName("sleepy:job:sweep"), 0);
    await stage.startRunner(feature, { queueNamePrefix });
    expect(await schedulerKeys(queue)).toEqual([sweepId, tidyId]);
    const delayedIds = (await queue.getDelayed()).map(({ id }) => id?.replace(/:\d+$/, "")).sort();
    expect(delayedIds).toStrictEqual([`repeat:${sweepId}`, `repeat:${tidyId}`]);
  });

  test("scheduleCronJobs false schedules nothing and sweeps an earlier scheduler", async () => {
    const { queue, queueNamePrefix, ...scene } = await openScene();
    await scene.leaveScheduler(sweepId, PAST_GRACE);
    await stage.startRunner(feature, { queueNamePrefix, scheduleCronJobs: false });
    expect(await schedulerKeys(queue)).toEqual([]);
    expect(await queue.getDelayed()).toEqual([]);
  });

  test.each([
    [{ cron: "0 * * * *", wakesSleepingApp: true }],
    [{ manual: true, wakesSleepingApp: false }],
  ])("the flag is rejected on %j", (trigger) => {
    const declare = () =>
      defineFeature("bad", (r) => {
        // @ts-expect-error the type already rejects both, the boot check covers untyped callers
        r.job({ name: "sweep", trigger, handler: async () => {} });
      });
    expect(() => createRegistry([declare()])).toThrow(
      "only false is valid, and only on a cron or maintenance trigger",
    );
  });
});

describe("maintenance trigger", () => {
  async function scheduledAfterRestart(prefix: string, window?: MaintenanceWindow) {
    const run = await stage.startRunner(
      jobFeature("tidy", { sweep: { trigger: { maintenance: true } } }),
      { queueNamePrefix: prefix, ...(window !== undefined && { maintenanceWindow: window }) },
    );
    await run.stop();
    const schedulers = await run.queue.getJobSchedulers();
    // BullMQ derives the delay from its own clock a few ms after the upsert, so the due time may
    // miss the window's minute by a few seconds.
    const dueTimes = (await run.queue.getDelayed()).map(({ timestamp, opts }) => {
      const dueAt = timestamp + (opts.delay ?? 0);
      const due = new Date(Math.round(dueAt / 60_000) * 60_000);
      expect(Math.abs(dueAt - due.getTime())).toBeLessThan(5000);
      expect(due.getTime()).toBeGreaterThan(Date.now() - 60_000);
      expect(due.getTime()).toBeLessThan(Date.now() + 86_460_000);
      return due.toISOString().slice(11, 16);
    });
    return { schedulers: schedulers.map(({ key, pattern, tz }) => [key, pattern, tz]), dueTimes };
  }

  test("runs at 03:00 UTC; a restart with a window replaces scheduler and job", async () => {
    const prefix = stage.queuePrefix();
    const id = schedulerIdForJobName("tidy:job:sweep");
    const at = (pattern: string, due: string) => ({
      schedulers: [[id, pattern, "UTC"]],
      dueTimes: [due],
    });
    expect(await scheduledAfterRestart(prefix)).toEqual(at("0 3 * * *", "03:00"));
    const fourTen = { hour: 4, minute: 10 };
    expect(await scheduledAfterRestart(prefix, fourTen)).toEqual(at("10 4 * * *", "04:10"));
    const halfPastFive = { hour: 5, minute: 30 };
    expect(await scheduledAfterRestart(prefix, halfPastFive)).toEqual(at("30 5 * * *", "05:30"));
  });
});

// A slot job without a stored scheduler collides (code -10) and must not be reported as an
// existing scheduler.
describe("upsertJobSchedulerRetryOnCollision", () => {
  const repeat = { pattern: YEARLY, tz: "UTC" };
  const template = { name: "far-job", data: {} };

  test("stores the scheduler when the retry resolves a free slot", async () => {
    // Fixed slots instead of the wall clock: the first upsert hits the taken one.
    const takenSlot = Date.now() + 3_600_000;
    const slots = [takenSlot, takenSlot + 3_600_000];
    const settings = { repeatStrategy: () => slots.shift() };
    const queue = stage.openQueue(stage.queuePrefix(), "worker", { settings });
    await queue.add("far-job", {}, { jobId: `repeat:retry-slot:${takenSlot}`, delay: 60_000 });
    const waits: number[] = [];
    await upsertJobSchedulerRetryOnCollision(queue, "retry-slot", repeat, template, async (ms) => {
      waits.push(ms);
    });
    expect(waits).toEqual([1000]);
    const stored = await queue.getJobScheduler("retry-slot");
    expect(stored).toMatchObject({ key: "retry-slot", ...repeat });
  });

  test("a slot job without a stored scheduler still rejects after the retry", async () => {
    const queue = stage.openQueue(stage.queuePrefix());
    const { id: slotJobId } = await queue.upsertJobScheduler("far-orphan", repeat, template);
    expect(slotJobId).toStartWith("repeat:far-orphan:");
    await queue.removeJobScheduler("far-orphan");
    await queue.add("far-job", {}, { jobId: slotJobId, delay: 60_000 });
    expect(await queue.getJobScheduler("far-orphan")).toBeUndefined();
    await expect(
      upsertJobSchedulerRetryOnCollision(queue, "far-orphan", repeat, template),
    ).rejects.toMatchObject({ code: -10 });
    expect(await queue.getJobScheduler("far-orphan")).toBeUndefined();
  });
});

describe("runs that fell due while no runner was up", () => {
  const LONG_AGO = new Date("2020-06-01T00:00:00Z");
  const names = Array.from({ length: 12 }, (_, i) => `n${i}`);
  const idOf = (name: string) => schedulerIdForJobName(`cron:job:${name}`);

  // Scheduled in the past, so the planned run is overdue and no worker has seen it. Stored as a
  // runner stores it: its default options merged with the job's own.
  async function leaveOverdueRuns(
    queue: Queue,
    jobNames: readonly string[],
    jobOpts: { readonly priority?: number; readonly attempts?: number } = {},
  ) {
    const opts = { ...resolveJobRetention(undefined, new Map()), ...jobOpts };
    setSystemTime(LONG_AGO);
    for (const name of jobNames) {
      await queue.upsertJobScheduler(
        idOf(name),
        { pattern: YEARLY },
        { name: `cron:job:${name}`, data: {}, opts },
      );
    }
    setSystemTime();
  }

  const expectNextRunAhead = async (queue: Queue, name: string, pattern = YEARLY) => {
    const scheduler = await queue.getJobScheduler(idOf(name));
    expect(scheduler?.pattern).toBe(pattern);
    expect(scheduler?.next).toBeGreaterThan(Date.now());
  };

  test("more of them than the worker has slots each run once, then the next one is planned", async () => {
    const queueNamePrefix = stage.queuePrefix();
    const queue = stage.openQueue(queueNamePrefix);
    await leaveOverdueRuns(queue, names);
    const ran: string[] = [];
    // Held so that most runs still wait while the start goes through the schedulers.
    const hold = stage.holdPoint();
    const jobs = Object.fromEntries(
      names.map((name) => [
        name,
        {
          trigger: { cron: YEARLY },
          handler: async () => {
            ran.push(name);
            await hold.wait();
          },
        },
      ]),
    );
    const runner = await stage.startRunner(jobFeature("cron", jobs), { queueNamePrefix });
    hold.release();

    await waitFor(async () => expect(ran.length).toBe(names.length));
    await runner.drained();
    expect(ran.sort()).toEqual([...names].sort());
    for (const name of names) await expectNextRunAhead(queue, name);
  });

  test("a changed schedule is stored although a run is overdue", async () => {
    const { queue, start } = await openScene();
    await leaveOverdueRuns(queue, ["moved"]);
    const pattern = "0 0 2 1 *";
    await start("moved", { trigger: { cron: pattern } });
    await expectNextRunAhead(queue, "moved", pattern);
  });

  test("a job that became per tenant is stored under its new name although a run is overdue", async () => {
    const { queue, start } = await openScene();
    await leaveOverdueRuns(queue, ["split"]);
    await start("split", { perTenant: true });
    expect((await queue.getJobScheduler(idOf("split")))?.name).toBe(
      `${PER_TENANT_PREFIX}cron:job:split`,
    );
    await expectNextRunAhead(queue, "split");
  });

  test("an overdue run of an unchanged job with retries and priority is kept and runs", async () => {
    const { queue, start } = await openScene();
    await leaveOverdueRuns(queue, ["ranked"], { priority: 4, attempts: 3 });
    const runner = await start("ranked", { retries: 2, priority: 4 });
    await waitFor(async () => expect(runner.completions).toHaveLength(1));
    await expectNextRunAhead(queue, "ranked");
  });

  test("a scheduler whose overdue run is gone is planned again", async () => {
    const { queue, start } = await openScene();
    const redis = stage.openRedis();
    await leaveOverdueRuns(queue, ["lost"]);
    const [run] = await queue.getDelayed();
    await redis.del(queue.toKey(run?.id ?? ""));
    await redis.zrem(queue.toKey("delayed"), run?.id ?? "");
    await start("lost", {});
    await expectNextRunAhead(queue, "lost");
  });
});
