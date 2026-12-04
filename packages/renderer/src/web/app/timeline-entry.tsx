import type { ReactNode } from "react";
import {
  entryDisplayKind,
  FLAG_SPAN_SHARE,
  type TimelineEntry,
} from "../../app/timeline-entries.ts";
import { placeInWindow, type TimelineWindow } from "../../app/timeline-range.ts";
import { cn } from "../lib/cn.ts";
import { timelineBarClassName, timelineDotClassName } from "./timeline-tones.ts";

const ENTRY_FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function entryTooltip(entry: TimelineEntry): string {
  return entry.subtitle === undefined ? entry.title : `${entry.title} — ${entry.subtitle}`;
}

function EntryText({ entry }: { readonly entry: TimelineEntry }): ReactNode {
  return (
    <>
      <span className="block truncate text-xs font-medium">{entry.title}</span>
      {entry.subtitle !== undefined && (
        <span className="block truncate text-[11px] opacity-80">{entry.subtitle}</span>
      )}
    </>
  );
}

function EntryFrame({
  entry,
  className,
  style,
  onOpen,
  children,
}: {
  readonly entry: TimelineEntry;
  readonly className: string;
  readonly style: { readonly left: string; readonly width?: string; readonly maxWidth?: string };
  readonly onOpen: ((entry: TimelineEntry) => void) | undefined;
  readonly children: ReactNode;
}): ReactNode {
  const shared = {
    "data-kind": entryDisplayKind(entry),
    title: entryTooltip(entry),
    style,
  };
  if (entry.screen === undefined || onOpen === undefined) {
    return (
      <div {...shared} className={cn("absolute text-left", className)}>
        {children}
      </div>
    );
  }
  return (
    <button
      {...shared}
      type="button"
      onClick={() => onOpen(entry)}
      className={cn("absolute text-left", ENTRY_FOCUS, className)}
    >
      {children}
    </button>
  );
}

/** Absolutely positioned inside a lane row; the track is `position: relative`. */
export function TimelineEntryMark({
  entry,
  range,
  onOpen,
}: {
  readonly entry: TimelineEntry;
  readonly range: TimelineWindow;
  readonly onOpen: ((entry: TimelineEntry) => void) | undefined;
}): ReactNode {
  const kind = entryDisplayKind(entry);
  if (kind === "flag") {
    const { leftPercent } = placeInWindow(range, entry.startMs, entry.startMs);
    return (
      <EntryFrame
        entry={entry}
        style={{ left: `${leftPercent}%`, maxWidth: `${FLAG_SPAN_SHARE * 100}%` }}
        onOpen={onOpen}
        className="flex items-center gap-1.5 rounded-sm px-0.5"
      >
        <span
          aria-hidden="true"
          className={cn("size-2 shrink-0 rounded-full", timelineDotClassName(entry.tone))}
        />
        <span className="truncate text-xs font-medium">{entry.title}</span>
      </EntryFrame>
    );
  }
  const placement = placeInWindow(range, entry.startMs, entry.endMs ?? entry.startMs);
  return (
    <EntryFrame
      entry={entry}
      style={{ left: `${placement.leftPercent}%`, width: `${placement.widthPercent}%` }}
      onOpen={onOpen}
      className={cn(
        "min-w-2 overflow-hidden px-2 py-0.5",
        kind === "gap"
          ? "rounded-md border border-dashed border-muted-foreground/60 text-muted-foreground"
          : timelineBarClassName(entry.tone),
        placement.continuesBefore ? "rounded-l-none" : "rounded-l-md",
        placement.continuesAfter ? "rounded-r-none" : "rounded-r-md",
      )}
    >
      <EntryText entry={entry} />
    </EntryFrame>
  );
}
