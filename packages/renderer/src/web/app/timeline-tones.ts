import type { SelectOptionTone } from "@cosmicdrift/kumiko-framework/ui-types";
import { type StatusBadgeOptionTone, statusToneForOptionTone } from "../../status-tone.ts";
import { toneDotClass } from "../primitives/data-table-cell.tsx";
import { TONE_PILL } from "../widgets/status-badge.tsx";

function resolveTone(tone: SelectOptionTone | undefined): StatusBadgeOptionTone {
  return (tone !== undefined ? statusToneForOptionTone(tone) : undefined) ?? "muted";
}

export function timelineBarClassName(tone: SelectOptionTone | undefined): string {
  return TONE_PILL[resolveTone(tone)];
}

export function timelineDotClassName(tone: SelectOptionTone | undefined): string {
  return toneDotClass(tone ?? "neutral");
}
