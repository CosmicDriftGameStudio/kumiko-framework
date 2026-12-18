import { describe, expect, test } from "bun:test";
import { formatClockOrDateTime, formatRelativeTime } from "../../headless/format/relative-time.ts";
import { relativeTickIntervalMs } from "../relative-time.ts";

const NOW = 1_700_000_000_000;
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe("formatRelativeTime", () => {
  test.each([
    [0, "now"],
    [-5 * SECOND, "5 seconds ago"],
    [-59 * SECOND, "59 seconds ago"],
    [-60 * SECOND, "1 minute ago"],
    [-5 * MINUTE, "5 minutes ago"],
    [-59 * MINUTE - 40 * SECOND, "1 hour ago"],
    [-3 * HOUR, "3 hours ago"],
    [-DAY, "yesterday"],
    [-3 * DAY, "3 days ago"],
  ])("past %p ms from now reads %p", (offsetMs, expected) => {
    expect(formatRelativeTime(NOW + offsetMs, NOW, "en")).toBe(expected);
  });

  test("shows date and time instead of crashing where Intl.RelativeTimeFormat is missing", () => {
    const original = Intl.RelativeTimeFormat;
    Reflect.deleteProperty(Intl, "RelativeTimeFormat");
    try {
      const text = formatRelativeTime(NOW - 3 * HOUR, NOW, "en", { timeZone: "UTC" });
      expect(text).toBe(
        new Intl.DateTimeFormat("en", {
          day: "numeric",
          month: "short",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          timeZone: "UTC",
        }).format(NOW - 3 * HOUR),
      );
    } finally {
      Reflect.set(Intl, "RelativeTimeFormat", original);
    }
  });

  test.each([
    [30 * SECOND, "in 30 seconds"],
    [2 * MINUTE, "in 2 minutes"],
    [2 * HOUR, "in 2 hours"],
    [DAY, "tomorrow"],
  ])("future %p ms from now reads %p (countdown)", (offsetMs, expected) => {
    expect(formatRelativeTime(NOW + offsetMs, NOW, "en")).toBe(expected);
  });

  test("uses the given locale", () => {
    expect(formatRelativeTime(NOW - 5 * MINUTE, NOW, "de")).toBe("vor 5 Minuten");
  });
});

describe("relativeTickIntervalMs", () => {
  test("ticks every second while the text shows seconds", () => {
    expect(relativeTickIntervalMs(0)).toBe(1000);
    expect(relativeTickIntervalMs(59 * SECOND)).toBe(1000);
  });

  test("ticks every 30 seconds once the text shows minutes or more", () => {
    expect(relativeTickIntervalMs(MINUTE)).toBe(30_000);
    expect(relativeTickIntervalMs(3 * DAY)).toBe(30_000);
  });
});

describe("formatClockOrDateTime", () => {
  const now = Date.UTC(2026, 11, 18, 15, 0, 0);
  // The word between date and time comes from the ICU data of the machine: "at" on macOS, a comma on Linux.
  const dateAndClock = (date: string, clock: string) => new RegExp(`^${date}(,| at) ${clock}$`);

  test("the same calendar day shows the clock time only", () => {
    expect(formatClockOrDateTime(Date.UTC(2026, 11, 18, 10, 0, 0), now, "en", "UTC")).toBe(
      "10:00 AM",
    );
  });

  test("another day shows date and time", () => {
    expect(formatClockOrDateTime(Date.UTC(2026, 11, 3, 10, 0, 0), now, "en", "UTC")).toMatch(
      dateAndClock("Dec 3, 2026", "10:00 AM"),
    );
  });

  test("the calendar day is the one of the given time zone", () => {
    const lateEvening = Date.UTC(2026, 11, 17, 23, 30, 0);
    expect(formatClockOrDateTime(lateEvening, now, "en", "UTC")).toMatch(
      dateAndClock("Dec 17, 2026", "11:30 PM"),
    );
    expect(formatClockOrDateTime(lateEvening, now, "en", "Europe/Berlin")).toBe("12:30 AM");
  });
});
