import { describe, expect, test } from "bun:test";
import { ErrorCode } from "bullmq";
import { upsertJobSchedulerRetryOnCollision } from "../job-runner-schedulers.ts";

const REPEAT = { pattern: "* * * * * *" };
const TEMPLATE = { name: "tick", data: {} };

function collisionError(): Error {
  return Object.assign(new Error("Cannot create job scheduler iteration"), {
    code: ErrorCode.SchedulerJobIdCollision,
  });
}

function fakeQueue(outcomes: Array<Error | null>, storedPattern?: string) {
  const calls: string[] = [];
  const steps: string[] = [];
  return {
    calls,
    steps,
    wait: async (ms: number) => {
      steps.push(`wait:${ms}`);
    },
    queue: {
      upsertJobScheduler: async (id: string) => {
        calls.push(id);
        steps.push("upsert");
        const outcome = outcomes[calls.length - 1];
        if (outcome) throw outcome;
        return undefined as never;
      },
      getJobScheduler: async (id: string) =>
        storedPattern === undefined
          ? undefined
          : { key: id, name: TEMPLATE.name, pattern: storedPattern },
    },
  };
}

describe("upsertJobSchedulerRetryOnCollision", () => {
  test("a collision followed by a successful second upsert waits one second in between", async () => {
    const { queue, calls, wait, steps } = fakeQueue([collisionError(), null]);

    await upsertJobSchedulerRetryOnCollision(queue, "sched-1", REPEAT, TEMPLATE, wait);

    expect(calls).toEqual(["sched-1", "sched-1"]);
    expect(steps).toEqual(["upsert", "wait:1000", "upsert"]);
  });

  test("a second collision rejects", async () => {
    const { queue, calls, wait } = fakeQueue([collisionError(), collisionError()]);

    await expect(
      upsertJobSchedulerRetryOnCollision(queue, "sched-1", REPEAT, TEMPLATE, wait),
    ).rejects.toMatchObject({ code: ErrorCode.SchedulerJobIdCollision });
    expect(calls).toEqual(["sched-1", "sched-1"]);
  });

  test("a second collision resolves when the same schedule is already stored", async () => {
    const { queue, calls, wait } = fakeQueue([collisionError(), collisionError()], REPEAT.pattern);

    await upsertJobSchedulerRetryOnCollision(queue, "sched-1", REPEAT, TEMPLATE, wait);

    expect(calls).toEqual(["sched-1", "sched-1"]);
  });

  test("a second collision rejects when the stored schedule has another pattern", async () => {
    const { queue, wait } = fakeQueue([collisionError(), collisionError()], "0 0 * * *");

    await expect(
      upsertJobSchedulerRetryOnCollision(queue, "sched-1", REPEAT, TEMPLATE, wait),
    ).rejects.toMatchObject({ code: ErrorCode.SchedulerJobIdCollision });
  });

  test("an error without the collision code rejects without a retry", async () => {
    const { queue, calls, wait, steps } = fakeQueue([new Error("Connection is closed.")]);

    await expect(
      upsertJobSchedulerRetryOnCollision(queue, "sched-1", REPEAT, TEMPLATE, wait),
    ).rejects.toThrow("Connection is closed.");
    expect(calls).toEqual(["sched-1"]);
    expect(steps).toEqual(["upsert"]);
  });

  test("an upsert that succeeds first time is called once", async () => {
    const { queue, calls, wait, steps } = fakeQueue([null]);

    await upsertJobSchedulerRetryOnCollision(queue, "sched-2", REPEAT, TEMPLATE, wait);

    expect(calls).toEqual(["sched-2"]);
    expect(steps).toEqual(["upsert"]);
  });
});
