import { describe, expect, test } from "bun:test";
import { BunAuditUnavailableError, retryWhileUnavailable } from "../_lib/security-audit";

function unavailable(): BunAuditUnavailableError {
  return new BunAuditUnavailableError(new Uint8Array(), new Uint8Array(), 0);
}

type Options = Parameters<typeof retryWhileUnavailable>[1];
const BASE: Options = { attempts: 3, delayMs: 0, timeoutMs: 60_000, sleep: async () => {} };

/** Runs `attempt` under the retry loop and records the budget handed to every call. */
function retry(attempt: (budgetMs: number) => string | undefined, options: Partial<Options> = {}) {
  const budgets: number[] = [];
  const result = retryWhileUnavailable(
    async (budgetMs) => {
      budgets.push(budgetMs);
      const value = attempt(budgetMs);
      if (value === undefined) throw unavailable();
      return value;
    },
    { ...BASE, ...options },
  );
  return { result, budgets };
}

describe("retryWhileUnavailable", () => {
  test("3 failed attempts → error after 3 attempts", async () => {
    const { result, budgets } = retry(() => undefined, { delayMs: 10 });
    await expect(result).rejects.toBeInstanceOf(BunAuditUnavailableError);
    expect(budgets).toHaveLength(3);
  });

  test("Success on the 2nd attempt → result + exactly 1 sleep", async () => {
    let calls = 0;
    let sleeps = 0;
    const { result, budgets } = retry(() => (++calls < 2 ? undefined : "ok"), {
      delayMs: 10,
      sleep: async () => {
        sleeps++;
      },
    });
    expect(await result).toBe("ok");
    expect(budgets).toHaveLength(2);
    expect(sleeps).toBe(1);
  });

  test("Non-Unavailable error → 1 attempt, no retry", async () => {
    const { result, budgets } = retry(
      () => {
        throw new Error("real parse error");
      },
      { delayMs: 10 },
    );
    await expect(result).rejects.toThrow("real parse error");
    expect(budgets).toHaveLength(1);
  });

  test("Timeout budget exhausted before an attempt → error without another call", async () => {
    let now = 0;
    const { result, budgets } = retry(
      () => {
        now += 100_000;
        return undefined;
      },
      { delayMs: 10, timeoutMs: 50_000, now: () => now },
    );
    await expect(result).rejects.toThrow(/timeout budget/);
    expect(budgets).toHaveLength(1);
  });

  test("a quick failure leaves the next attempt nearly the entire budget, not a third", async () => {
    let now = 0;
    const { result, budgets } = retry(
      () => {
        now += 1_000; // fails fast, like a 503
        return undefined;
      },
      { timeoutMs: 90_000, now: () => now },
    );
    await expect(result).rejects.toBeInstanceOf(BunAuditUnavailableError);
    expect(budgets).toEqual([90_000, 89_000, 88_000]);
  });

  test("a hanging attempt consumes the entire budget → no further attempt", async () => {
    let now = 0;
    const { result, budgets } = retry(
      (budgetMs) => {
        now += budgetMs; // hangs for its whole allotted budget
        return undefined;
      },
      {
        timeoutMs: 90_000,
        now: () => now,
        sleep: async (ms) => {
          now += ms;
        },
      },
    );
    await expect(result).rejects.toThrow(/timeout budget/);
    expect(budgets).toHaveLength(1);
    expect(now).toBeLessThanOrEqual(90_000);
  });

  test("Budget exhausted → stderr from the last Unavailable error remains in the error message", async () => {
    let now = 0;
    const stderr = "error: POST https://registry.npmjs.org/-/npm/v1/security/advisories/bulk - 503";
    const { result, budgets } = retry(
      () => {
        now += 5_000;
        throw new BunAuditUnavailableError(new Uint8Array(), new TextEncoder().encode(stderr), 1);
      },
      { timeoutMs: 5_000, now: () => now },
    );
    await expect(result).rejects.toThrow(/503/);
    expect(budgets).toHaveLength(1);
  });

  test("Timeout-caused kill is shown in the message as a timeout, not a network error", async () => {
    const { result } = retry(
      () => {
        throw new BunAuditUnavailableError(new Uint8Array(), new Uint8Array(), undefined, 45_000);
      },
      { attempts: 1 },
    );
    const error: unknown = await result.catch((err: unknown) => err);
    expect(error).toBeInstanceOf(BunAuditUnavailableError);
    expect(String(error)).toMatch(/killed after exceeding its 45000ms timeout/);
    expect(String(error)).not.toMatch(/network\/registry/);
  });
});
