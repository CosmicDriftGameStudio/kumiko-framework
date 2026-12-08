import type { DashboardStatPanel } from "@cosmicdrift/kumiko-framework/ui-types";
import { DASHBOARD_STAT_TONES, type DashboardStatTone } from "@cosmicdrift/kumiko-types/screen";
import { isOneOf } from "@cosmicdrift/kumiko-types/type-guards";

export function readStatTone(raw: unknown): DashboardStatTone | undefined {
  return isOneOf(DASHBOARD_STAT_TONES, raw) ? raw : undefined;
}

/** The answer's own tone word wins over the panel's fixed tone. */
export function statToneOf(
  panel: Pick<DashboardStatPanel, "toneField" | "tone" | "valueField">,
  record: Readonly<Record<string, unknown>>,
): DashboardStatTone | undefined {
  return (
    readStatTone(panel.toneField !== undefined ? record[panel.toneField] : undefined) ??
    // A fixed tone must not paint an all-clear "0" as an alarm.
    (record[panel.valueField] === 0 ? undefined : panel.tone)
  );
}
