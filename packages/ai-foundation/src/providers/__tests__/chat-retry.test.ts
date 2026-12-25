// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import { MAX_RETRY_WAIT_MS, retryWaitMs, withChatRetries } from "../chat-retry.ts";
import { ProviderCallNotSentError } from "../provider-failure.ts";

function httpFault(status: number, headers?: Record<string, string>): Error {
  return Object.assign(new Error("fault"), {
    status,
    ...(headers !== undefined && { headers: new Headers(headers) }),
  });
}

const serverFault = (retryAfterMs: string) => httpFault(503, { "retry-after-ms": retryAfterMs });

describe("retryWaitMs", () => {
  const withHeaders = (headers: Record<string, string>) => ({ headers: new Headers(headers) });

  test("caps a long Retry-After at the maximum wait", () => {
    expect(retryWaitMs(withHeaders({ "retry-after": "7" }), 0)).toBe(MAX_RETRY_WAIT_MS);
    expect(retryWaitMs(withHeaders({ "retry-after-ms": "60000" }), 0)).toBe(MAX_RETRY_WAIT_MS);
  });

  test("prefers retry-after-ms and honors a short Retry-After", () => {
    expect(retryWaitMs(withHeaders({ "retry-after-ms": "0", "retry-after": "3" }), 0)).toBe(0);
    expect(retryWaitMs(withHeaders({ "retry-after": "2" }), 1)).toBe(2000);
  });

  test("falls back to a doubling backoff without a usable header", () => {
    expect(retryWaitMs(new Error("x"), 0)).toBe(500);
    expect(retryWaitMs(withHeaders({ "retry-after": "soon" }), 1)).toBe(1000);
    expect(retryWaitMs({ headers: { "retry-after": "1" } }, 0)).toBe(500);
    expect(retryWaitMs(new Error("x"), 10)).toBe(MAX_RETRY_WAIT_MS);
  });
});

describe("withChatRetries deadline", () => {
  afterEach(() => {
    setSystemTime();
  });

  test("a retry only gets the time the first attempt left over", async () => {
    const budgets: number[] = [];
    await withChatRetries(
      async (remainingMs) => {
        budgets.push(remainingMs);
        if (budgets.length === 1) {
          setSystemTime(new Date(Date.now() + 60));
          throw serverFault("0");
        }
        return "ok";
      },
      { signal: undefined, totalTimeoutMs: 1000 },
    );
    expect(budgets[0]).toBeLessThanOrEqual(1000);
    expect(budgets[1]).toBeLessThanOrEqual(940);
  });

  test("no retry is started when the wait would use up the deadline", async () => {
    let attempts = 0;
    const result = withChatRetries(
      async () => {
        attempts++;
        throw serverFault("5000");
      },
      { signal: undefined, totalTimeoutMs: 1000 },
    );
    await expect(result).rejects.toThrow("fault");
    expect(attempts).toBe(1);
  });
});

describe("withChatRetries failure classes", () => {
  test("a 429 is never retried", async () => {
    let attempts = 0;
    const result = withChatRetries(
      async () => {
        attempts++;
        throw httpFault(429, { "retry-after-ms": "0" });
      },
      { signal: undefined, totalTimeoutMs: 1000 },
    );
    await expect(result).rejects.toThrow("fault");
    expect(attempts).toBe(1);
  });

  test("a persistent server fault stops after the retry budget", async () => {
    let attempts = 0;
    const result = withChatRetries(
      async () => {
        attempts++;
        throw serverFault("0");
      },
      { signal: undefined, totalTimeoutMs: 1000 },
    );
    await expect(result).rejects.toThrow("fault");
    expect(attempts).toBe(3);
  });

  test("an error without a status is retried only when the adapter calls it a connection error", async () => {
    const dropped = () =>
      Object.assign(new Error("dropped"), { headers: new Headers({ "retry-after-ms": "0" }) });
    let withoutPredicate = 0;
    await expect(
      withChatRetries(
        async () => {
          withoutPredicate++;
          throw dropped();
        },
        { signal: undefined, totalTimeoutMs: 1000 },
      ),
    ).rejects.toThrow("dropped");
    expect(withoutPredicate).toBe(1);

    let attempts = 0;
    const result = await withChatRetries(
      async () => {
        attempts++;
        if (attempts === 1) throw dropped();
        return "ok";
      },
      { signal: undefined, totalTimeoutMs: 1000, isRetryableConnectionError: () => true },
    );
    expect(result).toBe("ok");
    expect(attempts).toBe(2);
  });

  test("a signal aborted before the wait rejects as not sent", async () => {
    const controller = new AbortController();
    controller.abort();
    let attempts = 0;
    const result = withChatRetries(
      async () => {
        attempts++;
        throw serverFault("0");
      },
      { signal: controller.signal, totalTimeoutMs: 1000 },
    );
    await expect(result).rejects.toBeInstanceOf(ProviderCallNotSentError);
    expect(attempts).toBe(1);
  });
});
