import { describe, expect, test } from "bun:test";
import { dueLabel, formatDayLabel } from "../day-label.ts";

const NOW = new Date(2026, 11, 25, 12).getTime();
const translate = (key: string, params?: Readonly<Record<string, unknown>>): string =>
  params === undefined ? key : `${key}:${String(params["count"])}`;

describe("dueLabel", () => {
  test("marks past days as overdue and today as due", () => {
    expect(dueLabel("2026-12-23", NOW, "de", translate)).toEqual({
      text: "kumiko.date.overdue.other:2",
      tone: "bad",
    });
    expect(dueLabel("2026-12-25", NOW, "de", translate)).toEqual({
      text: "kumiko.date.today",
      tone: "warn",
    });
    expect(dueLabel("2026-12-28", NOW, "de", translate)).toEqual({ text: "28. Dezember" });
  });

  test("names the year only when it differs", () => {
    expect(formatDayLabel("2027-03-02", NOW, "de")).toBe("2. März 2027");
    expect(formatDayLabel("", NOW, "de")).toBeUndefined();
  });
});
