import type { ReactNode } from "react";
import type { StatusBadgeOptionTone, StatusTone } from "../../status-tone.ts";
import { cn } from "../lib/cn.ts";

// Semantic status tones share one color family across component status,
// incident status, severity, and job states. Colors come from the
// --color-status-* theme tokens in styles.css, which apps can override centrally.
export type { StatusTone };

export const STATUS_TONE_TEXT: Record<StatusTone, string> = {
  ok: "text-status-ok",
  warn: "text-status-warn",
  bad: "text-status-bad",
  critical: "text-status-critical",
  muted: "text-muted-foreground",
};

/** `accent` is a brand tone select options can request; toasts only use `StatusTone`. */
export type StatusBadgeTone = StatusBadgeOptionTone | "info" | "violet";

// `muted` maps to the neutral tokens, not a status-* palette.
export const TONE_PILL: Record<StatusBadgeTone, string> = {
  accent: "bg-primary/10 text-primary",
  ok: "bg-status-ok-surface text-status-ok",
  warn: "bg-status-warn-surface text-status-warn",
  bad: "bg-status-bad-surface text-status-bad",
  critical: "bg-status-critical-surface text-status-critical",
  muted: "bg-status-neutral-surface text-status-neutral",
  info: "bg-status-active-surface text-status-active",
  violet: "bg-status-violet-surface text-status-violet",
};

/** Text colour of a tone, for an icon or a line that carries no pill. */
export const TONE_TEXT: Record<StatusBadgeTone, string> = {
  accent: "text-primary",
  ok: "text-status-ok",
  warn: "text-status-warn",
  bad: "text-status-bad",
  critical: "text-status-critical",
  muted: "text-muted-foreground",
  info: "text-status-active",
  violet: "text-status-violet",
};

/** Pill badge with a status dot. Caller maps domain values to a tone
 *  (e.g. operational→ok, investigating→warn) and passes the translated
 *  label as children. */
export function StatusBadge({
  tone,
  children,
  className,
  testId,
  dot = true,
}: {
  readonly tone: StatusBadgeTone;
  /** `false` draws the pill without its leading dot. */
  readonly dot?: boolean;
  readonly children: ReactNode;
  readonly className?: string;
  readonly testId?: string;
}): ReactNode {
  return (
    <span
      data-testid={testId}
      className={cn(
        // Px on phones: an app may shrink its root font for desktop density, the phone reading size stays.
        "inline-flex h-5 items-center gap-1.5 whitespace-nowrap rounded-full px-2 text-xs font-medium max-md:h-[20px] max-md:text-[12px]",
        TONE_PILL[tone],
        className,
      )}
    >
      {dot && (
        <span
          aria-hidden="true"
          data-status-dot
          className="size-1.5 shrink-0 rounded-full bg-current"
        />
      )}
      {children}
    </span>
  );
}
