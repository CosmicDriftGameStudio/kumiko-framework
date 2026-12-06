// Web implementation of the timeline screen type: one row of tracks per lane,
// each backed by its own query; registered via TimelineBodyProvider in
// createKumikoApp. Positions are percentages of the range, so the year view
// fits the page without horizontal scrolling.

import type { TimelineLane, TimelineView } from "@cosmicdrift/kumiko-types/screen";
import { type ReactNode, useCallback, useMemo, useState } from "react";
import type { ErrorNotice } from "../../app/error-reference.tsx";
import { navigateWithReturnTo, useReturnHost } from "../../app/return-to.tsx";
import type { TimelineEntry } from "../../app/timeline-entries.ts";
import {
  calendarDayStartMs,
  containsDay,
  shiftTimelineWindow,
  timelineWindow,
} from "../../app/timeline-range.ts";
import { isRecord } from "../../headless/is-record.ts";
import {
  HeaderActionsBar,
  type TimelineBodyProps,
  useLocale,
  useNav,
  usePrimitives,
  useQuery,
  useRecordActions,
  useTranslation,
} from "../../index.ts";
import { serverNowMs } from "../../server-clock.ts";
import { PageSection } from "../primitives/layout.tsx";
import { renderActionErrorBanner } from "./dashboard-header.tsx";
import type { ScreenParams } from "./dashboard-shared.tsx";
import { StatGroupPanelBody } from "./dashboard-stat-group-panel.tsx";
import {
  TimelineFilterPicker,
  TimelineLaneChips,
  TimelineNavigation,
} from "./timeline-controls.tsx";
import { TimelineAxis } from "./timeline-grid.tsx";
import { TimelineLaneRow } from "./timeline-lane.tsx";

const DEFAULT_VIEW: TimelineView = "quarter";
const NO_ROW: Readonly<Record<string, unknown>> = {};
const NO_RECORD_ID = "";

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
  const screenParams = useMemo<ScreenParams>(
    () => ({
      filterParams,
      rangeParams: { from: range.from, to: range.to },
      recordParams: {},
    }),
    [filterParams, range.from, range.to],
  );
  const windowPayload = useMemo(
    () => ({ ...filterParams, from: range.from, to: range.to }),
    [filterParams, range.from, range.to],
  );
  const primitives = usePrimitives();
  const [actionError, setActionError] = useState<ErrorNotice | null>(null);
  const actionsQuery = screen.actionsRecordQuery;
  const actionsRow = useQuery<unknown>(actionsQuery ?? "", windowPayload, {
    enabled: actionsQuery !== undefined && screen.actions !== undefined,
    live: true,
  });
  // An error leaves the row empty and the buttons usable; only the wait for the row locks them.
  const actionsRowLoading =
    actionsQuery !== undefined && actionsRow.loading && actionsRow.data === null;
  const builtActions = useRecordActions({
    actions: screen.actions,
    record: isRecord(actionsRow.data) ? actionsRow.data : NO_ROW,
    recordId: NO_RECORD_ID,
    translate: effectiveTranslate,
    onWriteSuccess: actionsRow.refetch,
  });
  // Only a plain navigate reads nothing from the row; every other action may, so it waits for it.
  const usableWhileLoading = useMemo(
    () =>
      new Set(
        (screen.actions ?? [])
          .filter(
            (action) =>
              action.kind === "navigate" &&
              action.params === undefined &&
              action.entityId === undefined &&
              action.visible === undefined &&
              action.disabled === undefined &&
              typeof action.label === "string",
          )
          .map((action) => action.id),
      ),
    [screen.actions],
  );
  const headerActions = useMemo(
    () =>
      actionsRowLoading
        ? builtActions?.map((action) =>
            usableWhileLoading.has(action.id) ? action : { ...action, disabled: true as const },
          )
        : builtActions,
    [builtActions, actionsRowLoading, usableWhileLoading],
  );
  const laneLabel = (lane: TimelineLane): string => effectiveTranslate(lane.label);
  const visibleLanes = screen.lanes.filter((lane) => !hiddenLaneIds.has(lane.id));

  return (
    <PageSection className="flex flex-col gap-4">
      {headerActions !== undefined && headerActions.length > 0 && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <HeaderActionsBar
            actions={headerActions}
            Button={primitives.Button}
            Dialog={primitives.Dialog}
            ActionOverflowMenu={primitives.ActionOverflowMenu}
            onError={setActionError}
            reasonBelow
            overflowTestId={`timeline-${screen.id}-actions-overflow`}
          />
        </div>
      )}
      {renderActionErrorBanner(primitives, actionError)}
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
      {screen.panels?.map((panel) => (
        <StatGroupPanelBody
          key={panel.id}
          panel={panel}
          label={panel.label === undefined ? undefined : effectiveTranslate(panel.label)}
          screenId={screen.id}
          screenParams={screenParams}
          translate={effectiveTranslate}
        />
      ))}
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
