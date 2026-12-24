// keepFor format parser: "30d" / "10y" / "6m" / "1w" / "24h" → cutoff instant.
//
// Months and years are calendar units (UTC): a statutory "10y" must not end two or three
// leap days early.
//
// The boot validator already checked the format against /^\d+[hdwmy]$/
// — validate defensively again here for migration edge cases.
//
// Temporal is provided via globalThis (the polyfill is installed during framework boot).
// `getTemporal()` from framework/time provides typed access.

import { getTemporal } from "@cosmicdrift/kumiko-framework/time";

const KEEP_FOR_PATTERN = /^(\d+)([hdwmy])$/;

const CALENDAR_UNITS: Readonly<Record<string, "days" | "weeks" | "months" | "years">> = {
  d: "days",
  w: "weeks",
  m: "months",
  y: "years",
};

export class InvalidKeepForError extends Error {
  constructor(spec: string) {
    super(
      `Invalid keepFor format "${spec}" — expected /^\\d+[hdwmy]$/ (e.g. "30d", "10y", "6m", "1w", "24h")`,
    );
  }
}

// Re-export Temporal.Instant as a type alias so callers do not have to obtain
// the type from globalThis themselves.
export type Instant = InstanceType<ReturnType<typeof getTemporal>["Instant"]>;

/**
 * Computes the cutoff instant — rows with reference < cutoff are expired
 * and removed by the cleanup job.
 *
 * @param spec keepFor string such as "30d", "10y", "6m", "1w", "24h"
 * @param now Current point in time (injection parameter for time-travel tests;
 *            not global Temporal.Now)
 */
export function computeCutoff(spec: string, now: Instant): Instant {
  const match = KEEP_FOR_PATTERN.exec(spec);
  if (!match) {
    throw new InvalidKeepForError(spec);
  }
  const amount = Number.parseInt(match[1] ?? "0", 10);
  const unit = match[2] ?? "";

  if (unit === "h") {
    return now.subtract({ hours: amount });
  }

  const calendarUnit = CALENDAR_UNITS[unit];
  if (calendarUnit === undefined) {
    throw new InvalidKeepForError(spec);
  }
  return now
    .toZonedDateTimeISO("UTC")
    .subtract({ [calendarUnit]: amount })
    .toInstant();
}

/**
 * Determines whether referenceTimestamp is older than the keepFor cutoff at now.
 * The cleanup job uses this for each row.
 */
export function isPastCutoff(args: {
  readonly referenceTimestamp: Instant;
  readonly keepFor: string;
  readonly now: Instant;
}): boolean {
  const T = getTemporal();
  const cutoff = computeCutoff(args.keepFor, args.now);
  return T.Instant.compare(args.referenceTimestamp, cutoff) < 0;
}
