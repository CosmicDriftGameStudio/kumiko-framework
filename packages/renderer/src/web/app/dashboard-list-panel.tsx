import type {
  DashboardListFooterLink,
  DashboardListPanel,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { isFormatSpec, normalizeListColumn } from "@cosmicdrift/kumiko-framework/ui-types";
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { rowLinkResolverOf } from "../../app/dashboard-row-link.ts";
import { useNav } from "../../app/nav.tsx";
import { withUiLocale } from "../../app/projection-detail-navigation.ts";
import { type ScreenLinkResolver, useScreenLinkResolver } from "../../app/reference-link.ts";
import { namedFilterNavigateAllows, navigateTargetAllows } from "../../app/screen-access.ts";
import { hintViewModel } from "../../components/render-list-hint-columns.ts";
import { screenLinkFor } from "../../components/use-render-list-columns.ts";
import { dueLabel, formatDayLabel } from "../../headless/format/day-label.ts";
import { calendarDayNumber } from "../../headless/format/relative-time.ts";
import { resolveSafeLocale } from "../../headless/format/safe-locale.ts";
import { applyFormatSpec, type Translate } from "../../headless/index.ts";
import { isRecord } from "../../headless/is-record.ts";
import { shownValues } from "../../headless/shown-text.ts";
import { useViewerTimeZone } from "../../hooks/use-viewer-time-zone.ts";
import {
  type DataTableRowAction,
  useAppFeatures,
  useExtensionSectionComponent,
  useExtensionSectionName,
  useLocale,
  usePrimitives,
  useUserRoles,
} from "../../index.ts";
import { serverNowMs } from "../../server-clock.ts";
import { Icon as NavKeyIcon } from "../icons.tsx";
import { ListFootnote } from "../primitives/data-table/list-footnote.tsx";
import { CountPill } from "../primitives/data-table-cell.tsx";
import { useIsBelowSmViewport } from "../primitives/use-narrow-viewport.ts";
import { dashboardListCellText } from "../widgets/dashboard-list.tsx";
import { useListPanelRowActions } from "./dashboard-list-row-actions.ts";
import { dashboardNavigationLink } from "./dashboard-navigation-link.ts";
import {
  type DashboardListTableColumn,
  DashboardReferenceListTable,
} from "./dashboard-reference-list-table.tsx";
import { useListPanelDrawer } from "./dashboard-row-popup.tsx";
import {
  labelParamsFrom,
  QueryPanel,
  type ScreenParams,
  useDashboardFormats,
} from "./dashboard-shared.tsx";

type ListEnvelope = {
  readonly rows?: readonly Readonly<Record<string, unknown>>[];
  readonly total?: number;
} & Readonly<Record<string, unknown>>;

function knownTotal(data: ListEnvelope): number | undefined {
  return typeof data.total === "number" && Number.isFinite(data.total) ? data.total : undefined;
}

function limitedEnvelope(data: ListEnvelope, limit: number | undefined): ListEnvelope {
  const rows = data.rows ?? [];
  if (limit === undefined || rows.length <= limit) return data;
  return { rows: rows.slice(0, limit), total: knownTotal(data) ?? rows.length };
}

function listSubtitle(
  panel: DashboardListPanel,
  data: ListEnvelope,
  translate: Translate,
): string | undefined {
  const own = panel.subtitle !== undefined ? translate(panel.subtitle) : undefined;
  const count = totalText(panel, data, false, translate);
  if (count === undefined) return own;
  return own === undefined ? count : `${own} · ${count}`;
}

/** The "{shown} of {total}" text; a `showTotal.text` / `narrowText` replaces the default key. */
function totalText(
  panel: DashboardListPanel,
  data: ListEnvelope,
  narrow: boolean,
  translate: Translate,
): string | undefined {
  const { showTotal } = panel;
  const total = knownTotal(data);
  if (showTotal === undefined || total === undefined) return undefined;
  const custom =
    showTotal === true
      ? undefined
      : narrow
        ? (showTotal.narrowText ?? showTotal.text)
        : showTotal.text;
  return translate(custom ?? "kumiko.dashboard.list.shown-of-total", {
    shown: (data.rows ?? []).length,
    total,
  });
}

function ListFooter({
  link,
  data,
  narrow,
  translate,
}: {
  readonly link: DashboardListFooterLink;
  readonly data: ListEnvelope;
  readonly narrow: boolean;
  readonly translate: Translate;
}): ReactNode {
  const { Link } = usePrimitives();
  const nav = useNav();
  const appFeatures = useAppFeatures();
  const userRoles = useUserRoles();
  const total = knownTotal(data);
  const remaining = total === undefined ? 0 : total - (data.rows ?? []).length;
  const allowed =
    link.label !== undefined &&
    navigateTargetAllows({ screen: link.screen }, appFeatures, userRoles) &&
    namedFilterNavigateAllows(link, appFeatures, userRoles);
  const target = dashboardNavigationLink(nav, link);
  return (
    <>
      {remaining > 0 && (
        <span
          data-testid="dashboard-list-more"
          className={link.label === undefined && !narrow ? "text-muted-foreground" : undefined}
        >
          {translate(
            (narrow ? (link.narrowMoreText ?? link.moreText) : link.moreText) ??
              "kumiko.dashboard.list.more",
            { count: remaining },
          )}
          {allowed && " · "}
        </span>
      )}
      {allowed && link.label !== undefined && (
        <Link
          href={target.href}
          onPress={target.onPress}
          testId="dashboard-list-footer-link"
          className="font-medium text-primary"
        >
          {translate(link.label)}
        </Link>
      )}
    </>
  );
}

// A declared FormatSpec formats the cell as in an entityList; the query sends raw ISO dates.
function formatSpecCell(
  column: ReturnType<typeof normalizeListColumn>,
  locale: string,
  timeZone: string,
  translate: Translate,
): { renderValue?: (value: unknown) => string } {
  const { renderer } = column;
  if (!isFormatSpec(renderer)) return {};
  const format = (value: unknown): string =>
    applyFormatSpec(withUiLocale(renderer, locale), value, translate);
  return {
    renderValue:
      renderer.format === "date" && !("dateStyle" in renderer)
        ? (value) => dashboardDayText(value, locale, timeZone) ?? format(value)
        : format,
  };
}

const NUMERIC_FORMATS = ["currency", "money", "number", "decimal", "bigInt", "unit"];

function isNumericColumn(column: ReturnType<typeof normalizeListColumn>): boolean {
  const { renderer } = column;
  if (isFormatSpec(renderer)) return NUMERIC_FORMATS.includes(renderer.format);
  return column.valueType !== undefined;
}

function isDateColumn(column: ReturnType<typeof normalizeListColumn>): boolean {
  if (column.display === "datetime") return true;
  const { renderer } = column;
  return isFormatSpec(renderer) && (renderer.format === "date" || renderer.format === "timestamp");
}

function useFirstLineText(
  panel: DashboardListPanel,
  rows: readonly Record<string, unknown>[],
  translate: Translate,
): string | undefined {
  const firstRow = rows[0] === undefined ? undefined : shownValues(translate, rows[0]);
  const columns = panel.columns.map((column) => normalizeListColumn(column));
  const lineField =
    panel.narrow?.field ??
    columns.find(
      (column) => column.display === undefined && typeof firstRow?.[column.field] === "string",
    )?.field;
  const formats = useDashboardFormats();
  const locale = useLocale().locale();
  const timeZone = useViewerTimeZone();
  const lineColumn = columns.find((column) => column.field === lineField);
  if (lineField === undefined || firstRow === undefined) return undefined;
  return dashboardListCellText(
    lineColumn === undefined
      ? {}
      : { ...lineColumn, ...formatSpecCell(lineColumn, locale, timeZone, translate) },
    firstRow,
    lineField,
    formats,
    translate,
  );
}

function ListLineIcon({
  panel,
  screenId,
  screenParams,
}: {
  readonly panel: DashboardListPanel;
  readonly screenId: string;
  readonly screenParams: ScreenParams;
}): ReactNode {
  const Icon = useExtensionSectionComponent(useExtensionSectionName(panel.icon));
  if (Icon === undefined && panel.iconKey === undefined) return null;
  return (
    <span className="flex shrink-0 items-center">
      {Icon === undefined ? (
        panel.iconKey !== undefined && <NavKeyIcon name={panel.iconKey} className="size-4" />
      ) : (
        <Icon
          entityName={screenId}
          entityId={null}
          screenId={screenId}
          filterParams={screenParams.filterParams}
        />
      )}
    </span>
  );
}

function ListLine({
  panel,
  label,
  data,
  link,
  translate,
  screenId,
  screenParams,
}: {
  readonly screenId: string;
  readonly screenParams: ScreenParams;
  readonly panel: DashboardListPanel;
  readonly label: string;
  readonly data: ListEnvelope;
  readonly link: DashboardListFooterLink;
  readonly translate: Translate;
}): ReactNode {
  const { Link } = usePrimitives();
  const nav = useNav();
  const rows = data.rows ?? [];
  const firstText = useFirstLineText(panel, rows, translate);
  const more = (knownTotal(data) ?? rows.length) - 1;
  const target = dashboardNavigationLink(nav, link);
  return (
    <Link
      href={target.href}
      onPress={target.onPress}
      testId={`dashboard-panel-${panel.id}`}
      className="flex items-center gap-2 rounded-lg border border-border bg-card px-4 py-3 text-sm text-card-foreground"
    >
      <ListLineIcon panel={panel} screenId={screenId} screenParams={screenParams} />
      <span className="min-w-0 flex-1 truncate">
        <span className="font-semibold">{label}</span>
        {firstText !== undefined && ` · ${firstText}`}
        {more > 0 &&
          ` · ${translate(panel.narrow?.moreText ?? "kumiko.dashboard.list.line-more", { count: more })}`}
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
    </Link>
  );
}

function NarrowCardsPanel({
  panel,
  label,
  data,
  columns,
  featureName,
  translate,
  rowActions,
}: {
  readonly panel: DashboardListPanel;
  readonly label: string;
  readonly data: ListEnvelope;
  readonly columns: readonly DashboardListTableColumn[];
  readonly featureName: string;
  readonly translate: Translate;
  readonly rowActions: readonly DataTableRowAction[] | undefined;
}): ReactNode {
  const { formatPercent, formatNumber, formatDateTime } = useDashboardFormats();
  const { footerLink } = panel;
  const totalLabel = totalText(panel, data, true, translate);
  return (
    <section data-testid={`dashboard-panel-${panel.id}`} className="flex flex-col gap-2">
      <header className="flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-semibold">{label}</h2>
        {totalLabel !== undefined && (
          <span className="text-xs text-muted-foreground">{totalLabel}</span>
        )}
      </header>
      <DashboardReferenceListTable
        columns={columns}
        rows={data.rows ?? []}
        featureName={featureName}
        formatPercent={formatPercent}
        formatNumber={formatNumber}
        formatDateTime={formatDateTime}
        translate={translate}
        narrowCards
        {...(panel.narrow?.titleField !== undefined && { titleField: panel.narrow.titleField })}
        {...(panel.rowToneField !== undefined && { rowToneField: panel.rowToneField })}
        {...(rowActions !== undefined && { rowActions })}
      />
      {panel.footnote !== undefined && <ListFootnote text={translate(panel.footnote)} />}
      {footerLink !== undefined && (
        <footer
          data-testid="dashboard-list-more-bar"
          className="flex flex-wrap items-center justify-center gap-x-1 text-sm font-medium text-primary"
        >
          <ListFooter link={footerLink} data={data} narrow translate={translate} />
        </footer>
      )}
    </section>
  );
}

function columnLookProps(
  normalized: ReturnType<typeof normalizeListColumn>,
): Partial<DashboardListTableColumn> {
  return {
    ...(normalized.display !== undefined && { display: normalized.display }),
    ...(normalized.variant !== undefined && { buttonVariant: normalized.variant }),
    ...(normalized.badgeToneField !== undefined && {
      badgeToneField: normalized.badgeToneField,
    }),
    ...(normalized.badgeDetailField !== undefined && {
      badgeDetailField: normalized.badgeDetailField,
    }),
    ...(normalized.iconField !== undefined && { iconField: normalized.iconField }),
    ...(normalized.iconToneField !== undefined && { iconToneField: normalized.iconToneField }),
    ...(normalized.badgeDot !== undefined && { badgeDot: normalized.badgeDot }),
    ...(normalized.badgeIcon !== undefined && { badgeIcon: normalized.badgeIcon }),
    ...(normalized.emptyPlaceholder !== undefined && {
      emptyPlaceholder: normalized.emptyPlaceholder,
    }),
  };
}

const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;
const MS_PER_DAY = 86_400_000;

// Today, tomorrow and the coming week read as words; anything else as the plain day.
function dashboardDayText(value: unknown, locale: string, timeZone: string): string | undefined {
  if (typeof value !== "string" || !CALENDAR_DATE.test(value)) return undefined;
  const at = Date.parse(value);
  if (!Number.isFinite(at)) return undefined;
  const now = serverNowMs();
  const ahead = at / MS_PER_DAY - calendarDayNumber(now, timeZone);
  if (ahead === 0 || ahead === 1) {
    return new Intl.RelativeTimeFormat(resolveSafeLocale(locale), { numeric: "auto" }).format(
      ahead,
      "day",
    );
  }
  return ahead > 1 && ahead < 7
    ? new Intl.DateTimeFormat(resolveSafeLocale(locale), {
        weekday: "long",
        timeZone: "UTC",
      }).format(at)
    : formatDayLabel(value, now, locale, timeZone);
}

function toTableColumn(
  column: DashboardListPanel["columns"][number],
  panel: DashboardListPanel,
  locale: string,
  timeZone: string,
  translate: Translate,
  resolveScreenLink: ScreenLinkResolver,
): DashboardListTableColumn {
  const normalized = normalizeListColumn(column);
  const { hint } = normalized;
  return {
    field: normalized.field,
    label: translate(normalized.label ?? normalized.field),
    ...formatSpecCell(normalized, locale, timeZone, translate),
    ...columnLookProps(normalized),
    ...(normalized.display === "due" && {
      due: (value: unknown) => dueLabel(value, serverNowMs(), locale, timeZone, translate),
    }),
    ...(isFormatSpec(normalized.renderer) &&
      normalized.renderer.format === "phone" && { phone: true as const }),
    ...(normalized.refEntity !== undefined && {
      reference: {
        refEntity: normalized.refEntity,
        ...(normalized.refLabelField !== undefined && {
          refLabelField: normalized.refLabelField,
        }),
      },
    }),
    ...(normalized.linkScreenField !== undefined && {
      linkFor: screenLinkFor(
        resolveScreenLink,
        normalized.linkScreenField,
        normalized.linkParamsField,
      ),
    }),
    ...(isNumericColumn(normalized) && { numeric: true as const }),
    ...(isDateColumn(normalized) && { date: true as const }),
    ...(normalized.showOnNarrowOnly === true && { narrowOnly: true as const }),
    ...(normalized.hideOnNarrow === true && { hiddenInCards: true as const }),
    ...(normalized.ellipsis === true && { singleLine: true as const }),
    ...(hint !== undefined && { hint: hintViewModel(hint, panel.rowToneField, translate) }),
  };
}

// A closed panel says how much is in it, unless its label already places the count.
function collapsedTitleFrom(
  panel: DashboardListPanel,
  label: string,
): ((data: ListEnvelope) => string) | undefined {
  return panel.collapsedByDefault !== true
    ? undefined
    : (data) => `${label}: ${knownTotal(data) ?? (data.rows ?? []).length}`;
}

function labelParamsTitleFrom(
  panel: DashboardListPanel,
  translate: Translate,
): ((data: ListEnvelope) => string) | undefined {
  const { labelParams } = panel;
  return labelParams === undefined
    ? undefined
    : (data) => translate(panel.label, labelParamsFrom(labelParams, data));
}

function listCountBadge(panel: DashboardListPanel, data: ListEnvelope): ReactNode {
  const { countBadge } = panel;
  if (countBadge === undefined || !isRecord(data)) return null;
  return <CountPill count={data[countBadge.field]} tone={countBadge.tone} />;
}

function listSubtitleFrom(
  panel: DashboardListPanel,
  narrowLimit: number | undefined,
  translate: Translate,
): ((data: ListEnvelope) => string | undefined) | undefined {
  return panel.subtitle === undefined && panel.showTotal === undefined
    ? undefined
    : (data) => listSubtitle(panel, limitedEnvelope(data, narrowLimit), translate);
}

export function ListPanelBody({
  panel,
  label,
  featureName,
  screenId,
  screenParams,
  translate,
}: {
  readonly panel: DashboardListPanel;
  readonly label: string;
  readonly featureName: string;
  readonly screenId: string;
  readonly screenParams: ScreenParams;
  readonly translate: Translate;
}): ReactNode {
  const { formatPercent, formatNumber, formatDateTime } = useDashboardFormats();
  const narrow = useIsBelowSmViewport() ? panel.narrow : undefined;
  const narrowLimit = narrow?.limit;
  const narrowLayout = narrow !== undefined ? (narrow.layout ?? "cards") : undefined;
  const resolveScreenLink = useScreenLinkResolver();
  const locale = useLocale().locale();
  const timeZone = useViewerTimeZone();
  const columns = panel.columns.map((c) =>
    toTableColumn(c, panel, locale, timeZone, translate, resolveScreenLink),
  );
  const { footerLink } = panel;
  const { withPopup, openDrawer, popupHost } = useListPanelDrawer({
    panel,
    label,
    featureName,
    translate,
  });
  const rowActions = useListPanelRowActions(panel, translate, openDrawer);
  const titleFrom = labelParamsTitleFrom(panel, translate) ?? collapsedTitleFrom(panel, label);
  const collapsible = panel.collapsedByDefault === true;
  const aligned = panel.span === undefined || panel.span === "full";
  return (
    <>
      <QueryPanel<ListEnvelope>
        panel={panel}
        label={label}
        {...(titleFrom !== undefined && { titleFrom })}
        subtitle={listSubtitleFrom(panel, narrowLimit, translate)}
        plain
        collapsible={collapsible}
        {...(!collapsible &&
          narrowLayout === "cards" && {
            replaceShell: (data: ListEnvelope) => (
              <NarrowCardsPanel
                panel={panel}
                label={titleFrom?.(data) ?? label}
                data={limitedEnvelope(data, narrowLimit)}
                columns={columns}
                featureName={featureName}
                translate={translate}
                rowActions={rowActions}
              />
            ),
          })}
        {...(!collapsible &&
          narrowLayout === "line" &&
          footerLink !== undefined && {
            replaceShell: (data: ListEnvelope) => (
              <ListLine
                panel={panel}
                label={titleFrom?.(data) ?? label}
                data={data}
                link={footerLink}
                translate={translate}
                screenId={screenId}
                screenParams={screenParams}
              />
            ),
          })}
        {...(panel.subtitle !== undefined && { staticSubtitle: translate(panel.subtitle) })}
        {...(panel.subtitlePlacement !== undefined && {
          subtitlePlacement: panel.subtitlePlacement,
        })}
        {...(panel.countBadge !== undefined && {
          titleBadge: (data: ListEnvelope) => listCountBadge(panel, data),
        })}
        footer={
          footerLink === undefined || (footerLink.narrowOnly === true && narrow === undefined)
            ? undefined
            : (data) => (
                <ListFooter
                  link={footerLink}
                  data={limitedEnvelope(data, narrowLimit)}
                  narrow={narrow !== undefined}
                  translate={translate}
                />
              )
        }
        screenParams={screenParams}
        translate={translate}
        skeleton="rows"
        isEmpty={(data) => (data.rows ?? []).length === 0}
      >
        {(data) => (
          <>
            <DashboardReferenceListTable
              columns={columns}
              rows={limitedEnvelope(data, narrowLimit).rows ?? []}
              featureName={featureName}
              formatPercent={formatPercent}
              formatNumber={formatNumber}
              formatDateTime={formatDateTime}
              translate={translate}
              {...(narrowLayout === "cards" && { narrowCards: true })}
              {...(panel.rowLink !== undefined && {
                rowLink: {
                  linkFor: withPopup(rowLinkResolverOf(panel.rowLink, resolveScreenLink)),
                  icon: panel.rowLink.icon ?? "arrow",
                },
              })}
              {...(panel.rowToneField !== undefined && { rowToneField: panel.rowToneField })}
              {...(panel.rowToneMarker !== undefined && { rowToneMarker: panel.rowToneMarker })}
              showHeader={panel.showHeader !== false}
              {...(aligned && panel.showHeader === false && { aligned })}
              {...(rowActions !== undefined && { rowActions })}
            />
            {panel.footnote !== undefined && <ListFootnote text={translate(panel.footnote)} />}
          </>
        )}
      </QueryPanel>
      {popupHost}
    </>
  );
}
