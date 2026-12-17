import type { TimelineLane } from "@cosmicdrift/kumiko-framework/ui-types";
import { type ReactNode, useMemo } from "react";
import { withOccurrenceKeys } from "../../app/occurrence-keys.ts";
import { layoutLane, parseLaneAnswer, type TimelineEntry } from "../../app/timeline-entries.ts";
import type { TimelineWindow } from "../../app/timeline-range.ts";
import { useLocale, usePrimitives, useQuery, useTranslation } from "../../index.ts";
import { Icon } from "../icons.tsx";
import { cn } from "../lib/cn.ts";
import { ErrorState, LoadingState } from "../widgets/states.tsx";
import { TimelineEntryMark } from "./timeline-entry.tsx";
import { LANE_LABEL_CLASS, TimelineGrid } from "./timeline-grid.tsx";
import { useEntryLabelMeasure, useTrackSize } from "./timeline-measure.ts";

// Matches the `h-[3.25rem]` of a row.
const ROW_HEIGHT_REM = 3.25;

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
  const { ref, width, fontFamily } = useTrackSize();
  const measure = useEntryLabelMeasure(fontFamily, width);
  const rows = useMemo(() => layoutLane(entries, range, measure), [entries, range, measure]);
  const rowCount = Math.max(rows.length, 1);
  return (
    <div
      ref={ref}
      className="relative overflow-hidden"
      style={{ height: `${rowCount * ROW_HEIGHT_REM}rem` }}
    >
      <TimelineGrid range={range} todayMs={todayMs} />
      {withOccurrenceKeys(rows, (row) => row[0]?.entry.id ?? "").map(
        ({ entry: row, key }, rowIndex) => (
          <div
            key={key}
            className="absolute inset-x-0 h-[3.25rem]"
            style={{ top: `${rowIndex * ROW_HEIGHT_REM}rem` }}
          >
            {withOccurrenceKeys(row, (occupied) => occupied.entry.id).map(
              ({ entry: { entry }, key: entryKey }) => (
                <TimelineEntryMark
                  key={entryKey}
                  entry={entry}
                  range={range}
                  measure={measure}
                  onOpen={onOpen}
                />
              ),
            )}
          </div>
        ),
      )}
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
  const { data, error, loading, refetch } = useQuery<unknown>(
    lane.query,
    { ...filterParams, from: range.from, to: range.to },
    { live: true, batch: true },
  );
  const timeZone = useLocale().timeZone();
  const answer = useMemo(
    () => (data === null ? undefined : parseLaneAnswer(data, timeZone)),
    [data, timeZone],
  );
  const laneEntries = useMemo(
    () =>
      answer?.entries.map((entry) =>
        entry.tone === undefined ? { ...entry, tone: lane.tone } : entry,
      ),
    [answer, lane.tone],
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
      <>
        {answer !== undefined && answer.rejectedRowCount > 0 && (
          <Banner variant="error">{t("kumiko.timeline.lane.invalid")}</Banner>
        )}
        <LaneTrack entries={laneEntries ?? []} range={range} todayMs={todayMs} onOpen={onOpen} />
      </>
    );
  }

  return (
    <section aria-label={label} className="flex border-t border-border">
      <h3
        className={cn(
          LANE_LABEL_CLASS,
          "m-0 flex items-center gap-2 border-r border-border bg-muted/40 px-2.5 py-2 text-xs font-semibold",
        )}
      >
        {lane.icon !== undefined && <Icon name={lane.icon} className="size-4 shrink-0" />}
        <span className="min-w-0 break-words">{label}</span>
      </h3>
      <div className="min-w-0 flex-1">{body}</div>
    </section>
  );
}
