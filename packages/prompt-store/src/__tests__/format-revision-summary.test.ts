import { describe, expect, test } from "bun:test";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { formatRevisionSummary } from "../feature.ts";

const INSTANT = getTemporal().Instant.from("2026-03-14T10:00:00Z");

describe("formatRevisionSummary", () => {
  test("joins revision, date and author when all are present", () => {
    expect(formatRevisionSummary(3, INSTANT, "Alice", "UTC")).toBe("v3 · 2026-03-14 · Alice");
  });

  test("drops the author segment instead of an 'unknown' placeholder", () => {
    expect(formatRevisionSummary(3, INSTANT, null, "UTC")).toBe("v3 · 2026-03-14");
  });

  test("drops the date segment instead of inventing one when insertedAt is unusable", () => {
    expect(formatRevisionSummary(3, undefined, "Alice", "UTC")).toBe("v3 · Alice");
    expect(formatRevisionSummary(3, "not-an-instant", "Alice", "UTC")).toBe("v3 · Alice");
  });

  test("falls back to just the revision when both date and author are unusable", () => {
    expect(formatRevisionSummary(3, undefined, null, "UTC")).toBe("v3");
  });

  test("uses the passed zone, not a hardcoded one, across a UTC-midnight boundary", () => {
    // Same instant, shortly after UTC midnight — a zone far east of UTC and a
    // zone far west of it land on different calendar dates.
    const nearMidnightUtc = getTemporal().Instant.from("2026-01-01T00:30:00Z");
    expect(formatRevisionSummary(3, nearMidnightUtc, null, "Pacific/Kiritimati")).toBe(
      "v3 · 2026-01-01",
    );
    expect(formatRevisionSummary(3, nearMidnightUtc, null, "Pacific/Honolulu")).toBe(
      "v3 · 2025-12-31",
    );
  });
});
