import { describe, expect, test } from "bun:test";
import { evaluateAllowance } from "../allowance.ts";
import type { AdPlacement } from "../contract.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
// Wednesday 2026-06-03 12:00 UTC
const NOW = Date.UTC(2026, 5, 3, 12, 0, 0);
const MONDAY_START = Date.UTC(2026, 5, 1, 0, 0, 0);

const adUnitIds = { ios: null, android: null };
const daily: AdPlacement = { limit: { max: 2, per: "day" }, cooldownSeconds: 0, adUnitIds };
const weekly: AdPlacement = { limit: { max: 2, per: "week" }, cooldownSeconds: 0, adUnitIds };
const cooled: AdPlacement = { limit: { max: 10, per: "day" }, cooldownSeconds: 600, adUnitIds };

const perSubject: AdPlacement = {
  limit: { max: 1, per: "subject" },
  cooldownSeconds: 600,
  adUnitIds,
};

describe("evaluateAllowance", () => {
  test("a per-subject limit has no period and no retry time", () => {
    const longAgo = NOW - 400 * DAY;

    expect(evaluateAllowance(perSubject, [], NOW, [longAgo])).toEqual({
      allowed: false,
      reason: "limit_reached",
    });
    expect(evaluateAllowance(perSubject, [], NOW, [])).toEqual({ allowed: true });
  });

  test("the cooldown of a per-subject placement counts claims of other subjects", () => {
    expect(evaluateAllowance(perSubject, [NOW - MINUTE], NOW, [])).toEqual({
      allowed: false,
      reason: "cooldown",
      retryAfterMs: 9 * MINUTE,
    });
  });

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
