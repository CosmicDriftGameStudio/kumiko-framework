import { type ReactNode, useId } from "react";
import { niceCeil } from "../../app/chart-scale.ts";
import { cn } from "../lib/cn.ts";
import { useIsNarrowViewport } from "../primitives/use-narrow-viewport.ts";
import {
  bucketTimes,
  type ChartMarker,
  type ChartSeries,
  type ChartTone,
  type ColorMap,
  chartColor,
  chartToneColor,
  clampDotY,
  percent,
  SINGLE_POINT_RADIUS,
  seriesTotal,
  type TimeseriesPoint,
  type ToneMap,
  valueAt,
} from "./chart-data.ts";
import { MarkerLegend, MarkerPins } from "./chart-markers.tsx";
import { ChartLegend, evenYTickValues, YAxisLabel, YTicks } from "./chart-parts.tsx";
import { evenlySpaced, linearYTicks, niceYTicks } from "./chart-scale.ts";
import { STATUS_TONE_TEXT, type StatusTone } from "./status-badge.tsx";

// Inline SVG charts without a chart dependency. Colors come exclusively from the
// --color-status-* / --color-foreground theme tokens; axis labels are supplied
// translated by the caller, so the widget makes no locale assumptions.

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

const TONE_VAR: Record<StatusTone, string> = {
  ok: "var(--color-status-ok)",
  warn: "var(--color-status-warn)",
  bad: "var(--color-status-bad)",
  critical: "var(--color-status-critical)",
  muted: "var(--color-muted-foreground)",
};

// Dense has no tick rect, so without a minimum height level 0 would render nothing and lose its tooltip.
const DENSE_STATUS_BARS = { chartHeight: 12, tickHeight: 0, barWidth: 3, minBarHeight: 1 };
const FULL_STATUS_BARS = { chartHeight: 36, tickHeight: 1, barWidth: 1, minBarHeight: 0 };

export type StatusBarEntry = {
  /** Stable key (z.B. ISO-Datum). */
  readonly key: string;
  /** Bar height from 0 to 1 (e.g. operational=1, degraded=0.75, outage=0.25). */
  readonly level: number;
  readonly tone: StatusTone;
  /** Tooltip text (<title>), supplied translated by the caller. */
  readonly label?: string;
};

/** Status bar strip (e.g. 90-day uptime): variable-height bars with
 *  gradient fade + tick line on top; the last entry gets a "now"
 *  accent stripe. `dense` swaps this for a flat-fill, fixed-size
 *  variant sized to fit a table cell instead of stretching to `w-full`. */
export function StatusBarChart({
  entries,
  ariaLabel,
  startLabel,
  endLabel,
  highlightLast = true,
  dense = false,
  testId,
}: {
  readonly entries: readonly StatusBarEntry[];
  readonly ariaLabel: string;
  /** Left and right axis labels below the chart, supplied translated. */
  readonly startLabel?: string;
  readonly endLabel?: string;
  readonly highlightLast?: boolean;
  /** Compact variant for table cells: fixed intrinsic size (no `w-full` stretch), flat fills instead of gradients, no tick marks. */
  readonly dense?: boolean;
  readonly testId?: string;
}): ReactNode {
  const gradPrefix = useId();
  if (entries.length === 0) return <div className={dense ? "h-3" : "h-9"} aria-hidden />;

  const { chartHeight, tickHeight, barWidth, minBarHeight } = dense
    ? DENSE_STATUS_BARS
    : FULL_STATUS_BARS;
  const barGap = 1;
  const lastIdx = entries.length - 1;
  const totalWidth = entries.length * (barWidth + barGap);

  const svgSize = dense
    ? { width: totalWidth, height: chartHeight, className: "block" }
    : { preserveAspectRatio: "none", className: "block h-9 w-full" };

  return (
    <div data-testid={testId}>
      <svg
        viewBox={`0 0 ${totalWidth} ${chartHeight}`}
        {...svgSize}
        role="img"
        aria-label={ariaLabel}
      >
        {entries.map((entry, idx) => {
          const x = idx * (barWidth + barGap);
          const level = Math.max(0, Math.min(1, entry.level));
          const barHeight = Math.max((chartHeight - tickHeight) * level, minBarHeight);
          const barY = chartHeight - barHeight;
          const isLast = highlightLast && idx === lastIdx;
          const color = TONE_VAR[entry.tone];
          const gradId = `${gradPrefix}-${idx}`;
          const barFill = dense
            ? { fill: color, fillOpacity: isLast ? 1 : 0.75 }
            : { fill: `url(#${gradId})` };
          return (
            <g key={entry.key}>
              {!dense && (
                <defs>
                  <linearGradient id={gradId} x1="0" x2="0" y1="0" y2="1">
                    <stop offset="0%" stopColor={color} stopOpacity={isLast ? 0.85 : 0.5} />
                    <stop offset="100%" stopColor={color} stopOpacity={0.05} />
                  </linearGradient>
                </defs>
              )}
              {isLast && (
                <rect
                  x={x - barGap / 2}
                  y={0}
                  width={barWidth + barGap}
                  height={chartHeight}
                  fill="var(--color-foreground)"
                  fillOpacity={0.06}
                />
              )}
              <rect x={x} y={barY} width={barWidth} height={barHeight} {...barFill}>
                {entry.label !== undefined && <title>{entry.label}</title>}
              </rect>
              {!dense && (
                <rect
                  x={x}
                  y={barY - tickHeight}
                  width={barWidth}
                  height={tickHeight}
                  fill="var(--color-foreground)"
                  fillOpacity={isLast ? 1.0 : 0.7}
                />
              )}
            </g>
          );
        })}
      </svg>
      {(startLabel !== undefined || endLabel !== undefined) && (
        <div className="mt-0.5 flex justify-between text-[11px] text-muted-foreground">
          <span>{startLabel}</span>
          <span>{endLabel}</span>
        </div>
      )}
    </div>
  );
}

/** Quadratic midpoint technique: smooths the zigzag line without overshoot
 *  (~5 lines instead of a Catmull-Rom/Bezier fit). */
export function smoothPath(pts: ReadonlyArray<{ readonly x: number; readonly y: number }>): string {
  const first = pts[0];
  if (!first) return "";
  let d = `M ${first.x.toFixed(1)} ${first.y.toFixed(1)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const cur = pts[i];
    const next = pts[i + 1];
    if (!cur || !next) break;
    const midX = (cur.x + next.x) / 2;
    const midY = (cur.y + next.y) / 2;
    d += ` Q ${cur.x.toFixed(1)} ${cur.y.toFixed(1)}, ${midX.toFixed(1)} ${midY.toFixed(1)}`;
  }
  const last = pts[pts.length - 1];
  if (!last) return d;
  return `${d} L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`;
}

export type TimeseriesYAxis = {
  /** Number of gridlines including the zero baseline (min 2). Tick values are
   *  rounded to 1/2/5 x 10^n steps and the y-scale reaches the top tick. */
  readonly ticks: number;
  /** Label text per tick value (unit, locale). Default: the plain number. */
  readonly format?: (value: number) => string;
  /** Ready-to-display unit (e.g. "ms"), shown once above the tick labels so
   *  `format` can stay unit-free. */
  readonly unit?: string;
  /** Ready-to-display axis caption, drawn above the axis at its left edge. */
  readonly label?: string;
};

/** Pixel height, or one height per viewport class (narrow below 768px). */
export type TimeseriesHeight = number | { readonly narrow: number; readonly wide: number };

export type TimeseriesXAxis = {
  readonly format: (atMs: number) => string;
} & (
  | {
      /** Number of evenly spaced time labels (min 2). */
      readonly ticks: number;
    }
  | {
      /** Epoch ms of each label; every label sits at its real time position. */
      readonly at: readonly number[];
    }
);

const DEFAULT_TIMESERIES_HEIGHT_CLASS = "h-16";
const TIMESERIES_VIEW_WIDTH = 300;
const TIMESERIES_VIEW_HEIGHT = 64;

function yTickPosition(index: number, count: number): string {
  if (index === 0) return "-translate-y-full";
  if (index === count - 1) return "";
  return "-translate-y-1/2";
}

function percentFromTop(viewY: number): string {
  return `${(viewY / TIMESERIES_VIEW_HEIGHT) * 100}%`;
}

function horizontalLineProps(y: number) {
  return {
    x1: 0,
    x2: TIMESERIES_VIEW_WIDTH,
    y1: y,
    y2: y,
    strokeWidth: 1,
    vectorEffect: "non-scaling-stroke" as const,
  };
}

export type TimeseriesReferenceLine = {
  /** Same unit as the point values (e.g. a p95 or SLO threshold in ms). */
  readonly value: number;
  /** Translated by the caller. */
  readonly label: string;
  readonly tone?: StatusTone;
  /** Side of the plot the label sits on. Default "end" (right). */
  readonly labelAlign?: "start" | "end";
};

export type TimeseriesLine = {
  readonly key: string;
  /** Translated by the caller. */
  readonly label: string;
  readonly points: readonly TimeseriesPoint[];
  /** Raw CSS color of the line and its legend swatch. */
  readonly color: string;
  /** Display-ready text in the legend, shown after the label, separated by a comma. */
  readonly legendValue?: string;
};

/** Time-series line chart (smoothed line with area fill). With `lines` it draws one plain
 *  line per entry in its own color, with a legend below, instead of the single `points` series. The x-axis uses
 *  TIME within windowStartMs..windowEndMs rather than the index, so 5-minute
 *  data in a 30-day window correctly appears as a narrow strip on the right. */
export function TimeseriesChart({
  points,
  windowStartMs,
  windowEndMs,
  tone = "ok",
  ariaLabel,
  axisLabels,
  xAxis,
  yAxis,
  height,
  markers,
  formatMarkerTime,
  referenceLines,
  yHeadroom = 0,
  yMax,
  lines,
  emptyContent,
  testId,
}: {
  readonly points: readonly TimeseriesPoint[];
  readonly windowStartMs: number;
  readonly windowEndMs: number;
  readonly tone?: StatusTone;
  readonly ariaLabel: string;
  /** Axis row below the chart, formatted and translated by the caller. */
  readonly axisLabels?: { readonly start: string; readonly mid?: string; readonly end: string };
  /** Date axis with n evenly spaced labels; replaces `axisLabels` when set. */
  readonly xAxis?: TimeseriesXAxis;
  /** Gridlines plus value labels in a left gutter. */
  readonly yAxis?: TimeseriesYAxis;
  /** Chart height in px. Default: 64 (`h-16`). */
  readonly height?: TimeseriesHeight;
  /** Numbered pins on the x-axis plus a numbered list below the chart. */
  readonly markers?: readonly ChartMarker[];
  readonly formatMarkerTime?: (atMs: number) => string;
  /** Dashed horizontal threshold lines (e.g. p95); they extend the y-scale
   *  when above the data maximum. Non-finite and negative values are dropped. */
  readonly referenceLines?: readonly TimeseriesReferenceLine[];
  /** Extra room above the highest value or reference line, as a fraction of it (0.1 = 10 %). Default 0. */
  readonly yHeadroom?: number;
  /** Fixed top of the y scale (e.g. 100 for percentages); wins over the data maximum, the reference lines and `yHeadroom`. */
  readonly yMax?: number;
  /** Several lines on one y scale, each in its own color, plus a legend; replaces `points`. */
  readonly lines?: readonly TimeseriesLine[];
  /** Rendered instead of the chart when there is no value; a single value
   *  is drawn as a point. */
  readonly emptyContent?: ReactNode;
  readonly testId?: string;
}): ReactNode {
  const gradientId = useId();
  const descId = useId();
  const isNarrow = useIsNarrowViewport();
  const heightPx = typeof height === "object" ? (isNarrow ? height.narrow : height.wide) : height;
  const plotHeight =
    heightPx === undefined
      ? { className: DEFAULT_TIMESERIES_HEIGHT_CLASS, style: undefined }
      : { className: undefined, style: { height: heightPx } };

  const lineSet = lines !== undefined && lines.length > 0 ? lines : undefined;
  const values = (lineSet === undefined ? points : lineSet.flatMap((line) => line.points))
    .map((p) => p.value)
    .filter((v): v is number => v !== null);
  if (values.length === 0) {
    return (
      <div
        className={cn(
          "flex items-center justify-center text-[13px] text-muted-foreground",
          plotHeight.className,
        )}
        style={plotHeight.style}
      >
        {emptyContent}
      </div>
    );
  }

  const drawableLines = (referenceLines ?? []).filter(
    (line) => Number.isFinite(line.value) && line.value >= 0,
  );
  const { yTicks, maxValue } = timeseriesYScale(
    values,
    drawableLines.map((line) => line.value),
    { yAxis, yMax, yHeadroom },
  );
  const yOf = (value: number) =>
    TIMESERIES_VIEW_HEIGHT - (value / maxValue) * TIMESERIES_VIEW_HEIGHT;
  const span = Math.max(1, windowEndMs - windowStartMs);
  const xOf = (atMs: number) =>
    Math.max(0, Math.min(1, (atMs - windowStartMs) / span)) * TIMESERIES_VIEW_WIDTH;
  // A lone value stands at its time, kept inside the box; without any time extent it is centred.
  const dotXOf = (atMs: number) =>
    windowEndMs > windowStartMs
      ? Math.max(
          SINGLE_POINT_RADIUS,
          Math.min(TIMESERIES_VIEW_WIDTH - SINGLE_POINT_RADIUS, xOf(atMs)),
        )
      : TIMESERIES_VIEW_WIDTH / 2;
  const color = TONE_VAR[tone];
  const hasReferenceLines = drawableLines.length > 0;

  const renderSeries = (): ReactNode => {
    if (lineSet !== undefined) {
      return lineSet.map((line) => (
        <TimeseriesLinePath key={line.key} line={line} xOf={xOf} dotXOf={dotXOf} yOf={yOf} />
      ));
    }
    const measured = points.filter((p) => p.value !== null);
    const single = measured.length === 1 ? measured[0] : undefined;
    if (single !== undefined && single.value !== null) {
      return (
        <circle
          data-testid="timeseries-single-point"
          cx={dotXOf(single.atMs)}
          cy={clampDotY(yOf(single.value), TIMESERIES_VIEW_HEIGHT)}
          r={SINGLE_POINT_RADIUS}
          fill={color}
        />
      );
    }
    const chartPoints = points.map((p) => ({
      x: xOf(p.atMs),
      y: p.value === null ? TIMESERIES_VIEW_HEIGHT : yOf(p.value),
    }));
    return <TimeseriesArea points={chartPoints} color={color} gradientId={gradientId} />;
  };

  const svg = (
    <svg
      viewBox={`0 0 ${TIMESERIES_VIEW_WIDTH} ${TIMESERIES_VIEW_HEIGHT}`}
      preserveAspectRatio="none"
      className={cn("block w-full", plotHeight.className)}
      style={plotHeight.style}
      role="img"
      aria-label={ariaLabel}
      aria-describedby={hasReferenceLines ? descId : undefined}
    >
      {hasReferenceLines && <desc id={descId}>{drawableLines.map((l) => l.label).join(", ")}</desc>}
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity={0.3} />
          <stop offset="100%" stopColor={color} stopOpacity={0.02} />
        </linearGradient>
      </defs>
      {yTicks.map((tick) => (
        <line
          key={`grid-${tick}`}
          data-grid-line=""
          {...horizontalLineProps(yOf(tick))}
          stroke="var(--color-border)"
        />
      ))}
      {renderSeries()}
      {drawableLines.map((line) => (
        <line
          key={`${line.value}:${line.label}`}
          data-reference-line=""
          {...horizontalLineProps(yOf(line.value))}
          stroke={TONE_VAR[line.tone ?? "muted"]}
          strokeDasharray="4 3"
        />
      ))}
    </svg>
  );

  const plot = (
    <>
      {hasReferenceLines ? (
        <div className="relative">
          {svg}
          <TimeseriesReferenceLabels lines={drawableLines} yOf={yOf} />
        </div>
      ) : (
        svg
      )}
      <TimeseriesXAxisRow
        xAxis={xAxis}
        axisLabels={axisLabels}
        windowStartMs={windowStartMs}
        windowEndMs={windowEndMs}
      />
    </>
  );

  return (
    <div data-testid={testId} className={STATUS_TONE_TEXT[tone]}>
      {yAxis === undefined ? (
        plot
      ) : (
        <>
          {yAxis.label !== undefined && <YAxisLabel>{yAxis.label}</YAxisLabel>}
          <div className={cn("flex gap-1.5", yAxis.unit !== undefined && "pt-4")}>
            <TimeseriesYGutter
              yAxis={yAxis}
              ticks={yTicks}
              yOf={yOf}
              plotHeight={plotHeight}
              testId={testId}
            />
            <div className="min-w-0 flex-1">{plot}</div>
          </div>
        </>
      )}
      {lineSet !== undefined && (
        <div className="mt-2">
          <ChartLegend
            formatValue={String}
            items={lineSet.map((line) => ({
              key: line.key,
              label: line.label,
              color: line.color,
              swatch: "line" as const,
              ...(line.legendValue !== undefined && { valueText: line.legendValue }),
            }))}
          />
        </div>
      )}
      {markers !== undefined && markers.length > 0 && (
        <div className="text-foreground">
          <MarkerPins markers={markers} windowStartMs={windowStartMs} windowEndMs={windowEndMs} />
          <div className="mt-2">
            <MarkerLegend markers={markers} formatMarkerTime={formatMarkerTime} />
          </div>
        </div>
      )}
    </div>
  );
}

type TimeseriesProps = Parameters<typeof TimeseriesChart>[0];

// A lone value at the top edge would sit on the clip boundary; doubling the
// scale centres it.
function timeseriesYScale(
  values: readonly number[],
  referenceValues: readonly number[],
  { yAxis, yMax, yHeadroom }: Pick<TimeseriesProps, "yAxis" | "yMax"> & { yHeadroom: number },
): { readonly yTicks: readonly number[]; readonly maxValue: number } {
  const scaled = values.length === 1 ? values.map((value) => value * 2) : values;
  const dataMax = yMax ?? Math.max(...scaled, ...referenceValues, 1) * (1 + yHeadroom);
  if (yAxis === undefined) return { yTicks: [], maxValue: dataMax };
  const wholeNumbers = [...values, ...referenceValues].every(Number.isInteger);
  const yTicks =
    yMax === undefined
      ? niceYTicks(dataMax, yAxis.ticks, wholeNumbers)
      : linearYTicks(yMax, yAxis.ticks);
  return { yTicks, maxValue: yTicks[yTicks.length - 1] ?? dataMax };
}

function TimeseriesArea({
  points,
  color,
  gradientId,
}: {
  readonly points: Parameters<typeof smoothPath>[0];
  readonly color: string;
  readonly gradientId: string;
}): ReactNode {
  const linePath = smoothPath(points);
  const first = points[0];
  const last = points[points.length - 1];
  const areaPath =
    first && last
      ? `${linePath} L ${last.x.toFixed(1)} ${TIMESERIES_VIEW_HEIGHT} L ${first.x.toFixed(1)} ${TIMESERIES_VIEW_HEIGHT} Z`
      : "";
  return (
    <>
      <path d={areaPath} fill={`url(#${gradientId})`} stroke="none" />
      <path
        d={linePath}
        fill="none"
        stroke={color}
        strokeWidth={1.5}
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </>
  );
}

function TimeseriesLinePath({
  line,
  xOf,
  dotXOf,
  yOf,
}: {
  readonly line: TimeseriesLine;
  readonly xOf: (atMs: number) => number;
  readonly dotXOf: (atMs: number) => number;
  readonly yOf: (value: number) => number;
}): ReactNode {
  const drawn = line.points.flatMap((p) =>
    p.value === null ? [] : [{ atMs: p.atMs, x: xOf(p.atMs), y: yOf(p.value) }],
  );
  const only = drawn.length === 1 ? drawn[0] : undefined;
  if (only !== undefined) {
    return <circle cx={dotXOf(only.atMs)} cy={only.y} r={SINGLE_POINT_RADIUS} fill={line.color} />;
  }
  return (
    <path
      d={smoothPath(drawn)}
      fill="none"
      stroke={line.color}
      strokeWidth={1.5}
      strokeLinejoin="round"
      vectorEffect="non-scaling-stroke"
    />
  );
}

function TimeseriesReferenceLabels({
  lines,
  yOf,
}: {
  readonly lines: readonly TimeseriesReferenceLine[];
  readonly yOf: (value: number) => number;
}): ReactNode {
  return lines
    .filter((line) => line.label !== "")
    .map((line) => (
      <span
        key={`${line.value}:${line.label}`}
        data-reference-label=""
        aria-hidden="true"
        className={cn(
          "absolute rounded bg-background px-1 text-[11px]",
          line.labelAlign === "start" ? "left-0" : "right-0",
          // A line near the top would push its label above the chart box.
          yOf(line.value) >= TIMESERIES_VIEW_HEIGHT / 4 && "-translate-y-full",
          STATUS_TONE_TEXT[line.tone ?? "muted"],
        )}
        style={{ top: percentFromTop(yOf(line.value)) }}
      >
        {line.label}
      </span>
    ));
}

/** `xAxis` wins over `axisLabels`. */
function TimeseriesXAxisRow({
  xAxis,
  axisLabels,
  windowStartMs,
  windowEndMs,
}: Pick<TimeseriesProps, "xAxis" | "axisLabels" | "windowStartMs" | "windowEndMs">): ReactNode {
  const spreadRow = "mt-1 flex justify-between text-[11px] text-muted-foreground";
  if (xAxis === undefined) {
    if (axisLabels === undefined) return null;
    return (
      <div className={spreadRow}>
        <span>{axisLabels.start}</span>
        {axisLabels.mid !== undefined && <span>{axisLabels.mid}</span>}
        <span>{axisLabels.end}</span>
      </div>
    );
  }
  if ("at" in xAxis) {
    const span = Math.max(1, windowEndMs - windowStartMs);
    return (
      <div className="relative mt-1 h-4 text-[11px] text-muted-foreground">
        {xAxis.at.map((atMs) => (
          <span
            key={atMs}
            data-x-label=""
            className="absolute -translate-x-1/2 whitespace-nowrap"
            style={{ left: `${((atMs - windowStartMs) / span) * 100}%` }}
          >
            {xAxis.format(atMs)}
          </span>
        ))}
      </div>
    );
  }
  return (
    <div className={spreadRow}>
      {evenlySpaced(xAxis.ticks).map((fraction) => (
        <span key={fraction} data-x-label="">
          {xAxis.format(windowStartMs + fraction * (windowEndMs - windowStartMs))}
        </span>
      ))}
    </div>
  );
}

function TimeseriesYGutter({
  yAxis,
  ticks,
  yOf,
  plotHeight,
  testId,
}: {
  readonly yAxis: TimeseriesYAxis;
  readonly ticks: readonly number[];
  readonly yOf: (value: number) => number;
  readonly plotHeight: { readonly className?: string; readonly style?: { height: number } };
  readonly testId: string | undefined;
}): ReactNode {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "relative w-12 shrink-0 text-right text-[11px] text-muted-foreground",
        plotHeight.className,
      )}
      style={plotHeight.style}
    >
      {yAxis.unit !== undefined && (
        <span
          data-testid={testId === undefined ? undefined : `${testId}-y-unit`}
          data-y-unit=""
          className="absolute right-0 bottom-full mb-1 whitespace-nowrap leading-none"
        >
          {yAxis.unit}
        </span>
      )}
      {ticks.map((tick, index) => (
        <span
          key={tick}
          data-y-label=""
          className={cn(
            "absolute right-0 whitespace-nowrap leading-none",
            yTickPosition(index, ticks.length),
          )}
          style={{ top: percentFromTop(yOf(tick)) }}
        >
          {(yAxis.format ?? String)(tick)}
        </span>
      ))}
    </div>
  );
}

// --- Dashboard charts: stacked bars/areas, segment bars, markers ---

export type SegmentBarRow = {
  readonly key: string;
  readonly label: string;
  readonly value: number;
  readonly segments: readonly {
    readonly key: string;
    readonly label: string;
    readonly value: number;
  }[];
};

const BAR_LABEL_TARGET = 8;
const BAR_Y_TICK_COUNT = 3;

function lastBucketIsToday(times: readonly number[], windowEndMs: number): boolean {
  const lastAtMs = times[times.length - 1] ?? 0;
  const prevAtMs = times[times.length - 2];
  const stepMs = prevAtMs !== undefined ? lastAtMs - prevAtMs : DAY_MS;
  return stepMs >= DAY_MS - HOUR_MS && windowEndMs - lastAtMs <= stepMs;
}

function barYAxisOf(totals: readonly number[]): {
  readonly yTickValues: readonly number[];
  readonly max: number;
} {
  const maxTotal = Math.max(...totals);
  const yTickValues = totals.every(Number.isInteger)
    ? niceYTicks(maxTotal, BAR_Y_TICK_COUNT, true)
    : evenYTickValues(niceCeil(maxTotal));
  return { yTickValues, max: yTickValues[yTickValues.length - 1] ?? niceCeil(maxTotal) };
}

/** Vertically stacked bars per bucket (x axis = bucket, not time).
 *  The last bucket carries `todayLabel` when it contains `windowEndMs` and
 *  has day granularity. */
export function StackedBarChart({
  series,
  windowEndMs,
  tones,
  colors,
  ariaLabel,
  todayLabel,
  formatBucketLabel,
  formatValue = String,
  formatAxisValue = formatValue,
  valueLabels = false,
  formatValueLabel = formatAxisValue,
  highlightLast = false,
  hideYAxis = false,
  yAxisLabel,
  hideLegend = false,
  labelEveryBucket = false,
  lastBucketLabel = "today",
  emptyContent,
  testId,
}: {
  readonly series: readonly ChartSeries[];
  readonly windowEndMs: number;
  readonly tones?: ToneMap;
  readonly colors?: ColorMap;
  readonly ariaLabel: string;
  readonly todayLabel: string;
  readonly formatBucketLabel: (atMs: number) => string;
  readonly formatValue?: (value: number) => string;
  /** y-axis tick labels; defaults to `formatValue`. */
  readonly formatAxisValue?: (value: number) => string;
  /** Bucket total above each bar. */
  readonly valueLabels?: boolean;
  /** Text of a `valueLabels` label; defaults to `formatAxisValue`. */
  readonly formatValueLabel?: (value: number) => string;
  /** The last bar keeps its color, the others are lighter. */
  readonly highlightLast?: boolean;
  readonly hideYAxis?: boolean;
  /** Ready-to-display caption above the y axis; hidden with `hideYAxis`. */
  readonly yAxisLabel?: string;
  readonly hideLegend?: boolean;
  /** A label under every bar instead of about eight evenly spaced ones. */
  readonly labelEveryBucket?: boolean;
  /** "date" labels the last bucket like the others instead of `todayLabel`. */
  readonly lastBucketLabel?: "today" | "date";
  readonly emptyContent?: ReactNode;
  readonly testId?: string;
}): ReactNode {
  const times = bucketTimes(series);
  if (times.length === 0) return <div data-testid={testId}>{emptyContent}</div>;

  const totals = times.map((atMs) => series.reduce((sum, s) => sum + valueAt(s, atMs), 0));
  const { yTickValues, max } = barYAxisOf(totals);
  const lastIdx = times.length - 1;
  const lastIsToday = lastBucketLabel === "today" && lastBucketIsToday(times, windowEndMs);
  const labelEvery = labelEveryBucket ? 1 : Math.max(1, Math.ceil(times.length / BAR_LABEL_TARGET));
  // Headroom so the value above the tallest bar stays inside the plot.
  const plotTopPadding = valueLabels ? "pt-4" : "pt-0";

  return (
    <div data-testid={testId} className="flex flex-col gap-3">
      {!hideYAxis && yAxisLabel !== undefined && <YAxisLabel>{yAxisLabel}</YAxisLabel>}
      <div className="flex gap-2">
        {!hideYAxis && (
          <YTicks
            values={yTickValues}
            formatValue={formatAxisValue}
            className={cn("h-40 pb-5", plotTopPadding)}
          />
        )}
        <div
          role="img"
          aria-label={ariaLabel}
          className="flex h-40 grow gap-1 border-b border-border-row"
        >
          {times.map((atMs, i) => {
            const label = i === lastIdx && lastIsToday ? todayLabel : formatBucketLabel(atMs);
            const total = totals[i] ?? 0;
            return (
              <div
                key={atMs}
                title={`${label}: ${formatValue(total)}`}
                className="flex min-w-0 flex-1 flex-col"
              >
                <div className="relative flex-1">
                  <div
                    className="absolute inset-x-0 bottom-0 flex flex-col-reverse gap-px"
                    style={{
                      height: valueLabels
                        ? `calc((100% - 1rem) * ${Math.min(1, total / max)})`
                        : percent(total / max),
                    }}
                  >
                    {valueLabels && total > 0 && (
                      <span className="absolute bottom-full left-1/2 -translate-x-1/2 whitespace-nowrap pb-0.5 text-[11px] tabular-nums text-foreground">
                        {formatValueLabel(total)}
                      </span>
                    )}
                    {series.map((s, si) => {
                      const value = valueAt(s, atMs);
                      if (value <= 0) return null;
                      return (
                        <div
                          key={s.key}
                          data-testid={`chart-bar-segment-${s.key}`}
                          style={{
                            height: percent(value / (totals[i] ?? 1)),
                            backgroundColor: chartColor(s.key, si, tones, colors),
                            // Only the bars fade: dimming the container would drag the value label below WCAG contrast.
                            ...(highlightLast && i !== lastIdx && { opacity: 0.4 }),
                          }}
                        />
                      );
                    })}
                  </div>
                </div>
                <div className="h-5 pt-1 text-center text-[11px] leading-4 whitespace-nowrap text-muted-foreground">
                  {(lastIdx - i) % labelEvery === 0 ? label : ""}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      {!hideLegend && (
        <ChartLegend
          formatValue={formatValue}
          items={series.map((s, i) => ({
            key: s.key,
            label: s.label,
            color: chartColor(s.key, i, tones, colors),
            total: seriesTotal(s),
          }))}
        />
      )}
    </div>
  );
}

/** One horizontally stacked bar per row; bar length is relative to the
 *  largest row so rows stay comparable. */
export function SegmentBarChart({
  rows,
  tones,
  colors,
  ariaLabel,
  formatValue = String,
  layout = "stacked",
  hideLegend = false,
  singleTone,
  testId,
}: {
  readonly rows: readonly SegmentBarRow[];
  readonly tones?: ToneMap;
  readonly colors?: ColorMap;
  readonly ariaLabel: string;
  readonly formatValue?: (value: number) => string;
  /** "rows": label left, bar in the middle, value right-aligned, on one line. */
  readonly layout?: "stacked" | "rows";
  readonly hideLegend?: boolean;
  /** One tone for every segment (dynamic segment keys); wins over `tones` and `colors`. */
  readonly singleTone?: ChartTone;
  readonly testId?: string;
}): ReactNode {
  const segmentColor = (key: string, index: number): string =>
    singleTone !== undefined ? chartToneColor(singleTone) : chartColor(key, index, tones, colors);
  const rowTotal = (row: SegmentBarRow): number =>
    row.segments.length > 0 ? row.segments.reduce((sum, s) => sum + s.value, 0) : row.value;
  const maxTotal = Math.max(1, ...rows.map(rowTotal));

  const segmentTotals = new Map<string, { label: string; total: number }>();
  for (const seg of rows.flatMap((row) => row.segments)) {
    const known = segmentTotals.get(seg.key);
    segmentTotals.set(seg.key, {
      label: known?.label ?? seg.label,
      total: (known?.total ?? 0) + seg.value,
    });
  }
  const legendKeys = [...segmentTotals.keys()];
  const isRowLayout = layout === "rows";

  return (
    <div data-testid={testId} role="img" aria-label={ariaLabel} className="flex flex-col gap-3">
      <ul
        className={
          isRowLayout
            ? "grid grid-cols-[fit-content(40%)_minmax(0,1fr)_auto] gap-x-3 gap-y-3"
            : "flex flex-col gap-3"
        }
      >
        {rows.map((row) => (
          <li
            key={row.key}
            data-testid={`chart-row-${row.key}`}
            data-layout={layout}
            className={
              isRowLayout
                ? "col-span-3 grid grid-cols-subgrid items-center gap-3"
                : "flex flex-col gap-1"
            }
          >
            {isRowLayout ? (
              <span className="truncate text-sm">{row.label}</span>
            ) : (
              <div className="flex items-baseline justify-between gap-2 text-sm">
                <span className="font-medium">{row.label}</span>
                <span className="tabular-nums text-muted-foreground">{formatValue(row.value)}</span>
              </div>
            )}
            <div className="flex h-2 gap-px overflow-hidden rounded-full bg-muted">
              {row.segments.map((seg) => (
                <div
                  key={seg.key}
                  title={`${seg.label}: ${formatValue(seg.value)}`}
                  className="h-full"
                  style={{
                    width: percent(seg.value / maxTotal),
                    backgroundColor: segmentColor(seg.key, legendKeys.indexOf(seg.key)),
                  }}
                />
              ))}
            </div>
            {isRowLayout && (
              <span className="text-right text-sm tabular-nums text-muted-foreground">
                {formatValue(row.value)}
              </span>
            )}
          </li>
        ))}
      </ul>
      {!hideLegend && (
        <ChartLegend
          formatValue={formatValue}
          items={legendKeys.map((key, i) => ({
            key,
            label: segmentTotals.get(key)?.label ?? key,
            color: segmentColor(key, i),
            total: segmentTotals.get(key)?.total ?? 0,
          }))}
        />
      )}
    </div>
  );
}

export type {
  ChartLine,
  ChartMarker,
  ChartSeries,
  ChartTone,
  TimeseriesPoint,
} from "./chart-data.ts";
export { chartToneColor } from "./chart-data.ts";
export { assignPinRows } from "./chart-markers.tsx";
export { StackedAreaChart } from "./stacked-area-chart.tsx";
