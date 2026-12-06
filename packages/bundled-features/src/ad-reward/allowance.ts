import { AdRewardFailureReasons } from "./constants.ts";
import { type AdRewardPlacement, LimitPeriods } from "./options.ts";

const MS_PER_DAY = 24 * 60 * 60_000;
const DAYS_PER_WEEK = 7;
// 1970-01-01 was a Thursday, so (epochDay + 3) % 7 counts days since Monday.
const EPOCH_WEEKDAY_OFFSET = 3;

export type Allowance =
  | { readonly allowed: true }
  | {
      readonly allowed: false;
      readonly reason:
        | typeof AdRewardFailureReasons.limitReached
        | typeof AdRewardFailureReasons.cooldown;
      readonly retryAfterMs: number;
    };

function utcPeriodBoundsMs(per: AdRewardPlacement["limit"]["per"], nowMs: number) {
  const epochDay = Math.floor(nowMs / MS_PER_DAY);
  if (per === LimitPeriods.day) {
    return { startMs: epochDay * MS_PER_DAY, endMs: (epochDay + 1) * MS_PER_DAY };
  }
  const weekStartDay = epochDay - ((epochDay + EPOCH_WEEKDAY_OFFSET) % DAYS_PER_WEEK);
  return {
    startMs: weekStartDay * MS_PER_DAY,
    endMs: (weekStartDay + DAYS_PER_WEEK) * MS_PER_DAY,
  };
}

/** Claims that started earlier can neither count toward the period limit nor hold the cooldown. */
export function historyWindowStartMs(placement: AdRewardPlacement, nowMs: number): number {
  const { startMs } = utcPeriodBoundsMs(placement.limit.per, nowMs);
  return Math.min(startMs, nowMs - placement.cooldownSeconds * 1000);
}

/** `claimStartsMs`: start time of every claim of this user and placement that still holds a slot. */
export function evaluateAllowance(
  placement: AdRewardPlacement,
  claimStartsMs: readonly number[],
  nowMs: number,
): Allowance {
  const { startMs, endMs } = utcPeriodBoundsMs(placement.limit.per, nowMs);
  const usedInPeriod = claimStartsMs.filter((startedAt) => startedAt >= startMs).length;
  if (usedInPeriod >= placement.limit.max) {
    return {
      allowed: false,
      reason: AdRewardFailureReasons.limitReached,
      retryAfterMs: endMs - nowMs,
    };
  }
  if (placement.cooldownSeconds > 0 && claimStartsMs.length > 0) {
    const cooldownEndMs = Math.max(...claimStartsMs) + placement.cooldownSeconds * 1000;
    if (cooldownEndMs > nowMs) {
      return {
        allowed: false,
        reason: AdRewardFailureReasons.cooldown,
        retryAfterMs: cooldownEndMs - nowMs,
      };
    }
  }
  return { allowed: true };
}
