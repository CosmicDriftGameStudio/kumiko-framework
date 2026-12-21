import { isValidIanaTimeZone } from "@cosmicdrift/kumiko-framework/time";

// A missing or invalid zone falls back to UTC, like the tenant's own jobs.
export function zoneOrUtc(zone: unknown): string {
  return typeof zone === "string" && isValidIanaTimeZone(zone) ? zone : "UTC";
}
