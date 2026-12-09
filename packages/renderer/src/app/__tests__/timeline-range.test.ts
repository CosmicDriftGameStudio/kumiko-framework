import { describe, expect, test } from "bun:test";
import {
  calendarDayStartMs,
  DAY_MS,
  placeInWindow,
  shiftTimelineWindow,
  switchTimelineView,
  timelineWindow,
  utcPlainDate,
  viewSwitchAnchorMs,
} from "../timeline-range.ts";

const MID_FEB_2027 = Date.UTC(2027, 1, 14);

describe("timelineWindow", () => {
  test("month covers the calendar month with one column per day", () => {
    const range = timelineWindow("month", MID_FEB_2027);
    expect(range.from).toBe("2027-02-01");
    expect(range.to).toBe("2027-02-28");
    expect(range.columns).toHaveLength(28);
  });

  test("quarter rolls: it starts on the Monday before the anchor's week and spans 17 week columns", () => {
    // Thursday 2026-12-03: its week starts Monday 2026-11-30, the window one week earlier.
    const range = timelineWindow("quarter", Date.UTC(2026, 11, 3));
    expect(range.from).toBe("2026-11-23");
    expect(range.to).toBe("2027-03-21");
    expect(range.columns).toHaveLength(17);
    expect((range.endMs - range.startMs) / DAY_MS).toBe(17 * 7);
    for (const column of range.columns) {
      expect(utcPlainDate(column.startMs).dayOfWeek).toBe(1);
    }
    const total = range.columns.reduce((sum, column) => sum + column.widthPercent, 0);
    expect(total).toBeCloseTo(100, 6);
  });

  test("a Monday anchor still starts one week earlier", () => {
    expect(timelineWindow("quarter", Date.UTC(2026, 11, 7)).from).toBe("2026-11-30");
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

  test("the quarter steps by 13 weeks, so consecutive windows overlap by four weeks, and back", () => {
    const quarter = timelineWindow("quarter", Date.UTC(2026, 11, 3));
    const next = shiftTimelineWindow(quarter, 1);
    expect(next.from).toBe("2027-02-22");
    expect((next.startMs - quarter.startMs) / DAY_MS).toBe(13 * 7);
    expect(next.columns).toHaveLength(17);
    expect(shiftTimelineWindow(next, -1).from).toBe(quarter.from);
  });

  test("month and year shift by a calendar month and a calendar year", () => {
    expect(shiftTimelineWindow(timelineWindow("month", Date.UTC(2027, 0, 31)), 1).from).toBe(
      "2027-02-01",
    );
    const year = timelineWindow("year", Date.UTC(2026, 5, 1));
    expect(shiftTimelineWindow(year, 1).from).toBe("2027-01-01");
    expect(shiftTimelineWindow(year, -1).to).toBe("2025-12-31");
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

describe("viewSwitchAnchorMs", () => {
  const today = Date.UTC(2026, 11, 6);
  const quarter = timelineWindow("quarter", today);

  test("a quarter from 2026-11-23 to 2027-03-21 switches to the year of its middle, although today is inside", () => {
    expect(quarter.from).toBe("2026-11-23");
    expect(quarter.to).toBe("2027-03-21");
    expect(timelineWindow("year", viewSwitchAnchorMs(quarter, "year", today)).from).toBe(
      "2027-01-01",
    );
  });

  test("zooming in keeps today when the window holds it", () => {
    const year = timelineWindow("year", today);
    expect(timelineWindow("quarter", viewSwitchAnchorMs(year, "quarter", today)).from).toBe(
      quarter.from,
    );
    expect(timelineWindow("month", viewSwitchAnchorMs(quarter, "month", today)).from).toBe(
      "2026-12-01",
    );
  });

  test("picking the active view returns the same window, also for the rolling quarter", () => {
    const year = timelineWindow("year", today);
    const month = timelineWindow("month", today);
    for (const window of [quarter, year, month]) {
      expect(switchTimelineView(window, window.view, today)).toBe(window);
    }
  });

  test("picking another view anchors like viewSwitchAnchorMs", () => {
    expect(switchTimelineView(quarter, "year", today).from).toBe("2027-01-01");
  });

  test("zooming in on a window without today follows the middle", () => {
    const farYear = timelineWindow("year", Date.UTC(2030, 5, 1));
    expect(timelineWindow("quarter", viewSwitchAnchorMs(farYear, "quarter", today)).from).toBe(
      "2030-06-24",
    );
  });
});
