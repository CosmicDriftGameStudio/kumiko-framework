// Which rate limit bucket a dispatch charges, and how often: a systemScope handler has a default
// limit per tenant and handler, and one request pays once per bucket, however many it nests.
import { beforeEach, describe, expect, test } from "bun:test";
import * as z from "zod";
import { requestContext } from "../../api/request-context.ts";
import { runAuthStepOutsideTokenScope } from "../../api/request-context-scopes.ts";
import { createSystemUser, defineFeature } from "../../engine/index.ts";
import { SYSTEM_ROLE } from "../../engine/system-user.ts";
import { isKumikoError, RateLimitError } from "../../errors/index.ts";
import type {
  RateLimitConfig,
  RateLimitDecision,
  RateLimitResolver,
} from "../../rate-limit/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { pipelineStage } from "./pipeline-stage.ts";

const { admin } = TestUsers;

const charged: ({ readonly bucket: string } & RateLimitConfig)[] = [];
let userBucketIsFull = false;
beforeEach(() => {
  charged.length = 0;
  userBucketIsFull = false;
});

async function charge(bucket: string, config: RateLimitConfig): Promise<RateLimitDecision> {
  charged.push({ bucket, ...config });
  const { limit, windowSeconds } = config;
  if (userBucketIsFull && bucket.startsWith("user:")) {
    const resetAt = "1970-01-01T00:00:00.000Z";
    const full = { bucket, limit, windowSeconds, remaining: 0, retryAfterSeconds: 1, resetAt };
    throw new RateLimitError(full);
  }
  return {
    allowed: true,
    limit,
    remaining: limit - 1,
    retryAfterSeconds: 0,
    windowSeconds,
    resetAt: Temporal.Instant.fromEpochMilliseconds(0),
  };
}
const rateLimit: RateLimitResolver = {
  check: charge,
  enforce: charge,
  peek: charge,
  async enforceAll(requests) {
    const decisions: RateLimitDecision[] = [];
    for (const { bucket, config } of requests) decisions.push(await charge(bucket, config));
    return decisions;
  },
};

const access = { roles: ["Admin"] };
const LIMITS = {
  ip: { per: "ip", limit: 60, windowSeconds: 60 },
  "ip-strict": { per: "ip", limit: 5, windowSeconds: 60 },
  user: { per: "user", limit: 60, windowSeconds: 60 },
} as const;
const limitedFeature = defineFeature("limited", (r) => {
  for (const [name, limit] of Object.entries(LIMITS)) {
    r.queryHandler({
      name,
      schema: z.object({}),
      access,
      rateLimit: limit,
      handler: async () => ({ ok: true }),
    });
  }
  r.queryHandler({
    name: "outer",
    schema: z.object({ nested: z.array(z.string()) }),
    access,
    rateLimit: LIMITS.ip,
    handler: async ({ payload }, ctx) => {
      const answers: unknown[] = [];
      for (const name of payload.nested) {
        const answer = ctx.dispatch.query(`limited:query:${name}`, {});
        answers.push(
          await answer.then(
            () => 200,
            (error) => (isKumikoError(error) ? error.httpStatus : String(error)),
          ),
        );
      }
      return { answers };
    },
  });
  r.writeHandler({
    name: "touch",
    schema: z.object({}),
    access,
    rateLimit: LIMITS.user,
    handler: async () => ({ isSuccess: true, data: {} }),
  });
});
const systemFeature = defineFeature("limited-system", (r) => {
  r.systemScope();
  r.writeHandler({
    name: "explicit",
    schema: z.object({}),
    access,
    rateLimit: { per: "tenant", limit: 2, windowSeconds: 60 },
    handler: async () => ({ isSuccess: true, data: {} }),
  });
  // No limit of its own, so the default would apply.
  r.writeHandler({
    name: "for-the-system",
    schema: z.object({}),
    access: { roles: [SYSTEM_ROLE] },
    handler: async () => ({ isSuccess: true, data: { reached: true } }),
  });
});

const stage = pipelineStage({
  features: [limitedFeature, systemFeature],
  extraContext: { rateLimit },
});
const { stack } = stage;
const systemUser = createSystemUser(admin.tenantId);
const byDefault = {
  bucket: `tenant+handler:${admin.tenantId}:stage-system:write:run`,
  limit: 600,
  windowSeconds: 60,
};

describe("a handler of a systemScope feature", () => {
  test("is charged by the limit it declares", async () => {
    await stack.http.writeOk("limited-system:write:explicit", {}, admin);
    const bucket = `tenant:${admin.tenantId}`;
    expect(charged).toEqual([{ bucket, limit: 2, windowSeconds: 60 }]);
  });

  test("has a default limit per tenant and handler when it declares none", async () => {
    await stage.system.inHandler(async () => ({}));
    expect(charged).toEqual([byDefault]);
  });

  test("charges nothing for the auth step of a token request", async () => {
    const { tenantId } = admin;
    const requestId = requestContext.generateId();
    const { type, payload } = stage.system.commandOf(async () => ({}));
    const written = await requestContext.run(
      { requestId, correlationId: requestId, tenantId, patId: "token-1" },
      () =>
        runAuthStepOutsideTokenScope(tenantId, () => stack.dispatcher.write(type, payload, admin)),
    );
    expect(written).toMatchObject({ isSuccess: true });
    expect(charged).toEqual([]);
  });

  test("charges nothing for a nested write as the system user", async () => {
    const answer = await stage.system.inHandler(({ dispatch }) =>
      dispatch.writeAs(systemUser, "limited-system:write:for-the-system", {}),
    );
    expect(answer).toEqual({ reached: true });
    // Only the outer write.
    expect(charged).toEqual([byDefault]);
  });
});

describe("one request", () => {
  const chargedLimits = () =>
    charged.map(({ bucket, limit }) => `${bucket.split(":")[0]} ${limit}`);

  test.each<[string, string[], string[]]>([
    ["once for a nested query on the same bucket", ["ip"], ["ip 60"]],
    ["also the other bucket of a nested query", ["user"], ["ip 60", "user 60"]],
    ["another bucket only once", ["user", "user"], ["ip 60", "user 60"]],
    ["again for a stricter limit on the same bucket", ["ip-strict"], ["ip 60", "ip 5"]],
  ])("charges %s", async (_what, nested, limits) => {
    const { answers } = await stack.http.queryOk<{ answers: number[] }>(
      "limited:query:outer",
      { nested },
      admin,
    );
    expect(answers).toEqual(nested.map(() => 200));
    expect(chargedLimits()).toEqual(limits);
  });

  test("checks a denied bucket again on a retry", async () => {
    userBucketIsFull = true;
    const nested = { nested: ["user", "user"] };
    const outcome = await stack.http.queryOk("limited:query:outer", nested, admin);
    expect(outcome).toEqual({ answers: [429, 429] });
    expect(chargedLimits()).toEqual(["ip 60", "user 60", "user 60"]);
  });

  test("pays for each command of a batch", async () => {
    const touch = { type: "limited:write:touch", payload: {} };
    expect((await stack.http.batch([touch, touch], admin)).status).toBe(200);
    expect(chargedLimits()).toEqual(["user 60", "user 60"]);
  });
});
