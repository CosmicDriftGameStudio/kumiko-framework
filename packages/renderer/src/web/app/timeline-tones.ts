import type { SelectOptionTone } from "@cosmicdrift/kumiko-framework/ui-types";
import { type StatusBadgeOptionTone, statusToneForOptionTone } from "../../status-tone.ts";
import { TONE_PILL } from "../widgets/status-badge.tsx";

// Literal class strings: Tailwind only emits classes it finds in the source.
const TONE_DOT: Readonly<Record<StatusBadgeOptionTone, string>> = {
  accent: "bg-primary",
  ok: "bg-status-ok",
  warn: "bg-status-warn",
  bad: "bg-status-bad",
  critical: "bg-status-critical",
  muted: "bg-status-neutral",
  violet: "bg-status-violet",
};

function resolveTone(tone: SelectOptionTone | undefined): StatusBadgeOptionTone {
  return (tone !== undefined ? statusToneForOptionTone(tone) : undefined) ?? "muted";
}

export function timelineBarClassName(tone: SelectOptionTone | undefined): string {
  return TONE_PILL[resolveTone(tone)];
}

export function timelineDotClassName(tone: SelectOptionTone | undefined): string {
  return TONE_DOT[resolveTone(tone)];
}
