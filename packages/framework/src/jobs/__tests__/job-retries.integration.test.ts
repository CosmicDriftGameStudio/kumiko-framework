// How often a failed or deferred run is tried again, on which job id and with which budget.

import { describe, expect, test } from "bun:test";
import { waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { defineFeature, type JobDefinition } from "../../engine/index.ts";
import { TestUsers, testTenantId } from "../../seeding/seed-users.ts";
import type { JobRunnerOptions } from "../job-runner.ts";
import {
  cronTicks,
  everySecond,
  jobFeature,
  jobRunnerStage,
  manual,
  type RunnerUnderTest,
  waitForLockLosers,
} from "./job-runner-stage.ts";

const stage = jobRunnerStage();
const JOB = "retry:job:flaky";
const tenants = [testTenantId(731), testTenantId(732)];

const startJob = (definition: Partial<JobDefinition>, options?: Partial<JobRunnerOptions>) =>
  stage.startRunner(jobFeature("retry", { flaky: definition }), options);

// Calls are counted over all jobs of one test, so exactly the listed ones throw.
function failsOnCall(failing: number, beforeEach: (call: number) => unknown = () => {}) {
  let calls = 0;
  return async () => {
    calls += 1;
    const call = calls;
    await beforeEach(call);
    if (call === failing) throw new Error(`fails on call ${call}`);
  };
}

// Every path has its own queue.add(), and each one once enqueued without the job's `retries`. The
// SECOND attempt has to be on the SAME job id: a cron tick or a new job also reruns the handler.
describe("a job with retries recovers on its own job id", () => {
  const onEvent = { on: "retry:event:happened" };
  const user = { ...TestUsers.admin, tenantId: "retry-tenant-evt" };
  const started = async () => {};
  const byEvent = (run: RunnerUnderTest) => run.handleEvent(onEvent.on, {}, user);
  const byHand = (run: RunnerUnderTest) => run.dispatch(JOB);

  test.each<[string, Partial<JobDefinition>, (run: RunnerUnderTest) => Promise<unknown>, RegExp]>([
    ["cron", { trigger: everySecond }, started, /^repeat:scheduler-retry-job-flaky:/],
    ["runOnBoot", { runOnBoot: true }, started, /^boot-retry-job-flaky$/],
    ["an event", { trigger: onEvent }, byEvent, /./],
    ["dispatch", {}, byHand, /./],
  ])("enqueued by %s", async (_path, definition, enqueue, jobId) => {
    const feature = defineFeature("retry", (r) => {
      r.defineEvent("happened", z.object({}), { piiFields: "none" });
      const handler = failsOnCall(1);
      r.job({ name: "flaky", trigger: manual, retries: 1, handler, ...definition });
    });
    const run = await stage.startRunner(feature);
    await enqueue(run);
    await waitFor(() => {
      const failedId = run.failures[0]?.jobId ?? "";
      expect(failedId).toMatch(jobId);
      expect(run.attemptsOf(failedId)).toStrictEqual([1, 2]);
      expect(run.completions.map((completion) => completion.jobId)).toContain(failedId);
    }, cronTicks);
    expect(run.errors()).toEqual(["fails on call 1"]);
  });

  test("a perTenant child, each tenant for itself", async () => {
    const failedTenants = new Set<string>();
    const handler: JobDefinition["handler"] = async (_payload, { systemUser: { tenantId } }) => {
      if (failedTenants.has(tenantId)) return;
      failedTenants.add(tenantId);
      throw new Error(`fails first for ${tenantId}`);
    };
    const getActiveTenantIds = async () => tenants;
    const run = await startJob({ perTenant: true, retries: 1, handler }, { getActiveTenantIds });
    await run.dispatch(JOB);
    await run.drained();
    expect(run.errors().sort()).toEqual(tenants.map((tenant) => `fails first for ${tenant}`));
    const childIds = run.completions.map(({ jobId }) => jobId);
    expect(childIds.map(run.attemptsOf)).toEqual([
      [1, 2],
      [1, 2],
    ]);
  });

  test("a perTenant wrapper, without fanning out twice", async () => {
    let lookups = 0;
    const getActiveTenantIds = async () => {
      lookups += 1;
      if (lookups === 1) throw new Error("fails resolving tenants on first attempt");
      return tenants;
    };
    const run = await startJob({ perTenant: true, retries: 1 }, { getActiveTenantIds });
    await run.dispatch(JOB);
    await run.drained();
    expect([lookups, run.starts.length, run.completions.length]).toEqual([2, 2, 2]);
  });

  test("a sequential job that waited for the lock before it failed", async () => {
    const gate = stage.holdPoint();
    const handler = failsOnCall(2, (call) => (call === 1 ? gate.wait() : undefined));
    const run = await startJob({ concurrency: "sequential", retries: 1, handler });
    const first = await run.dispatch(JOB);
    await gate.reached;
    const second = await run.dispatch(JOB);
    await waitForLockLosers(run, [second]);
    gate.release();
    await run.drained();
    expect(run.starts.map(({ jobId }) => jobId)).toEqual([first, second, second]);
    expect(run.attemptsOf(second)).toStrictEqual([1, 2]);
    expect(run.completions.map(({ jobId }) => jobId)).toEqual([first, second]);
  });
});

describe("a job that keeps failing", () => {
  const handler = async () => {
    throw new Error("intentional failure");
  };
  const finalFlags = (run: RunnerUnderTest) =>
    run.failures.map(({ outcome }) => outcome?.finalAttempt);

  test("reports each attempt, the last one as final, and leaves the worker alive", async () => {
    const jobs = { flaky: { retries: 1, handler }, healthy: {} };
    const run = await stage.startRunner(jobFeature("retry", jobs));
    const failing = await run.dispatch(JOB);
    await run.drained();
    expect(run.errors()).toEqual(["intentional failure", "intentional failure"]);
    expect(run.attemptsOf(failing)).toStrictEqual([1, 2]);
    expect(finalFlags(run)).toStrictEqual([false, true]);
    expect(await run.queue.getJobState(failing)).toBe("failed");
    // A crashed worker would never run this one.
    await run.dispatch("retry:job:healthy");
    await run.drained();
    expect(run.completions.map(({ name }) => name)).toEqual(["retry:job:healthy"]);
  });

  test("gets no fresh retry budget from a lock conflict on its retry", async () => {
    const backoff = { type: "fixed", delayMs: 800 } as const;
    const seen: unknown[] = [];
    const handler: JobDefinition["handler"] = async (_payload, { attempt, finalAttempt }) => {
      seen.push([attempt, finalAttempt]);
      throw new Error("intentional failure");
    };
    const run = await startJob({ concurrency: "sequential", retries: 1, backoff, handler });
    const jobId = await run.dispatch(JOB);
    await waitFor(() => expect(finalFlags(run)).toStrictEqual([false]));
    // Taken before the backoff elapses, so the retry attempt collides with it.
    const release = await stage.holdSequentialLock(run.queueNamePrefix, JOB);
    await waitForLockLosers(run, [jobId]);
    // The retry is delayed in place: the attempt already spent stays spent.
    const waiting = await run.queue.getJob(jobId);
    expect([waiting?.attemptsMade, waiting?.opts.attempts]).toStrictEqual([1, 2]);
    await release();
    await run.drained();
    expect(finalFlags(run)).toStrictEqual([false, true]);
    expect(seen).toEqual([
      [1, false],
      [2, true],
    ]);
    expect(run.starts).toHaveLength(2);
  });

  test("a non-primitive subject field fails the run visibly and is not retried", async () => {
    let handlerCalls = 0;
    const run = await startJob({
      retries: 2,
      tenantVisibleFailure: { messageKey: "app:errors.failed", subjectFields: ["docId"] },
      handler: async () => {
        handlerCalls += 1;
      },
    });
    await run.dispatch(JOB, { docId: { nested: true } });
    await run.drained();
    expect(run.events).toEqual(["start", "failed"]);
    expect(run.errors()[0]).toContain('subjectFields["docId"] must be a primitive');
    expect(run.failures[0]?.outcome?.tenantVisible).toBeUndefined();
    expect(handlerCalls).toBe(0);
  });
});

describe("ctx.defer", () => {
  const defersTimes = (times: number): JobDefinition["handler"] => {
    let calls = 0;
    return async (_payload, ctx) => {
      calls += 1;
      if (calls <= times) return ctx.defer(30);
    };
  };

  test("defers twice without spending an attempt or failing a run, then succeeds", async () => {
    const handler = defersTimes(2);
    const run = await startJob({ retries: 1, concurrency: "sequential", handler });
    const jobId = await run.dispatch(JOB);
    await run.drained();
    expect(run.events).toEqual(["start", "deferred", "start", "deferred", "start", "complete"]);
    expect(run.attemptsOf(jobId)).toStrictEqual([1, 1, 1]);
    const job = await run.queue.getJob(jobId);
    expect([await job?.getState(), job?.attemptsMade]).toStrictEqual(["completed", 1]);
    expect(job?.data["_handlerDeferCount"]).toBe(2);
  });

  test("exceeding maxDefers fails the run once and for good", async () => {
    const handler: JobDefinition["handler"] = async (_payload, ctx) => ctx.defer(30);
    const run = await startJob({ maxDefers: 2, retries: 2, handler });
    const jobId = await run.dispatch(JOB);
    await run.drained();
    expect(run.events).toEqual(["start", "deferred", "start", "deferred", "start", "failed"]);
    expect(run.errors()[0]).toContain("maxDefers");
    expect(await run.queue.getJobState(jobId)).toBe("failed");
  });

  test("ctx.canDefer turns false once maxDefers is used up, so a handler can finish", async () => {
    const canDeferSeen: boolean[] = [];
    const handler: JobDefinition["handler"] = async (_payload, ctx) => {
      canDeferSeen.push(ctx.canDefer);
      if (ctx.canDefer) return ctx.defer(30);
    };
    const run = await startJob({ maxDefers: 2, retries: 0, handler });
    await run.dispatch(JOB);
    await run.drained();
    expect(canDeferSeen).toEqual([true, true, false]);
    expect([run.completions.length, run.failures]).toEqual([1, []]);
  });

  test("a throwing onJobDeferred hook still defers and records no failure", async () => {
    const onJobDeferred = () => {
      throw new Error("run log unreachable");
    };
    const run = await startJob({ handler: defersTimes(1) }, { onJobDeferred });
    await run.dispatch(JOB);
    await run.drained();
    expect(run.events).toEqual(["start", "start", "complete"]);
  });

  test("a non-positive delay fails the run", async () => {
    const run = await startJob({ handler: async (_payload, ctx) => ctx.defer(0) });
    await run.dispatch(JOB);
    await run.drained();
    expect(run.events).toEqual(["start", "failed"]);
    expect(run.errors()[0]).toContain("ctx.defer needs a positive integer delay");
  });
});
