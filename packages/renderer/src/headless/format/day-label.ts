import { calendarDayNumber } from "./relative-time.ts";
import { resolveSafeLocale } from "./safe-locale.ts";

const MS_PER_DAY = 86_400_000;
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

export type DueLabel = { readonly text: string; readonly tone?: "bad" | "warn" };

type Translate = (key: string, params?: Readonly<Record<string, unknown>>) => string;

// A date-only value names a calendar day and must not shift with the zone; a moment counts
// as the day it falls on for the viewer.
function dayNumberOf(value: unknown, timeZone: string): number | undefined {
  if (typeof value === "string") {
    const dateOnly = DATE_ONLY.exec(value);
    if (dateOnly !== null) {
      return (
        Date.UTC(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3])) / MS_PER_DAY
      );
    }
  }
  const ms =
    typeof value === "number" ? value : typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(ms) ? calendarDayNumber(ms, timeZone) : undefined;
}

/** "15 December", with the year when it is not the current one. */
export function formatDayLabel(
  value: unknown,
  nowMs: number,
  locale: string,
  timeZone: string,
): string | undefined {
  const day = dayNumberOf(value, timeZone);
  if (day === undefined) return undefined;
  const at = day * MS_PER_DAY;
  const year = new Intl.DateTimeFormat("en", { year: "numeric", timeZone: "UTC" });
  const sameYear = year.format(at) === year.format(calendarDayNumber(nowMs, timeZone) * MS_PER_DAY);
  return new Intl.DateTimeFormat(resolveSafeLocale(locale), {
    day: "numeric",
    month: "long",
    ...(!sameYear && { year: "numeric" }),
    timeZone: "UTC",
  }).format(at);
}

/** A due date: overdue days (bad), "today" (warn), otherwise the plain day. */
export function dueLabel(
  value: unknown,
  nowMs: number,
  locale: string,
  timeZone: string,
  translate: Translate,
): DueLabel | undefined {
  const day = dayNumberOf(value, timeZone);
  if (day === undefined) return undefined;
  const overdue = calendarDayNumber(nowMs, timeZone) - day;
  if (overdue > 0) {
    const key = overdue === 1 ? "kumiko.date.overdue.one" : "kumiko.date.overdue.other";
    return { text: translate(key, { count: overdue }), tone: "bad" };
  }
  if (overdue === 0) return { text: translate("kumiko.date.today"), tone: "warn" };
  const text = formatDayLabel(value, nowMs, locale, timeZone);
  return text === undefined ? undefined : { text };
}
