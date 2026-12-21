import { describe, expect, test } from "bun:test";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { quietHoursRemainingMs } from "../quiet-hours.ts";

const night = { from: "22:00", to: "07:00" };
const minutes = (instant: string, zone: string, window = night): number | undefined => {
  const ms = quietHoursRemainingMs(Temporal.Instant.from(instant), zone, window);
  return ms === undefined ? undefined : ms / 60_000;
};

describe("quietHoursRemainingMs", () => {
  test("a window across midnight holds before and after it, not at its end", () => {
    expect(minutes("2027-01-10T21:00:00Z", "Europe/Berlin")).toBe(9 * 60);
    expect(minutes("2027-01-10T05:30:00Z", "Europe/Berlin")).toBe(30);
    expect(minutes("2027-01-10T06:00:00Z", "Europe/Berlin")).toBeUndefined();
    expect(minutes("2027-01-10T12:00:00Z", "Europe/Berlin")).toBeUndefined();
  });

  test("a window within one day", () => {
    const noon = { from: "12:00", to: "14:00" };
    expect(minutes("2027-01-10T13:00:00Z", "UTC", noon)).toBe(60);
    expect(minutes("2027-01-10T11:59:00Z", "UTC", noon)).toBeUndefined();
    expect(minutes("2027-01-10T23:00:00Z", "UTC", noon)).toBeUndefined();
  });

  test("the night the clocks go forward in Berlin is one hour shorter", () => {
    // 22:00 CET on 27 March; 07:00 CEST is 05:00Z.
    expect(minutes("2027-03-27T21:00:00Z", "Europe/Berlin")).toBe(8 * 60);
  });

  test("the night the clocks go back in Berlin is one hour longer", () => {
    expect(minutes("2027-10-30T20:00:00Z", "Europe/Berlin")).toBe(10 * 60);
  });

  test("an end inside the repeated hour never lies in the past", () => {
    // 02:10 CET, the second reading; the first 02:30 (CEST) is already over.
    const window = { from: "01:00", to: "02:30" };
    expect(minutes("2027-10-31T01:10:00Z", "Europe/Berlin", window)).toBe(20);
  });

  test("Tokyo counts its own wall clock", () => {
    expect(minutes("2027-01-09T21:30:00Z", "Asia/Tokyo")).toBe(30);
    expect(minutes("2027-01-09T03:00:00Z", "Asia/Tokyo")).toBeUndefined();
  });
});
