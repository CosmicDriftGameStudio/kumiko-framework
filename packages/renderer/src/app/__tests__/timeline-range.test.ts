import { describe, expect, test } from "bun:test";
import {
  calendarDayStartMs,
  DAY_MS,
  placeInWindow,
  shiftTimelineWindow,
  timelineWindow,
} from "../timeline-range.ts";

const MID_FEB_2027 = Date.UTC(2027, 1, 14);

describe("timelineWindow", () => {
  test("month covers the calendar month with one column per day", () => {
    const range = timelineWindow("month", MID_FEB_2027);
    expect(range.from).toBe("2027-02-01");
    expect(range.to).toBe("2027-02-28");
    expect(range.columns).toHaveLength(28);
  });

  test("quarter starts at the quarter's first month and has three month columns", () => {
    const range = timelineWindow("quarter", Date.UTC(2027, 4, 20));
    expect(range.from).toBe("2027-04-01");
    expect(range.to).toBe("2027-06-30");
    expect(range.columns).toHaveLength(3);
  });

  test("year has twelve month columns whose widths fill the window exactly", () => {
    const range = timelineWindow("year", MID_FEB_2027);
    expect(range.from).toBe("2027-01-01");
    expect(range.to).toBe("2027-12-31");
    expect(range.columns).toHaveLength(12);
    const total = range.columns.reduce((sum, column) => sum + column.widthPercent, 0);
    expect(total).toBeCloseTo(100, 6);
    expect(range.columns[0]?.leftPercent).toBe(0);
  });

  test("shifting moves by the view's length across year boundaries and back", () => {
    const quarter = timelineWindow("quarter", Date.UTC(2027, 10, 5));
    const next = shiftTimelineWindow(quarter, 1);
    expect(next.from).toBe("2028-01-01");
    expect(shiftTimelineWindow(next, -1).from).toBe(quarter.from);
    expect(shiftTimelineWindow(timelineWindow("month", Date.UTC(2027, 0, 31)), 1).from).toBe(
      "2027-02-01",
    );
  });
});

describe("placeInWindow", () => {
  const range = timelineWindow("month", MID_FEB_2027);

  test("positions a span as percent of the window", () => {
    const placement = placeInWindow(range, range.startMs + 7 * DAY_MS, range.startMs + 14 * DAY_MS);
    expect(placement.leftPercent).toBeCloseTo(25, 6);
    expect(placement.widthPercent).toBeCloseTo(25, 6);
    expect(placement.continuesBefore).toBe(false);
    expect(placement.continuesAfter).toBe(false);
  });

  test("clamps a span reaching beyond both edges and flags it", () => {
    const placement = placeInWindow(range, range.startMs - 10 * DAY_MS, range.endMs + 10 * DAY_MS);
    expect(placement.leftPercent).toBe(0);
    expect(placement.widthPercent).toBeCloseTo(100, 6);
    expect(placement.continuesBefore).toBe(true);
    expect(placement.continuesAfter).toBe(true);
  });
});

describe("calendarDayStartMs", () => {
  test("reads the calendar day in the given zone, not in UTC", () => {
    const lateEveningUtc = Date.UTC(2027, 0, 31, 23, 30);
    expect(calendarDayStartMs(lateEveningUtc, "UTC")).toBe(Date.UTC(2027, 0, 31));
    expect(calendarDayStartMs(lateEveningUtc, "Europe/Berlin")).toBe(Date.UTC(2027, 1, 1));
  });
});
