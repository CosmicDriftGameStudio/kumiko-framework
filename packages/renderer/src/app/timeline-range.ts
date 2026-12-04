import type { TimelineView } from "@cosmicdrift/kumiko-types/screen";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";

export const DAY_MS = 86_400_000;

const MONTHS_PER_VIEW: Readonly<Record<TimelineView, number>> = {
  month: 1,
  quarter: 3,
  year: 12,
};

export type TimelineColumn = {
  readonly startMs: number;
  readonly leftPercent: number;
  readonly widthPercent: number;
};

/** Calendar dates only: every instant is UTC midnight, so a window reads the same in every zone. */
export type TimelineWindow = {
  readonly view: TimelineView;
  /** Inclusive. */
  readonly startMs: number;
  /** Exclusive. */
  readonly endMs: number;
  /** First day as ISO date. */
  readonly from: string;
  /** Last day (inclusive) as ISO date. */
  readonly to: string;
  /** Days in the month view, months otherwise. */
  readonly columns: readonly TimelineColumn[];
};

export type TimelinePlacement = {
  readonly leftPercent: number;
  readonly widthPercent: number;
  readonly continuesBefore: boolean;
  readonly continuesAfter: boolean;
};

function plainDateOf(ms: number, timeZone: string): Temporal.PlainDate {
  return Temporal.Instant.fromEpochMilliseconds(ms).toZonedDateTimeISO(timeZone).toPlainDate();
}

function utcMidnightMs(date: Temporal.PlainDate): number {
  return date.toZonedDateTime("UTC").epochMilliseconds;
}

/** Calendar day of a window instant (always UTC midnight). */
export function utcPlainDate(ms: number): Temporal.PlainDate {
  return plainDateOf(ms, "UTC");
}

export function isoDate(ms: number): string {
  return utcPlainDate(ms).toString();
}

/** UTC midnight of the calendar day `nowMs` falls on in `timeZone`. */
export function calendarDayStartMs(nowMs: number, timeZone: string): number {
  return utcMidnightMs(plainDateOf(nowMs, timeZone));
}

function monthStartMs(year: number, monthIndex: number): number {
  return utcMidnightMs(
    Temporal.PlainDate.from({ year, month: 1, day: 1 }).add({ months: monthIndex }),
  );
}

function windowStartMs(view: TimelineView, anchorMs: number): number {
  const { year, month } = utcPlainDate(anchorMs);
  if (view === "year") return monthStartMs(year, 0);
  if (view === "quarter") return monthStartMs(year, Math.floor((month - 1) / 3) * 3);
  return monthStartMs(year, month - 1);
}

function buildColumns(view: TimelineView, startMs: number, endMs: number): TimelineColumn[] {
  const span = endMs - startMs;
  const boundaries: number[] = [];
  if (view === "month") {
    for (let day = startMs; day < endMs; day += DAY_MS) boundaries.push(day);
  } else {
    const start = utcPlainDate(startMs);
    for (let month = 0; month < MONTHS_PER_VIEW[view]; month += 1) {
      boundaries.push(monthStartMs(start.year, start.month - 1 + month));
    }
  }
  return boundaries.map((boundary, index) => {
    const next = boundaries[index + 1] ?? endMs;
    return {
      startMs: boundary,
      leftPercent: ((boundary - startMs) / span) * 100,
      widthPercent: ((next - boundary) / span) * 100,
    };
  });
}

export function timelineWindow(view: TimelineView, anchorMs: number): TimelineWindow {
  const startMs = windowStartMs(view, anchorMs);
  const start = utcPlainDate(startMs);
  const endMs = monthStartMs(start.year, start.month - 1 + MONTHS_PER_VIEW[view]);
  return {
    view,
    startMs,
    endMs,
    from: isoDate(startMs),
    to: isoDate(endMs - DAY_MS),
    columns: buildColumns(view, startMs, endMs),
  };
}

/** The window one step before (-1) or after (+1) `range`, same view. */
export function shiftTimelineWindow(range: TimelineWindow, direction: -1 | 1): TimelineWindow {
  const start = utcPlainDate(range.startMs);
  const shifted = monthStartMs(
    start.year,
    start.month - 1 + direction * MONTHS_PER_VIEW[range.view],
  );
  return timelineWindow(range.view, shifted);
}

export function containsDay(range: TimelineWindow, dayMs: number): boolean {
  return dayMs >= range.startMs && dayMs < range.endMs;
}

export function overlapsWindow(range: TimelineWindow, startMs: number, endMs: number): boolean {
  return startMs < range.endMs && endMs > range.startMs;
}

/** Position inside the window in percent; spans reaching beyond an edge are clamped and flagged. */
export function placeInWindow(
  range: TimelineWindow,
  startMs: number,
  endMs: number,
): TimelinePlacement {
  const span = range.endMs - range.startMs;
  const clippedStart = Math.max(startMs, range.startMs);
  const clippedEnd = Math.min(endMs, range.endMs);
  return {
    leftPercent: ((clippedStart - range.startMs) / span) * 100,
    widthPercent: (Math.max(clippedEnd - clippedStart, 0) / span) * 100,
    continuesBefore: startMs < range.startMs,
    continuesAfter: endMs > range.endMs,
  };
}
