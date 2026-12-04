// Web implementation of the timeline screen type: one row of tracks per lane,
// each backed by its own query; registered via TimelineBodyProvider in
// createKumikoApp. Positions are percentages of the range, so the year view
// fits the page without horizontal scrolling.

import type { TimelineLane, TimelineView } from "@cosmicdrift/kumiko-types/screen";
import { type ReactNode, useCallback, useMemo, useState } from "react";
import { navigateWithReturnTo, useReturnHost } from "../../app/return-to.tsx";
import type { TimelineEntry } from "../../app/timeline-entries.ts";
import {
  calendarDayStartMs,
  containsDay,
  shiftTimelineWindow,
  timelineWindow,
} from "../../app/timeline-range.ts";
import { type TimelineBodyProps, useLocale, useNav, useTranslation } from "../../index.ts";
import { serverNowMs } from "../../server-clock.ts";
import { PageSection } from "../primitives/layout.tsx";
import {
  TimelineFilterPicker,
  TimelineLaneChips,
  TimelineNavigation,
} from "./timeline-controls.tsx";
import { TimelineAxis } from "./timeline-grid.tsx";
import { TimelineLaneRow } from "./timeline-lane.tsx";

const DEFAULT_VIEW: TimelineView = "quarter";

export function WebTimelineBody({ screen, translate }: TimelineBodyProps): ReactNode {
  const t = useTranslation();
  const effectiveTranslate = translate ?? t;
  const nav = useNav();
  const host = useReturnHost();
  const timeZone = useLocale().timeZone();
  const todayMs = calendarDayStartMs(serverNowMs(), timeZone);

  const [range, setWindow] = useState(() =>
    timelineWindow(screen.defaultView ?? DEFAULT_VIEW, todayMs),
  );
  const [hiddenLaneIds, setHiddenLaneIds] = useState<ReadonlySet<string>>(new Set());
  const [filterValue, setFilterValue] = useState("");

  const toggleLane = useCallback((laneId: string) => {
    setHiddenLaneIds((current) => {
      const next = new Set(current);
      if (!next.delete(laneId)) next.add(laneId);
      return next;
    });
  }, []);

  const openEntry = useCallback(
    (entry: TimelineEntry) => {
      if (entry.screen === undefined) return;
      navigateWithReturnTo(nav, { screenId: entry.screen, entityId: entry.id }, host);
    },
    [nav, host],
  );

  const filter = screen.filter;
  const filterParams = useMemo(
    () => (filter === undefined || filterValue === "" ? {} : { [filter.payloadKey]: filterValue }),
    [filter, filterValue],
  );
  const laneLabel = (lane: TimelineLane): string => effectiveTranslate(lane.label);
  const visibleLanes = screen.lanes.filter((lane) => !hiddenLaneIds.has(lane.id));

  return (
    <PageSection className="flex flex-col gap-4">
      <TimelineNavigation
        range={range}
        t={t}
        onStep={(direction) => setWindow((current) => shiftTimelineWindow(current, direction))}
        onToday={() => setWindow((current) => timelineWindow(current.view, todayMs))}
        onViewChange={(view) =>
          setWindow((current) =>
            timelineWindow(view, containsDay(current, todayMs) ? todayMs : current.startMs),
          )
        }
      />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <TimelineLaneChips
          lanes={screen.lanes}
          hiddenLaneIds={hiddenLaneIds}
          laneLabel={laneLabel}
          t={t}
          onToggle={toggleLane}
        />
        {filter !== undefined && (
          <TimelineFilterPicker
            screenId={screen.id}
            filter={filter}
            value={filterValue}
            t={effectiveTranslate}
            onChange={setFilterValue}
          />
        )}
      </div>
      <TimelineAxis range={range} />
      <div className="flex flex-col gap-3">
        {visibleLanes.map((lane) => (
          <TimelineLaneRow
            key={lane.id}
            lane={lane}
            label={laneLabel(lane)}
            range={range}
            todayMs={todayMs}
            filterParams={filterParams}
            onOpen={openEntry}
          />
        ))}
      </div>
    </PageSection>
  );
}
