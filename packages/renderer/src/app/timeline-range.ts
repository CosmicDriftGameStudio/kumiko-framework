import type { TimelineView } from "@cosmicdrift/kumiko-types/screen";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";

export const DAY_MS = 86_400_000;

const DAYS_PER_WEEK = 7;
/** The rolling quarter starts one week before the week of "today" and reaches 15 weeks ahead. */
const QUARTER_WEEKS = 17;
const QUARTER_STEP_WEEKS = 13;

const MONTHS_PER_CALENDAR_VIEW = { month: 1, year: 12 } as const;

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
  /** Days in the month view, weeks in the quarter view, months in the year view. */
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

function mondayOf(date: Temporal.PlainDate): Temporal.PlainDate {
  return date.subtract({ days: date.dayOfWeek - 1 });
}

function buildWindow(
  view: TimelineView,
  startMs: number,
  endMs: number,
  boundaries: readonly number[],
): TimelineWindow {
  const span = endMs - startMs;
  return {
    view,
    startMs,
    endMs,
    from: isoDate(startMs),
    to: isoDate(endMs - DAY_MS),
    columns: boundaries.map((boundary, index) => {
      const next = boundaries[index + 1] ?? endMs;
      return {
        startMs: boundary,
        leftPercent: ((boundary - startMs) / span) * 100,
        widthPercent: ((next - boundary) / span) * 100,
      };
    }),
  };
}

function quarterWindowFrom(startMs: number): TimelineWindow {
  const weekMs = DAYS_PER_WEEK * DAY_MS;
  const boundaries = Array.from({ length: QUARTER_WEEKS }, (_, week) => startMs + week * weekMs);
  return buildWindow("quarter", startMs, startMs + QUARTER_WEEKS * weekMs, boundaries);
}

function calendarWindowFrom(view: "month" | "year", startMs: number): TimelineWindow {
  const start = utcPlainDate(startMs);
  const endMs = monthStartMs(start.year, start.month - 1 + MONTHS_PER_CALENDAR_VIEW[view]);
  const boundaries: number[] = [];
  if (view === "month") {
    for (let day = startMs; day < endMs; day += DAY_MS) boundaries.push(day);
  } else {
    for (let month = 0; month < MONTHS_PER_CALENDAR_VIEW.year; month += 1) {
      boundaries.push(monthStartMs(start.year, month));
    }
  }
  return buildWindow(view, startMs, endMs, boundaries);
}

/** Month and year are calendar windows around `anchorMs`; the quarter rolls: it starts on the Monday before the anchor's week. */
export function timelineWindow(view: TimelineView, anchorMs: number): TimelineWindow {
  const anchor = utcPlainDate(anchorMs);
  if (view === "quarter") {
    return quarterWindowFrom(utcMidnightMs(mondayOf(anchor).subtract({ days: DAYS_PER_WEEK })));
  }
  const monthIndex = view === "year" ? 0 : anchor.month - 1;
  return calendarWindowFrom(view, monthStartMs(anchor.year, monthIndex));
}

/** The window one step before (-1) or after (+1) `range`: a month, 13 weeks or a year. */
export function shiftTimelineWindow(range: TimelineWindow, direction: -1 | 1): TimelineWindow {
  if (range.view === "quarter") {
    const stepMs = QUARTER_STEP_WEEKS * DAYS_PER_WEEK * DAY_MS;
    return quarterWindowFrom(range.startMs + direction * stepMs);
  }
  const start = utcPlainDate(range.startMs);
  const months = direction * MONTHS_PER_CALENDAR_VIEW[range.view];
  return calendarWindowFrom(range.view, monthStartMs(start.year, start.month - 1 + months));
}

/** The calendar day in the middle of the window: the anchor that keeps a view switch on what the user looked at. */
export function windowMiddleMs(range: TimelineWindow): number {
  return range.startMs + Math.floor((range.endMs - range.startMs) / 2 / DAY_MS) * DAY_MS;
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

const VIEW_LENGTH_RANK: Readonly<Record<TimelineView, number>> = { month: 0, quarter: 1, year: 2 };

/** Day a view switch lands on: zooming in stays on today when the current window holds it, zooming out follows the window's middle (a quarter reaching into next year switches to next year). */
export function viewSwitchAnchorMs(
  current: TimelineWindow,
  target: TimelineView,
  todayMs: number,
): number {
  const zoomsIn = VIEW_LENGTH_RANK[target] < VIEW_LENGTH_RANK[current.view];
  return zoomsIn && containsDay(current, todayMs) ? todayMs : windowMiddleMs(current);
}

/** The window after picking `target` in the view switch; the already active view keeps its window (the rolling quarter would drift if re-anchored). */
export function switchTimelineView(
  current: TimelineWindow,
  target: TimelineView,
  todayMs: number,
): TimelineWindow {
  if (target === current.view) return current;
  return timelineWindow(target, viewSwitchAnchorMs(current, target, todayMs));
}
