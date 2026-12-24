import { beforeEach, describe, expect, test } from "bun:test";
import { InternalError, RateLimitError } from "../../errors/index.ts";
import type { RateLimitDecision } from "../resolver.ts";
import { resolverForEachTest } from "./rate-limit-stage.ts";

let now: number;
beforeEach(() => {
  now = 1_700_000_000_000;
});
const resolver = resolverForEachTest(() => now);

type Config = { limit: number; windowSeconds: number; cost?: number };

const check = (bucket: string, config: Config) => resolver().check(bucket, config);
const remaining = async (bucket: string, config: Config): Promise<number> =>
  (await resolver().peek(bucket, config)).remaining;

async function checks(times: number, bucket: string, config: Config) {
  const decisions: RateLimitDecision[] = [];
  for (let i = 0; i < times; i++) decisions.push(await check(bucket, config));
  return decisions;
}
const allowed = (decisions: readonly RateLimitDecision[]) => decisions.map((d) => d.allowed);

const rejectionOf = (attempt: Promise<unknown>): Promise<unknown> =>
  attempt.then(
    () => undefined,
    (error: unknown) => error,
  );

async function rateLimitErrorOf(attempt: Promise<unknown>): Promise<RateLimitError> {
  const error = await rejectionOf(attempt);
  if (!(error instanceof RateLimitError)) throw new Error(`no RateLimitError: ${String(error)}`);
  return error;
}

describe("the token bucket", () => {
  test("allows the limit, refuses the next request and leaves other buckets alone", async () => {
    const config = { limit: 5, windowSeconds: 60 };
    const decisions = await checks(5, "user:42", config);
    expect(allowed(decisions)).toEqual([true, true, true, true, true]);
    expect(decisions.map((d) => d.remaining)).toEqual([4, 3, 2, 1, 0]);

    const sixth = await check("user:42", config);
    expect(sixth).toMatchObject({ allowed: false, remaining: 0 });
    expect(sixth.retryAfterSeconds).toBeGreaterThan(0);
    expect(await check("user:b", config)).toMatchObject({ allowed: true, remaining: 4 });
  });

  test("half a window later half of the tokens are back", async () => {
    const config = { limit: 10, windowSeconds: 10 };
    expect(allowed(await checks(11, "refill:user", config)).at(-1)).toBe(false);
    now += 5000;
    const afterwards = await checks(6, "refill:user", config);
    expect(allowed(afterwards)).toEqual([true, true, true, true, true, false]);
  });

  test("a long idle time refills to the limit and no further", async () => {
    const config = { limit: 5, windowSeconds: 10 };
    await check("idle:user", config);
    now += 100_000;
    const afterwards = await checks(6, "idle:user", config);
    expect(allowed(afterwards)).toEqual([true, true, true, true, true, false]);
  });

  test("cost takes several tokens at once; a cost above the limit is never allowed", async () => {
    const decisions = await checks(3, "cost:user", { limit: 10, windowSeconds: 60, cost: 5 });
    expect(allowed(decisions)).toEqual([true, true, false]);
    expect(decisions.map((d) => d.remaining).slice(0, 2)).toEqual([5, 0]);
    const tooDear = await check("over:user", { limit: 5, windowSeconds: 60, cost: 10 });
    expect(tooDear.allowed).toBe(false);
  });

  test("of 100 parallel requests exactly the limit is allowed", async () => {
    const attempts = Array.from({ length: 100 }, () =>
      check("race:user", { limit: 10, windowSeconds: 60 }),
    );
    expect((await Promise.all(attempts)).filter((d) => d.allowed)).toHaveLength(10);
  });

  test("resetAt does not need a global Temporal", async () => {
    const config = { limit: 5, windowSeconds: 60 };
    const ambient = Object.getOwnPropertyDescriptor(globalThis, "Temporal");
    Reflect.deleteProperty(globalThis, "Temporal");
    try {
      const isoDate = /^\d{4}-\d{2}-\d{2}T/;
      expect(String((await check("no-ambient:user", config)).resetAt)).toMatch(isoDate);
      const peeked = await resolver().peek("no-ambient:user", config);
      expect(String(peeked.resetAt)).toMatch(isoDate);
    } finally {
      if (ambient) Object.defineProperty(globalThis, "Temporal", ambient);
    }
  });
});

describe("peek and charge", () => {
  test("peek takes no token and does not move the refill time", async () => {
    const config = { limit: 5, windowSeconds: 60 };
    await checks(2, "peek:user", config);
    for (let i = 0; i < 103; i++) expect(await remaining("peek:user", config)).toBe(3);
    expect((await check("peek:user", config)).remaining).toBe(2);
  });

  test("peek on a fresh bucket reports the full limit", async () => {
    expect(await resolver().peek("peek:fresh", { limit: 7, windowSeconds: 60 })).toMatchObject({
      allowed: true,
      remaining: 7,
      limit: 7,
      retryAfterSeconds: 0,
    });
  });

  test("charge takes tokens and does not refuse an empty bucket", async () => {
    const config = { limit: 2, windowSeconds: 60 };
    const charge = () => resolver().charge?.("charge:user", config);
    expect(await charge()).toMatchObject({ allowed: true, remaining: 1 });
    await charge();
    expect((await check("charge:user", config)).allowed).toBe(false);
    expect(await charge()).toMatchObject({ allowed: false, remaining: 0 });
    expect((await check("charge:user", config)).allowed).toBe(false);
  });
});

describe("enforce and enforceAll", () => {
  test("enforce throws a 429 with the scope of the bucket, not its key", async () => {
    const config = { limit: 1, windowSeconds: 60 };
    await resolver().enforce("enf:user", config);
    const error = await rateLimitErrorOf(resolver().enforce("enf:user", config));
    expect(error).toMatchObject({ httpStatus: 429, code: "rate_limited" });
    expect(error.details).toMatchObject({ bucket: "enf", limit: 1, windowSeconds: 60 });
    expect(error.details.retryAfterSeconds).toBeGreaterThan(0);
    expect(error.details.resetAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  test("enforceAll takes from every bucket when all have enough", async () => {
    const perUser = { limit: 3, windowSeconds: 3600 };
    const perTenant = { limit: 5, windowSeconds: 3600, cost: 2 };
    const decisions = await resolver().enforceAll([
      { bucket: "user:a", config: perUser },
      { bucket: "tenant:t", config: perTenant },
    ]);
    expect(decisions.map((d) => d.remaining)).toEqual([2, 3]);
    expect(await remaining("user:a", perUser)).toBe(2);
    expect(await remaining("tenant:t", perTenant)).toBe(3);
  });

  test("one empty bucket leaves all untouched; the longest wait is reported", async () => {
    const perUser = { limit: 5, windowSeconds: 60 };
    const perTenant = { limit: 1, windowSeconds: 3600 };
    const perIp = { limit: 1, windowSeconds: 60 };
    await resolver().enforce("tenant:t", perTenant);
    await resolver().enforce("ip:1", perIp);

    const { details } = await rateLimitErrorOf(
      resolver().enforceAll([
        { bucket: "user:a", config: perUser },
        { bucket: "ip:1", config: perIp },
        { bucket: "tenant:t", config: perTenant },
      ]),
    );
    expect(details).toMatchObject({ bucket: "tenant", windowSeconds: 3600 });
    expect(details.retryAfterSeconds).toBeGreaterThan(60);
    expect(await remaining("user:a", perUser)).toBe(5);
    expect(await remaining("ip:1", perIp)).toBe(0);
    expect(await remaining("tenant:t", perTenant)).toBe(0);
  });

  test("enforceAll answers an empty list and refuses the same bucket twice as a bug", async () => {
    expect(await resolver().enforceAll([])).toEqual([]);

    const twice = { bucket: "user:a", config: { limit: 5, windowSeconds: 60 } };
    const error = await rejectionOf(resolver().enforceAll([twice, twice]));
    expect(error).toBeInstanceOf(InternalError);
    expect(error).not.toBeInstanceOf(RateLimitError);
    expect(await remaining(twice.bucket, twice.config)).toBe(5);
  });
});
