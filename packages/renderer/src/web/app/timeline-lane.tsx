import type { TimelineLane } from "@cosmicdrift/kumiko-framework/ui-types";
import { type ReactNode, useMemo } from "react";
import { layoutLane, parseLaneAnswer, type TimelineEntry } from "../../app/timeline-entries.ts";
import type { TimelineWindow } from "../../app/timeline-range.ts";
import { usePrimitives, useQuery, useTranslation } from "../../index.ts";
import { cn } from "../lib/cn.ts";
import { ErrorState, LoadingState } from "../widgets/states.tsx";
import { TimelineEntryMark } from "./timeline-entry.tsx";
import { LANE_LABEL_CLASS, TimelineGrid } from "./timeline-grid.tsx";

// Matches the `h-11` of a row.
const ROW_HEIGHT_REM = 2.75;

function LaneTrack({
  entries,
  range,
  todayMs,
  onOpen,
}: {
  readonly entries: readonly TimelineEntry[];
  readonly range: TimelineWindow;
  readonly todayMs: number;
  readonly onOpen: (entry: TimelineEntry) => void;
}): ReactNode {
  const rows = useMemo(() => layoutLane(entries, range), [entries, range]);
  const rowCount = Math.max(rows.length, 1);
  return (
    <div
      className="relative overflow-hidden rounded-md bg-muted/30"
      style={{ height: `${rowCount * ROW_HEIGHT_REM}rem` }}
    >
      <TimelineGrid range={range} todayMs={todayMs} />
      {rows.map((row, rowIndex) => (
        <div
          key={row[0]?.entry.id ?? rowIndex}
          className="absolute inset-x-0 h-11"
          style={{ top: `${rowIndex * ROW_HEIGHT_REM}rem` }}
        >
          {row.map(({ entry }) => (
            <TimelineEntryMark key={entry.id} entry={entry} range={range} onOpen={onOpen} />
          ))}
        </div>
      ))}
    </div>
  );
}

export function TimelineLaneRow({
  lane,
  label,
  range,
  todayMs,
  filterParams,
  onOpen,
}: {
  readonly lane: TimelineLane;
  readonly label: string;
  readonly range: TimelineWindow;
  readonly todayMs: number;
  readonly filterParams: Readonly<Record<string, unknown>>;
  readonly onOpen: (entry: TimelineEntry) => void;
}): ReactNode {
  const { Banner } = usePrimitives();
  const t = useTranslation();
  const { data, error, loading, refetch } = useQuery<unknown>(lane.query, {
    ...filterParams,
    from: range.from,
    to: range.to,
  });
  const entries = useMemo(() => (data === null ? undefined : parseLaneAnswer(data)), [data]);
  const laneEntries = useMemo(
    () =>
      entries?.map((entry) => (entry.tone === undefined ? { ...entry, tone: lane.tone } : entry)),
    [entries, lane.tone],
  );

  let body: ReactNode;
  if (error !== null) {
    body = <ErrorState error={error} onRetry={() => void refetch()} />;
  } else if (data !== null && laneEntries === undefined) {
    body = <Banner variant="error">{t("kumiko.timeline.lane.invalid")}</Banner>;
  } else if (loading && laneEntries === undefined) {
    body = <LoadingState rows={1} />;
  } else {
    body = (
      <LaneTrack entries={laneEntries ?? []} range={range} todayMs={todayMs} onOpen={onOpen} />
    );
  }

  return (
    <section aria-label={label} className="flex items-start gap-3">
      <h3 className={cn(LANE_LABEL_CLASS, "pt-2.5 text-sm font-medium")}>{label}</h3>
      <div className="min-w-0 flex-1">{body}</div>
    </section>
  );
}
