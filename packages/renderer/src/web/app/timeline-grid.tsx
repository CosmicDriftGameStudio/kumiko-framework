import type { ReactNode } from "react";
import { containsDay, type TimelineWindow } from "../../app/timeline-range.ts";
import { useLocale } from "../../index.ts";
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

function columnLabel(range: TimelineWindow, startMs: number, locale: string): string {
  const options: Intl.DateTimeFormatOptions =
    range.view === "month" ? { day: "numeric" } : { month: "short" };
  return new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" }).format(startMs);
}

export function TimelineAxis({ range }: { readonly range: TimelineWindow }): ReactNode {
  const locale = useLocale().locale();
  return (
    <div className="flex items-end gap-3">
      <div className={LANE_LABEL_CLASS} />
      <div className="relative h-6 min-w-0 flex-1">
        {range.columns.map((column) => (
          <div
            key={column.startMs}
            className="absolute inset-y-0 truncate text-center text-xs text-muted-foreground"
            style={{ left: `${column.leftPercent}%`, width: `${column.widthPercent}%` }}
          >
            {columnLabel(range, column.startMs, locale)}
          </div>
        ))}
      </div>
    </div>
  );
}
