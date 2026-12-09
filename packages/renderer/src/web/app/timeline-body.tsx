// Web implementation of the timeline screen type: one row of tracks per lane,
// each backed by its own query; registered via TimelineBodyProvider in
// createKumikoApp. Positions are percentages of the range, so the year view
// fits the page without horizontal scrolling. Navigation, view switch and
// actions sit in the shell's page header when there is one.

import type {
  DashboardStatGroupPanel,
  TimelineLane,
  TimelineView,
} from "@cosmicdrift/kumiko-types/screen";
import { type ReactNode, useCallback, useMemo, useState } from "react";
import { runClientAction, useClientActionRuntime } from "../../app/client-actions.tsx";
import type { ErrorNotice } from "../../app/error-reference.tsx";
import { HeaderActionReasons } from "../../app/header-action-reasons.tsx";
import { headerButtonReasons } from "../../app/header-actions.ts";
import { navigateWithReturnTo, useReturnHost } from "../../app/return-to.tsx";
import { lanesForView, type TimelineEntry } from "../../app/timeline-entries.ts";
import {
  calendarDayStartMs,
  shiftTimelineWindow,
  switchTimelineView,
  timelineWindow,
} from "../../app/timeline-range.ts";
import { rendererError } from "../../dev-console.ts";
import {
  HeaderActionsBar,
  type TimelineBodyProps,
  useLocale,
  useNav,
  usePrimitives,
  useTranslation,
} from "../../index.ts";
import { usePageHeaderSlotAvailable } from "../../page-header-slot.ts";
import { serverNowMs } from "../../server-clock.ts";
import { cn } from "../lib/cn.ts";
import { PageSection } from "../primitives/layout.tsx";
import { renderActionErrorBanner } from "./dashboard-header.tsx";
import type { ScreenParams } from "./dashboard-shared.tsx";
import { StatGroupPanelBody } from "./dashboard-stat-group-panel.tsx";
import {
  GatedGridCell,
  useDashboardVisibility,
  VisibilityGateQueries,
  VisibilityQueryContext,
} from "./dashboard-visibility.tsx";
import {
  TimelineFilterChips,
  TimelineLaneChips,
  TimelineNavigation,
} from "./timeline-controls.tsx";
import { TimelineAxis } from "./timeline-grid.tsx";
import { useLaneVisibility, useTimelineHeaderActions } from "./timeline-hooks.ts";
import { TimelineLaneRow } from "./timeline-lane.tsx";

const DEFAULT_VIEW: TimelineView = "quarter";
const NO_PANELS: readonly DashboardStatGroupPanel[] = [];

export function WebTimelineBody({ screen, translate }: TimelineBodyProps): ReactNode {
  const t = useTranslation();
  const effectiveTranslate = translate ?? t;
  const nav = useNav();
  const host = useReturnHost();
  const clientActionRuntime = useClientActionRuntime();
  const usesPageHeaderSlot = usePageHeaderSlotAvailable();
  const timeZone = useLocale().timeZone();
  const todayMs = calendarDayStartMs(serverNowMs(), timeZone);

  const [range, setWindow] = useState(() =>
    timelineWindow(screen.defaultView ?? DEFAULT_VIEW, todayMs),
  );
  const availableLanes = useMemo(
    () => lanesForView(screen.lanes, range.view),
    [screen.lanes, range.view],
  );
  const { hiddenLaneIds, toggleLane, showOnlyLane, showAllLanes } =
    useLaneVisibility(availableLanes);
  const [filterValue, setFilterValue] = useState("");

  const openEntry = useCallback(
    (entry: TimelineEntry) => {
      if (entry.clientAction !== undefined) {
        runClientAction({
          action: {
            kind: "clientAction",
            id: entry.id,
            label: entry.title,
            action: entry.clientAction.action,
            successMessage: false,
          },
          payload: entry.clientAction.payload ?? {},
          runtime: clientActionRuntime,
          translate: effectiveTranslate,
        }).catch((error: unknown) => rendererError("[kumiko] timeline entry action failed", error));
        return;
      }
      if (entry.screen === undefined) return;
      navigateWithReturnTo(
        nav,
        { screenId: entry.screen, entityId: entry.entityId ?? entry.id },
        host,
        entry.params,
      );
    },
    [nav, host, clientActionRuntime, effectiveTranslate],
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
  const panels = screen.panels ?? NO_PANELS;
  const visibility = useDashboardVisibility(panels, screenParams);
  const primitives = usePrimitives();
  const [actionError, setActionError] = useState<ErrorNotice | null>(null);
  const headerActions = useTimelineHeaderActions(screen, windowPayload, effectiveTranslate);
  const laneLabel = (lane: TimelineLane): string => effectiveTranslate(lane.label);
  const visibleLanes = availableLanes.filter((lane) => !hiddenLaneIds.has(lane.id));

  const hasActions = headerActions !== undefined && headerActions.length > 0;
  // Every action stays a button: the timeline header has room for them next to the navigation.
  const inlineActionIds = headerActions?.map((action) => action.id);
  const headerControls = (
    <div className={cn("flex min-w-0 items-center gap-2", !usesPageHeaderSlot && "flex-wrap")}>
      <TimelineNavigation
        range={range}
        t={t}
        onStep={(direction) => setWindow((current) => shiftTimelineWindow(current, direction))}
        onToday={() => setWindow((current) => timelineWindow(current.view, todayMs))}
        onViewChange={(view) => setWindow((current) => switchTimelineView(current, view, todayMs))}
      />
      {hasActions && (
        <HeaderActionsBar
          actions={headerActions}
          Button={primitives.Button}
          Dialog={primitives.Dialog}
          ActionOverflowMenu={primitives.ActionOverflowMenu}
          onError={setActionError}
          inlineActionIds={inlineActionIds}
          hideIcon={false}
          reasonBelow={!usesPageHeaderSlot}
          overflowTestId={`timeline-${screen.id}-actions-overflow`}
        />
      )}
    </div>
  );

  return (
    <PageSection className="flex flex-col gap-4">
      {usesPageHeaderSlot ? <primitives.PageHeader actions={headerControls} /> : headerControls}
      {usesPageHeaderSlot && hasActions && (
        <HeaderActionReasons
          testId={`timeline-${screen.id}-action-reasons`}
          reasons={headerButtonReasons({
            actions: headerActions,
            collapseAfterPrimary: false,
            inlineActionIds,
            compact: false,
          })}
        />
      )}
      {renderActionErrorBanner(primitives, actionError)}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <TimelineLaneChips
          lanes={availableLanes}
          hiddenLaneIds={hiddenLaneIds}
          laneLabel={laneLabel}
          t={t}
          onToggle={toggleLane}
          onShowOnly={showOnlyLane}
          onShowAll={showAllLanes}
        />
        {filter !== undefined && (
          <TimelineFilterChips
            filter={filter}
            value={filterValue}
            t={effectiveTranslate}
            onChange={setFilterValue}
          />
        )}
      </div>
      <div className="overflow-hidden rounded-lg border border-border">
        <TimelineAxis range={range} />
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
      {panels.length > 0 && (
        <VisibilityQueryContext.Provider value={visibility.gateResultsWithPending}>
          <VisibilityGateQueries
            gates={visibility.visibilityGates}
            onResult={visibility.gateResults.report}
            onForget={visibility.gateResults.forget}
          />
          <div className="flex flex-wrap items-stretch gap-4">
            {panels.map((panel) => {
              const label = panel.label === undefined ? undefined : effectiveTranslate(panel.label);
              return (
                <GatedGridCell
                  key={panel.id}
                  panel={panel}
                  screenParams={screenParams}
                  label={label ?? panel.id}
                  className="flex-1 basis-64"
                >
                  <StatGroupPanelBody
                    panel={panel}
                    label={label}
                    screenId={screen.id}
                    screenParams={screenParams}
                    translate={effectiveTranslate}
                  />
                </GatedGridCell>
              );
            })}
          </div>
        </VisibilityQueryContext.Provider>
      )}
    </PageSection>
  );
}
