import { AdRewardFailureReasons } from "./constants.ts";
import { type AdPlacement, LimitPeriods } from "./contract.ts";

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
      /** Absent when waiting does not help (a per-subject limit has no period end). */
      readonly retryAfterMs?: number;
    };

function utcPeriodBoundsMs(per: typeof LimitPeriods.day | typeof LimitPeriods.week, nowMs: number) {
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
export function historyWindowStartMs(placement: AdPlacement, nowMs: number): number {
  if (placement.limit.per === LimitPeriods.subject) return nowMs - placement.cooldownSeconds * 1000;
  const { startMs } = utcPeriodBoundsMs(placement.limit.per, nowMs);
  return Math.min(startMs, nowMs - placement.cooldownSeconds * 1000);
}

/** An open claim holds its limit slot only if it started at this time or later. */
export function liveOpenClaimsSinceMs(nowMs: number, claimTtlMs: number): number {
  return nowMs - claimTtlMs + 1;
}

/** How many of the placement's `limit.max` slots the given claims take. */
export function usedSlots(
  placement: AdPlacement,
  claimStartsMs: readonly number[],
  nowMs: number,
  subjectClaimStartsMs: readonly number[] = [],
): number {
  if (placement.limit.per === LimitPeriods.subject) return subjectClaimStartsMs.length;
  const { startMs } = utcPeriodBoundsMs(placement.limit.per, nowMs);
  return claimStartsMs.filter((startedAt) => startedAt >= startMs).length;
}

/**
 * `claimStartsMs`: start time of every claim of this user and placement that still holds a slot
 * (for a per-subject placement only those inside the cooldown window are needed).
 * `subjectClaimStartsMs`: the claims of this user, placement and subject; used by per-subject placements.
 */
export function evaluateAllowance(
  placement: AdPlacement,
  claimStartsMs: readonly number[],
  nowMs: number,
  subjectClaimStartsMs: readonly number[] = [],
): Allowance {
  if (usedSlots(placement, claimStartsMs, nowMs, subjectClaimStartsMs) >= placement.limit.max) {
    return {
      allowed: false,
      reason: AdRewardFailureReasons.limitReached,
      ...(placement.limit.per !== LimitPeriods.subject && {
        retryAfterMs: utcPeriodBoundsMs(placement.limit.per, nowMs).endMs - nowMs,
      }),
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
