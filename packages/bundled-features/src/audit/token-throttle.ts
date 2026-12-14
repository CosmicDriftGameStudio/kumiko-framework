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

    /** Counts a refusal that gets no log row of its own; the next row takes the count over. */
    async countUnlogged(tenantId: TenantId, tokenId: string): Promise<void> {
      const key = `kumiko:token-audit:unlogged:${tenantId}:${tokenId}`;
      await redis.multi().incr(key).expire(key, HOUR_TTL_SEC).exec();
    },

    /** Reads and resets the count of refusals without a row of their own. */
    async takeUnlogged(tenantId: TenantId, tokenId: string): Promise<number> {
      const taken = await redis.getdel(`kumiko:token-audit:unlogged:${tenantId}:${tokenId}`);
      return taken === null ? 0 : Number(taken);
    },

    async bumpRejectionsPerHour(tenantId: TenantId, tokenId: string): Promise<number> {
      const key = `kumiko:token-audit:hour:${tenantId}:${tokenId}`;
      // One transaction: a crash between INCR and EXPIRE must not leave a counter without a TTL.
      // NX sets the TTL once, so the hour window is not stretched by later refusals (Redis 7+).
      const results = await redis.multi().incr(key).expire(key, HOUR_TTL_SEC, "NX").exec();
      const count = results?.[0]?.[1];
      if (typeof count !== "number") throw new Error("token throttle: INCR returned no count");
      return count;
    },
  };
}
