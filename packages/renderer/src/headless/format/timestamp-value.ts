import { Temporal } from "@cosmicdrift/kumiko-types/temporal";

const LOCAL_MINUTES = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const HAS_OFFSET = /(?:Z|[+-]\d{2}:\d{2})$/;

export function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** Form state → datetime-local format (`yyyy-MM-ddTHH:mm`).
 *  UTC instants (with `Z`/offset) are converted to the local wall clock;
 *  offset-free values are only truncated to minutes. */
export function timestampToInputValue(value: string): string {
  if (value === "") return "";
  if (HAS_OFFSET.test(value)) {
    try {
      const local = Temporal.Instant.from(value).toZonedDateTimeISO(Temporal.Now.timeZoneId());
      return `${String(local.year).padStart(4, "0")}-${pad(local.month)}-${pad(local.day)}T${pad(local.hour)}:${pad(local.minute)}`;
    } catch {
      return "";
    }
  }
  const m = LOCAL_MINUTES.exec(value);
  return m !== null ? m[0] : "";
}

/** datetime-local value → wire format. wallClock=true passes the wall clock
 *  through unchanged; otherwise the local time is emitted as a UTC instant
 *  with a `Z` suffix. */
export function inputValueToTimestamp(raw: string, wallClock: boolean): string | undefined {
  if (raw === "") return undefined;
  if (wallClock) return raw;
  try {
    // Seconds are mandatory: write schemas validate offset-bearing timestamps
    // with z.iso.datetime(), which requires `HH:mm:ssZ`.
    return Temporal.PlainDateTime.from(raw)
      .toZonedDateTime(Temporal.Now.timeZoneId())
      .toInstant()
      .toString({ smallestUnit: "second" });
  } catch {
    return undefined;
  }
}
