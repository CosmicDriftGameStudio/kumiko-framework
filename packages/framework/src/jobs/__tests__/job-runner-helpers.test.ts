import { describe, expect, test } from "bun:test";
import { isFinalAttempt } from "../job-runner-helpers.ts";

const queued = (attemptsMade: number, attempts?: number) => ({
  name: "shop:job:send",
  data: {},
  attemptsMade,
  opts: { attempts },
});

describe("isFinalAttempt", () => {
  test("a job enqueued with 4 attempts is final on the fourth, although the definition now allows 8", () => {
    expect(isFinalAttempt(queued(2, 4), { retries: 7 })).toBe(false);
    expect(isFinalAttempt(queued(3, 4), { retries: 7 })).toBe(true);
  });

  test("a job without stored attempts follows the definition", () => {
    expect(isFinalAttempt(queued(2), { retries: 3 })).toBe(false);
    expect(isFinalAttempt(queued(3), { retries: 3 })).toBe(true);
  });

  test("an old re-enqueued copy stores only the remaining attempts", () => {
    const copy = { ...queued(0, 2), data: { _priorAttempts: 2 } };
    expect(isFinalAttempt(copy, { retries: 3 })).toBe(false);
    expect(isFinalAttempt({ ...copy, attemptsMade: 1 }, { retries: 3 })).toBe(true);
  });
});
