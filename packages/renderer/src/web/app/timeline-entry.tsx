import type { ReactNode } from "react";
import {
  type EntryLabelMeasure,
  type EntryLabelSide,
  entryDisplayKind,
  entryHasTarget,
  entryLabelPercent,
  entryLabelSide,
  type TimelineEntry,
} from "../../app/timeline-entries.ts";
import {
  placeInWindow,
  type TimelinePlacement,
  type TimelineWindow,
} from "../../app/timeline-range.ts";
import { useLocale } from "../../index.ts";
import { cn } from "../lib/cn.ts";
import { COLUMN_LABEL_FORMAT, formatUtc } from "./timeline-grid.tsx";
import { timelineBarClassName, timelineDotClassName } from "./timeline-tones.ts";

const ENTRY_FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const ENTRY_HOVER = "hover:ring-2 hover:ring-ring/50";

function entryTooltip(entry: TimelineEntry): string {
  return entry.subtitle === undefined || entry.subtitle === ""
    ? entry.title
    : `${entry.title} — ${entry.subtitle}`;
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

type FrameStyle = {
  readonly left?: string;
  readonly right?: string;
  readonly width?: string;
  readonly maxWidth?: string;
};

function EntryFrame({
  entry,
  labelSide,
  className,
  style,
  onOpen,
  children,
}: {
  readonly entry: TimelineEntry;
  readonly labelSide: EntryLabelSide;
  readonly className: string;
  readonly style: FrameStyle;
  readonly onOpen: ((entry: TimelineEntry) => void) | undefined;
  readonly children: ReactNode;
}): ReactNode {
  const shared = {
    "data-kind": entryDisplayKind(entry),
    "data-label": labelSide,
    title: entryTooltip(entry),
    style,
  };
  if (!entryHasTarget(entry) || onOpen === undefined) {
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
      aria-label={entryTooltip(entry)}
      onClick={() => onOpen(entry)}
      className={cn("absolute cursor-pointer text-left", ENTRY_FOCUS, ENTRY_HOVER, className)}
    >
      {children}
    </button>
  );
}

type MarkProps = {
  readonly entry: TimelineEntry;
  readonly range: TimelineWindow;
  readonly labelSide: EntryLabelSide;
  readonly labelPercent: number;
  readonly onOpen: ((entry: TimelineEntry) => void) | undefined;
};

function FlagMark({ entry, range, labelSide, labelPercent, onOpen }: MarkProps): ReactNode {
  const locale = useLocale().locale();
  const { leftPercent } = placeInWindow(range, entry.startMs, entry.startMs);
  const detail = entry.subtitle ?? formatUtc(entry.startMs, locale, COLUMN_LABEL_FORMAT.quarter);
  const toTheLeft = labelSide === "left";
  return (
    <EntryFrame
      entry={entry}
      labelSide={labelSide}
      style={
        toTheLeft
          ? { right: `${100 - leftPercent}%`, maxWidth: `${labelPercent}%` }
          : { left: `${leftPercent}%`, maxWidth: `${labelPercent}%` }
      }
      onOpen={onOpen}
      className={cn(
        "inset-y-0 flex items-center gap-1.5 rounded-sm px-0.5 text-[11px]",
        toTheLeft && "flex-row-reverse text-right",
      )}
    >
      <span
        aria-hidden="true"
        className={cn("size-2 shrink-0 rounded-full", timelineDotClassName(entry.tone))}
      />
      <span className="min-w-0 truncate">
        <span className="font-medium">{entry.title}</span>
        <span className="ml-1 text-muted-foreground">{detail}</span>
      </span>
    </EntryFrame>
  );
}

function barShape(entry: TimelineEntry, placement: TimelinePlacement): string {
  return cn(
    "min-w-2",
    entryDisplayKind(entry) === "gap"
      ? "rounded-md border border-dashed border-muted-foreground/60 bg-background text-muted-foreground"
      : timelineBarClassName(entry.tone),
    placement.continuesBefore ? "rounded-l-none" : "rounded-l-md",
    placement.continuesAfter ? "rounded-r-none" : "rounded-r-md",
  );
}

/** The bar with its label beside it: the frame is the bar plus the label room the lane layout reserved, clamped to the track. */
function BarWithLabelBeside({
  entry,
  range,
  labelSide,
  labelPercent,
  onOpen,
}: MarkProps): ReactNode {
  const placement = placeInWindow(range, entry.startMs, entry.endMs ?? entry.startMs);
  const toTheLeft = labelSide === "left";
  const frameLeft = toTheLeft
    ? Math.max(0, placement.leftPercent - labelPercent)
    : placement.leftPercent;
  const framePercent = toTheLeft
    ? placement.leftPercent + placement.widthPercent - frameLeft
    : Math.min(placement.widthPercent + labelPercent, 100 - placement.leftPercent);
  return (
    <EntryFrame
      entry={entry}
      labelSide={labelSide}
      style={{ left: `${frameLeft}%`, width: `${framePercent}%` }}
      onOpen={onOpen}
      className={cn("inset-y-1.5 flex items-stretch gap-1.5", toTheLeft && "flex-row-reverse")}
    >
      <span
        aria-hidden="true"
        className={cn("shrink-0", barShape(entry, placement))}
        style={{ width: `${(placement.widthPercent / framePercent) * 100}%` }}
      />
      <span
        className={cn(
          "min-w-0 flex-1 self-center truncate whitespace-nowrap text-[11px]",
          toTheLeft && "text-right",
        )}
      >
        <span className="font-medium">{entry.title}</span>
        {entry.subtitle !== undefined && (
          <span className="ml-1 text-muted-foreground">{entry.subtitle}</span>
        )}
      </span>
    </EntryFrame>
  );
}

function BarWithLabelInside({ entry, range, labelSide, onOpen }: MarkProps): ReactNode {
  const placement = placeInWindow(range, entry.startMs, entry.endMs ?? entry.startMs);
  return (
    <EntryFrame
      entry={entry}
      labelSide={labelSide}
      style={{ left: `${placement.leftPercent}%`, width: `${placement.widthPercent}%` }}
      onOpen={onOpen}
      className={cn("inset-y-1.5 overflow-hidden px-2 py-0.5", barShape(entry, placement))}
    >
      <EntryText entry={entry} />
    </EntryFrame>
  );
}

/** Absolutely positioned inside a lane row; the track is `position: relative`. */
export function TimelineEntryMark({
  entry,
  range,
  measure,
  onOpen,
}: {
  readonly entry: TimelineEntry;
  readonly range: TimelineWindow;
  readonly measure: EntryLabelMeasure | undefined;
  readonly onOpen: ((entry: TimelineEntry) => void) | undefined;
}): ReactNode {
  const labelSide = entryLabelSide(entry, range, measure);
  const props: MarkProps = {
    entry,
    range,
    labelSide,
    labelPercent: entryLabelPercent(entry, measure),
    onOpen,
  };
  if (entryDisplayKind(entry) === "flag") return <FlagMark {...props} />;
  return labelSide === "inside" ? (
    <BarWithLabelInside {...props} />
  ) : (
    <BarWithLabelBeside {...props} />
  );
}
