import type {
  RateLimitBucketRequest,
  RateLimitConfig,
  RateLimitDecision,
  RateLimitResolver,
} from "@cosmicdrift/kumiko-types/rate-limit-types";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import type { Redis } from "ioredis";
import { InternalError, RateLimitError } from "../errors/index.ts";
import { RedisKeys } from "../pipeline/redis-keys.ts";
import { toPublicBucketName } from "./bucket.ts";

// Token-Bucket rate limiter, atomic via Redis Lua. One round-trip per
// check — the script computes the bucket state inline and either deducts
// or rejects.
//
// Why Token Bucket: bursts are allowed up to `limit`, refill is steady
// at `limit / windowSeconds` per second. Sliding window would be more
// fair but needs more Redis ops; fixed window is simpler but gives 2x
// burst at boundaries. Token Bucket sits in the right trade-off zone.
//
// Storage layout per bucket:
//   <key> hash with two fields:
//     tokens  — float, current tokens in the bucket
//     ts      — last refill timestamp (ms since epoch)
//   TTL = 2 × windowSeconds (long enough to not lose state across refill,
//         short enough to clean up dead buckets)
//
// The Lua script does: load → refill based on elapsed time → check cost
// → deduct or reject. Returns [allowed, remaining, resetAfterMs].

// KEYS[1] — bucket key
// ARGV[1] — limit (max tokens)
// ARGV[2] — refillRatePerMs (limit / (windowSeconds * 1000))
// ARGV[3] — cost (tokens to deduct, default 1)
// ARGV[4] — nowMs (server time, passed in for testability + drift safety)
// ARGV[5] — ttlSeconds (key TTL)
// ARGV[6] — floor (1 = charge: deduct even when short, clamped at 0, never refused)
//
// Returns: { allowed (1|0), remainingTokens (int floor), retryAfterMs (int) }
//
// The peek script (TOKEN_BUCKET_PEEK_LUA) below is the same logic minus
// the HMSET — used by ops queries to inspect a bucket without nudging
// the refill timestamp. Two scripts so neither has to grow a "writeback"
// flag and a state-machine.
const TOKEN_BUCKET_LUA = `
local key = KEYS[1]
local limit = tonumber(ARGV[1])
local refillRatePerMs = tonumber(ARGV[2])
local cost = tonumber(ARGV[3])
local nowMs = tonumber(ARGV[4])
local ttl = tonumber(ARGV[5])
local floor = tonumber(ARGV[6]) == 1

local data = redis.call('HMGET', key, 'tokens', 'ts')
local tokens = tonumber(data[1])
local ts = tonumber(data[2])

if tokens == nil then
  tokens = limit
  ts = nowMs
else
  local elapsed = math.max(0, nowMs - ts)
  tokens = math.min(limit, tokens + elapsed * refillRatePerMs)
  ts = nowMs
end

local allowed = 0
local retryAfterMs = 0
if tokens >= cost then
  tokens = tokens - cost
  allowed = 1
elseif floor then
  tokens = 0
else
  -- Time until enough tokens accumulate to satisfy this request.
  local deficit = cost - tokens
  retryAfterMs = math.ceil(deficit / refillRatePerMs)
end

redis.call('HMSET', key, 'tokens', tokens, 'ts', ts)
redis.call('EXPIRE', key, ttl)

return { allowed, math.floor(tokens), retryAfterMs }
`;

// Read-only peek. Same refill maths, but writes nothing back — the
// bucket state at peek time stays identical to the state the next real
// check() would see. Used by ops/status queries that must not deduct
// tokens or shift the refill timestamp.
//
// KEYS[1] — bucket key
// ARGV[1] — limit
// ARGV[2] — refillRatePerMs
// ARGV[3] — nowMs
//
// Returns: { remainingTokens (int floor), retryAfterMs (int — until 1 token available) }
const TOKEN_BUCKET_PEEK_LUA = `
local key = KEYS[1]
local limit = tonumber(ARGV[1])
local refillRatePerMs = tonumber(ARGV[2])
local nowMs = tonumber(ARGV[3])

local data = redis.call('HMGET', key, 'tokens', 'ts')
local tokens = tonumber(data[1])
local ts = tonumber(data[2])

if tokens == nil then
  tokens = limit
else
  local elapsed = math.max(0, nowMs - ts)
  tokens = math.min(limit, tokens + elapsed * refillRatePerMs)
end

local retryAfterMs = 0
if tokens < 1 then
  retryAfterMs = math.ceil((1 - tokens) / refillRatePerMs)
end

return { math.floor(tokens), retryAfterMs }
`;

// All-or-nothing variant for several buckets. Every bucket is refilled and
// checked first; tokens are deducted only when each one has enough, so a
// rejected request charges no bucket. Multi-key EVAL needs all keys in one
// hash slot on Redis Cluster; the framework uses standalone Redis.
//
// KEYS[i]  — bucket keys
// ARGV[1]  — nowMs
// ARGV[2 + 4(i-1) .. 5 + 4(i-1)] — limit, refillRatePerMs, cost, ttlSeconds of KEYS[i]
//
// Returns the flat list { allAllowed (1|0), remaining_1, retryAfterMs_1, remaining_2, ... }.
// retryAfterMs_i is 0 for buckets that had enough tokens.
const TOKEN_BUCKET_ALL_LUA = `
local nowMs = tonumber(ARGV[1])
local count = #KEYS
local tokens = {}
local costs = {}
local retries = {}
local allAllowed = 1

for i = 1, count do
  local base = 2 + (i - 1) * 4
  local limit = tonumber(ARGV[base])
  local refillRatePerMs = tonumber(ARGV[base + 1])
  costs[i] = tonumber(ARGV[base + 2])

  local data = redis.call('HMGET', KEYS[i], 'tokens', 'ts')
  local current = tonumber(data[1])
  local ts = tonumber(data[2])
  if current == nil then
    current = limit
  else
    local elapsed = math.max(0, nowMs - ts)
    current = math.min(limit, current + elapsed * refillRatePerMs)
  end
  tokens[i] = current

  if current >= costs[i] then
    retries[i] = 0
  else
    retries[i] = math.ceil((costs[i] - current) / refillRatePerMs)
    allAllowed = 0
  end
end

local result = { allAllowed }
for i = 1, count do
  if allAllowed == 1 then
    tokens[i] = tokens[i] - costs[i]
  end
  local base = 2 + (i - 1) * 4
  redis.call('HMSET', KEYS[i], 'tokens', tokens[i], 'ts', nowMs)
  redis.call('EXPIRE', KEYS[i], tonumber(ARGV[base + 3]))
  result[#result + 1] = math.floor(tokens[i])
  result[#result + 1] = retries[i]
end

return result
`;

export type {
  RateLimitBucketRequest,
  RateLimitConfig,
  RateLimitDecision,
  RateLimitResolver,
} from "@cosmicdrift/kumiko-types/rate-limit-types";

export type RateLimitResolverOptions = {
  readonly redis: Redis;
  // Override the prefix for tests. Production uses RedisKeys.rateLimit.
  readonly keyPrefix?: string;
  // Override the time source for tests. Production uses Date.now().
  readonly nowMs?: () => number;
};

type LuaResult = readonly [number, number, number];

// We register the script once per Redis client via defineCommand so each
// check is a single round-trip with the script already cached on the
// server (ioredis falls back to LOADing the script if the SHA is
// missing). Using defineCommand also keeps the call-site idiomatic
// (`redis.kumikoRateLimit(...)`) instead of building raw protocol calls.
type CommandClient = Redis & {
  kumikoRateLimit(
    key: string,
    limit: string,
    refillRatePerMs: string,
    cost: string,
    nowMs: string,
    ttlSeconds: string,
    floor: string,
  ): Promise<LuaResult>;
  kumikoRateLimitPeek(
    key: string,
    limit: string,
    refillRatePerMs: string,
    nowMs: string,
  ): Promise<readonly [number, number]>;
  // No fixed numberOfKeys: the first argument is the key count, then keys, then ARGV.
  kumikoRateLimitAll(keyCount: number, ...keysThenArgs: string[]): Promise<readonly number[]>;
};

const REGISTERED = new WeakSet<Redis>();

function ensureCommand(redis: Redis): CommandClient {
  if (!REGISTERED.has(redis)) {
    redis.defineCommand("kumikoRateLimit", {
      numberOfKeys: 1,
      lua: TOKEN_BUCKET_LUA,
    });
    redis.defineCommand("kumikoRateLimitPeek", {
      numberOfKeys: 1,
      lua: TOKEN_BUCKET_PEEK_LUA,
    });
    redis.defineCommand("kumikoRateLimitAll", { lua: TOKEN_BUCKET_ALL_LUA });
    REGISTERED.add(redis);
  }
  return redis as CommandClient; // @cast-boundary engine-bridge
}

// ioredis queues commands while reconnecting; waiting out commandTimeout per request would
// stall every caller, so a non-ready connection counts as a failure immediately.
function assertRedisReady(redis: Redis): void {
  if (redis.status !== "ready") {
    throw new Error(`rate-limit redis connection not ready (status: ${redis.status})`);
  }
}

export function createRateLimitResolver(opts: RateLimitResolverOptions): RateLimitResolver {
  const client = ensureCommand(opts.redis);
  const prefix = opts.keyPrefix ?? RedisKeys.rateLimit;
  const now = opts.nowMs ?? (() => Date.now());

  async function deduct(
    bucket: string,
    config: RateLimitConfig,
    floor: boolean,
  ): Promise<RateLimitDecision> {
    assertRedisReady(opts.redis);
    const cost = config.cost ?? 1;
    const refillRatePerMs = config.limit / (config.windowSeconds * 1000);
    const ttlSeconds = Math.max(1, config.windowSeconds * 2);
    const nowMs = now();

    const [allowedFlag, remaining, retryAfterMs] = await client.kumikoRateLimit(
      `${prefix}${bucket}`,
      String(config.limit),
      String(refillRatePerMs),
      String(cost),
      String(nowMs),
      String(ttlSeconds),
      floor ? "1" : "0",
    );

    const retryAfterSeconds = Math.ceil(retryAfterMs / 1000);
    const resetAt = Temporal.Instant.fromEpochMilliseconds(nowMs + retryAfterMs);

    return {
      allowed: allowedFlag === 1,
      limit: config.limit,
      remaining,
      retryAfterSeconds,
      windowSeconds: config.windowSeconds,
      resetAt,
    };
  }

  const check = (bucket: string, config: RateLimitConfig) => deduct(bucket, config, false);
  const charge = (bucket: string, config: RateLimitConfig) => deduct(bucket, config, true);

  async function enforce(bucket: string, config: RateLimitConfig): Promise<RateLimitDecision> {
    const decision = await check(bucket, config);
    if (decision.allowed) return decision;
    throw new RateLimitError({
      bucket: toPublicBucketName(bucket),
      limit: decision.limit,
      windowSeconds: decision.windowSeconds,
      remaining: decision.remaining,
      retryAfterSeconds: decision.retryAfterSeconds,
      resetAt: decision.resetAt.toString(),
    });
  }

  async function enforceAll(
    requests: readonly RateLimitBucketRequest[],
  ): Promise<readonly RateLimitDecision[]> {
    if (requests.length === 0) return [];
    assertRedisReady(opts.redis);
    const nowMs = now();
    const keys = requests.map(({ bucket }) => `${prefix}${bucket}`);
    // The script writes each key back once, so a repeated key would deduct only one of its costs.
    const duplicate = keys.find((key, index) => keys.indexOf(key) !== index);
    if (duplicate !== undefined) {
      throw new InternalError({
        message: `enforceAll received the bucket "${duplicate.slice(prefix.length)}" more than once — merge the requests into one.`,
      });
    }
    const perBucketArgs = requests.flatMap(({ config }) => [
      String(config.limit),
      String(config.limit / (config.windowSeconds * 1000)),
      String(config.cost ?? 1),
      String(Math.max(1, config.windowSeconds * 2)),
    ]);

    const [allAllowedFlag, ...flat] = await client.kumikoRateLimitAll(
      keys.length,
      ...keys,
      String(nowMs),
      ...perBucketArgs,
    );

    const outcomes = requests.map(({ bucket, config }, index) => {
      const retryAfterMs = flat[index * 2 + 1] ?? 0;
      const decision: RateLimitDecision = {
        allowed: retryAfterMs === 0,
        limit: config.limit,
        remaining: flat[index * 2] ?? 0,
        retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
        windowSeconds: config.windowSeconds,
        resetAt: Temporal.Instant.fromEpochMilliseconds(nowMs + retryAfterMs),
      };
      return { bucket, retryAfterMs, decision };
    });
    if (allAllowedFlag === 1) return outcomes.map(({ decision }) => decision);

    const rejected = outcomes.reduce((worst, outcome) =>
      outcome.retryAfterMs > worst.retryAfterMs ? outcome : worst,
    );
    throw new RateLimitError({
      bucket: toPublicBucketName(rejected.bucket),
      limit: rejected.decision.limit,
      windowSeconds: rejected.decision.windowSeconds,
      remaining: rejected.decision.remaining,
      retryAfterSeconds: rejected.decision.retryAfterSeconds,
      resetAt: rejected.decision.resetAt.toString(),
    });
  }

  async function peek(
    bucket: string,
    config: Omit<RateLimitConfig, "cost">,
  ): Promise<RateLimitDecision> {
    assertRedisReady(opts.redis);
    const refillRatePerMs = config.limit / (config.windowSeconds * 1000);
    const nowMs = now();

    const [remaining, retryAfterMs] = await client.kumikoRateLimitPeek(
      `${prefix}${bucket}`,
      String(config.limit),
      String(refillRatePerMs),
      String(nowMs),
    );

    const retryAfterSeconds = Math.ceil(retryAfterMs / 1000);
    const resetAt = Temporal.Instant.fromEpochMilliseconds(nowMs + retryAfterMs);

    return {
      // peek doesn't deduct, so a "would-be" allowed flag is meaningful:
      // true iff at least one token is available right now.
      allowed: remaining >= 1,
      limit: config.limit,
      remaining,
      retryAfterSeconds,
      windowSeconds: config.windowSeconds,
      resetAt,
    };
  }

  return { check, charge, enforce, enforceAll, peek };
}
