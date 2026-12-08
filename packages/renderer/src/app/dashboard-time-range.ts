import type { DashboardTimeRangeDefinition } from "@cosmicdrift/kumiko-framework/ui-types";

/** An unknown or stale URL value falls back to the declared default. Metric buckets are cut
 *  server-side; without the user's zone they default to UTC while labels use the user's zone. */
export function timeRangeParams(
  timeRange: DashboardTimeRangeDefinition,
  fromUrl: string | undefined,
  timeZone: string,
): { readonly value: string; readonly params: Readonly<Record<string, unknown>> } {
  const value = timeRange.options.find((o) => o.value === fromUrl)?.value ?? timeRange.default;
  return { value, params: { [timeRange.id]: value, timeZone } };
}
