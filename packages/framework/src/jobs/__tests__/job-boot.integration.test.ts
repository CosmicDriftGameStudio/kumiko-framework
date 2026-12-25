// What a runner start does before it reports ready: boot gates, runOnBoot, declaration checks.

import { describe, expect, test } from "bun:test";
import { sleep, waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { createRegistry, defineFeature, type JobDefinition } from "../../engine/index.ts";
import { SYSTEM_TENANT_ID } from "../../engine/types/index.ts";
import { testTenantId } from "../../seeding/seed-users.ts";
import { bootJobIdForJobName, createJobRunner } from "../job-runner.ts";
import { createRunLog, everySecond, jobFeature, jobRunnerStage } from "./job-runner-stage.ts";

const stage = jobRunnerStage();
const GATE_FAILURE = "required legal blocks are not seeded";

test("the registry holds every declared job under its feature prefix", () => {
  const feature = jobFeature("boot", {
    bootSync: { runOnBoot: true },
    scheduled: { trigger: everySecond },
    skipJob: { concurrency: "skip" },
  });
  const registry = createRegistry([feature]);
  const names = ["boot:job:boot-sync", "boot:job:scheduled", "boot:job:skip-job"];
  expect([...registry.getAllJobs().keys()]).toEqual(names);
  expect(registry.getJob("boot:job:boot-sync")?.runOnBoot).toBe(true);
  expect(registry.getJob("boot:job:scheduled")?.trigger).toEqual(everySecond);
  expect(registry.getJob("boot:job:skip-job")?.concurrency).toBe("skip");
});

// The old pod takes the job first; the marker keeps the new one from ever enqueueing it again.
test.each([
  ["runOnBoot job", { perTenant: false }, [SYSTEM_TENANT_ID]],
  ["perTenant runOnBoot job", { perTenant: true }, [testTenantId(741), testTenantId(742)]],
])("a %s an old pod picks up during a rollout runs on the new pod", async (_title, extra, ran) => {
  const queueNamePrefix = stage.queuePrefix();
  const log = createRunLog();
  const options = { queueNamePrefix, getActiveTenantIds: async () => ran };
  const oldPod = await stage.startRunner(jobFeature("other", { tick: {} }), options);
  const withNewJob = jobFeature("boot", {
    once: { runOnBoot: true, handler: log.handler, ...extra },
  });

  // What enqueueBootJobs of the new pod does; the old pod is the only consumer yet.
  const name = extra.perTenant ? "_perTenant:boot:job:once" : "boot:job:once";
  const jobId = bootJobIdForJobName("boot:job:once");
  await oldPod.queue.add(name, {}, { jobId });
  const client = await oldPod.queue.client;
  await client.hset(oldPod.queue.toKey("kumiko-boot-enqueued"), { [jobId]: 1 });
  await waitFor(async () => {
    const delayed = await oldPod.queue.getDelayed();
    expect(delayed.map(({ id }) => id)).toEqual([jobId]);
  });
  await oldPod.stop();

  const newPod = await stage.startRunner(withNewJob, options);
  await newPod.drained();
  expect(log.tenants()).toEqual([...ran].sort());
  expect(log.runs.map(({ payload }) => payload)).toEqual(ran.map(() => ({})));
  expect([oldPod.failures, newPod.failures]).toEqual([[], []]);
});

// Only an inline gate can abort a boot.
describe("boot gates", () => {
  const makeGated = (gate: Partial<JobDefinition>) =>
    stage.makeRunner(
      jobFeature("boot", { gate: { bootGate: true, ...gate }, once: { runOnBoot: true } }),
    );
  const failing: JobDefinition["handler"] = async () => {
    throw new Error(GATE_FAILURE);
  };

  test("a gate runs on every start, a runOnBoot job once per queue", async () => {
    const queueNamePrefix = stage.queuePrefix();
    const jobs = { gate: { bootGate: true }, once: { runOnBoot: true } };
    const startOnce = async () => {
      const run = await stage.startRunner(jobFeature("boot", jobs), { queueNamePrefix });
      // A wrongly re-enqueued boot job would run before the queue is empty.
      await run.drained();
      await run.stop();
      return run.completions.map(({ name }) => name);
    };
    expect(await startOnce()).toEqual(["boot:job:gate", "boot:job:once"]);
    // The persistent marker of the first start is why runOnBoot cannot gate a deploy.
    expect(await startOnce()).toEqual(["boot:job:gate"]);
  });

  test("a throwing gate rejects start() and enqueues no boot job", async () => {
    const run = makeGated({ handler: failing });
    // The gate's own message must survive: which blocks are missing is the whole value.
    await expect(run.start()).rejects.toThrow(GATE_FAILURE);
    // The first test shows this name is the one a passing boot runs.
    expect(await run.queue.getJob(bootJobIdForJobName("boot:job:once"))).toBeUndefined();
    expect(run.starts.map(({ name }) => name)).toEqual(["boot:job:gate"]);
  });

  test("a job queued before boot is not consumed while the gate runs and fails", async () => {
    const other = await stage.startRunner(jobFeature("other", { control: {} }));
    const run = makeGated({
      handler: async () => {
        // A whole job on another queue: a worker that already consumed would have taken ours.
        await other.dispatch("other:job:control");
        await other.drained();
        throw new Error(GATE_FAILURE);
      },
    });
    const pending = await run.queue.add("boot:job:once", {});
    await expect(run.start()).rejects.toThrow(GATE_FAILURE);
    expect(other.completions).toHaveLength(1);
    expect(await pending.getState()).toBe("waiting");
    expect(run.starts.map(({ name }) => name)).toEqual(["boot:job:gate"]);
  });

  test("a hung gate rejects start() by name after its timeout; stop() waits for it", async () => {
    const lifecycle: string[] = [];
    const gate = stage.holdPoint();
    const run = makeGated({
      timeout: 150,
      handler: async () => {
        await gate.wait();
        // Longer than a stop() that does not wait, so the order below would flip.
        await sleep(200);
        lifecycle.push("gate-finished");
      },
    });
    await expect(run.start()).rejects.toThrow(
      /boot gate "boot:job:gate" did not finish within 150ms/,
    );
    expect(lifecycle).toEqual([]);
    gate.release();
    await run.stop();
    expect(lifecycle).toEqual(["gate-finished"]);
  });

  test("a failed start() settles the timed-out gate without a stop() call", async () => {
    const lifecycle: string[] = [];
    const run = makeGated({
      timeout: 100,
      handler: async () => {
        await sleep(400);
        lifecycle.push("gate-finished");
      },
    });
    await expect(run.start()).rejects.toThrow(/did not finish within 100ms/);
    expect(lifecycle).toEqual(["gate-finished"]);
  });

  test("a gate with retries runs once, as attempt 1 and final, and cannot defer", async () => {
    const seen: unknown[] = [];
    const run = makeGated({
      retries: 2,
      handler: async (_payload, ctx) => {
        seen.push([ctx.attempt, ctx.finalAttempt, ctx.canDefer]);
        return ctx.defer(10);
      },
    });
    await expect(run.start()).rejects.toThrow("ctx.defer needs a queued run");
    expect(seen).toEqual([[1, true, false]]);
  });
});

describe("declarations the boot rejects", () => {
  const onlyTenants = [testTenantId(741)];
  const perTenant = true;
  const registryOf = (definition: Partial<JobDefinition>) =>
    createRegistry([
      defineFeature("boot", (r) => {
        r.defineEvent("ping", z.object({}), { piiFields: "none" });
        const trigger = { manual: true } as const;
        r.job({ name: "sweep", trigger, handler: async () => {}, ...definition });
      }),
    ]);

  const onEvent = { trigger: { on: "boot:event:ping" }, perTenant, onlyTenants };
  const eventTenant = "event-triggered runs take the event's tenant";
  const systemTenant = { perTenant, onlyTenants: [SYSTEM_TENANT_ID] };
  const alreadySystem = "a job without perTenant already runs for it";
  const bothFlags = { perTenant, onlyTenants, includeSystemTenant: true };
  const noTenantId = 'lists "not-a-uuid" in onlyTenants, which is not a tenant id';

  test.each<[Partial<JobDefinition>, string]>([
    [{ includeSystemTenant: true }, "sets includeSystemTenant without perTenant"],
    [{ onlyTenants }, "sets onlyTenants without perTenant"],
    [onEvent, `sets onlyTenants on an event trigger; ${eventTenant}`],
    [{ perTenant, onlyTenants: [] }, "sets an empty onlyTenants list"],
    [bothFlags, "cannot combine onlyTenants with includeSystemTenant"],
    [{ perTenant, onlyTenants: ["not-a-uuid"] }, noTenantId],
    [systemTenant, `lists the system tenant in onlyTenants; ${alreadySystem}`],
  ])("tenant selection %j", (definition, message) => {
    expect(() => registryOf(definition)).toThrow(`Job "boot:job:sweep" ${message}`);
  });

  const gate = { bootGate: true };
  const deferring = { limit: 1, onLimit: "defer" } as const;

  test.each<[Partial<JobDefinition>, string]>([
    [{ ...gate, perTenant }, "bootGate with perTenant"],
    [{ ...gate, concurrency: "sequential" }, "bootGate with concurrency"],
    [{ ...gate, runOnBoot: true }, "bootGate with runOnBoot"],
    [{ ...gate, maxPerTenant: deferring }, 'bootGate with maxPerTenant onLimit "defer"'],
  ])("%j", (definition, message) => {
    expect(() => registryOf(definition)).toThrow(message);
  });

  test.each([0, -1, -5, 1.5])("%p as a limit, a defer delay or a backoff delay", (bad) => {
    const limitError = "maxPerTenant limit must be a positive integer";
    const { onLimit } = deferring;
    expect(() => registryOf({ maxPerTenant: bad })).toThrow(limitError);
    expect(() => registryOf({ maxPerTenant: { limit: bad, onLimit } })).toThrow(limitError);
    expect(() => registryOf({ maxPerTenant: { ...deferring, deferMs: bad } })).toThrow(
      "maxPerTenant.deferMs must be a positive integer",
    );
    expect(() => registryOf({ backoff: { type: "fixed", delayMs: bad } })).toThrow(
      "backoff.delayMs must be a positive integer",
    );
  });

  test.each<[Partial<JobDefinition>]>([
    [{ ...gate, maxPerTenant: { limit: 1, onLimit: "skip" } }],
    [{ maxPerTenant: 2 }],
    [{ backoff: { type: "exponential", delayMs: 100 } }],
    [{ backoff: "fixed" }],
  ])("but accepts %j", (definition) => {
    expect(() => registryOf(definition)).not.toThrow();
  });
});

test("stop() right after construction leaves no unhandled rejection", async () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => {
    unhandled.push(reason);
  };
  const registry = createRegistry([jobFeature("boot", { idle: {} })]);
  process.on("unhandledRejection", onUnhandled);
  try {
    for (let round = 0; round < 20; round++) {
      // No await between construction and stop(): the Queue connection is guaranteed to still be
      // 'initializing' here.
      await createJobRunner({
        registry,
        context: {},
        redisUrl: stage.redisUrl(),
        consumerLane: "worker",
        queueNamePrefix: stage.queuePrefix(),
      }).stop();
    }
    // Rejections surface on later event-loop turns; yield a bounded number of them.
    for (let turn = 0; turn < 100; turn++) {
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
  expect(unhandled).toStrictEqual([]);
});
