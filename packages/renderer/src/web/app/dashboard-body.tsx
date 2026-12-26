// Web implementation of the dashboard screen type: renders the declared
// panels via the widget kit (StatCard, charts, FeedList, ProgressList,
// DashboardListTable) in a responsive grid. Registered via
// DashboardBodyProvider in createKumikoApp so the KumikoScreen switch stays
// platform-agnostic.
//
// Panel data contracts (see DashboardPanelDefinition in kumiko-framework):
//   stat          → flat record; valueField/subField/toneField point at
//                   values (strings are display-ready, DashboardI18nText is
//                   translated, the renderer formats numbers with the user
//                   locale; `valueFormat` renders them as currency from minor
//                   units). sparklineField → { atMs, value }[].
//                   deltaField/deltaDirectionField(+deltaToneField) are
//                   optional: the tile shows a delta chip ("↓23 %") only when
//                   BOTH fields are configured AND returned.
//                   icon/accentColor are static on the panel (not query
//                   fields): icon goes through extensionSectionComponents like
//                   custom panels, accentColor is a raw CSS color value.
//   stat-group    → several stat panels, each child stays an independent
//                   query; with a label it sits under a section title,
//                   without one it renders as a flat KPI strip. `span` works
//                   like on other panels; columns follow the number of values.
//   chart         → depends on `chart`: timeseries { points, windowStartMs,
//                   windowEndMs, markers? }, stacked-bars / stacked-area
//                   { series, windowStartMs, windowEndMs, todayMs?, markers? }
//                   (marker labels: DashboardText; `scrollable`, `ranges` and
//                   `brush` only for stacked-area),
//                   segment-bars { rows: { key, label, value, segments }[] }
//   list          → paged envelope { rows, nextCursor, total? } like
//                   projectionList.
//   feed          → { rows: { primary: DashboardText, trailing?: DashboardText }[] }
//   progress-list → { rows: { label: DashboardText, value: DashboardText, fraction }[] }
//                   or, per row, used / limit instead of value / fraction
//   text          → no query; static `blocks` (heading, paragraph, list, code, hint),
//                   text/items are i18n keys, code is shown verbatim.
//   custom        → no query; an app component registered via
//                   extensionSectionComponents fetches its own data.
//   screen        → no own query; embeds another declarative screen via
//                   KumikoScreen. visibleWhen reads a flat record (live); the
//                   tile is dropped when the user can't access the target.
//
// Screen filter (DashboardFilterDefinition) and time range (timeRange): the
// selected values are merged into the panel queries under `filter.id` /
// `timeRange.id` (panel `params` win, `ignoreScreenFilter` drops only the
// filter). useQuery refetches automatically through its existing payloadKey
// mechanism, so no special case is needed. Each query panel loads and fails
// on its own (skeleton / empty / error with retry).
//
// Record binding (DashboardRecordBinding): the record id from the URL search
// param is merged into every panel and gate query after filter/timeRange and
// before panel `params`. Without the param the screen shows a hint and runs no
// query. `record.query` loads the row for the title, header `actions` and
// `refresh.field`; an action success and every refresh tick refetch the record
// and all panels (each panel query registers its refetch in the registry).

import type {
  DashboardCustomPanel,
  DashboardPanelDefinition,
  DashboardPanelSpan,
  DashboardScreenDefinition,
  DashboardScreenPanel,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import { dashboardDescription } from "../../app/dashboard-description.ts";
import { panelsInNarrowOrder } from "../../app/dashboard-narrow-order.ts";
import { DashboardRowsProvider, useDashboardRow } from "../../app/dashboard-row-disclosure.tsx";
import { screenTitleKey } from "../../app/shell-breadcrumb.ts";
import type { Translate } from "../../headless/index.ts";
import {
  type DashboardBodyProps,
  useNav,
  usePageHeaderCompact,
  usePageHeaderSlotAvailable,
  usePrimitives,
  useTranslation,
} from "../../index.ts";
import { PageSection } from "../primitives/layout.tsx";
import { useIsBelowSmViewport } from "../primitives/use-narrow-viewport.ts";
import { ChartPanelBody } from "./dashboard-chart-panel.tsx";
import { DashboardEmptyStartGate } from "./dashboard-empty-start.tsx";
import {
  buildScopeBadge,
  type DashboardHeaderModel,
  recordTitleText,
  renderActionErrorBanner,
  renderDescriptionAndNotice,
  renderHeaderActionReasons,
  renderHeaderActionsBar,
  renderPageHeaderSlot,
  renderRecordError,
  renderRecordMissing,
  renderTitleRow,
} from "./dashboard-header.tsx";
import { DashboardHeaderCsvActions } from "./dashboard-header-csv.tsx";
import { DashboardHeaderNavigation } from "./dashboard-header-navigation.tsx";
import { ListPanelBody } from "./dashboard-list-panel.tsx";
import { HiddenOnNarrow } from "./dashboard-narrow-gate.tsx";
import { DashboardPanelGrid } from "./dashboard-panel-columns.tsx";
import { CustomPanelBody, FeedPanelBody, ProgressListPanelBody } from "./dashboard-panels.tsx";
import { ScreenPanelTile } from "./dashboard-screen-tiles.tsx";
import {
  DashboardQueryContext,
  HALF_PANEL,
  PanelLoadedContext,
  type ScreenParams,
  STAT_PANEL,
  THIRD_PANEL,
  TWO_THIRDS_PANEL,
  useDashboardFormats,
  WIDE_PANEL,
} from "./dashboard-shared.tsx";
import { StatGroupPanelBody } from "./dashboard-stat-group-panel.tsx";
import { StatPanelBody } from "./dashboard-stat-panel.tsx";
import { TextPanelBody } from "./dashboard-text-panel.tsx";
import {
  GatedGridCell,
  useDashboardVisibility,
  VisibilityGateQueries,
  VisibilityQueryContext,
} from "./dashboard-visibility.tsx";
import {
  useDashboardHeaderActions,
  useDashboardRecord,
  useDashboardScreenParams,
} from "./use-dashboard-screen-state.ts";

const SPAN_CLASS_NAMES: Readonly<Record<DashboardPanelSpan, string>> = {
  half: HALF_PANEL,
  full: WIDE_PANEL,
  third: THIRD_PANEL,
  "two-thirds": TWO_THIRDS_PANEL,
};

function panelSpanClassName(panel: DashboardPanelDefinition): string {
  if (panel.kind === "stat") return STAT_PANEL;
  if ("span" in panel && panel.span !== undefined) return SPAN_CLASS_NAMES[panel.span];
  if (panel.kind === "feed" || panel.kind === "progress-list") return HALF_PANEL;
  return WIDE_PANEL;
}

function PanelBody({
  panel,
  label,
  featureName,
  screenId,
  screenParams,
  translate,
}: {
  readonly panel: Exclude<DashboardPanelDefinition, DashboardScreenPanel>;
  readonly label: string | undefined;
  readonly featureName: string;
  readonly screenId: string;
  readonly screenParams: ScreenParams;
  readonly translate: Translate;
}): ReactNode {
  if (panel.kind === "stat-group") {
    return (
      <StatGroupPanelBody
        panel={panel}
        label={label}
        screenId={screenId}
        screenParams={screenParams}
        translate={translate}
      />
    );
  }
  if (panel.kind === "custom") {
    return (
      <CustomPanelBody
        panel={panel}
        screenId={screenId}
        filterParams={{
          ...screenParams.filterParams,
          ...screenParams.rangeParams,
          ...screenParams.recordParams,
          ...panel.params,
        }}
      />
    );
  }
  const text = label ?? "";
  if (panel.kind === "stat") {
    return (
      <StatPanelBody
        panel={panel}
        label={text}
        screenId={screenId}
        screenParams={screenParams}
        translate={translate}
        variant="card"
      />
    );
  }
  if (panel.kind === "chart") {
    return (
      <ChartPanelBody
        panel={panel}
        label={text}
        screenParams={screenParams}
        translate={translate}
      />
    );
  }
  if (panel.kind === "list") {
    return (
      <ListPanelBody
        panel={panel}
        label={text}
        featureName={featureName}
        screenId={screenId}
        screenParams={screenParams}
        translate={translate}
      />
    );
  }
  if (panel.kind === "feed") {
    return (
      <FeedPanelBody panel={panel} label={text} screenParams={screenParams} translate={translate} />
    );
  }
  if (panel.kind === "text") {
    return (
      <TextPanelBody
        screenId={screenId}
        panel={panel}
        label={label}
        screenParams={screenParams}
        translate={translate}
      />
    );
  }
  return (
    <ProgressListPanelBody
      panel={panel}
      label={text}
      screenParams={screenParams}
      translate={translate}
    />
  );
}

function isLonePrimaryNavigation(
  screen: DashboardScreenDefinition,
  recordActions: readonly unknown[] | undefined,
): boolean {
  const [action, ...others] = screen.headerNavigation ?? [];
  return (
    action !== undefined &&
    others.length === 0 &&
    action.style === "primary" &&
    action.icon !== undefined &&
    screen.headerActions === undefined &&
    (recordActions?.length ?? 0) === 0
  );
}

function OpenRowOnly({
  panel,
  children,
}: {
  readonly panel: DashboardCustomPanel;
  readonly children: ReactNode;
}): ReactNode {
  return useDashboardRow(panel)?.isOpen === true ? children : null;
}

function renderDashboardPanel(
  panel: DashboardPanelDefinition,
  featureName: string,
  screenId: string,
  screenParams: ScreenParams,
  translate: Translate,
): ReactNode {
  if (panel.kind === "screen") {
    return (
      <HiddenOnNarrow
        key={panel.id}
        hide={panel.hideOnNarrow === true || panel.hideOnNarrow === "web"}
      >
        <ScreenPanelTile
          panel={panel}
          featureName={featureName}
          recordId={screenParams.recordId}
          translate={translate}
        />
      </HiddenOnNarrow>
    );
  }
  const label =
    panel.kind === "custom" || panel.label === undefined
      ? undefined
      : translate(
          panel.label,
          (panel.kind === "progress-list" || panel.kind === "list") &&
            panel.labelParams !== undefined
            ? Object.fromEntries(Object.keys(panel.labelParams).map((param) => [param, ""]))
            : undefined,
        );
  const cell = (
    <HiddenOnNarrow
      key={panel.id}
      hide={panel.hideOnNarrow === true || panel.hideOnNarrow === "web"}
    >
      <GatedGridCell
        panel={panel}
        screenParams={screenParams}
        label={label ?? panel.id}
        className={panelSpanClassName(panel)}
      >
        <PanelBody
          panel={panel}
          label={label}
          featureName={featureName}
          screenId={screenId}
          screenParams={screenParams}
          translate={translate}
        />
      </GatedGridCell>
    </HiddenOnNarrow>
  );
  return panel.kind === "custom" && panel.collapsed !== undefined ? (
    <OpenRowOnly key={panel.id} panel={panel}>
      {cell}
    </OpenRowOnly>
  ) : (
    cell
  );
}

export function WebDashboardBody({
  featureName,
  screen,
  translate,
}: DashboardBodyProps): ReactNode {
  const t = useTranslation();
  const effectiveTranslate = translate ?? t;
  const primitives = usePrimitives();
  const nav = useNav();
  const headerSlotAvailable = usePageHeaderSlotAvailable();
  const headerCompactContext = usePageHeaderCompact();
  const { formatLongDate, formatWeekdayDate } = useDashboardFormats();
  const belowSm = useIsBelowSmViewport();

  const params = useDashboardScreenParams(screen, effectiveTranslate, nav);
  const { screenParams } = params;
  const visibility = useDashboardVisibility(screen.panels, screenParams);
  const record = useDashboardRecord(screen, params);
  const { recordQuery, recordRow, refetchRecord } = record;
  const { actionError, setActionError, headerActions } = useDashboardHeaderActions(
    screen,
    params,
    record,
    effectiveTranslate,
  );

  const description = dashboardDescription(screen, effectiveTranslate);
  const scopeBadge = buildScopeBadge(screen, effectiveTranslate);

  if (params.recordMissing) {
    return (
      <PageSection className="flex flex-col gap-4" testId={`dashboard-${screen.id}`}>
        {renderRecordMissing(primitives, t, screen.id)}
      </PageSection>
    );
  }

  const screenTitle = screen.showTitle === true ? t(screenTitleKey(screen.id)) : undefined;
  // A phone keeps a screen's own title as the body heading; wider, it stands in the shell bar like a list's.
  const usesPageHeaderSlot = headerSlotAvailable && (screenTitle === undefined || !belowSm);
  // Below sm the compact header has no room for a segmented switch beside the actions.
  const rangeInHeader = screen.timeRange?.placement === "header" && usesPageHeaderSlot && !belowSm;
  const model: DashboardHeaderModel = {
    screen,
    screenParams,
    t,
    translate: effectiveTranslate,
    primitives,
    headerActions,
    setActionError,
    headerCompactContext,
    headerSlotAvailable,
    usesPageHeaderSlot,
    recordTitle: recordTitleText(recordRow, params.recordBinding?.titleField),
    screenTitle,
    scopeBadge,
    picker: params.picker,
    rangeControl: rangeInHeader ? null : params.rangeControl,
    loadedAtMs: params.loadedAtMs,
    formatLongDate,
    formatWeekdayDate,
    belowSm,
  };
  const recordActionsBar = renderHeaderActionsBar(model);
  // On a phone a lone primary button stands beside the heading as an icon.
  const actionBesideTitle =
    belowSm && screenTitle !== undefined && isLonePrimaryNavigation(screen, headerActions);
  const headerActionsBar =
    screen.headerNavigation === undefined &&
    screen.headerActions === undefined &&
    !rangeInHeader ? (
      recordActionsBar
    ) : (
      <>
        {rangeInHeader && params.rangeControl}
        {screen.headerNavigation !== undefined && (
          <DashboardHeaderNavigation
            featureName={featureName}
            refetchAll={record.queryRuntime.refetchAll}
            screenId={screen.id}
            actions={screen.headerNavigation}
            translate={effectiveTranslate}
            primaryIconOnly={actionBesideTitle}
          />
        )}
        {screen.headerActions !== undefined && (
          <DashboardHeaderCsvActions
            screenId={screen.id}
            actions={screen.headerActions}
            screenParams={screenParams}
            translate={effectiveTranslate}
          />
        )}
        {recordActionsBar}
      </>
    );
  // The shell header owns the title; the badge and the actions sit in it there.
  const badgeInHeader = scopeBadge !== null && usesPageHeaderSlot;
  const content = (
    <>
      {renderPageHeaderSlot(model, headerActionsBar, badgeInHeader)}
      {renderHeaderActionReasons(model)}
      {renderTitleRow(model, headerActionsBar, badgeInHeader, actionBesideTitle)}
      {renderActionErrorBanner(primitives, actionError)}
      {renderRecordError(model, recordQuery.error, recordRow, refetchRecord)}
      {renderDescriptionAndNotice(model, description)}
      <VisibilityQueryContext.Provider value={visibility.gateResultsWithPending}>
        <VisibilityGateQueries
          gates={visibility.visibilityGates}
          onResult={visibility.gateResults.report}
          onForget={visibility.gateResults.forget}
        />
        <DashboardRowsProvider panels={screen.panels}>
          <DashboardPanelGrid
            layout={screen.layout}
            sideWidth={screen.sideWidth}
            panels={panelsInNarrowOrder(screen.panels, belowSm)}
            belowSm={belowSm}
            renderPanel={(panel) =>
              renderDashboardPanel(panel, featureName, screen.id, screenParams, effectiveTranslate)
            }
          />
        </DashboardRowsProvider>
      </VisibilityQueryContext.Provider>
    </>
  );
  return (
    <PanelLoadedContext.Provider value={params.reportLoaded}>
      <DashboardQueryContext.Provider value={record.queryRuntime}>
        <PageSection className="flex flex-col gap-4" testId={`dashboard-${screen.id}`}>
          {screen.emptyStart === undefined ? (
            content
          ) : (
            <DashboardEmptyStartGate
              emptyStart={screen.emptyStart}
              featureName={featureName}
              screenId={screen.id}
              screenTitle={screenTitle}
              headerSlotAvailable={headerSlotAvailable}
              titleInBar={usesPageHeaderSlot}
              translate={effectiveTranslate}
            >
              {content}
            </DashboardEmptyStartGate>
          )}
        </PageSection>
      </DashboardQueryContext.Provider>
    </PanelLoadedContext.Provider>
  );
}
