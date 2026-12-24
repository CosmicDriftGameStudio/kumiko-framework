import { describe, expect, spyOn, test } from "bun:test";
import { consoleCallsMentioning } from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { coerceRow } from "../../query.ts";
import { probeInfo } from "../unit-stage.ts";

const info = probeInfo({ published_at: "date", legacy_day: "date", midnight_day: "date" });
// What Bun.SQL delivers for `SELECT '2026-03-15'::date`, whatever the process time zone.
const utcMidnight = new Date(Date.UTC(2026, 2, 15));

describe("coerceRow: date column to Temporal.PlainDate", () => {
  test.each([
    ["Date at UTC midnight", utcMidnight, "2026-03-15"],
    ["yyyy-mm-dd string", "2026-12-01", "2026-12-01"],
  ])("a driver %s keeps its calendar day", (_name, raw, day) => {
    const { published_at } = coerceRow({ published_at: raw }, info);
    expect(published_at).toBeInstanceOf(Temporal.PlainDate);
    expect(String(published_at)).toBe(day);
  });

  test("does not drift the day under a negative-offset process TZ", () => {
    const savedTz = process.env.TZ;
    process.env.TZ = "America/Los_Angeles";
    try {
      const { published_at } = coerceRow({ published_at: new Date(Date.UTC(2026, 2, 15)) }, info);
      expect(String(published_at)).toBe("2026-03-15");
    } finally {
      if (savedTz === undefined) delete process.env.TZ;
      else process.env.TZ = savedTz;
    }
  });

  test("an already-PlainDate value and null pass through unchanged", () => {
    const plainDate = Temporal.PlainDate.from("2026-01-01");
    expect(coerceRow({ published_at: plainDate }, info)["published_at"]).toBe(plainDate);
    expect(coerceRow({ published_at: null }, info)["published_at"]).toBeNull();
  });
});

describe("coerceRow: date column that is still timestamptz in the database", () => {
  test("warns once per column and still returns the UTC day", () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    try {
      // 2026-03-15T00:00+01:00 as a real timestamptz row would deliver it.
      const shifted = new Date(Date.UTC(2026, 2, 14, 23));
      const { legacy_day } = coerceRow({ legacy_day: shifted }, info);
      coerceRow({ legacy_day: shifted }, info);
      expect(String(legacy_day)).toBe("2026-03-14");
      expect(consoleCallsMentioning(warn, 'column "legacy_day"')).toHaveLength(1);
    } finally {
      warn.mockRestore();
    }
  });

  test("stays silent for UTC-midnight values", () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    try {
      // Own column: the warning dedups per column module-wide, so one that already warned
      // would stay silent even if the midnight branch were broken.
      coerceRow({ midnight_day: utcMidnight }, info);
      expect(consoleCallsMentioning(warn, "is declared as date")).toHaveLength(0);
    } finally {
      warn.mockRestore();
    }
  });
});
