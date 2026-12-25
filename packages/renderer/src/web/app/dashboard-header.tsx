import type {
  DashboardPanelDefinition,
  DashboardScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { Dispatch, ReactNode, SetStateAction } from "react";
import { resolveDashboardText } from "../../app/dashboard-text.ts";
import { type ErrorNotice, ErrorReference } from "../../app/error-reference.tsx";
import { HeaderActionReasons } from "../../app/header-action-reasons.tsx";
import { headerButtonReasons } from "../../app/header-actions.ts";
import type { DispatcherError, Translate } from "../../headless/index.ts";
import {
  dispatcherErrorText,
  HeaderActionsBar,
  usePrimitives,
  type useRecordActions,
} from "../../index.ts";
import { cn } from "../lib/cn.ts";
import { StatusBadge } from "../widgets/status-badge.tsx";
import {
  panelPayload,
  type ScreenParams,
  useDashboardFormats,
  useDashboardQuery,
  type useLoadedAt,
} from "./dashboard-shared.tsx";

type Primitives = ReturnType<typeof usePrimitives>;

export type DashboardHeaderModel = {
  readonly screen: DashboardScreenDefinition;
  readonly screenParams: ScreenParams;
  readonly t: Translate;
  readonly translate: Translate;
  readonly primitives: Primitives;
  readonly headerActions: ReturnType<typeof useRecordActions>;
  readonly setActionError: Dispatch<SetStateAction<ErrorNotice | null>>;
  readonly headerCompactContext: boolean;
  readonly headerSlotAvailable: boolean;
  /** Title, badge, date and actions sit in the shell header; false for a `showTitle` screen on a phone, where they stand next to the heading. */
  readonly usesPageHeaderSlot: boolean;
  readonly recordTitle: string | undefined;
  /** `showTitle`: the screen's own title, in place of the nav label. */
  readonly screenTitle: string | undefined;
  readonly scopeBadge: ReactNode;
  readonly picker: ReactNode;
  readonly rangeControl: ReactNode;
  readonly loadedAtMs: ReturnType<typeof useLoadedAt>["loadedAtMs"];
  readonly formatLongDate: ReturnType<typeof useDashboardFormats>["formatLongDate"];
  readonly formatWeekdayDate: ReturnType<typeof useDashboardFormats>["formatWeekdayDate"];
  readonly belowSm: boolean;
};

export function recordTitleText(
  row: Readonly<Record<string, unknown>> | null,
  field: string | undefined,
) {
  if (row === null || field === undefined) return undefined;
  const value = row[field];
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  return String(value) === "" ? undefined : String(value);
}

export function buildScopeBadge(
  screen: DashboardScreenDefinition,
  translate: Translate,
): ReactNode {
  const scope = screen.scope;
  return scope !== undefined ? (
    <StatusBadge tone="accent" testId={`dashboard-${screen.id}-scope`}>
      {translate(scope.badge)}
    </StatusBadge>
  ) : null;
}

export function renderRecordMissing(
  primitives: Primitives,
  t: Translate,
  screenId: string,
): ReactNode {
  const { Banner } = primitives;
  return (
    <Banner variant="info" testId={`dashboard-${screenId}-record-missing`}>
      {t("kumiko.dashboard.record.missing")}
    </Banner>
  );
}

export function renderHeaderActionsBar(model: DashboardHeaderModel): ReactNode {
  const { screen, headerActions, headerCompactContext, usesPageHeaderSlot, setActionError } = model;
  const { Button, Dialog, ActionOverflowMenu, Grid, PageHeader } = model.primitives;
  return headerActions !== undefined && headerActions.length > 0 ? (
    <Grid columns="auto" testId={`dashboard-${screen.id}-actions`}>
      <HeaderActionsBar
        actions={headerActions}
        Button={Button}
        Dialog={Dialog}
        ActionOverflowMenu={ActionOverflowMenu}
        onError={setActionError}
        collapseAfterPrimary={usesPageHeaderSlot}
        compact={headerCompactContext && usesPageHeaderSlot}
        PageHeader={PageHeader}
        reasonBelow={!usesPageHeaderSlot}
        overflowTestId={`dashboard-${screen.id}-actions-overflow`}
      />
    </Grid>
  ) : null;
}

// In the shell header the locked buttons stay plain; their reasons stand once under the header.
export function renderHeaderActionReasons(model: DashboardHeaderModel): ReactNode {
  const { screen, headerActions, headerCompactContext, usesPageHeaderSlot } = model;
  if (!usesPageHeaderSlot || headerActions === undefined) return null;
  return (
    <HeaderActionReasons
      testId={`dashboard-${screen.id}-action-reasons`}
      reasons={headerButtonReasons({
        actions: headerActions,
        collapseAfterPrimary: true,
        compact: headerCompactContext,
      })}
    />
  );
}

export function renderPageHeaderSlot(
  model: DashboardHeaderModel,
  headerActionsBar: ReactNode,
  badgeInHeader: boolean,
): ReactNode {
  const { PageHeader } = model.primitives;
  const { recordTitle, screenTitle, scopeBadge, usesPageHeaderSlot } = model;
  // The stamp is hidden below sm; counting it there would leave an empty header bar.
  const dateStamp = usesPageHeaderSlot && !model.belowSm ? renderDateStamp(model) : null;
  const hasStatus = badgeInHeader || dateStamp !== null;
  const barTitle = usesPageHeaderSlot ? (screenTitle ?? recordTitle) : recordTitle;
  // A body heading still has to tell the shell to drop its own title.
  const showPageHeader = usesPageHeaderSlot
    ? hasStatus || barTitle !== undefined || headerActionsBar !== null
    : screenTitle !== undefined && model.headerSlotAvailable;
  return (
    showPageHeader && (
      <PageHeader
        {...(screenTitle !== undefined && !usesPageHeaderSlot && { bodyTitle: true })}
        {...(barTitle !== undefined && { title: barTitle })}
        {...(hasStatus && {
          status: (
            <>
              {badgeInHeader && scopeBadge}
              {dateStamp}
            </>
          ),
        })}
        {...(usesPageHeaderSlot && headerActionsBar !== null && { actions: headerActionsBar })}
      />
    )
  );
}

export function renderTitleRow(
  model: DashboardHeaderModel,
  headerActionsBar: ReactNode,
  badgeInHeader: boolean,
  actionBesideTitle: boolean,
): ReactNode {
  const { Heading } = model.primitives;
  const { screen, usesPageHeaderSlot, recordTitle, screenTitle, scopeBadge, picker, rangeControl } =
    model;
  const headingTitle = usesPageHeaderSlot ? undefined : screenTitle;
  const dateBesideTitle = headingTitle !== undefined;
  // Everything stands in the shell header: an empty row would still cost its gap.
  const bodyParts = [
    !usesPageHeaderSlot,
    !model.headerSlotAvailable && recordTitle !== undefined,
    !badgeInHeader && scopeBadge !== null,
    picker,
    rangeControl,
  ];
  if (!bodyParts.some(Boolean)) return null;
  return (
    <div
      className={cn(
        "flex justify-between gap-3",
        actionBesideTitle ? "items-center" : "flex-wrap items-end",
      )}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {headingTitle !== undefined && (
          <Heading variant="page" testId={`dashboard-${screen.id}-title`}>
            {headingTitle}
          </Heading>
        )}
        {dateBesideTitle && renderDateStamp(model)}
        {!model.headerSlotAvailable && recordTitle !== undefined && (
          <Heading variant="page" testId={`dashboard-${screen.id}-record-title`}>
            {recordTitle}
          </Heading>
        )}
        {!badgeInHeader && scopeBadge}
        {picker}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {!usesPageHeaderSlot && headerActionsBar}
        {!usesPageHeaderSlot && !dateBesideTitle && renderDateStamp(model)}
        {rangeControl}
      </div>
    </div>
  );
}

export function renderActionErrorBanner(
  primitives: Primitives,
  actionError: ErrorNotice | null,
): ReactNode {
  const { Banner } = primitives;
  return (
    actionError !== null && (
      <Banner variant="error" testId="render-edit-action-error">
        {actionError.message}
        <ErrorReference requestId={actionError.requestId} />
      </Banner>
    )
  );
}

export function renderRecordError(
  model: DashboardHeaderModel,
  error: DispatcherError | null,
  recordRow: Readonly<Record<string, unknown>> | null,
  refetchRecord: () => Promise<void>,
): ReactNode {
  const { Button } = model.primitives;
  return (
    error !== null &&
    recordRow === null && (
      <div
        role="alert"
        data-testid={`dashboard-${model.screen.id}-record-error`}
        className="flex flex-col items-start gap-2 text-sm"
      >
        <span className="text-status-bad">{dispatcherErrorText(error, model.t)}</span>
        <Button variant="secondary" onClick={() => void refetchRecord()}>
          {model.t("kumiko.dashboard.panel.error.retry")}
        </Button>
      </div>
    )
  );
}

// The server clock's day, not the device's: it moves with the answers the panels load.
// A dashboard that only embeds screens loads no data of its own, so a date would say nothing.
function renderDateStamp(model: DashboardHeaderModel): ReactNode {
  const { screen } = model;
  if (screen.showUpdatedAt === false || !hasDataPanel(screen.panels)) return null;
  const withWeekday = model.screenTitle !== undefined;
  return (
    <span
      data-testid={`dashboard-${screen.id}-updated-at`}
      className={
        model.usesPageHeaderSlot
          ? "whitespace-nowrap text-[13px] text-muted-foreground max-sm:hidden"
          : "text-sm text-muted-foreground max-sm:w-full"
      }
    >
      {withWeekday
        ? model.formatWeekdayDate(model.loadedAtMs)
        : model.formatLongDate(model.loadedAtMs)}
    </span>
  );
}

function hasDataPanel(panels: readonly DashboardPanelDefinition[]): boolean {
  return panels.some((panel) =>
    panel.kind === "text"
      ? panel.query !== undefined
      : panel.kind !== "screen" && panel.kind !== "custom",
  );
}

// Shows nothing while loading, on error or without text: the header is context, not a panel.
function HeaderSubtitle({
  screenId,
  subtitle,
  screenParams,
  translate,
}: {
  readonly screenId: string;
  readonly subtitle: NonNullable<DashboardScreenDefinition["headerSubtitle"]>;
  readonly screenParams: ScreenParams;
  readonly translate: Translate;
}): ReactNode {
  const { Text } = usePrimitives();
  const formats = useDashboardFormats();
  const { data } = useDashboardQuery<Readonly<Record<string, unknown>>>(
    subtitle.query,
    panelPayload({}, screenParams),
  );
  const text = resolveDashboardText(data?.[subtitle.field], translate, formats);
  if (text === undefined || text === "") return null;
  return (
    <Text variant="muted" testId={`dashboard-${screenId}-header-subtitle`}>
      {text}
    </Text>
  );
}

export function renderDescriptionAndNotice(
  model: DashboardHeaderModel,
  description: string | undefined,
): ReactNode {
  const { Text, Banner } = model.primitives;
  const { screen } = model;
  return (
    <>
      {description !== undefined && (
        <Text variant="muted" testId={`dashboard-${screen.id}-description`}>
          {description}
        </Text>
      )}
      {screen.headerSubtitle !== undefined && (
        <HeaderSubtitle
          screenId={screen.id}
          subtitle={screen.headerSubtitle}
          screenParams={model.screenParams}
          translate={model.translate}
        />
      )}
      {screen.scope?.notice !== undefined && (
        <Banner variant="info" testId={`dashboard-${screen.id}-scope-notice`}>
          {model.translate(screen.scope.notice)}
        </Banner>
      )}
    </>
  );
}
