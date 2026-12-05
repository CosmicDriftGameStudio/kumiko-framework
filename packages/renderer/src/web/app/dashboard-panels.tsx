import type {
  DashboardChartMarkerKind,
  DashboardChartPanel,
  DashboardChartSpec,
  DashboardCustomPanel,
  DashboardFeedPanel,
  DashboardProgressListPanel,
  DashboardProgressTone,
  DashboardStatPanel,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { DashboardChartThresholdTone } from "@cosmicdrift/kumiko-types/screen";
import { DASHBOARD_STAT_TONES } from "@cosmicdrift/kumiko-types/screen";
import { isOneOf } from "@cosmicdrift/kumiko-types/type-guards";
import { type ReactNode, useEffect, useState } from "react";
import { namedFilterNavigateAllows, navigateTargetAllows } from "../../app/screen-access.ts";
import { rendererWarn } from "../../dev-console.ts";
import { EMPTY_VALUE_PLACEHOLDER, type Translate } from "../../headless/index.ts";
import { isRecord } from "../../headless/is-record.ts";
import {
  extensionSectionName,
  useAppFeatures,
  useExtensionSectionComponent,
  useNav,
  useTranslation,
  useUserRoles,
} from "../../index.ts";
import { cn } from "../lib/cn.ts";
import { useIsBelowSmViewport } from "../primitives/use-narrow-viewport.ts";
import { chartColor } from "../widgets/chart-data.ts";
import {
  initialWindowSelection,
  pointsWithin,
  type StackedAreaDateFormat,
  type StackedAreaRanges,
  timeseriesAxisFormatFor,
  timeseriesAxisTicks,
  trailingDaysWindow,
} from "../widgets/chart-window.ts";
import {
  type ChartLine,
  type ChartMarker,
  type ChartSeries,
  chartToneColor,
  SegmentBarChart,
  type SegmentBarRow,
  StackedAreaChart,
  StackedBarChart,
  TimeseriesChart,
  type TimeseriesHeight,
  type TimeseriesLine,
  type TimeseriesPoint,
} from "../widgets/charts.tsx";
import { FeedList, type FeedRow } from "../widgets/feed-list.tsx";
import { ModeSwitch } from "../widgets/mode-switch.tsx";
import { ProgressList, type ProgressListRow } from "../widgets/progress-list.tsx";
import {
  StatCard,
  type StatDelta,
  type StatLink,
  StatStripCell,
  type StatTone,
} from "../widgets/stat.tsx";
import { StatBoxCell } from "../widgets/stat-box-cell.tsx";
import { EmptyState, LoadingState } from "../widgets/states.tsx";
import type { StatusTone } from "../widgets/status-badge.tsx";
import { optionalDashboardNavigationLink } from "./dashboard-navigation-link.ts";
import {
  DAY_MS,
  type DashboardFormats,
  HOUR_MS,
  labelParamsFrom,
  PanelError,
  panelPayload,
  QueryPanel,
  type ScreenParams,
  useDashboardFormats,
  useDashboardQuery,
  useReportPanelLoaded,
} from "./dashboard-shared.tsx";
import { resolveDashboardText } from "./dashboard-text.ts";

function isSparkPoint(
  value: unknown,
): value is { readonly atMs: number; readonly value: number | null } {
  return (
    typeof value === "object" &&
    value !== null &&
    "value" in value &&
    (typeof value.value === "number" || value.value === null)
  );
}

function readSparkline(
  panel: DashboardStatPanel,
  record: Readonly<Record<string, unknown>>,
): readonly number[] | undefined {
  if (panel.sparklineField === undefined) return undefined;
  const raw = record[panel.sparklineField];
  if (!Array.isArray(raw)) return undefined;
  return raw.filter(isSparkPoint).flatMap((p) => (p.value === null ? [] : [p.value]));
}

function readTone(raw: unknown): StatTone | undefined {
  return isOneOf(DASHBOARD_STAT_TONES, raw) ? raw : undefined;
}

function fallbackText<T extends string | undefined>(raw: unknown, placeholder: T): string | T {
  if (raw === undefined || raw === null || isRecord(raw)) return placeholder;
  return String(raw);
}

type StatPanelBodyProps = {
  readonly panel: DashboardStatPanel;
  readonly label: string;
  readonly screenId: string;
  readonly screenParams: ScreenParams;
  readonly translate: Translate;
  readonly variant: "card" | "card-standalone" | "strip" | "strip-compact";
};

// Hidden before any query hook runs: the tile's own count query would be refused for this user.
export function useStatNavigateAllowed(): (panel: StatPanelBodyProps["panel"]) => boolean {
  const appFeatures = useAppFeatures();
  const userRoles = useUserRoles();
  return ({ navigate }) =>
    navigate === undefined ||
    (navigateTargetAllows({ screen: navigate.screen }, appFeatures, userRoles) &&
      namedFilterNavigateAllows(navigate, appFeatures, userRoles));
}

export function StatPanelBody(props: StatPanelBodyProps): ReactNode {
  const navigateAllowed = useStatNavigateAllowed();
  if (!navigateAllowed(props.panel)) return null;
  return <StatPanelContent {...props} />;
}

function StatPanelContent({
  panel,
  label,
  screenId,
  screenParams,
  translate,
  variant,
}: StatPanelBodyProps): ReactNode {
  const formats = useDashboardFormats();
  const belowSm = useIsBelowSmViewport();
  const nav = useNav();
  const link: StatLink | undefined = optionalDashboardNavigationLink(nav, panel.navigate);
  // Resolved HERE (not in a separate always-rendered child) so `icon` on
  // <StatCard> is `undefined` — not a React element that renders empty —
  // when the icon name isn't registered. StatCard gates its accent chip on
  // `icon !== undefined`, so a resolved-but-hidden element used to leave a
  // stray accent-colored chip next to the label.
  const iconName = panel.icon !== undefined ? extensionSectionName(panel.icon) : undefined;
  const Icon = useExtensionSectionComponent(iconName);
  useEffect(() => {
    if (panel.icon !== undefined && iconName !== undefined && Icon === undefined) {
      rendererWarn(
        `[kumiko] Dashboard stat-panel "${panel.id}" on screen "${screenId}" references icon ` +
          `"${iconName}", which is not registered in clientFeatures.extensionSectionComponents.`,
      );
    }
  }, [panel.icon, panel.id, iconName, Icon, screenId]);

  const { data, error, loading, refetch } = useDashboardQuery<Readonly<Record<string, unknown>>>(
    panel.query,
    // A navigate tile counts exactly what its target list can reproduce from the URL.
    panel.navigate === undefined ? panelPayload(panel, screenParams) : (panel.params ?? {}),
    { ...(panel.resultField !== undefined && { resultField: panel.resultField }) },
  );
  useReportPanelLoaded(data, loading);
  if (loading && data === null) return <LoadingState rows={2} />;
  if (error !== null) {
    return <PanelError label={label} error={error} onRetry={() => void refetch()} />;
  }
  const record = data ?? {};
  const rawValue = record[panel.valueField];
  const tone =
    readTone(panel.toneField !== undefined ? record[panel.toneField] : undefined) ??
    // A fixed tone must not paint an all-clear "0" as an alarm.
    (rawValue === 0 ? undefined : panel.tone);
  const sub = panel.subField !== undefined ? record[panel.subField] : undefined;
  const subTone = readTone(
    panel.subToneField !== undefined ? record[panel.subToneField] : undefined,
  );
  const dynamicLabel = panel.labelField !== undefined ? record[panel.labelField] : undefined;
  const staticLabel =
    belowSm && panel.labelNarrow !== undefined
      ? translate(panel.labelNarrow, typeof rawValue === "number" ? { count: rawValue } : {})
      : label;
  const shownLabel =
    typeof dynamicLabel === "string" && dynamicLabel !== "" ? dynamicLabel : staticLabel;
  const delta = readDelta(panel, record);
  const value = statValueText(rawValue, panel.valueFormat, translate, formats);
  const spark = readSparkline(panel, record);
  const testId = `dashboard-panel-${panel.id}`;
  const subText = resolveDashboardText(sub, translate, formats) ?? fallbackText(sub, undefined);
  const icon =
    Icon !== undefined ? (
      <Icon
        entityName={screenId}
        entityId={null}
        screenId={screenId}
        filterParams={screenParams.filterParams}
      />
    ) : undefined;

  const narrowLabel = panel.narrowLabel !== undefined ? translate(panel.narrowLabel) : undefined;
  return (
    <StatVariantCell
      variant={variant}
      cell={{
        icon,
        label: shownLabel,
        value,
        tone: tone ?? "default",
        testId,
        ...(narrowLabel !== undefined && { narrowLabel }),
        ...(Icon !== undefined && { accentColor: panel.accentColor }),
        ...(subText !== undefined && { sub: subText }),
        ...(subTone !== undefined && { subTone }),
        ...(delta !== undefined && { delta }),
        ...(spark !== undefined && { spark }),
        ...(link !== undefined && { link }),
      }}
    />
  );
}

type StatCellProps = {
  readonly icon: ReactNode;
  readonly label: string;
  readonly narrowLabel?: string;
  readonly value: string;
  readonly tone: StatTone;
  readonly accentColor?: string;
  readonly sub?: string;
  readonly subTone?: StatTone;
  readonly delta?: StatDelta;
  readonly spark?: readonly number[];
  readonly testId: string;
  readonly link?: StatLink;
};

function StatVariantCell({
  variant,
  cell,
}: {
  readonly variant: StatPanelBodyProps["variant"];
  readonly cell: StatCellProps;
}): ReactNode {
  if (variant === "strip-compact") {
    const { accentColor: _unused, ...boxCell } = cell;
    return <StatBoxCell {...boxCell} />;
  }
  const { narrowLabel: _narrow, ...tileCell } = cell;
  if (variant === "strip") return <StatStripCell {...tileCell} />;
  if (variant === "card") return <StatCard {...tileCell} inset />;
  return <StatCard {...tileCell} subBelow />;
}

function statValueText(
  rawValue: unknown,
  valueFormat: DashboardStatPanel["valueFormat"],
  translate: Translate,
  formats: DashboardFormats,
): string {
  if (typeof rawValue !== "number") {
    return (
      resolveDashboardText(rawValue, translate, formats) ??
      fallbackText(rawValue, EMPTY_VALUE_PLACEHOLDER)
    );
  }
  if (valueFormat?.kind === "relativeTime") return formats.formatRelative(rawValue);
  return formats.formatPanelValue(valueFormat)(rawValue);
}

function readDelta(
  panel: DashboardStatPanel,
  record: Readonly<Record<string, unknown>>,
): StatDelta | undefined {
  if (panel.deltaField === undefined || panel.deltaDirectionField === undefined) return undefined;
  const value = record[panel.deltaField];
  const direction = record[panel.deltaDirectionField];
  if (value === undefined || value === null) return undefined;
  if (direction !== "up" && direction !== "down") return undefined;
  const tone = readTone(
    panel.deltaToneField !== undefined ? record[panel.deltaToneField] : undefined,
  );
  return { value: String(value), direction, ...(tone !== undefined && { tone }) };
}

type MarkerEnvelope = { readonly atMs: number; readonly label: unknown; readonly kind?: unknown };

function markerKindColor(kind: DashboardChartMarkerKind | undefined): string | undefined {
  if (kind === undefined) return undefined;
  if (kind.color !== undefined) return kind.color;
  return kind.tone !== undefined ? chartToneColor(kind.tone) : undefined;
}

function resolveMarkers(
  markers: readonly MarkerEnvelope[] | undefined,
  translate: Translate,
  formats: DashboardFormats,
  markerKinds?: Readonly<Record<string, DashboardChartMarkerKind>>,
): readonly ChartMarker[] | undefined {
  return markers?.map((marker) => {
    const color =
      typeof marker.kind === "string" ? markerKindColor(markerKinds?.[marker.kind]) : undefined;
    const legendKey =
      typeof marker.kind === "string" ? markerKinds?.[marker.kind]?.label : undefined;
    const legendLabel = legendKey !== undefined ? translate(legendKey) : undefined;
    return {
      atMs: marker.atMs,
      label: resolveDashboardText(marker.label, translate, formats) ?? "",
      ...(color !== undefined && { color }),
      ...(legendLabel !== undefined && { legendLabel }),
    };
  });
}

type SeriesEnvelope = {
  readonly key: string;
  readonly label: string;
  readonly points: readonly TimeseriesPoint[];
};

type LineEnvelope = SeriesEnvelope & {
  readonly dashed?: boolean;
  /** Timeseries legend text, display-ready; shown after the label, separated by a comma. */
  readonly legendValue?: string;
};

// Every field is optional and read defensively, so any record is an acceptable (maybe empty) envelope.
export function isChartEnvelope(value: unknown): value is ChartEnvelope {
  return isRecord(value);
}

export type ChartEnvelope = {
  readonly points?: readonly TimeseriesPoint[];
  readonly series?: readonly SeriesEnvelope[];
  readonly rows?: readonly SegmentBarRow[];
  readonly windowStartMs?: number | null;
  readonly windowEndMs?: number | null;
  readonly todayMs?: number | null;
  readonly markers?: readonly MarkerEnvelope[];
  readonly lines?: readonly LineEnvelope[];
};

// A plain bar chart ("changes per day") ships `points` without `series`.
const SINGLE_SERIES_KEY = "value";

function chartSeries(
  data: ChartEnvelope,
  panelLabel: string,
  translate: Translate,
): readonly ChartSeries[] {
  if (data.series !== undefined && data.series.length > 0) {
    return data.series.map((s) => ({ ...s, label: translate(s.label) }));
  }
  if (data.points !== undefined && data.points.length > 0) {
    return [{ key: SINGLE_SERIES_KEY, label: panelLabel, points: data.points }];
  }
  return [];
}

function distinctBucketCount(series: readonly ChartSeries[]): number {
  return new Set(series.flatMap((s) => s.points.map((p) => p.atMs))).size;
}

function isChartEmpty(
  chart: DashboardChartPanel["chart"],
  data: ChartEnvelope,
  series: readonly ChartSeries[],
): boolean {
  if (chart === "segment-bars") return (data.rows ?? []).length === 0;
  if (chart === "stacked-bars") return distinctBucketCount(series) === 0;
  if (chart === "stacked-area") return distinctBucketCount(series) < 2;
  const timeseriesPoints = [
    ...(data.points ?? []),
    ...(data.lines ?? []).flatMap((line) => line.points),
  ];
  return timeseriesPoints.filter((p) => p.value !== null).length < 2;
}

function windowOf(
  data: ChartEnvelope,
  series: readonly ChartSeries[],
): { readonly startMs: number; readonly endMs: number } {
  const times = series.flatMap((s) => s.points.map((p) => p.atMs));
  const startMs = data.windowStartMs ?? (times.length > 0 ? Math.min(...times) : 0);
  const endMs = data.windowEndMs ?? (times.length > 0 ? Math.max(...times) : 1);
  return { startMs, endMs };
}

const THRESHOLD_STATUS_TONE: Record<DashboardChartThresholdTone, StatusTone> = {
  bad: "bad",
  warn: "warn",
  neutral: "muted",
};
const THRESHOLD_Y_HEADROOM = 0.15;
const TIMESERIES_AXIS_TICKS_WIDE = 8;
const TIMESERIES_AXIS_TICKS_NARROW = 4;

type ChartWindow = {
  readonly ranges: StackedAreaRanges | undefined;
  readonly windowSelection: ReturnType<typeof initialWindowSelection>;
  readonly setWindowSelection: (selection: NonNullable<ChartWindow["windowSelection"]>) => void;
};

export function useChartWindow(spec: DashboardChartSpec, translate: Translate): ChartWindow {
  const ranges: StackedAreaRanges | undefined =
    (spec.chart === "stacked-area" ||
      spec.chart === "timeseries" ||
      spec.chart === "stacked-bars") &&
    spec.ranges !== undefined
      ? {
          default: spec.ranges.default,
          options: spec.ranges.options.map((option) => ({
            ...option,
            label: translate(option.label),
          })),
        }
      : undefined;
  const [windowSelection, setWindowSelection] = useState(() =>
    initialWindowSelection(ranges, spec.chart === "stacked-area" ? spec.initialWindow : undefined),
  );
  return { ranges, windowSelection, setWindowSelection };
}

export function ChartRangeSwitch({
  window,
  label,
  testId,
  className,
}: {
  readonly window: ChartWindow;
  readonly label: string;
  readonly testId: string;
  readonly className?: string;
}): ReactNode {
  const { ranges, windowSelection, setWindowSelection } = window;
  if (ranges === undefined) return null;
  return (
    <ModeSwitch
      value={windowSelection?.kind === "range" ? windowSelection.value : null}
      options={ranges.options.map((option) => ({
        value: option.value,
        label: option.label,
      }))}
      onChange={(value) => setWindowSelection({ kind: "range", value })}
      ariaLabel={label}
      variant="pill"
      className={cn("w-fit max-sm:w-full", className)}
      testId={testId}
    />
  );
}

export function isChartDataEmpty(
  spec: DashboardChartSpec,
  data: ChartEnvelope,
  label: string,
  translate: Translate,
): boolean {
  return isChartEmpty(spec.chart, data, chartSeries(data, label, translate));
}

export function ChartPanelBody({
  panel,
  label,
  screenParams,
  translate,
}: {
  readonly panel: DashboardChartPanel;
  readonly label: string;
  readonly screenParams: ScreenParams;
  readonly translate: Translate;
}): ReactNode {
  const chartWindow = useChartWindow(panel, translate);
  const testId = `dashboard-chart-${panel.id}`;
  return (
    <QueryPanel<ChartEnvelope>
      panel={panel}
      label={label}
      subtitle={panel.subtitle !== undefined ? translate(panel.subtitle) : undefined}
      action={
        chartWindow.ranges !== undefined ? (
          <ChartRangeSwitch
            window={chartWindow}
            label={label}
            testId={`dashboard-chart-range-${panel.id}`}
          />
        ) : undefined
      }
      screenParams={screenParams}
      translate={translate}
      skeleton={panel.chart === "segment-bars" ? "segments" : "bars"}
      isEmpty={(data) => isChartDataEmpty(panel, data, label, translate)}
    >
      {(data, formats) => (
        <ChartPlot
          spec={panel}
          data={data}
          label={label}
          translate={translate}
          formats={formats}
          testId={testId}
          chartWindow={chartWindow}
          {...(panel.emptyLabel !== undefined && { emptyLabel: panel.emptyLabel })}
        />
      )}
    </QueryPanel>
  );
}

function selectedRangeDays({ ranges, windowSelection }: ChartWindow): number | undefined {
  if (windowSelection?.kind !== "range") return undefined;
  return ranges?.options.find((option) => option.value === windowSelection.value)?.days;
}

function timeseriesVisibleWindow(
  chartWindow: ChartWindow,
  full: { readonly startMs: number; readonly endMs: number },
): { readonly startMs: number; readonly endMs: number } {
  const days = selectedRangeDays(chartWindow);
  return days === undefined ? full : trailingDaysWindow(days, full);
}

// Keeps the buckets of the last `days` days counted back from the newest bucket, so a daily
// series shows exactly that many bars.
function stackedBarsWithinDays(
  series: readonly ChartSeries[],
  days: number | undefined,
): readonly ChartSeries[] {
  if (days === undefined) return series;
  const times = series.flatMap((s) => s.points.map((p) => p.atMs));
  if (times.length === 0) return series;
  const earliestExcludedMs = Math.max(...times) - days * DAY_MS;
  return series.map((s) => ({
    ...s,
    points: s.points.filter((p) => p.atMs > earliestExcludedMs),
  }));
}

const TALL_PLOT_MIN_HEIGHT_PX = 120;

// The 64px sparkline fits three labels; a plot of a real chart height has room for five.
function yTickCountFor(height: TimeseriesHeight | undefined): number {
  const wideHeight = typeof height === "object" ? height.wide : height;
  return wideHeight !== undefined && wideHeight >= TALL_PLOT_MIN_HEIGHT_PX ? 5 : 3;
}

export function ChartPlot({
  spec: panel,
  data,
  label,
  translate,
  formats,
  testId,
  chartWindow,
  emptyLabel,
  timeseriesHeight,
}: {
  readonly spec: DashboardChartSpec;
  readonly data: ChartEnvelope;
  readonly label: string;
  readonly translate: Translate;
  readonly formats: DashboardFormats;
  readonly testId: string;
  readonly chartWindow: ChartWindow;
  readonly emptyLabel?: string;
  /** Replaces the sparkline height of a line chart; a record section has room for a real plot. */
  readonly timeseriesHeight?: TimeseriesHeight;
}): ReactNode {
  const t = useTranslation();
  const belowSm = useIsBelowSmViewport();
  const todayLabel = t("kumiko.dashboard.today");
  const tones = panel.seriesTones;
  const colors = panel.seriesColors;
  const { ranges, windowSelection, setWindowSelection } = chartWindow;
  const thresholds = panel.thresholds ?? [];
  const series = chartSeries(data, label, translate);
  const { startMs, endMs } = windowOf(
    data,
    panel.chart === "timeseries" ? [...series, ...(data.lines ?? [])] : series,
  );
  const markers = resolveMarkers(data.markers, translate, formats, panel.markerKinds);
  const formatValue = formats.formatPanelValue(panel.valueFormat);
  if (panel.chart === "segment-bars") {
    return (
      <SegmentBarChart
        rows={(data.rows ?? []).map((row) => ({
          ...row,
          label: translate(row.label),
          segments: row.segments.map((seg) => ({ ...seg, label: translate(seg.label) })),
        }))}
        tones={tones}
        colors={colors}
        ariaLabel={label}
        formatValue={formatValue}
        {...(panel.layout !== undefined && { layout: panel.layout })}
        hideLegend={panel.hideLegend === true}
        {...(panel.singleTone !== undefined && { singleTone: panel.singleTone })}
        testId={testId}
      />
    );
  }
  if (panel.chart === "stacked-bars") {
    const visibleSeries = stackedBarsWithinDays(series, selectedRangeDays(chartWindow));
    const times = visibleSeries.flatMap((s) => s.points.map((p) => p.atMs));
    const spacing = Math.min(
      ...[...new Set(times)]
        .sort((a, b) => a - b)
        .flatMap((atMs, i, all) => {
          const prev = all[i - 1];
          return prev === undefined ? [] : [atMs - prev];
        }),
      DAY_MS,
    );
    return (
      <StackedBarChart
        series={visibleSeries}
        windowEndMs={endMs}
        tones={tones}
        colors={colors}
        ariaLabel={label}
        todayLabel={todayLabel}
        formatBucketLabel={spacing < DAY_MS - HOUR_MS ? formats.formatHour : formats.formatDay}
        formatValue={formatValue}
        formatAxisValue={formats.formatPanelAxisValue(panel.valueFormat)}
        valueLabels={panel.barValueLabels === true}
        formatValueLabel={formats.formatPanelCompactNumber(panel.valueFormat)}
        highlightLast={panel.highlightLast === true}
        hideYAxis={panel.hideYAxis === true}
        {...(panel.yAxisLabel !== undefined && { yAxisLabel: translate(panel.yAxisLabel) })}
        hideLegend={panel.hideLegend === true}
        labelEveryBucket={panel.labelEveryBucket === true}
        {...(panel.lastBucketLabel !== undefined && {
          lastBucketLabel: panel.lastBucketLabel,
        })}
        testId={testId}
      />
    );
  }
  if (panel.chart === "stacked-area") {
    const lines: readonly ChartLine[] = (data.lines ?? []).map((line) => ({
      ...line,
      label: translate(line.label),
    }));
    const todayMs = data.todayMs ?? undefined;
    const formatDateByFormat = (atMs: number, format: StackedAreaDateFormat): string =>
      format === "month" ? formats.formatMonth(atMs) : formats.formatDay(atMs);
    return (
      <StackedAreaChart
        series={series}
        lines={lines}
        windowStartMs={startMs}
        windowEndMs={endMs}
        {...(todayMs !== undefined && { todayMs })}
        tones={tones}
        colors={colors}
        markers={markers}
        {...(ranges !== undefined && { ranges })}
        brush={panel.brush === true}
        windowSelection={windowSelection}
        onWindowSelectionChange={setWindowSelection}
        brushLabels={{
          start: t("kumiko.dashboard.brush-start"),
          end: t("kumiko.dashboard.brush-end"),
        }}
        ariaLabel={label}
        todayLabel={todayLabel}
        formatBucketLabel={formatDateByFormat}
        formatValue={formatValue}
        formatAxisValue={formats.formatPanelAxisValue(panel.valueFormat)}
        markerLabels={panel.markerLabels === true}
        formatMarkerTime={formatDateByFormat}
        timeZone={formats.timeZone}
        {...(panel.dateFormat !== undefined && { dateFormat: panel.dateFormat })}
        {...(panel.markerLegend !== undefined && { markerLegend: panel.markerLegend })}
        scrollable={panel.scrollable === true}
        showLegendTotals={panel.legendTotals !== false}
        emptyContent={<EmptyState title={translate(emptyLabel ?? "kumiko.list.no-entries")} />}
        testId={testId}
      />
    );
  }
  const plotHeight = timeseriesHeight ?? panel.plotHeight;
  const visibleWindow = timeseriesVisibleWindow(chartWindow, { startMs, endMs });
  const axisFormat = timeseriesAxisFormatFor(visibleWindow);
  const timeseriesLines: readonly TimeseriesLine[] = (data.lines ?? []).map((line, index) => ({
    key: line.key,
    label: translate(line.label),
    color: chartColor(line.key, index, tones, colors),
    points: pointsWithin(line.points, visibleWindow),
    ...(line.legendValue !== undefined && { legendValue: line.legendValue }),
  }));
  return (
    <TimeseriesChart
      points={pointsWithin(data.points ?? [], visibleWindow)}
      windowStartMs={visibleWindow.startMs}
      windowEndMs={visibleWindow.endMs}
      xAxis={{
        at: timeseriesAxisTicks(
          visibleWindow,
          belowSm ? TIMESERIES_AXIS_TICKS_NARROW : TIMESERIES_AXIS_TICKS_WIDE,
          axisFormat,
          formats.timeZone,
        ),
        format: axisFormat === "hour" ? formats.formatHour : formats.formatDay,
      }}
      markers={markers === undefined ? undefined : pointsWithin(markers, visibleWindow)}
      formatMarkerTime={formats.formatDay}
      {...((panel.valueFormat !== undefined ||
        panel.unit !== undefined ||
        panel.yMax !== undefined ||
        panel.plotHeight !== undefined ||
        panel.yAxisLabel !== undefined ||
        thresholds.length > 0) && {
        yAxis: {
          ticks: yTickCountFor(plotHeight),
          format: formats.formatPanelAxisValue(panel.valueFormat),
          ...(panel.unit !== undefined && { unit: translate(panel.unit) }),
          ...(panel.yAxisLabel !== undefined && { label: translate(panel.yAxisLabel) }),
        },
      })}
      {...(thresholds.length > 0 && {
        referenceLines: thresholds.map((threshold) => ({
          value: threshold.value,
          label: threshold.label !== undefined ? translate(threshold.label) : "",
          tone: THRESHOLD_STATUS_TONE[threshold.tone ?? "neutral"],
          // Newest values sit at the right edge and a limit is crossed there first, so the label stays on the quiet left side.
          labelAlign: "start" as const,
        })),
        yHeadroom: THRESHOLD_Y_HEADROOM,
      })}
      {...(timeseriesLines.length > 0 && { lines: timeseriesLines })}
      {...(panel.yMax !== undefined && { yMax: panel.yMax })}
      {...(plotHeight !== undefined && { height: plotHeight })}
      ariaLabel={label}
      testId={testId}
    />
  );
}

type FeedEnvelope = {
  readonly rows?: readonly { readonly primary: unknown; readonly trailing?: unknown }[];
  readonly total?: unknown;
};

function feedTotalText(
  showTotal: NonNullable<DashboardFeedPanel["showTotal"]>,
  data: FeedEnvelope,
  translate: Translate,
): string {
  const shown = (data.rows ?? []).length;
  const total = typeof data.total === "number" && Number.isFinite(data.total) ? data.total : shown;
  const key = showTotal === true ? undefined : showTotal.text;
  return translate(key ?? "kumiko.dashboard.list.shown-of-total", { shown, total });
}

export function FeedPanelBody({
  panel,
  label,
  screenParams,
  translate,
}: {
  readonly panel: DashboardFeedPanel;
  readonly label: string;
  readonly screenParams: ScreenParams;
  readonly translate: Translate;
}): ReactNode {
  return (
    <QueryPanel<FeedEnvelope>
      panel={panel}
      label={label}
      screenParams={screenParams}
      translate={translate}
      skeleton="rows"
      isEmpty={(data) => (data.rows ?? []).length === 0}
      {...(panel.showTotal !== undefined && {
        subtitle: (data: FeedEnvelope) => feedTotalText(panel.showTotal ?? true, data, translate),
      })}
    >
      {(data, formats) => {
        const rows: readonly FeedRow[] = (data.rows ?? []).map((row, i) => {
          const trailing = resolveDashboardText(row.trailing, translate, formats);
          return {
            id: String(i),
            primary:
              resolveDashboardText(row.primary, translate, formats) ?? EMPTY_VALUE_PLACEHOLDER,
            ...(trailing !== undefined && { trailing }),
          };
        });
        return <FeedList rows={rows} />;
      }}
    </QueryPanel>
  );
}

type ProgressListEnvelope = {
  readonly rows?: readonly Readonly<Record<string, unknown>>[];
} & Readonly<Record<string, unknown>>;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isProgressTone(value: unknown): value is DashboardProgressTone {
  return value === "default" || value === "danger";
}

type ProgressUsage = { readonly used: number; readonly limit: number | null };

function progressUsageOf(row: Readonly<Record<string, unknown>>): ProgressUsage | undefined {
  const { used, limit } = row;
  if (!isFiniteNumber(used)) return undefined;
  if (limit === null) return { used, limit: null };
  return isFiniteNumber(limit) ? { used, limit } : undefined;
}

function toProgressListRow(
  row: Readonly<Record<string, unknown>>,
  index: number,
  translate: Translate,
  formats: DashboardFormats,
): ProgressListRow {
  const sub = resolveDashboardText(row["sub"], translate, formats);
  const usage = progressUsageOf(row);
  const explicitTone = isProgressTone(row["tone"]) ? row["tone"] : undefined;
  const common = {
    id: String(index),
    label: resolveDashboardText(row["label"], translate, formats) ?? EMPTY_VALUE_PLACEHOLDER,
    ...(sub !== undefined && { sub }),
  };
  if (usage === undefined) {
    return {
      ...common,
      value: resolveDashboardText(row["value"], translate, formats) ?? EMPTY_VALUE_PLACEHOLDER,
      fraction: isFiniteNumber(row["fraction"]) ? row["fraction"] : 0,
      ...(explicitTone !== undefined && { tone: explicitTone }),
    };
  }
  const { used, limit } = usage;
  const usedText = formats.formatNumber(used);
  const limitText =
    limit === null ? translate("kumiko.dashboard.progress.unlimited") : formats.formatNumber(limit);
  const exhausted = limit !== null && used >= limit;
  const tone = explicitTone ?? (exhausted ? "danger" : undefined);
  let fraction: number | null = null;
  if (limit !== null) fraction = limit === 0 ? 1 : used / limit;
  return {
    ...common,
    value: `${usedText} / ${limitText}`,
    fraction,
    ...(tone !== undefined && { tone }),
  };
}

export function ProgressListPanelBody({
  panel,
  label,
  screenParams,
  translate,
}: {
  readonly panel: DashboardProgressListPanel;
  readonly label: string;
  readonly screenParams: ScreenParams;
  readonly translate: Translate;
}): ReactNode {
  return (
    <QueryPanel<ProgressListEnvelope>
      panel={panel}
      label={label}
      {...(panel.labelParams !== undefined && {
        titleFrom: (data: ProgressListEnvelope) =>
          panel.labelParams === undefined
            ? undefined
            : translate(panel.label, labelParamsFrom(panel.labelParams, data)),
      })}
      {...(panel.subtitleField !== undefined && {
        subtitle: (data: ProgressListEnvelope) => {
          const value = panel.subtitleField === undefined ? undefined : data[panel.subtitleField];
          return typeof value === "string" && value !== "" ? value : undefined;
        },
      })}
      screenParams={screenParams}
      translate={translate}
      skeleton="rows"
      isEmpty={(data) => (data.rows ?? []).length === 0}
    >
      {(data, formats) => {
        const rows = (data.rows ?? []).map((row, i) =>
          toProgressListRow(row, i, translate, formats),
        );
        return <ProgressList rows={rows} />;
      }}
    </QueryPanel>
  );
}

// Resolves panel.component through the same extensionSectionComponents
// registry as entityEdit extension sections and list header slots; it
// stays at its array position instead of moving into a separate slot (see
// the file header comment on the registry). Renders nothing + a dev warning
// for an unregistered name, analogous to ListHeaderSlotMount in
// render-list.tsx.
export function CustomPanelBody({
  panel,
  screenId,
  filterParams,
}: {
  readonly panel: DashboardCustomPanel;
  readonly screenId: string;
  readonly filterParams: Readonly<Record<string, unknown>>;
}): ReactNode {
  const name = extensionSectionName(panel.component);
  const Component = useExtensionSectionComponent(name);
  useEffect(() => {
    if (name !== undefined && Component === undefined) {
      rendererWarn(
        `[kumiko] Dashboard custom-panel "${panel.id}" on screen "${screenId}" references component ` +
          `"${name}", which is not registered in clientFeatures.extensionSectionComponents — the panel renders nothing.`,
      );
    }
  }, [name, Component, panel.id, screenId]);
  if (Component === undefined) return null;
  // Dashboard panels have no entity; entityName carries the screen.id so
  // ExtensionSectionProps need not be loosened for this one mount site (that
  // would break every existing registered section that expects entityName to
  // be a guaranteed string).
  return (
    <Component
      entityName={screenId}
      entityId={null}
      screenId={screenId}
      filterParams={filterParams}
    />
  );
}
