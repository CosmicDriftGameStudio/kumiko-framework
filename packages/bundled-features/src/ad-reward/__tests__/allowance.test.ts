import { describe, expect, test } from "bun:test";
import { evaluateAllowance } from "../allowance.ts";
import type { AdRewardPlacement } from "../options.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
// Wednesday 2026-06-03 12:00 UTC
const NOW = Date.UTC(2026, 5, 3, 12, 0, 0);
const MONDAY_START = Date.UTC(2026, 5, 1, 0, 0, 0);

const daily: AdRewardPlacement = { limit: { max: 2, per: "day" }, cooldownSeconds: 0 };
const weekly: AdRewardPlacement = { limit: { max: 2, per: "week" }, cooldownSeconds: 0 };
const cooled: AdRewardPlacement = { limit: { max: 10, per: "day" }, cooldownSeconds: 600 };

describe("evaluateAllowance", () => {
  test("allows a first claim", () => {
    expect(evaluateAllowance(daily, [], NOW)).toEqual({ allowed: true });
  });

  test("refuses at the daily limit and names the time to the next UTC midnight", () => {
    const result = evaluateAllowance(daily, [NOW - HOUR, NOW - 2 * HOUR], NOW);

    expect(result).toEqual({ allowed: false, reason: "limit_reached", retryAfterMs: 12 * HOUR });
  });

  test("yesterday's claims do not count against today", () => {
    expect(evaluateAllowance(daily, [NOW - DAY, NOW - DAY - HOUR], NOW)).toEqual({ allowed: true });
  });

  test("the week starts on Monday 00:00 UTC", () => {
    const sundayBefore = MONDAY_START - HOUR;
    expect(evaluateAllowance(weekly, [sundayBefore, sundayBefore - DAY], NOW)).toEqual({
      allowed: true,
    });
    expect(evaluateAllowance(weekly, [MONDAY_START + HOUR, NOW - DAY], NOW)).toEqual({
      allowed: false,
      reason: "limit_reached",
      retryAfterMs: MONDAY_START + 7 * DAY - NOW,
    });
  });

  test("the cooldown runs from the latest claim and also across midnight", () => {
    const justBeforeMidnight = Date.UTC(2026, 5, 3, 23, 55, 0);
    const justAfterMidnight = justBeforeMidnight + 7 * MINUTE;

    expect(evaluateAllowance(cooled, [justBeforeMidnight], justAfterMidnight)).toEqual({
      allowed: false,
      reason: "cooldown",
      retryAfterMs: 3 * MINUTE,
    });
    expect(
      evaluateAllowance(cooled, [justBeforeMidnight], justBeforeMidnight + 10 * MINUTE),
    ).toEqual({
      allowed: true,
    });
  });
});
