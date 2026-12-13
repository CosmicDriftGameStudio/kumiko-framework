import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import type { Redis } from "ioredis";

const LOG_SLOT_TTL_SEC = 60;
const HOUR_TTL_SEC = 3600;

// Redis, not process memory: with several pods the per-minute slot and the hourly counter must be
// shared, or every pod would log and count on its own.
export function createTokenThrottle(redis: Redis) {
  return {
    /** True for the first refusal of a token and reason in a minute; that one gets a log row. */
    async claimRejectionLogSlot(
      tenantId: TenantId,
      tokenId: string,
      reason: string,
    ): Promise<boolean> {
      const key = `kumiko:token-audit:slot:${tenantId}:${tokenId}:${reason}`;
      return (await redis.set(key, "1", "EX", LOG_SLOT_TTL_SEC, "NX")) === "OK";
    },

    async bumpRejectionsPerHour(tenantId: TenantId, tokenId: string): Promise<number> {
      const key = `kumiko:token-audit:hour:${tenantId}:${tokenId}`;
      const count = await redis.incr(key);
      if (count === 1) await redis.expire(key, HOUR_TTL_SEC);
      return count;
    },
  };
}
