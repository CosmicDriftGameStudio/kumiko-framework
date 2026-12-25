import { isValidIanaTimeZone } from "@cosmicdrift/kumiko-framework/time";
import type { Temporal } from "@cosmicdrift/kumiko-types/temporal";

// Intl rejects timeZoneName together with dateStyle/timeStyle, so the zone
// abbreviation is read from a second formatter and appended.
export function formatMailWhen(at: Temporal.Instant, locale: string, timeZone: string): string {
  const build = (tag: string, zone: string): string => {
    const epochMs = at.epochMilliseconds;
    const dateTime = new Intl.DateTimeFormat(tag, {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: zone,
    }).format(epochMs);
    const zoneName = new Intl.DateTimeFormat(tag, { timeZone: zone, timeZoneName: "short" })
      .formatToParts(epochMs)
      .find((part) => part.type === "timeZoneName")?.value;
    return zoneName ? `${dateTime} ${zoneName}` : dateTime;
  };
  try {
    return build(locale, timeZone);
  } catch {
    try {
      return build(locale, "UTC");
    } catch {
      return build("en", "UTC");
    }
  }
}

// A sender's ctx.tz.user is not the recipient's zone; the recipient's profile zone wins.
export function recipientTimeZone(
  user: { readonly timezone?: string | null },
  fallbackTimeZone: string,
): string {
  return user.timezone && isValidIanaTimeZone(user.timezone) ? user.timezone : fallbackTimeZone;
}
