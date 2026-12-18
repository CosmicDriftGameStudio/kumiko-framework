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

function fakeQueue(outcomes: Array<Error | null>) {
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
