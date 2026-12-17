import {
  type DeviceRow,
  hasInstant,
  isToday,
  isWithinMilliseconds,
} from "@cosmicdrift/kumiko-types/notification-settings";

const RECENT_ACTIVITY_MS = 5 * 60 * 1000;

export function isSignedInToday(row: DeviceRow, now: Temporal.Instant): boolean {
  return isToday(row.signedInAt, now);
}

// Another device that signed in today is the one a person has to recognise at a glance.
export function isNewToday(row: DeviceRow, now: Temporal.Instant): boolean {
  return !row.current && isSignedInToday(row, now);
}

export function hasActivity(row: DeviceRow): boolean {
  return hasInstant(row.lastActiveAt);
}

export function isActiveNow(row: DeviceRow, now: Temporal.Instant): boolean {
  return isWithinMilliseconds(row.lastActiveAt, now, RECENT_ACTIVITY_MS);
}

export type DeviceSummaryFacts = {
  readonly phoneCount: number;
  readonly offNames: readonly string[];
  readonly unknownNames: readonly string[];
};

// Only phones and tablets can have notifications; a browser session says nothing about them.
export function summaryFactsOf(rows: readonly DeviceRow[], unnamed: string): DeviceSummaryFacts {
  const phones = rows.filter((row) => row.kind === "phone_or_tablet");
  const namesWhere = (state: DeviceRow["notifications"]) =>
    phones.filter((row) => row.notifications === state).map((row) => row.name ?? unnamed);
  return {
    phoneCount: phones.length,
    offNames: namesWhere("off_on_device"),
    unknownNames: namesWhere("unknown"),
  };
}

// The server names a browser session "Chrome 159 · Windows"; the list reads "Chrome on Windows" without the version.
const BROWSER_SESSION_NAME = /^(.+?)(?: \d+)? · (.+)$/;

export function splitBrowserName(name: string): { browser: string; system: string } | null {
  const match = BROWSER_SESSION_NAME.exec(name);
  return match?.[1] === undefined || match[2] === undefined
    ? null
    : { browser: match[1], system: match[2] };
}
