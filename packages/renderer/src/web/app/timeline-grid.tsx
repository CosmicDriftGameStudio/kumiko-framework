import type { ReactNode } from "react";
import { containsDay, type TimelineWindow, utcPlainDate } from "../../app/timeline-range.ts";
import { useLocale, useTranslation } from "../../index.ts";
import { cn } from "../lib/cn.ts";

/** Lane label column; the axis header uses the same width so columns line up with the tracks. */
export const LANE_LABEL_CLASS = "w-24 shrink-0 sm:w-36";

/** Column separators and the today marker behind a lane's entries. */
export function TimelineGrid({
  range,
  todayMs,
}: {
  readonly range: TimelineWindow;
  readonly todayMs: number;
}): ReactNode {
  const todayInside = containsDay(range, todayMs);
  const span = range.endMs - range.startMs;
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0">
      {range.columns.map((column, index) => (
        <div
          key={column.startMs}
          className={cn("absolute inset-y-0 border-border", index > 0 && "border-l")}
          style={{ left: `${column.leftPercent}%`, width: `${column.widthPercent}%` }}
        />
      ))}
      {todayInside && (
        <div
          className="absolute inset-y-0 w-px bg-primary"
          style={{ left: `${((todayMs - range.startMs) / span) * 100}%` }}
        />
      )}
    </div>
  );
}

export const COLUMN_LABEL_FORMAT: Readonly<
  Record<TimelineWindow["view"], Intl.DateTimeFormatOptions>
> = {
  month: { day: "numeric" },
  quarter: { day: "2-digit", month: "2-digit" },
  year: { month: "short" },
};

export function formatUtc(ms: number, locale: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" }).format(ms);
}

export function TimelineAxis({ range }: { readonly range: TimelineWindow }): ReactNode {
  const locale = useLocale().locale();
  const t = useTranslation();
  const cornerLabel =
    range.view === "quarter"
      ? t("kumiko.timeline.axis.week")
      : range.view === "year"
        ? String(utcPlainDate(range.startMs).year)
        : formatUtc(range.startMs, locale, { month: "long" });
  return (
    <div className="flex">
      <div
        className={cn(
          LANE_LABEL_CLASS,
          "flex items-center border-r border-border bg-muted/40 px-2.5 py-1.5 text-xs font-semibold",
        )}
      >
        {cornerLabel}
      </div>
      <div className="relative h-7 min-w-0 flex-1">
        {range.columns.map((column, index) => (
          <div
            key={column.startMs}
            className={cn(
              "absolute inset-y-0 truncate px-1 py-1.5 text-[11px] text-muted-foreground",
              index > 0 && "border-l border-border",
            )}
            style={{ left: `${column.leftPercent}%`, width: `${column.widthPercent}%` }}
          >
            {formatUtc(column.startMs, locale, COLUMN_LABEL_FORMAT[range.view])}
          </div>
        ))}
      </div>
    </div>
  );
}
