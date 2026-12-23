import { describe, expect, test } from "bun:test";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { defineFeature } from "../../engine/index.ts";
import { RateLimitError } from "../../errors/index.ts";
import type {
  RateLimitConfig,
  RateLimitDecision,
  RateLimitResolver,
} from "../../rate-limit/index.ts";
import { createTestUser, testTenantId } from "../../seeding/seed-users.ts";

const recorded: Array<{ bucket: string; config: RateLimitConfig }> = [];

function allow(config: RateLimitConfig): RateLimitDecision {
  return {
    allowed: true,
    limit: config.limit,
    remaining: config.limit - 1,
    retryAfterSeconds: 0,
    windowSeconds: config.windowSeconds,
    // @cast-boundary test-fixture — resetAt is never read by the assertions below
    resetAt: undefined as unknown as RateLimitDecision["resetAt"],
  };
}

let denyUserBucket = false;

const resolver: RateLimitResolver = {
  check: async (_bucket, config) => allow(config),
  enforce: async (bucket, config) => {
    recorded.push({ bucket, config });
    if (denyUserBucket && bucket.startsWith("user:")) {
      throw new RateLimitError({
        bucket,
        limit: config.limit,
        windowSeconds: config.windowSeconds,
        remaining: 0,
        retryAfterSeconds: 1,
        resetAt: "1970-01-01T00:00:00.000Z",
      });
    }
    return allow(config);
  },
  enforceAll: async (requests) => {
    const decisions: RateLimitDecision[] = [];
    for (const { bucket, config } of requests) {
      decisions.push(await resolver.enforce(bucket, config));
    }
    return decisions;
  },
  peek: async (_bucket, config) => allow(config),
};

const ipLimit = { per: "ip", limit: 60, windowSeconds: 60 } as const;

const userLimit = { per: "user", limit: 60, windowSeconds: 60 } as const;

const nestedFeature = defineFeature("rl-nested", (r) => {
  function leafQuery(name: string, rateLimit: RateLimitConfig & { per: "ip" | "user" }) {
    r.queryHandler({
      name,
      schema: z.object({}),
      handler: async () => ({ ok: true }),
      access: { roles: ["Admin"] },
      rateLimit,
    });
  }
  function outerQuery(name: string, nested: string) {
    r.queryHandler({
      name,
      schema: z.object({}),
      handler: async (_event, ctx) => ({
        inner: await ctx.dispatch.query(`rl-nested:query:${nested}`, {}),
      }),
      access: { roles: ["Admin"] },
      rateLimit: ipLimit,
    });
  }

  leafQuery("inner-ip", ipLimit);
  leafQuery("inner-user", userLimit);
  leafQuery("inner-ip-strict", { per: "ip", limit: 5, windowSeconds: 60 });
  outerQuery("outer-same-bucket", "inner-ip");
  outerQuery("outer-other-bucket", "inner-user");
  outerQuery("outer-stricter-nested", "inner-ip-strict");
  r.queryHandler({
    name: "outer-retry-after-denial",
    schema: z.object({}),
    handler: async (_event, ctx) => {
      const outcomes: boolean[] = [];
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          await ctx.dispatch.query("rl-nested:query:inner-user", {});
          outcomes.push(true);
        } catch {
          outcomes.push(false);
        }
      }
      return { outcomes };
    },
    access: { roles: ["Admin"] },
    rateLimit: ipLimit,
  });
  r.writeHandler({
    name: "touch",
    schema: z.object({}),
    handler: async () => ({ isSuccess: true as const, data: {} }),
    access: { roles: ["Admin"] },
    rateLimit: userLimit,
  });
});

const admin = createTestUser({ tenantId: testTenantId(9301), roles: ["Admin"] });

const stack = setupTestStackForSuite(() => ({
  features: [nestedFeature],
  extraContext: { rateLimit: resolver },
}));

const chargedScopes = () => recorded.map((entry) => entry.bucket.split(":")[0]);

async function runQuery(handler: string): Promise<void> {
  recorded.length = 0;
  const res = await stack.http.query(`rl-nested:query:${handler}`, {}, admin);
  expect(res.status).toBe(200);
}

describe("rate limit counts a request once per bucket, however many handlers it nests", () => {
  test("a nested query hitting the same bucket costs no second token", async () => {
    await runQuery("outer-same-bucket");
    expect(chargedScopes()).toEqual(["ip"]);
  });

  test("a nested query with a different bucket is still limited on its own bucket", async () => {
    await runQuery("outer-other-bucket");
    expect(chargedScopes().sort()).toEqual(["ip", "user"]);
  });

  test("each command of a batch is its own entry dispatch and charges its bucket", async () => {
    recorded.length = 0;
    const res = await stack.http.batch(
      [
        { type: "rl-nested:write:touch", payload: {} },
        { type: "rl-nested:write:touch", payload: {} },
      ],
      admin,
    );
    expect(res.status).toBe(200);
    expect(chargedScopes()).toEqual(["user", "user"]);
  });

  test("a nested call with a stricter limit on the same bucket is still enforced", async () => {
    await runQuery("outer-stricter-nested");
    expect(recorded.map((entry) => entry.config.limit)).toEqual([60, 5]);
  });

  test("a denied nested check is not remembered: a retry in the same request is checked again", async () => {
    denyUserBucket = true;
    try {
      await runQuery("outer-retry-after-denial");
      expect(recorded.filter((entry) => entry.bucket.startsWith("user:"))).toHaveLength(2);
    } finally {
      denyUserBucket = false;
    }
  });
});
