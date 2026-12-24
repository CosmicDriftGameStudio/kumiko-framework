import { describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import {
  isTransientConnectionError,
  WAIT_FOR_DATABASE_DEADLINE_MS,
  waitUntilDatabaseReachable,
} from "../wait-for-database";
import { waitForRedisReady } from "../wait-for-redis";

const SQLSTATE_PATTERN = /^[0-9A-Z]{5}$/;

// Bun.SQL server errors carry the SQLSTATE in `errno`; client and socket errors only a `code`.
function pgError(code: string): Error {
  const fields = SQLSTATE_PATTERN.test(code)
    ? { code: "ERR_POSTGRES_SERVER_ERROR", errno: code }
    : { code };
  return Object.assign(new Error(`failure ${code}`), fields);
}

function harness(pingResults: ReadonlyArray<Error | undefined>) {
  let clock = 0;
  let calls = 0;
  const sleeps: number[] = [];
  const logs: string[] = [];
  return {
    sleeps,
    logs,
    calls: () => calls,
    ping: async () => {
      const result = pingResults[Math.min(calls, pingResults.length - 1)];
      calls++;
      if (result) throw result;
    },
    options: {
      processName: "test-proc",
      log: (line: string) => logs.push(line),
      sleep: async (ms: number) => {
        sleeps.push(ms);
        clock += ms;
      },
      now: () => clock,
    },
  };
}

describe("isTransientConnectionError", () => {
  test.each([
    "53300",
    "57P03",
    "08006",
    "08001",
    "ECONNREFUSED",
    "ECONNRESET",
    "ETIMEDOUT",
    "ENOTFOUND",
    "EAI_AGAIN",
    "ERR_POSTGRES_CONNECTION_CLOSED",
    "ERR_POSTGRES_CONNECTION_REFUSED",
    "ERR_POSTGRES_CONNECTION_TIMEOUT",
    "ERR_POSTGRES_CONNECTION_FAILED",
  ])("%s is transient", (code) => {
    expect(isTransientConnectionError(pgError(code))).toBe(true);
  });

  test.each(["28P01", "3D000", "42P01"])("%s is not transient", (code) => {
    expect(isTransientConnectionError(pgError(code))).toBe(false);
  });

  test("recognizes plain Node and Bun.SQL error shapes", () => {
    expect(isTransientConnectionError({ code: "ECONNREFUSED" })).toBe(true);
    expect(isTransientConnectionError({ code: "ERR_POSTGRES_SERVER_ERROR", errno: "53300" })).toBe(
      true,
    );
  });

  test("finds the code on a wrapped cause", () => {
    expect(isTransientConnectionError(new Error("wrap", { cause: pgError("53300") }))).toBe(true);
  });

  test("errors without a code are not transient", () => {
    expect(isTransientConnectionError(new Error("boom"))).toBe(false);
  });
});

describe("waitUntilDatabaseReachable", () => {
  test("names the waited-for dependency in the retry log line", async () => {
    const wait = harness([pgError("ECONNREFUSED"), undefined]);
    await waitUntilDatabaseReachable(wait.ping, { ...wait.options, target: "KMS" });
    expect(wait.logs).toEqual([expect.stringContaining("[test-proc] KMS not reachable")]);
  });

  test("returns immediately when the database answers", async () => {
    const wait = harness([undefined]);
    await waitUntilDatabaseReachable(wait.ping, wait.options);
    expect(wait.calls()).toBe(1);
    expect(wait.sleeps).toEqual([]);
  });

  test("retries transient errors with doubling backoff capped at 15s, then succeeds", async () => {
    const codes = ["53300", "ECONNREFUSED", "53300", "53300", "53300"];
    const wait = harness([...codes.map(pgError), undefined]);
    await waitUntilDatabaseReachable(wait.ping, wait.options);
    expect(wait.sleeps).toEqual([1_000, 2_000, 4_000, 8_000, 15_000]);
    expect(wait.logs).toHaveLength(5);
    expect(wait.logs[0]).toBe(
      "[test-proc] database not reachable (code 53300, attempt 1), retrying in 1000ms…",
    );
  });

  test("throws a non-transient error immediately without sleeping", async () => {
    const authError = pgError("28P01");
    const wait = harness([authError, undefined]);
    await expect(waitUntilDatabaseReachable(wait.ping, wait.options)).rejects.toBe(authError);
    expect(wait.calls()).toBe(1);
    expect(wait.sleeps).toEqual([]);
  });

  test("gives up at the deadline and throws the last error", async () => {
    const lastError = pgError("53300");
    const wait = harness([lastError]);
    await expect(waitUntilDatabaseReachable(wait.ping, wait.options)).rejects.toBe(lastError);
    expect(wait.sleeps.reduce((sum, ms) => sum + ms, 0)).toBe(WAIT_FOR_DATABASE_DEADLINE_MS);
  });

  test("two sequential waits on one deadline sleep at most one window together", async () => {
    const refused = pgError("ECONNREFUSED");
    const both = harness([refused]);
    const options = { ...both.options, deadline: WAIT_FOR_DATABASE_DEADLINE_MS };

    await expect(waitUntilDatabaseReachable(both.ping, options)).rejects.toBe(refused);
    const sleepsOfFirst = [...both.sleeps];
    await expect(waitUntilDatabaseReachable(both.ping, options)).rejects.toBe(refused);

    expect(both.sleeps).toEqual(sleepsOfFirst);
    expect(both.sleeps.reduce((sum, ms) => sum + ms, 0)).toBeLessThanOrEqual(
      WAIT_FOR_DATABASE_DEADLINE_MS,
    );
  });
});

function redisDouble(status: string) {
  const emitter = new EventEmitter();
  return {
    emitter,
    redis: {
      status,
      once: (event: "ready", listener: () => void) => emitter.once(event, listener),
      off: (event: "ready", listener: () => void) => emitter.off(event, listener),
    },
  };
}

describe("waitForRedisReady", () => {
  test("returns at once when the client is already ready", async () => {
    const { redis } = redisDouble("ready");
    await expect(waitForRedisReady(redis, { processName: "t" })).resolves.toBeUndefined();
  });

  test("resolves only after the client reports ready", async () => {
    const { redis, emitter } = redisDouble("connect");
    let resolved = false;
    const wait = waitForRedisReady(redis, { processName: "t", timeoutMs: 1_000 }).then(() => {
      resolved = true;
    });
    await Promise.resolve();
    expect(resolved).toBe(false);
    emitter.emit("ready");
    await wait;
    expect(resolved).toBe(true);
    expect(emitter.listenerCount("ready")).toBe(0);
  });

  test("aborts with a message naming Redis when it never becomes ready", async () => {
    const { redis, emitter } = redisDouble("connect");
    await expect(waitForRedisReady(redis, { processName: "t", timeoutMs: 5 })).rejects.toThrow(
      /Redis not ready within 5ms \(status: connect\)/,
    );
    expect(emitter.listenerCount("ready")).toBe(0);
  });
});
