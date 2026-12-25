import { describe, expect, test } from "bun:test";
import { dueLabel, formatDayLabel } from "../day-label.ts";

const NOW = new Date(2026, 11, 25, 12).getTime();
const translate = (key: string, params?: Readonly<Record<string, unknown>>): string =>
  params === undefined ? key : `${key}:${String(params["count"])}`;

describe("dueLabel", () => {
  test("counts days in the given zone, not the device's", () => {
    const lateEvening = Date.UTC(2026, 11, 25, 23, 30);
    expect(dueLabel("2026-12-25", lateEvening, "de", "UTC", translate)?.tone).toBe("warn");
    expect(dueLabel("2026-12-25", lateEvening, "de", "Europe/Berlin", translate)?.tone).toBe("bad");
  });

  test("marks past days as overdue and today as due", () => {
    expect(dueLabel("2026-12-23", NOW, "de", "UTC", translate)).toEqual({
      text: "kumiko.date.overdue.other:2",
      tone: "bad",
    });
    expect(dueLabel("2026-12-25", NOW, "de", "UTC", translate)).toEqual({
      text: "kumiko.date.today",
      tone: "warn",
    });
    expect(dueLabel("2026-12-28", NOW, "de", "UTC", translate)).toEqual({ text: "28. Dezember" });
  });

  test("names the year only when it differs", () => {
    expect(formatDayLabel("2027-03-02", NOW, "de", "UTC")).toBe("2. März 2027");
    expect(formatDayLabel("", NOW, "de", "UTC")).toBeUndefined();
  });
});
