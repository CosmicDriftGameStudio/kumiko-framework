import type { ProjectionDetailScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import { resolveRecordTitle } from "../components/render-edit-helpers.tsx";
import { requestTabSwitch } from "../leave-guard.ts";
import type { ErrorNotice } from "./error-reference.tsx";
import {
  type DetailGuidanceModel,
  renderAboveTabsStepLists,
  renderDetailBreadcrumb,
  renderDetailGuidance,
  renderDetailSummary,
  wrapLayout,
} from "./projection-detail-guidance.tsx";
import {
  buildMetricItems,
  type DetailHeaderModel,
  renderActionErrorBanner,
  renderBandSubtitle,
  renderHeaderActionReasons,
  renderHeaderActionsContent,
  renderHeaderSubtitleSlot,
  renderHeaderTitleSlot,
  renderMetricsBlock,
  renderMobileSummary,
  renderRecordTitleBlock,
  renderStatusBadge,
} from "./projection-detail-header.tsx";
import { buildDetailTabItems } from "./projection-detail-header-model.ts";

export type DetailRegionModel = DetailGuidanceModel & {
  readonly actionError: ErrorNotice | null;
  readonly pageHeaderSlotAvailable: boolean;
  readonly pageHeaderCompactContext: boolean;
  readonly hasHeaderActions: boolean;
  readonly hasMetrics: boolean;
  readonly hasHeaderCard: boolean;
  readonly hasTabs: boolean;
  readonly tabCounts: Readonly<Record<string, number>>;
  readonly activeSection:
    | ProjectionDetailScreenDefinition["layout"]["sections"][number]
    | undefined;
  /** Runs before a tab switch; the host may hold the switch back (a form shown in place) and call `proceed` later. */
  readonly beforeTabSwitch?: (proceed: () => void) => void;
};

// Pieces built once per render and shared by the page-header and card layouts.
export type DetailRegionPieces = {
  readonly PageHeader: DetailHeaderModel["primitives"]["PageHeader"] | undefined;
  readonly pageHeaderCompact: boolean;
  readonly recordTitle: string | undefined;
  readonly headerTitleSlot: ReactNode;
  readonly headerSubtitleSlot: ReactNode;
  readonly headerActionsContent: ReactNode;
  readonly statusBadge: ReactNode;
  readonly bandSubtitle: ReactNode;
  readonly metricItems: ReactNode[] | undefined;
  readonly actionErrorBanner: ReactNode;
};

export function deriveDetailRegionPieces(model: DetailRegionModel): DetailRegionPieces {
  const { screen, record, primitives, actionError, hasHeaderActions } = model;
  // Grouped into the head Card alongside title/status/metrics:
  // these are actions on the record the head shows, not on whichever tab is
  // open, so they must stay in place across tab switches instead of
  // trailing the active tab's content in the card footer.
  const headerActionsContent = hasHeaderActions && renderHeaderActionsContent(model);
  // Rendered as RenderEdit's headerRegion (not as JSX siblings before it) so
  // this shares the same page padding/width as the record's edit card below
  // it, instead of sitting flush against the screen edge (fw record-screen
  // header polish).
  const recordTitle =
    screen.recordTitleField !== undefined
      ? resolveRecordTitle(record[screen.recordTitleField])
      : undefined;
  const headerTitleSlot = renderHeaderTitleSlot(model);
  const headerSubtitleSlot = renderHeaderSubtitleSlot(model);
  const metricItems = buildMetricItems(model);
  const usesPageHeaderSlot = model.pageHeaderSlotAvailable;
  const pageHeaderCompact = model.pageHeaderCompactContext && usesPageHeaderSlot;
  const statusBadge = renderStatusBadge(model);
  const bandSubtitle = renderBandSubtitle(
    model,
    statusBadge,
    headerSubtitleSlot,
    pageHeaderCompact,
  );
  const actionErrorBanner = actionError !== null && renderActionErrorBanner(model, actionError);
  return {
    PageHeader: usesPageHeaderSlot ? primitives.PageHeader : undefined,
    pageHeaderCompact,
    recordTitle,
    headerTitleSlot,
    headerSubtitleSlot,
    headerActionsContent,
    statusBadge,
    bandSubtitle,
    metricItems,
    actionErrorBanner,
  };
}

// Tailwind needs the literal class strings.
const NARROW_METRICS_ORDER = "max-md:order-1";
const NARROW_TABS_ORDER = "max-md:order-2";
const NARROW_TABS_ORDER_AFTER_STEPS = "max-md:order-3";

// `wide` supersedes `narrow`: the band then sits after the guidance in the DOM on every viewport.
function placesMetricsAfterGuidance(model: DetailRegionModel): boolean {
  return model.hasMetrics && model.screen.metricsPlacement?.wide === "after-guidance";
}

function usesNarrowMetricsOrder(model: DetailRegionModel): boolean {
  const placement = model.screen.metricsPlacement;
  return placement?.narrow !== undefined && placement.wide === undefined;
}

function narrowTabsOrder(model: DetailRegionModel): string {
  return model.screen.metricsPlacement?.narrow === "before-steps"
    ? NARROW_TABS_ORDER_AFTER_STEPS
    : NARROW_TABS_ORDER;
}

function wrapNarrowOrder(model: DetailRegionModel, orderClass: string, node: ReactNode): ReactNode {
  return usesNarrowMetricsOrder(model) ? wrapLayout(model.primitives, orderClass, node) : node;
}

// `narrowTabs: false` drops the strip on the phone; the sections then stand one under the other.
function wrapTabStrip(model: DetailRegionModel, strip: ReactNode): ReactNode {
  const classes = [
    usesNarrowMetricsOrder(model) ? narrowTabsOrder(model) : undefined,
    model.screen.layout.narrowTabs === false ? "max-sm:hidden" : undefined,
  ].filter((c) => c !== undefined);
  return classes.length === 0 ? strip : wrapLayout(model.primitives, classes.join(" "), strip);
}

function renderLeadBand(model: DetailRegionModel, subtitle: ReactNode, lead: ReactNode): ReactNode {
  const { MetricBand } = model.primitives;
  return (
    <MetricBand
      testId="kumiko-screen-projection-detail-metrics-lead"
      subtitle={subtitle}
      splitPart="lead"
      {...(lead !== undefined && { lead })}
    >
      {undefined}
    </MetricBand>
  );
}

// The page-header band shows no subtitle of its own when the title block owns it.
function pageHeaderBandSubtitle(model: DetailRegionModel, pieces: DetailRegionPieces): ReactNode {
  return model.screen.header !== undefined ? undefined : pieces.bandSubtitle;
}

// Tiles of `metricsPlacement.wide`: rendered between the guidance and the tabs.
function renderMetricsAfterGuidance(
  model: DetailRegionModel,
  pieces: DetailRegionPieces,
  headerSlot: ReactNode | undefined,
): ReactNode {
  if (!placesMetricsAfterGuidance(model)) return undefined;
  const splitsBand =
    pieces.PageHeader !== undefined &&
    (pageHeaderBandSubtitle(model, pieces) !== undefined || headerSlot !== undefined);
  return renderMetricsBlock(
    model,
    pieces.metricItems,
    undefined,
    undefined,
    splitsBand ? "tiles" : undefined,
  );
}

// Only the metric tiles move below the guidance on narrow screens; the lead and the
// subtitle/status line stay under the title, so they get their own tile-less band.
function renderBandWithNarrowMetrics(
  model: DetailRegionModel,
  metricItems: ReactNode[] | undefined,
  subtitle: ReactNode,
  lead: ReactNode,
): ReactNode {
  const { hasMetrics } = model;
  if (!usesNarrowMetricsOrder(model) || !hasMetrics) {
    return renderMetricsBlock(model, metricItems, subtitle, lead);
  }
  const splitsBand = subtitle !== undefined || lead !== undefined;
  return (
    <>
      {splitsBand && renderLeadBand(model, subtitle, lead)}
      {wrapNarrowOrder(
        model,
        NARROW_METRICS_ORDER,
        renderMetricsBlock(
          model,
          metricItems,
          undefined,
          undefined,
          splitsBand ? "tiles" : undefined,
        ),
      )}
    </>
  );
}

function shortTitleOf(
  header: ProjectionDetailScreenDefinition["header"],
  record: Readonly<Record<string, unknown>>,
): string | undefined {
  const value = header?.shortTitle === undefined ? undefined : record[header.shortTitle];
  return typeof value === "string" && value !== "" ? value : undefined;
}

function renderPageHeaderElement(
  model: DetailRegionModel,
  pieces: DetailRegionPieces,
  PageHeader: NonNullable<DetailRegionPieces["PageHeader"]>,
  titleText: string | undefined,
): ReactNode {
  const { screen, record, hasHeaderActions } = model;
  const { pageHeaderCompact, recordTitle, statusBadge } = pieces;
  const header = screen.header;
  const hasTitleBlock = titleText !== undefined;
  return (
    <PageHeader
      {...(hasTitleBlock && { bodyTitle: true })}
      {...(hasTitleBlock && { recordTitle: shortTitleOf(header, record) ?? titleText })}
      {...(header?.narrowTitle !== undefined && {
        narrowRecordTitle: model.effectiveTranslate(header.narrowTitle),
      })}
      {...(header === undefined && recordTitle !== undefined && { title: recordTitle })}
      {...(!hasTitleBlock &&
        !pageHeaderCompact &&
        statusBadge !== undefined && {
          status: statusBadge,
        })}
      {...(model.pageHelp !== undefined && { help: model.pageHelp })}
      {...(hasHeaderActions && {
        actions: renderHeaderActionsContent(model, { compact: pageHeaderCompact, PageHeader }),
      })}
    />
  );
}

function renderPageHeaderBand(
  model: DetailRegionModel,
  pieces: DetailRegionPieces,
  headerSlot: ReactNode | undefined,
  bandSubtitle: ReactNode,
): ReactNode {
  if (placesMetricsAfterGuidance(model)) {
    return bandSubtitle !== undefined || headerSlot !== undefined
      ? renderLeadBand(model, bandSubtitle, headerSlot)
      : undefined;
  }
  return (
    <>
      {(model.hasMetrics || bandSubtitle !== undefined || headerSlot !== undefined) &&
        renderBandWithNarrowMetrics(model, pieces.metricItems, bandSubtitle, headerSlot)}
    </>
  );
}

function renderPageHeaderBranch(
  model: DetailRegionModel,
  pieces: DetailRegionPieces,
  headerSlot: ReactNode | undefined,
  PageHeader: NonNullable<DetailRegionPieces["PageHeader"]>,
): ReactNode {
  const { screen, record } = model;
  const header = screen.header;
  // Only an explicit `header` gets the body title block; recordTitleField alone keeps the shell
  // header title and breadcrumb.
  const titleText = header !== undefined ? String(record[header.title] ?? "") : undefined;
  // The title block owns chip and subtitle, so neither the shell header nor the band repeats them.
  const hasTitleBlock = titleText !== undefined;
  const summaryAfterMetrics = screen.summary?.placement === "after-metrics";
  const bandSubtitle = pageHeaderBandSubtitle(model, pieces);
  return (
    <>
      {renderPageHeaderElement(model, pieces, PageHeader, titleText)}
      {model.hasHeaderActions &&
        renderHeaderActionReasons(model, { compact: pieces.pageHeaderCompact, PageHeader })}
      {titleText !== undefined &&
        renderRecordTitleBlock(
          model,
          titleText,
          pieces.statusBadge,
          pieces.headerSubtitleSlot,
          false,
        )}
      {hasTitleBlock && renderMobileSummary(model)}
      {hasTitleBlock && !summaryAfterMetrics && renderDetailSummary(model)}
      {renderPageHeaderBand(model, pieces, headerSlot, bandSubtitle)}
      {!hasTitleBlock && renderMobileSummary(model)}
      {(!hasTitleBlock || summaryAfterMetrics) && renderDetailSummary(model)}
      {pieces.actionErrorBanner}
    </>
  );
}

function renderHeaderCardBranch(
  model: DetailRegionModel,
  pieces: DetailRegionPieces,
  headerSlot: ReactNode | undefined,
): ReactNode {
  const { primitives, hasHeaderActions, hasMetrics, hasHeaderCard } = model;
  const { Card, Grid } = primitives;
  const { recordTitle, headerSubtitleSlot, headerActionsContent } = pieces;
  const titleSlot = pieces.headerTitleSlot ?? recordTitle;
  const actionsSlot =
    model.pageHelp !== undefined ? (
      <Grid columns="auto">
        {headerActionsContent}
        {model.pageHelp}
      </Grid>
    ) : (
      headerActionsContent
    );
  // Metrics must leave the head card to take part in the narrow reordering.
  const metricsOutsideCard =
    hasMetrics && (usesNarrowMetricsOrder(model) || placesMetricsAfterGuidance(model));
  return (
    <>
      {hasHeaderCard || headerSlot !== undefined || recordTitle !== undefined ? (
        <Card
          slots={{
            ...(titleSlot !== undefined && { title: titleSlot }),
            ...(headerSubtitleSlot !== undefined && { subtitle: headerSubtitleSlot }),
            ...(headerSlot !== undefined && { headerContent: headerSlot }),
            ...((hasHeaderActions || model.pageHelp !== undefined) && {
              headerActions: actionsSlot,
            }),
          }}
        >
          {hasMetrics && !metricsOutsideCard && renderMetricsBlock(model, pieces.metricItems)}
          {pieces.actionErrorBanner}
        </Card>
      ) : (
        pieces.actionErrorBanner
      )}
      {renderMobileSummary(model)}
      {renderDetailSummary(model)}
      {metricsOutsideCard &&
        !placesMetricsAfterGuidance(model) &&
        wrapNarrowOrder(model, NARROW_METRICS_ORDER, renderMetricsBlock(model, pieces.metricItems))}
    </>
  );
}

function renderDetailTabs(
  model: DetailRegionModel,
  activeSection: NonNullable<DetailRegionModel["activeSection"]>,
  Tabs: DetailHeaderModel["primitives"]["Tabs"],
): ReactNode {
  const { screen, record, effectiveTranslate, nav } = model;
  return (
    <Tabs
      testId="kumiko-screen-projection-detail-tabs"
      items={buildDetailTabItems(
        screen.layout.sections,
        record,
        effectiveTranslate,
        model.tabCounts,
      )}
      activeId={activeSection.id ?? ""}
      onSelect={(id) => {
        const switchTab = (): void => requestTabSwitch(() => nav.setSearchParams({ tab: id }));
        if (model.beforeTabSwitch === undefined) switchTab();
        else model.beforeTabSwitch(switchTab);
      }}
    />
  );
}

/** The tab strip alone, full width so its underline runs edge to edge; null when the detail has no tabs. */
export function renderDetailTabStrip(model: DetailRegionModel): ReactNode {
  const { hasTabs, activeSection } = model;
  if (!hasTabs || activeSection === undefined) return null;
  return wrapTabStrip(model, renderDetailTabs(model, activeSection, model.primitives.Tabs));
}

/** Drawer layout: title, badges, subtitle and metrics as one flat, non-scrolling block without a card. */
export function renderFlatDetailHeader(
  model: DetailRegionModel,
  pieces: DetailRegionPieces,
): ReactNode {
  const { primitives, screen, record, hasHeaderActions, hasMetrics } = model;
  const { FillContainer, Grid, MetricBand } = primitives;
  const titleText = String(record[screen.header?.title ?? ""] ?? "");
  const actions =
    model.pageHelp !== undefined ? (
      <Grid columns="auto">
        {pieces.headerActionsContent}
        {model.pageHelp}
      </Grid>
    ) : (
      pieces.headerActionsContent
    );
  return (
    <FillContainer className="shrink-0" testId="kumiko-screen-projection-detail-flat-header">
      {renderDetailBreadcrumb(model)}
      <FillContainer className="gap-3 px-6 pt-5 max-sm:px-4">
        <FillContainer className="flex-row flex-wrap items-start justify-between gap-x-4 gap-y-2 pr-10">
          <FillContainer className="min-w-0 gap-1">
            <Grid columns="auto" tight testId="kumiko-screen-projection-detail-title-block">
              <FillContainer
                className="text-[22px] font-semibold tabular-nums"
                testId="kumiko-screen-projection-detail-title"
              >
                {titleText}
              </FillContainer>
              {pieces.statusBadge}
            </Grid>
            {pieces.headerSubtitleSlot}
          </FillContainer>
          {(hasHeaderActions || model.pageHelp !== undefined) && actions}
        </FillContainer>
        {hasMetrics && pieces.metricItems !== undefined && (
          <MetricBand
            testId="kumiko-screen-projection-detail-metrics"
            subtitle={undefined}
            flush
            flat
          >
            {buildMetricItems(model, "band")}
          </MetricBand>
        )}
      </FillContainer>
      {renderMobileSummary(model)}
      {renderDetailSummary(model)}
      {renderDetailGuidance(model, "pt-3")}
      {renderAboveTabsStepLists(model)}
      {pieces.actionErrorBanner !== false && pieces.actionErrorBanner !== null && (
        <FillContainer className="px-6 pt-3 max-sm:px-4">{pieces.actionErrorBanner}</FillContainer>
      )}
    </FillContainer>
  );
}

export function renderDetailHeaderContent(
  model: DetailRegionModel,
  pieces: DetailRegionPieces,
  headerSlot: ReactNode | undefined,
): ReactNode {
  const { hasTabs, activeSection } = model;
  const { PageHeader } = pieces;
  const { Tabs } = model.primitives;
  return (
    <>
      {renderDetailBreadcrumb(model)}
      {PageHeader !== undefined
        ? renderPageHeaderBranch(model, pieces, headerSlot, PageHeader)
        : renderHeaderCardBranch(model, pieces, headerSlot)}
      {renderDetailGuidance(model)}
      {renderAboveTabsStepLists(model)}
      {renderMetricsAfterGuidance(model, pieces, headerSlot)}
      {hasTabs &&
        activeSection !== undefined &&
        wrapTabStrip(model, renderDetailTabs(model, activeSection, Tabs))}
    </>
  );
}
