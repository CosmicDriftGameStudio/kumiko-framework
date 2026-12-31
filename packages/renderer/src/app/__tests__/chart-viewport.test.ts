import { describe, expect, test } from "bun:test";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import {
  addUtcMonths,
  bucketIndexAtFraction,
  initialWindowSelection,
  rangeWindow,
  resolveStackedAreaWindow,
  type StackedAreaRanges,
  snapBrushWindow,
  snapMovedBrushWindow,
  stackedAreaAxisTicks,
  stackedAreaDateFormatFor,
  timeseriesAxisFormatFor,
  timeseriesAxisTicks,
} from "../chart-viewport.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
type Window = { startMs: number; endMs: number };

const monthAt = (index: number): number => Date.UTC(2026, index, 1);
const months = (start: number, end: number): Window => ({
  startMs: monthAt(start),
  endMs: monthAt(end),
});
/** 60 month buckets, January 2026 to December 2030. */
const LAST = 59;
const bucketTimes = Array.from({ length: LAST + 1 }, (_, index) => monthAt(index));
const fullWindow = months(0, LAST);
const ranges: StackedAreaRanges = {
  default: "1y",
  options: [
    { value: "1y", label: "1y", months: 12 },
    { value: "max", label: "max" },
  ],
};

describe("resolveStackedAreaWindow", () => {
  type Input = Parameters<typeof resolveStackedAreaWindow>[0];
  const oneYear = { kind: "range", value: "1y" } as const;
  const fromToday = { kind: "from-today" } as const;
  const beyondData = { startMs: monthAt(0) - 1000, endMs: monthAt(LAST) + 1000 };
  const onlyBrush = { ranges: undefined, brush: true };
  test.each<[string, Partial<Input>, Window]>([
    [
      "a range starts at today when the data reaches further",
      { selection: oneYear, todayMs: monthAt(20) },
      months(20, 32),
    ],
    [
      "a range is pulled back at the end of the data",
      { selection: oneYear, todayMs: monthAt(55) },
      months(47, LAST),
    ],
    ["a range without today ends at the last bucket", { selection: oneYear }, months(47, LAST)],
    [
      "an option without months shows everything",
      { selection: { kind: "range", value: "max" }, todayMs: monthAt(20) },
      fullWindow,
    ],
    [
      "a brush selection is clamped to the buckets",
      { selection: { ...beyondData, kind: "brush" } },
      fullWindow,
    ],
    [
      "brush without ranges starts at today",
      { ...onlyBrush, todayMs: monthAt(10) },
      months(10, LAST),
    ],
    [
      "brush without ranges, today at the last bucket: everything",
      { ...onlyBrush, todayMs: monthAt(LAST) },
      fullWindow,
    ],
    ["brush without ranges, today unknown: everything", onlyBrush, fullWindow],
    ["no selection, no brush: everything", { todayMs: monthAt(20) }, fullWindow],
    [
      "from-today inside the data",
      { selection: fromToday, todayMs: monthAt(20) },
      months(20, LAST),
    ],
    ["from-today after the data", { selection: fromToday, todayMs: monthAt(80) }, fullWindow],
    ["from-today, today unknown", { selection: fromToday }, fullWindow],
  ])("%s", (_name, overrides, window) => {
    const untouched = { selection: undefined, ranges, brush: false, todayMs: undefined };
    expect(
      resolveStackedAreaWindow({ ...untouched, bucketTimes, fullWindow, ...overrides }),
    ).toEqual(window);
  });
});

test("initialWindowSelection: from-today wins, then the default range, then nothing", () => {
  const defaultRange = { kind: "range", value: "1y" } as const;
  expect(initialWindowSelection(ranges, "from-today")).toEqual({ kind: "from-today" });
  expect(initialWindowSelection(undefined, "from-today")).toEqual({ kind: "from-today" });
  expect(initialWindowSelection(ranges, "default-range")).toEqual(defaultRange);
  expect(initialWindowSelection(ranges)).toEqual(defaultRange);
  expect(initialWindowSelection(undefined)).toBeUndefined();
});

describe("snapping a brushed window to buckets", () => {
  test.each<[string, Window, "start" | "end" | undefined, Window]>([
    [
      "both edges go to the nearest bucket",
      { startMs: monthAt(0) + 1000, endMs: monthAt(3) - 1000 },
      undefined,
      months(0, 3),
    ],
    ["holding the start pushes the end", months(2, 2), "start", months(2, 3)],
    ["holding the end pushes the start", months(2, 2), "end", months(1, 2)],
    ["at the last bucket the held start gives way", months(3, 3), "start", months(2, 3)],
  ])("%s", (_name, { startMs, endMs }, held, window) => {
    expect(snapBrushWindow(bucketTimes.slice(0, 4), startMs, endMs, held)).toEqual(window);
  });

  // Month buckets are 28 to 31 days apart, so independent edge snapping can resize the window.
  const oneYear = bucketTimes.slice(0, 12);
  test("moving a window keeps its width in buckets", () => {
    for (let shiftDays = 0; shiftDays <= 200; shiftDays += 7) {
      const moved = snapMovedBrushWindow(oneYear, monthAt(2), monthAt(5), shiftDays * DAY);
      const startIndex = oneYear.indexOf(moved.startMs);
      expect(startIndex).toBeGreaterThanOrEqual(0);
      expect(oneYear.indexOf(moved.endMs) - startIndex).toBe(3);
    }
  });

  test("moving past the last bucket stops there instead of shrinking", () => {
    expect(snapMovedBrushWindow(oneYear, monthAt(2), monthAt(5), 400 * DAY)).toEqual(months(8, 11));
  });
});

describe("rangeWindow", () => {
  test("an anchor before the data shows the range from the first point on", () => {
    for (const anchorMonth of [-30, -12, -3]) {
      expect(rangeWindow(12, monthAt(anchorMonth), monthAt(0), monthAt(LAST))).toEqual({
        startMs: monthAt(0),
        endMs: monthAt(12),
      });
    }
  });

  test("an anchor after the data shows the range up to the last point", () => {
    expect(rangeWindow(12, monthAt(LAST + 30), monthAt(0), monthAt(LAST))).toEqual({
      startMs: monthAt(LAST - 12),
      endMs: monthAt(LAST),
    });
  });

  test("a month-end anchor lands on the last day of a shorter month", () => {
    expect(addUtcMonths(Date.UTC(2026, 0, 31), 1)).toBe(Date.UTC(2026, 1, 28));
  });
});

test("the stacked area axis shows months from exactly 18 months on", () => {
  const formatFor = (endMs: number) => stackedAreaDateFormatFor({ startMs: monthAt(0), endMs });
  expect(formatFor(monthAt(18) - 1)).toBe("day");
  expect(formatFor(monthAt(18))).toBe("month");
  expect(formatFor(monthAt(300))).toBe("month");
});

test("the time series axis shows days above two days", () => {
  expect(timeseriesAxisFormatFor({ startMs: 0, endMs: 2 * DAY })).toBe("hour");
  expect(timeseriesAxisFormatFor({ startMs: 0, endMs: 2 * DAY + 1 })).toBe("day");
});

const localTimes = (ticks: readonly number[], timeZone: string) =>
  ticks.map((atMs) => Temporal.Instant.fromEpochMilliseconds(atMs).toZonedDateTimeISO(timeZone));
const gapsOf = (ticks: readonly number[]) =>
  ticks.slice(1).map((atMs, index) => atMs - (ticks[index] ?? 0));

describe("timeseriesAxisTicks", () => {
  const BERLIN = "Europe/Berlin";
  test.each([
    ["a month", Date.UTC(2026, 10, 2, 7, 30), Date.UTC(2026, 11, 2, 7, 30), 8, 2],
    ["across the spring DST change", Date.UTC(2026, 2, 24, 12), Date.UTC(2026, 3, 3, 12), 12, 4],
  ])("day ticks sit on local midnights: %s", (_name, startMs, endMs, maxTicks, minTicks) => {
    const ticks = timeseriesAxisTicks({ startMs, endMs }, maxTicks, "day", BERLIN);
    expect(ticks.length).toBeGreaterThanOrEqual(minTicks);
    expect(ticks.length).toBeLessThanOrEqual(maxTicks);
    expect(ticks.every((atMs) => atMs > startMs && atMs < endMs)).toBe(true);
    const clocks = localTimes(ticks, BERLIN).map(({ hour, minute }) => [hour, minute]);
    expect(clocks).toEqual(ticks.map(() => [0, 0]));
  });

  test("the day of the DST change is shorter than the others", () => {
    const window = { startMs: Date.UTC(2026, 2, 24, 12), endMs: Date.UTC(2026, 3, 3, 12) };
    const gaps = gapsOf(timeseriesAxisTicks(window, 12, "day", BERLIN));
    expect(gaps.some((gap) => gap % DAY !== 0)).toBe(true);
  });

  test("hour ticks keep to full hours of the step across the DST change", () => {
    const window = { startMs: Date.UTC(2026, 2, 28, 12), endMs: Date.UTC(2026, 2, 30, 12) };
    const ticks = timeseriesAxisTicks(window, 12, "hour", BERLIN);
    expect(ticks.length).toBeGreaterThan(4);
    expect(ticks.length).toBeLessThanOrEqual(12);
    const offStep = localTimes(ticks, BERLIN).map(({ hour, minute }) => [hour % 4, minute]);
    expect(offStep).toEqual(ticks.map(() => [0, 0]));
    expect(Math.min(...gapsOf(ticks))).toBe(3 * HOUR);
  });

  test("a narrower budget picks a coarser step", () => {
    const window = { startMs: Date.UTC(2026, 10, 25), endMs: Date.UTC(2026, 11, 2) };
    const narrow = timeseriesAxisTicks(window, 4, "day", BERLIN);
    expect(narrow.length).toBeLessThanOrEqual(4);
    expect(timeseriesAxisTicks(window, 8, "day", BERLIN).length).toBeGreaterThan(narrow.length);
  });

  test("a long window with a narrow budget still labels the right end", () => {
    const window = { startMs: Date.UTC(2025, 0, 1), endMs: Date.UTC(2026, 0, 1) };
    const ticks = timeseriesAxisTicks(window, 4, "day", BERLIN);
    expect(ticks.length).toBeGreaterThan(1);
    expect(ticks.length).toBeLessThanOrEqual(4);
    expect(ticks.at(-1)).toBeGreaterThan(window.startMs + 0.75 * (window.endMs - window.startMs));
  });

  test("ticks keep clear of the left edge, an empty window has none", () => {
    const window = { startMs: Date.UTC(2026, 0, 1, 0, 30), endMs: Date.UTC(2026, 0, 2, 0, 30) };
    const ticks = timeseriesAxisTicks(window, 24, "hour");
    expect(ticks.length).toBeGreaterThan(0);
    expect(Math.min(...ticks) - window.startMs).toBeGreaterThanOrEqual(DAY * 0.06);
    expect(timeseriesAxisTicks({ startMs: 5, endMs: 5 }, 8, "day")).toEqual([]);
  });
});

describe("stackedAreaAxisTicks", () => {
  const years25 = { startMs: Date.UTC(2023, 6, 1), endMs: Date.UTC(2048, 3, 1) };
  const weeks6 = { startMs: Date.UTC(2026, 2, 3), endMs: Date.UTC(2026, 3, 14) };
  const NEW_YORK = "America/New_York";

  const windows: [string, Window][] = [
    ["25 years", years25],
    ["5 years", { startMs: Date.UTC(2026, 4, 12), endMs: Date.UTC(2031, 4, 12) }],
    ["14 months", { startMs: Date.UTC(2026, 2, 15), endMs: Date.UTC(2027, 4, 20) }],
    ["under a month", { startMs: Date.UTC(2026, 2, 3), endMs: Date.UTC(2026, 2, 25) }],
  ];
  test.each(
    windows.flatMap(([name, window]) =>
      [4, 7, 12].map((maxLabels): [string, number, Window] => [name, maxLabels, window]),
    ),
  )("%s with %i labels: one slot between neighbours, 1.5 to the edges", (_name, max, window) => {
    const ticks = stackedAreaAxisTicks(window, max, stackedAreaDateFormatFor(window));
    const slot = (window.endMs - window.startMs) / max;
    expect(ticks.length).toBeLessThanOrEqual(max - 2);
    expect(Math.min(...gapsOf(ticks))).toBeGreaterThanOrEqual(slot);
    expect(Math.min(...ticks) - window.startMs).toBeGreaterThanOrEqual(slot * 1.5);
    expect(window.endMs - Math.max(...ticks)).toBeGreaterThanOrEqual(slot * 1.5);
  });

  test.each([
    ["UTC", undefined],
    ["New York", NEW_YORK],
  ])("25 years tick on the first of January in %s", (_name, timeZone) => {
    const ticks = stackedAreaAxisTicks(years25, 12, "month", timeZone);
    expect(ticks.length).toBeGreaterThan(2);
    const dates = localTimes(ticks, timeZone ?? "UTC").map(({ month, day }) => [month, day]);
    expect(dates).toEqual(ticks.map(() => [1, 1]));
  });

  test("12 months in day format tick on month starts", () => {
    const window = { startMs: Date.UTC(2026, 2, 15), endMs: Date.UTC(2027, 2, 15) };
    const ticks = stackedAreaAxisTicks(window, 12, "day");
    expect(ticks.length).toBeGreaterThan(0);
    expect(ticks.length).toBeLessThanOrEqual(10);
    expect(localTimes(ticks, "UTC").map(({ day }) => day)).toEqual(ticks.map(() => 1));
  });

  test.each([
    ["UTC", undefined],
    ["New York", NEW_YORK],
  ])("6 weeks in day format tick on day starts in %s", (_name, timeZone) => {
    const ticks = stackedAreaAxisTicks(weeks6, 12, "day", timeZone);
    expect(ticks.length).toBeGreaterThan(0);
    expect(ticks.length).toBeLessThanOrEqual(10);
    expect(ticks.every((atMs) => atMs > weeks6.startMs && atMs < weeks6.endMs)).toBe(true);
    const clocks = localTimes(ticks, timeZone ?? "UTC").map(({ hour, minute }) => [hour, minute]);
    expect(clocks).toEqual(ticks.map(() => [0, 0]));
  });

  test.each<[string, Window]>([
    ["under one month in month format", { startMs: weeks6.startMs, endMs: Date.UTC(2026, 2, 20) }],
    ["an empty window", { startMs: 5, endMs: 5 }],
  ])("%s has no ticks", (_name, window) => {
    expect(stackedAreaAxisTicks(window, 12, "month")).toEqual([]);
  });
});

test.each([
  [0, 0],
  [0.3, 1],
  [0.6, 2],
  [0.95, 3],
  [-2, 0],
  [5, 3],
])("bucketIndexAtFraction: %p of the window is bucket %i", (fraction, index) => {
  expect(bucketIndexAtFraction([0, 10, 20, 40], { startMs: 0, endMs: 40 }, fraction)).toBe(index);
});
