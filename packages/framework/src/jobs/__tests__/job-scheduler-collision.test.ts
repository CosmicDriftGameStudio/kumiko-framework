import { describe, expect, test } from "bun:test";
import { ErrorCode } from "bullmq";
import { upsertJobSchedulerRetryOnCollision } from "../job-runner-helpers.ts";

const REPEAT = { pattern: "* * * * * *" };
const TEMPLATE = { name: "tick", data: {} };

function collisionError(): Error {
  return Object.assign(new Error("Cannot create job scheduler iteration"), {
    code: ErrorCode.SchedulerJobIdCollision,
  });
}

function fakeQueue(outcomes: Array<Error | null>, storedPattern?: string) {
  const calls: string[] = [];
  return {
    calls,
    queue: {
      upsertJobScheduler: async (id: string) => {
        calls.push(id);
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
  test("a collision followed by a successful second upsert resolves", async () => {
    const { queue, calls } = fakeQueue([collisionError(), null]);

    await upsertJobSchedulerRetryOnCollision(queue, "sched-1", REPEAT, TEMPLATE);

    expect(calls).toEqual(["sched-1", "sched-1"]);
  });

  test("a second collision rejects", async () => {
    const { queue, calls } = fakeQueue([collisionError(), collisionError()]);

    await expect(
      upsertJobSchedulerRetryOnCollision(queue, "sched-1", REPEAT, TEMPLATE),
    ).rejects.toMatchObject({ code: ErrorCode.SchedulerJobIdCollision });
    expect(calls).toEqual(["sched-1", "sched-1"]);
  });

  test("a second collision resolves when the same schedule is already stored", async () => {
    const { queue, calls } = fakeQueue([collisionError(), collisionError()], REPEAT.pattern);

    await upsertJobSchedulerRetryOnCollision(queue, "sched-1", REPEAT, TEMPLATE);

    expect(calls).toEqual(["sched-1", "sched-1"]);
  });

  test("a second collision rejects when the stored schedule has another pattern", async () => {
    const { queue } = fakeQueue([collisionError(), collisionError()], "0 0 * * *");

    await expect(
      upsertJobSchedulerRetryOnCollision(queue, "sched-1", REPEAT, TEMPLATE),
    ).rejects.toMatchObject({ code: ErrorCode.SchedulerJobIdCollision });
  });

  test("an error without the collision code rejects without a retry", async () => {
    const { queue, calls } = fakeQueue([new Error("Connection is closed.")]);

    await expect(
      upsertJobSchedulerRetryOnCollision(queue, "sched-1", REPEAT, TEMPLATE),
    ).rejects.toThrow("Connection is closed.");
    expect(calls).toEqual(["sched-1"]);
  });

  test("an upsert that succeeds first time is called once", async () => {
    const { queue, calls } = fakeQueue([null]);

    await upsertJobSchedulerRetryOnCollision(queue, "sched-2", REPEAT, TEMPLATE);

    expect(calls).toEqual(["sched-2"]);
  });
});
