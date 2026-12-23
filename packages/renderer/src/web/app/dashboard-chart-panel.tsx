import type {
  DashboardChartMarkerKind,
  DashboardChartPanel,
  DashboardChartSpec,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { DashboardChartThresholdTone } from "@cosmicdrift/kumiko-types/screen";
import { isOneOf } from "@cosmicdrift/kumiko-types/type-guards";
import { type ReactNode, useState } from "react";
import {
  initialWindowSelection,
  pointsWithin,
  type StackedAreaDateFormat,
  type StackedAreaRanges,
  timeseriesAxisFormatFor,
  timeseriesAxisTicks,
  trailingDaysWindow,
} from "../../app/chart-viewport.ts";
import { resolveDashboardText } from "../../app/dashboard-text.ts";
import type { Translate } from "../../headless/index.ts";
import { isRecord } from "../../headless/is-record.ts";
import { useTranslation } from "../../index.ts";
import { cn } from "../lib/cn.ts";
import { useIsBelowSmViewport } from "../primitives/use-narrow-viewport.ts";
import { chartColor } from "../widgets/chart-data.ts";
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
import { ModeSwitch } from "../widgets/mode-switch.tsx";
import { EmptyState } from "../widgets/states.tsx";
import type { StatusTone } from "../widgets/status-badge.tsx";
import {
  DAY_MS,
  type DashboardFormats,
  HOUR_MS,
  QueryPanel,
  type ScreenParams,
} from "./dashboard-shared.tsx";

type MarkerEnvelope = { readonly atMs: number; readonly label: unknown; readonly kind?: unknown };

function markerKindColor(kind: DashboardChartMarkerKind | undefined): string | undefined {
  if (kind?.color !== undefined) return kind.color;
  return kind?.tone !== undefined ? chartToneColor(kind.tone) : undefined;
}

function resolveMarkers(
  markers: readonly MarkerEnvelope[] | undefined,
  translate: Translate,
  formats: DashboardFormats,
  markerKinds?: Readonly<Record<string, DashboardChartMarkerKind>>,
): readonly ChartMarker[] | undefined {
  return markers?.map((marker) => {
    const kind = typeof marker.kind === "string" ? markerKinds?.[marker.kind] : undefined;
    const color = markerKindColor(kind);
    const legendLabel = kind?.label !== undefined ? translate(kind.label) : undefined;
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

const RANGE_CHARTS = ["stacked-area", "timeseries", "stacked-bars"] as const;

export function useChartWindow(spec: DashboardChartSpec, translate: Translate): ChartWindow {
  const declared = isOneOf(RANGE_CHARTS, spec.chart) ? spec.ranges : undefined;
  const ranges: StackedAreaRanges | undefined = declared && {
    default: declared.default,
    options: declared.options.map((option) => ({ ...option, label: translate(option.label) })),
  };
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
      options={ranges.options}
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

type ChartPlotProps = {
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
};

// What every chart kind needs on top of the panel's own props.
function preparePlot(props: ChartPlotProps, t: ReturnType<typeof useTranslation>) {
  const { spec: panel, data, label, translate, formats } = props;
  const series = chartSeries(data, label, translate);
  const timed = panel.chart === "timeseries" ? [...series, ...(data.lines ?? [])] : series;
  return {
    ...props,
    ...windowOf(data, timed),
    t,
    series,
    markers: resolveMarkers(data.markers, translate, formats, panel.markerKinds),
    formatValue: formats.formatPanelValue(panel.valueFormat),
  };
}

type PreparedPlot = ReturnType<typeof preparePlot>;

export function ChartPlot(props: ChartPlotProps): ReactNode {
  const { chart } = props.spec;
  const t = useTranslation();
  const belowSm = useIsBelowSmViewport();
  const prepared = preparePlot(props, t);
  if (chart === "segment-bars") return segmentBarsPlot(prepared);
  if (chart === "stacked-bars") return stackedBarsPlot(prepared);
  if (chart === "stacked-area") return stackedAreaPlot(prepared);
  return timeseriesPlot(prepared, belowSm);
}

function segmentBarsPlot(prepared: PreparedPlot): ReactNode {
  const { spec: panel, data, label, translate, testId, formatValue } = prepared;
  return (
    <SegmentBarChart
      rows={(data.rows ?? []).map((row) => ({
        ...row,
        label: translate(row.label),
        segments: row.segments.map((seg) => ({ ...seg, label: translate(seg.label) })),
      }))}
      tones={panel.seriesTones}
      colors={panel.seriesColors}
      ariaLabel={label}
      formatValue={formatValue}
      {...(panel.layout !== undefined && { layout: panel.layout })}
      hideLegend={panel.hideLegend === true}
      {...(panel.singleTone !== undefined && { singleTone: panel.singleTone })}
      testId={testId}
    />
  );
}

// Smallest distance between two buckets, a day at most.
function bucketSpacingMs(series: readonly ChartSeries[]): number {
  const times = [...new Set(series.flatMap((s) => s.points.map((p) => p.atMs)))].sort(
    (a, b) => a - b,
  );
  const gaps = times.slice(1).map((atMs, i) => atMs - (times[i] ?? atMs));
  return Math.min(...gaps, DAY_MS);
}

function stackedBarsPlot(prepared: PreparedPlot): ReactNode {
  const { spec: panel, label, translate, formats, testId, chartWindow } = prepared;
  const { t, series, endMs, formatValue } = prepared;
  const visibleSeries = stackedBarsWithinDays(series, selectedRangeDays(chartWindow));
  const spacing = bucketSpacingMs(visibleSeries);
  return (
    <StackedBarChart
      series={visibleSeries}
      windowEndMs={endMs}
      tones={panel.seriesTones}
      colors={panel.seriesColors}
      ariaLabel={label}
      todayLabel={t("kumiko.dashboard.today")}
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
      {...(panel.lastBucketLabel !== undefined && { lastBucketLabel: panel.lastBucketLabel })}
      testId={testId}
    />
  );
}

function stackedAreaPlot(prepared: PreparedPlot): ReactNode {
  const { spec: panel, data, label, translate, formats, testId, chartWindow } = prepared;
  const { t, series, startMs, endMs, markers, formatValue, emptyLabel } = prepared;
  const { ranges, windowSelection, setWindowSelection } = chartWindow;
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
      tones={panel.seriesTones}
      colors={panel.seriesColors}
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
      todayLabel={t("kumiko.dashboard.today")}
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

// Any declared axis option (or a threshold) asks for a labelled y-axis.
function wantsYAxis(panel: DashboardChartSpec): boolean {
  const declared = [panel.valueFormat, panel.unit, panel.yMax, panel.plotHeight, panel.yAxisLabel];
  return declared.some((option) => option !== undefined) || (panel.thresholds ?? []).length > 0;
}

function timeseriesPlot(prepared: PreparedPlot, belowSm: boolean): ReactNode {
  const { spec: panel, data, label, translate, formats, testId, chartWindow } = prepared;
  const { startMs, endMs, markers, timeseriesHeight } = prepared;
  const thresholds = panel.thresholds ?? [];
  const plotHeight = timeseriesHeight ?? panel.plotHeight;
  const visibleWindow = timeseriesVisibleWindow(chartWindow, { startMs, endMs });
  const axisFormat = timeseriesAxisFormatFor(visibleWindow);
  const timeseriesLines: readonly TimeseriesLine[] = (data.lines ?? []).map((line, index) => ({
    key: line.key,
    label: translate(line.label),
    color: chartColor(line.key, index, panel.seriesTones, panel.seriesColors),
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
      {...(wantsYAxis(panel) && {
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
