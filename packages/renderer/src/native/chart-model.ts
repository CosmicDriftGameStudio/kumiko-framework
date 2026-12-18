import type { DashboardChartSpec } from "@cosmicdrift/kumiko-framework/ui-types";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { niceCeil } from "../app/chart-scale.ts";
import { pointsWithin, rangeWindow } from "../app/chart-viewport.ts";
import type { NativeTheme } from "./palette.ts";
import type { NativeToneName } from "./tone-colors.ts";
import { toneFill } from "./tone-fill.ts";

const DAY_MS = 86_400_000;
// Same cut-over as the web axis: a window of up to two days is labelled by time of day.
const CLOCK_AXIS_MAX_SPAN_MS = 2 * DAY_MS;
// Narrower columns than a gap would leave no width at all (a 20-year monthly loan is 241 columns).
const COLUMN_GAP_MAX_BUCKETS = 60;
const COLUMN_GAP = 3;
// Up to a year the year adds nothing to an axis label.
const SHORT_DATE_MAX_SPAN_MS = 366 * DAY_MS;
const AREA_COLUMN_TARGET_WIDTH = 3;

export type ChartPoint = { readonly atMs: number; readonly value: number | null };
export type ChartSeries = {
  readonly key: string;
  readonly label: string;
  readonly points: readonly ChartPoint[];
};
export type ChartRow = {
  readonly key: string;
  readonly label: string;
  readonly value: number;
  readonly segments: readonly {
    readonly key: string;
    readonly label: string;
    readonly value: number;
  }[];
};

/** Every field is read defensively: a malformed envelope renders as an empty chart. */
export type ChartData = {
  readonly series: readonly ChartSeries[];
  readonly rows: readonly ChartRow[];
  readonly windowStartMs: number | undefined;
  readonly windowEndMs: number | undefined;
  readonly todayMs: number | undefined;
};

function isChartPoint(value: unknown): value is ChartPoint {
  return (
    isPlainObject(value) &&
    typeof value["atMs"] === "number" &&
    (value["value"] === null || typeof value["value"] === "number")
  );
}

function pointsOf(value: unknown): readonly ChartPoint[] {
  return Array.isArray(value) ? value.filter(isChartPoint) : [];
}

function seriesOf(value: unknown, fallbackLabel: string, translate: Translate): ChartSeries[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry): ChartSeries[] => {
    if (!isPlainObject(entry) || typeof entry["key"] !== "string") return [];
    const label = typeof entry["label"] === "string" ? translate(entry["label"]) : fallbackLabel;
    return [{ key: entry["key"], label, points: pointsOf(entry["points"]) }];
  });
}

function isSegment(value: unknown): value is ChartRow["segments"][number] {
  return (
    isPlainObject(value) &&
    typeof value["key"] === "string" &&
    typeof value["label"] === "string" &&
    typeof value["value"] === "number"
  );
}

function rowsOf(value: unknown, translate: Translate): ChartRow[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry): ChartRow[] => {
    if (
      !isPlainObject(entry) ||
      typeof entry["key"] !== "string" ||
      typeof entry["label"] !== "string" ||
      typeof entry["value"] !== "number"
    ) {
      return [];
    }
    const segments = Array.isArray(entry["segments"]) ? entry["segments"].filter(isSegment) : [];
    return [
      {
        key: entry["key"],
        label: translate(entry["label"]),
        value: entry["value"],
        segments: segments.map((segment) => ({ ...segment, label: translate(segment.label) })),
      },
    ];
  });
}

export type Translate = (key: string) => string;

export function readChartData(data: unknown, panelLabel: string, translate: Translate): ChartData {
  if (!isPlainObject(data)) {
    return {
      series: [],
      rows: [],
      windowStartMs: undefined,
      windowEndMs: undefined,
      todayMs: undefined,
    };
  }
  const listed = seriesOf(data["series"], panelLabel, translate);
  // A plain bar or line chart ships `points` without `series`.
  const single = pointsOf(data["points"]);
  const series =
    listed.length > 0
      ? listed
      : single.length > 0
        ? [{ key: "value", label: panelLabel, points: single }]
        : [];
  // `lines` replace `points` on a timeseries: one plain line each.
  const lines = seriesOf(data["lines"], panelLabel, translate);
  return {
    series: lines.length > 0 ? lines : series,
    rows: rowsOf(data["rows"], translate),
    windowStartMs: typeof data["windowStartMs"] === "number" ? data["windowStartMs"] : undefined,
    windowEndMs: typeof data["windowEndMs"] === "number" ? data["windowEndMs"] : undefined,
    todayMs: typeof data["todayMs"] === "number" ? data["todayMs"] : undefined,
  };
}

export function isChartEmpty(spec: DashboardChartSpec, data: ChartData): boolean {
  if (spec.chart === "segment-bars") return data.rows.length === 0;
  const values = data.series.flatMap((s) => s.points.filter((p) => p.value !== null));
  if (spec.chart === "timeseries" || spec.chart === "stacked-area") return values.length < 2;
  return values.length === 0;
}

type TimeBounds = { readonly firstMs: number; readonly lastMs: number };

// A loop instead of Math.min(...times): spreading 100k+ points overflows the argument limit.
function timeBoundsOf(series: readonly ChartSeries[]): TimeBounds | undefined {
  let firstMs = Number.POSITIVE_INFINITY;
  let lastMs = Number.NEGATIVE_INFINITY;
  for (const s of series) {
    for (const point of s.points) {
      if (point.atMs < firstMs) firstMs = point.atMs;
      if (point.atMs > lastMs) lastMs = point.atMs;
    }
  }
  return firstMs > lastMs ? undefined : { firstMs, lastMs };
}

/** Keeps the points of the last `days` days, counted back from the newest point. */
export function withinDays(
  series: readonly ChartSeries[],
  days: number | undefined,
): ChartSeries[] {
  if (days === undefined) return [...series];
  const bounds = timeBoundsOf(series);
  if (bounds === undefined) return [...series];
  const earliestExcludedMs = bounds.lastMs - days * DAY_MS;
  return series.map((s) => ({ ...s, points: s.points.filter((p) => p.atMs > earliestExcludedMs) }));
}

/** Same window as the web stacked-area range: `months` anchored at today (or the last point), pulled back to the data. */
export function withinMonths(
  series: readonly ChartSeries[],
  months: number,
  todayMs: number | undefined,
): ChartSeries[] {
  const bounds = timeBoundsOf(series);
  if (bounds === undefined) return [...series];
  const { firstMs, lastMs } = bounds;
  const window = rangeWindow(months, todayMs ?? lastMs, firstMs, lastMs);
  return series.map((s) => ({ ...s, points: pointsWithin(s.points, window) }));
}

export type Bucket = {
  readonly atMs: number;
  readonly total: number;
  readonly parts: readonly { readonly key: string; readonly value: number }[];
};

/** One stacked column per distinct time, null values count as zero. */
export function bucketsOf(series: readonly ChartSeries[]): Bucket[] {
  const times = [...new Set(series.flatMap((s) => s.points.map((p) => p.atMs)))].sort(
    (a, b) => a - b,
  );
  return times.map((atMs) => {
    const parts = series.map((s) => ({
      key: s.key,
      value: s.points.find((p) => p.atMs === atMs)?.value ?? 0,
    }));
    return { atMs, total: parts.reduce((sum, part) => sum + Math.max(part.value, 0), 0), parts };
  });
}

export function axisLabelFormatterOf(
  series: readonly ChartSeries[],
  formatClock: (atMs: number) => string,
  formatDate: (atMs: number) => string,
  formatShortDate?: (atMs: number) => string,
): (atMs: number) => string {
  const bounds = timeBoundsOf(series);
  if (bounds === undefined) return formatDate;
  const spanMs = bounds.lastMs - bounds.firstMs;
  if (spanMs <= CLOCK_AXIS_MAX_SPAN_MS) return formatClock;
  return formatShortDate !== undefined && spanMs <= SHORT_DATE_MAX_SPAN_MS
    ? formatShortDate
    : formatDate;
}

/** Top of the y scale for values up to `max`: two round steps above 0. */
export function scaleTopOf(max: number): number {
  return 2 * niceCeil(max / 2);
}

/** Bottom, middle and top value of the y scale. */
export function yTickValuesOf(top: number): readonly [number, number, number] {
  return [0, top / 2, top];
}

export type AreaColumn = { readonly left: number; readonly width: number; readonly y: number };

type PlotPoint = { readonly x: number; readonly y: number | null };

/** Columns under a line: the y of the line at each column centre, none where the line has a gap. */
export function areaColumnsOf(
  points: readonly PlotPoint[],
  width: number,
  maxColumns: number,
): AreaColumn[] {
  const count = Math.max(1, Math.min(maxColumns, Math.ceil(width / AREA_COLUMN_TARGET_WIDTH)));
  const columnWidth = width / count;
  const columns: AreaColumn[] = [];
  for (let index = 0; index < count; index++) {
    const centerX = (index + 0.5) * columnWidth;
    const y = lineYAt(points, centerX);
    if (y !== undefined) columns.push({ left: index * columnWidth, width: columnWidth, y });
  }
  return columns;
}

function lineYAt(points: readonly PlotPoint[], x: number): number | undefined {
  for (let index = 1; index < points.length; index++) {
    const from = points[index - 1];
    const to = points[index];
    if (from === undefined || to === undefined) continue;
    if (from.y === null || to.y === null || x < from.x || x > to.x) continue;
    if (to.x === from.x) return to.y;
    return from.y + ((to.y - from.y) * (x - from.x)) / (to.x - from.x);
  }
  return undefined;
}

export function columnGapOf(bucketCount: number): number {
  return bucketCount <= COLUMN_GAP_MAX_BUCKETS ? COLUMN_GAP : 0;
}

type DashboardChartTone = NonNullable<DashboardChartSpec["singleTone"]>;

const CHART_TONE_TO_NATIVE: Readonly<Record<DashboardChartTone, NativeToneName>> = {
  positive: "ok",
  negative: "bad",
  active: "info",
  neutral: "muted",
};

const FALLBACK_TONES: readonly NativeToneName[] = ["primary", "info", "ok", "warn", "bad"];

// A CSS variable or named color of the web contract has no native meaning; only hex values pass.
function isHexColor(value: string): boolean {
  return /^#[0-9a-fA-F]{3,8}$/.test(value);
}

export function seriesColorOf(
  spec: DashboardChartSpec,
  theme: NativeTheme,
  key: string,
  index: number,
): string {
  const custom = spec.seriesColors?.[key];
  if (custom !== undefined && isHexColor(custom)) return custom;
  const tone = spec.singleTone ?? spec.seriesTones?.[key];
  if (tone !== undefined) return toneFill(theme, CHART_TONE_TO_NATIVE[tone]);
  return toneFill(theme, FALLBACK_TONES[index % FALLBACK_TONES.length] ?? "primary");
}

const SUMMARY_LIMIT = 12;

/** The screen-reader text of the plot: the newest values per series or row. */
export function chartSummary(
  spec: DashboardChartSpec,
  data: ChartData,
  label: string,
  formatValue: (value: number) => string,
  formatDate: (atMs: number) => string,
): string {
  if (spec.chart === "segment-bars") {
    const rows = data.rows.map((row) => `${row.label} ${formatValue(row.value)}`);
    return `${label}: ${rows.join(", ")}`;
  }
  const parts = data.series.map((s) => {
    const values = s.points
      .filter((p) => p.value !== null)
      .slice(-SUMMARY_LIMIT)
      .map((p) => `${formatDate(p.atMs)} ${formatValue(p.value ?? 0)}`);
    return `${s.label}: ${values.join(", ")}`;
  });
  return `${label}. ${parts.join(". ")}`;
}
