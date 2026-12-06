import type { Temporal as TemporalNamespace } from "@cosmicdrift/kumiko-types/temporal";
import { formatDateForInput, parseIso, parseTypedDate } from "../headless/format/date-parse.ts";
import {
  inputValueToTimestamp,
  pad,
  timestampToInputValue,
} from "../headless/format/timestamp-value.ts";

type PlainDateTime = TemporalNamespace.PlainDateTime;

const TYPED_TIME_SUFFIX = /^(.*\S)\s+(\d{1,2}):(\d{2})$/;
const LAST_HOUR = 23;
const LAST_MINUTE = 59;

/** The calendar day as `yyyy-mm-dd`, taken as it is: no zone is applied. */
export function isoDateOf(value: PlainDateTime): string {
  return value.toPlainDate().toString({ calendarName: "never" });
}

export function localDateFromIso(iso: string): PlainDateTime | undefined {
  return parseIso(iso)?.toPlainDateTime();
}

/** Local wall clock of a timestamp value: UTC instants are shown in the device zone, wall-clock values as they are. */
export function localDateFromTimestamp(value: string): PlainDateTime | undefined {
  const local = timestampToInputValue(value);
  if (local === "") return undefined;
  return parseTypedDateTimeIso(local);
}

function parseTypedDateTimeIso(local: string): PlainDateTime | undefined {
  const date = parseIso(local.slice(0, 10));
  const time = /^(\d{2}):(\d{2})$/.exec(local.slice(11));
  if (date === undefined || time === null) return undefined;
  return date.toPlainDateTime().with({ hour: Number(time[1]), minute: Number(time[2]) });
}

export function timestampOfDate(value: PlainDateTime, wallClock: boolean): string | undefined {
  return inputValueToTimestamp(value.toString({ smallestUnit: "minute" }), wallClock);
}

/** First tap on an empty timestamp: the next full hour is a sensible start, "now" with minutes is not. */
export function nextFullHour(now: PlainDateTime): PlainDateTime {
  return now.round({ smallestUnit: "hour", roundingMode: "ceil" });
}

export function startOfDay(now: PlainDateTime): PlainDateTime {
  return now.toPlainDate().toPlainDateTime();
}

export function withDateOf(base: PlainDateTime, picked: PlainDateTime): PlainDateTime {
  return base.with({ year: picked.year, month: picked.month, day: picked.day });
}

export function withTimeOf(base: PlainDateTime, picked: PlainDateTime): PlainDateTime {
  return base.with({ hour: picked.hour, minute: picked.minute });
}

export function formatTypedDateTime(
  value: PlainDateTime,
  locale: string,
  withTime: boolean,
): string {
  const dayText = formatDateForInput(value.toPlainDate(), locale);
  return withTime ? `${dayText} ${pad(value.hour)}:${pad(value.minute)}` : dayText;
}

type TypedTime = { readonly dayText: string; readonly hour: number; readonly minute: number };

function splitTypedTime(text: string): TypedTime | undefined {
  const match = TYPED_TIME_SUFFIX.exec(text.trim());
  if (match === null) return undefined;
  const [, dayText = "", hour, minute] = match;
  const parsed = { dayText, hour: Number(hour), minute: Number(minute) };
  return parsed.hour <= LAST_HOUR && parsed.minute <= LAST_MINUTE ? parsed : undefined;
}

/** `date` or `date hh:mm`, the date in the locale's order; a date without a time means midnight. */
export function parseTypedDateTime(
  text: string,
  locale: string,
  withTime: boolean,
): PlainDateTime | undefined {
  const time = withTime ? splitTypedTime(text) : undefined;
  const day = parseTypedDate(time?.dayText ?? text, locale);
  return day?.toPlainDateTime().with({ hour: time?.hour ?? 0, minute: time?.minute ?? 0 });
}
