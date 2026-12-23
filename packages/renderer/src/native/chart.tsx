import { type ReactNode, useState } from "react";
import { PixelRatio, Pressable, StyleSheet, Text, View } from "react-native";
import { cachedDateTimeFormat } from "../headless/format/number-format-cache.ts";
import { useLocale, useTranslation } from "../i18n.tsx";
import type { ChartProps } from "../primitives.tsx";
import {
  areaColumnsOf,
  axisLabelFormatterOf,
  type Bucket,
  bucketsOf,
  type ChartData,
  type ChartSeries,
  chartSummary,
  columnGapOf,
  isChartEmpty,
  readChartData,
  scaleTopOf,
  seriesColorOf,
  withinDays,
  withinMonths,
  yTickValuesOf,
} from "./chart-model.ts";
import { useNativeDashboardFormats } from "./dashboard-format.ts";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
import { useSystemControls } from "./system-controls.ts";
import { ControlSymbol } from "./system-symbol.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";

const DEFAULT_PLOT_HEIGHT = 160;
const BAR_PLOT_HEIGHT = 140;
const LINE_THICKNESS = 1.75;
const MAX_AREA_COLUMNS = 160;
const AREA_OPACITY = 0.12;
const GRIDLINE_WIDTH = StyleSheet.hairlineWidth;
const Y_LABEL_HEIGHT = 14;
const Y_LABEL_CHAR_WIDTH = 6.5;
const PLOT_ROW_GAP = 8;
const X_LABEL_HEIGHT = 14;
const X_MIDDLE_LABEL_WIDTH = 72;
const X_MIDDLE_FRACTIONS = [1 / 3, 2 / 3] as const;
const DASH_LENGTH = 4;
const DASH_PERIOD = 7;
const REFERENCE_LABEL_HEIGHT = 14;
const DOT_SIZE = 6;
// A long series reads as one line; a dot per value would turn it into a string of beads.
const MAX_DOT_POINTS = 12;
// Before the first layout pass there is no measured width; the line is redrawn as soon as it arrives.
const UNMEASURED_WIDTH = 300;

const chartStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    root: { gap: 12 },
    ranges: { flexDirection: "row", gap: 6, flexWrap: "wrap" },
    range: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: radiusScale(colors.radius).lg,
      borderWidth: 1,
      borderColor: colors.outline,
    },
    rangeActive: {
      backgroundColor: colors.secondaryContainer,
      borderColor: colors.secondaryContainer,
    },
    rangeText: { fontSize: 13, color: colors.foreground, ...font },
    rangeTextActive: { color: colors.onSecondaryContainer },
    plotRow: { flexDirection: "row", gap: PLOT_ROW_GAP },
    // Room above for the top scale label, which is centred on the top line.
    linePlotRow: { flexDirection: "row", gap: PLOT_ROW_GAP, paddingTop: Y_LABEL_HEIGHT / 2 },
    // The caption of a line near the top of the scale still fits above it.
    linePlotRowReference: { paddingTop: REFERENCE_LABEL_HEIGHT },
    yLabel: {
      position: "absolute",
      right: 0,
      height: Y_LABEL_HEIGHT,
      lineHeight: Y_LABEL_HEIGHT,
      textAlign: "right",
    },
    xLabels: { height: X_LABEL_HEIGHT },
    xLabel: { position: "absolute", top: 0, lineHeight: X_LABEL_HEIGHT },
    referenceLine: {
      position: "absolute",
      left: 0,
      right: 0,
      height: 1,
      flexDirection: "row",
      gap: DASH_PERIOD - DASH_LENGTH,
      overflow: "hidden",
    },
    referenceDash: { width: DASH_LENGTH, height: 1, backgroundColor: colors.mutedForeground },
    referenceLabel: {
      position: "absolute",
      right: 0,
      height: REFERENCE_LABEL_HEIGHT,
      lineHeight: REFERENCE_LABEL_HEIGHT,
      fontSize: 10,
      color: colors.mutedForeground,
      ...font,
    },
    yAxis: { justifyContent: "space-between", alignItems: "flex-end" },
    axisText: { fontSize: 11, color: colors.mutedForeground, ...font },
    gridline: {
      position: "absolute",
      left: 0,
      right: 0,
      height: GRIDLINE_WIDTH,
      backgroundColor: colors.borderRow,
    },
    plot: {
      flex: 1,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.borderStrong,
    },
    xAxis: { flexDirection: "row", justifyContent: "space-between" },
    columns: { flexDirection: "row", alignItems: "flex-end" },
    column: { flex: 1, justifyContent: "flex-end", overflow: "hidden", borderRadius: 2 },
    legend: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
    legendItem: { flexDirection: "row", alignItems: "center", gap: 6 },
    legendDot: { width: 8, height: 8, borderRadius: 4 },
    legendText: { fontSize: 12, color: colors.foreground, ...font },
    rowLine: { gap: 4 },
    rowHead: { flexDirection: "row", justifyContent: "space-between", gap: 8 },
    rowLabel: { flexShrink: 1, fontSize: 14, color: colors.foreground, ...font },
    rowValue: { fontSize: 14, color: colors.mutedForeground, ...font },
    rowBar: {
      flexDirection: "row",
      height: 10,
      overflow: "hidden",
      borderRadius: radiusScale(colors.radius).sm,
      backgroundColor: colors.borderRow,
    },
    empty: { fontSize: 14, color: colors.mutedForeground, textAlign: "center", ...font },
  });
});

function partTestId(testId: string | undefined, part: string): string | undefined {
  return testId === undefined ? undefined : `${testId}-${part}`;
}

/** One slice of a horizontal or vertical bar, sized by its share of the values. */
function barShareStyle({ value }: { readonly value: number }, color: string) {
  return { flexGrow: Math.max(value, 0), flexBasis: 0, backgroundColor: color };
}

export function NativeChart({ spec, data, label, referenceLine, testId }: ChartProps): ReactNode {
  const styles = useThemedStyles(chartStyles);
  const theme = useNativeTheme();
  const translate = useTranslation();
  const formats = useNativeDashboardFormats();
  const [rangeValue, setRangeValue] = useState(spec.ranges?.default);
  const readData = readChartData(data, label, translate);
  const rangeOption = spec.ranges?.options.find((option) => option.value === rangeValue);
  const rangeDays = rangeOption?.days;
  const rangeMonths = rangeOption?.months;
  const visible = withinRange(readData, rangeDays, rangeMonths);
  const formatValue = (value: number): string => formats.formatStatValue(value, spec.valueFormat);
  const { formatAxisDate, isToday } = useAxisDates(visible);

  if (isChartEmpty(spec, visible) && rangeDays === undefined && rangeMonths === undefined) {
    return <Text style={styles.empty}>{translate("kumiko.list.no-entries")}</Text>;
  }
  const hasNoPoints =
    spec.chart !== "segment-bars" && visible.series.every((s) => s.points.length === 0);
  const summary = chartSummary(spec, visible, label, formatValue, formats.formatMedium);
  const colorOf = (key: string, index: number): string => seriesColorOf(spec, theme, key, index);
  const hideLegend =
    spec.hideLegend === true || visible.series.length < 2 || spec.chart === "segment-bars";
  const renderPlot = (): ReactNode => {
    if (spec.chart === "segment-bars") {
      return <SegmentRows rows={visible.rows} formatValue={formatValue} colorOf={colorOf} />;
    }
    if (spec.chart === "timeseries") {
      return (
        <LinePlot
          testId={testId}
          series={visible.series}
          height={spec.plotHeight ?? DEFAULT_PLOT_HEIGHT}
          yMax={spec.yMax}
          unit={spec.unit === undefined ? undefined : translate(spec.unit)}
          referenceLine={referenceLine}
          formatValue={formatValue}
          formatDate={formatAxisDate}
          isToday={isToday}
          colorOf={colorOf}
        />
      );
    }
    // ponytail: stacked-area draws as stacked columns; no forecast shading, markers, brush or lines
    return (
      <StackedColumns
        buckets={bucketsOf(visible.series)}
        testId={testId}
        formatValue={formatValue}
        formatDate={formatAxisDate}
        colorOf={(key) =>
          colorOf(
            key,
            visible.series.findIndex((s) => s.key === key),
          )
        }
      />
    );
  };

  return (
    <View style={styles.root} testID={testId}>
      {spec.ranges !== undefined && spec.chart !== "segment-bars" && (
        <RangeSelector
          options={spec.ranges.options}
          value={rangeValue}
          label={label}
          testId={testId}
          onChange={setRangeValue}
        />
      )}
      {hasNoPoints ? (
        <Text style={styles.empty}>{translate("kumiko.list.no-entries")}</Text>
      ) : (
        <View
          accessible
          role="img"
          accessibilityLabel={summary}
          testID={partTestId(testId, "plot")}
        >
          {renderPlot()}
        </View>
      )}
      {!hideLegend && <SeriesLegend series={visible.series} colorOf={colorOf} />}
    </View>
  );
}

function useAxisDates(visible: ChartData): {
  readonly formatAxisDate: (atMs: number) => string;
  readonly isToday: (atMs: number) => boolean;
} {
  const formats = useNativeDashboardFormats();
  const resolver = useLocale();
  const formatAxisDate = axisLabelFormatterOf(
    visible.series,
    formats.formatClock,
    formats.formatMedium,
    cachedDateTimeFormat(resolver.locale(), {
      day: "numeric",
      month: "short",
      timeZone: resolver.timeZone(),
    }).format,
  );
  const todayLabel = formats.formatMedium(visible.todayMs ?? Date.now());
  return { formatAxisDate, isToday: (atMs) => formats.formatMedium(atMs) === todayLabel };
}

function withinRange(
  data: ChartData,
  days: number | undefined,
  months: number | undefined,
): ChartData {
  return {
    ...data,
    series:
      months === undefined
        ? withinDays(data.series, days)
        : withinMonths(data.series, months, data.todayMs),
  };
}

function SeriesLegend({
  series,
  colorOf,
}: {
  readonly series: readonly ChartSeries[];
  readonly colorOf: (key: string, index: number) => string;
}): ReactNode {
  const styles = useThemedStyles(chartStyles);
  return (
    <View style={styles.legend}>
      {series.map((s, index) => (
        <View key={s.key} style={styles.legendItem}>
          <View style={[styles.legendDot, { backgroundColor: colorOf(s.key, index) }]} />
          <Text style={styles.legendText}>{s.label}</Text>
        </View>
      ))}
    </View>
  );
}

function RangeSelector({
  options,
  value,
  label,
  testId,
  onChange,
}: {
  readonly options: readonly { readonly value: string; readonly label: string }[];
  readonly value: string | undefined;
  readonly label: string;
  readonly testId: string | undefined;
  readonly onChange: (value: string) => void;
}): ReactNode {
  const styles = useThemedStyles(chartStyles);
  const translate = useTranslation();
  const theme = useNativeTheme();
  const { SegmentedControl } = useSystemControls();
  if (SegmentedControl !== undefined) {
    return (
      <SegmentedControl
        accessibilityLabel={label}
        values={options.map((option) => translate(option.label))}
        selectedIndex={options.findIndex((option) => option.value === value)}
        onChange={(index) => {
          const picked = options[index];
          if (picked !== undefined) onChange(picked.value);
        }}
      />
    );
  }
  return (
    <View style={styles.ranges} role="radiogroup" aria-label={label}>
      {options.map((option) => {
        const active = option.value === value;
        return (
          <Pressable
            key={option.value}
            role="radio"
            aria-checked={active}
            testID={partTestId(testId, `range-${option.value}`)}
            onPress={() => onChange(option.value)}
            style={[styles.range, active && styles.rangeActive]}
          >
            {active && <ControlSymbol name="check" size={14} color={theme.onSecondaryContainer} />}
            <Text style={[styles.rangeText, active && styles.rangeTextActive]}>
              {translate(option.label)}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function LinePlot({
  series,
  height,
  yMax,
  unit,
  referenceLine,
  formatValue,
  formatDate,
  isToday,
  colorOf,
  testId,
}: {
  readonly testId: string | undefined;
  readonly series: readonly ChartSeries[];
  readonly height: number;
  readonly yMax: number | undefined;
  readonly unit: string | undefined;
  readonly referenceLine: ChartProps["referenceLine"];
  readonly formatValue: (value: number) => string;
  readonly formatDate: (atMs: number) => string;
  readonly isToday: (atMs: number) => boolean;
  readonly colorOf: (key: string, index: number) => string;
}): ReactNode {
  const styles = useThemedStyles(chartStyles);
  const [width, setWidth] = useState(UNMEASURED_WIDTH);
  const points = series.flatMap((s) => s.points);
  const times = points.map((p) => p.atMs);
  const startMs = Math.min(...times);
  const endMs = Math.max(...times);
  const dataMax = points.reduce((max, p) => Math.max(max, p.value ?? 0), 0);
  const top = yMax ?? scaleTopOf(Math.max(dataMax, referenceLine?.value ?? 0));
  const xOf = (atMs: number): number =>
    endMs === startMs ? width / 2 : ((atMs - startMs) / (endMs - startMs)) * width;
  const yOf = (value: number): number =>
    height - (Math.min(Math.max(value, 0), top) / top) * height;
  const withUnit = (value: number): string =>
    unit === undefined ? formatValue(value) : `${formatValue(value)} ${unit}`;
  const tickValues = yTickValuesOf(top);
  const yAxisWidth =
    Math.max(...tickValues.map((value) => withUnit(value).length)) * Y_LABEL_CHAR_WIDTH + 2;
  const onlySeries = series.length === 1 ? series[0] : undefined;
  const dashStarts = Array.from(
    { length: Math.ceil(width / DASH_PERIOD) },
    (_, i) => i * DASH_PERIOD,
  );

  return (
    <View style={styles.root}>
      <View
        style={[styles.linePlotRow, referenceLine !== undefined && styles.linePlotRowReference]}
      >
        <View style={{ width: yAxisWidth, height }}>
          {tickValues.map((value) => (
            <Text
              key={value}
              numberOfLines={1}
              style={[styles.axisText, styles.yLabel, { top: yOf(value) - Y_LABEL_HEIGHT / 2 }]}
            >
              {withUnit(value)}
            </Text>
          ))}
        </View>
        <View
          style={[styles.plot, { height }]}
          onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        >
          {tickValues.map((value) => (
            <View
              key={value}
              testID={partTestId(testId, "gridline")}
              style={[styles.gridline, { top: Math.min(yOf(value), height - GRIDLINE_WIDTH) }]}
            />
          ))}
          {onlySeries !== undefined && (
            <AreaFill
              points={onlySeries.points.map((point) => ({
                x: xOf(point.atMs),
                y: point.value === null ? null : yOf(point.value),
              }))}
              width={width}
              height={height}
              color={colorOf(onlySeries.key, 0)}
              testId={partTestId(testId, "area")}
            />
          )}
          {referenceLine !== undefined && (
            <>
              <View
                testID={partTestId(testId, "reference")}
                style={[styles.referenceLine, { top: yOf(referenceLine.value) - 0.5 }]}
              >
                {dashStarts.map((start) => (
                  <View key={start} style={styles.referenceDash} />
                ))}
              </View>
              <Text
                numberOfLines={1}
                style={[
                  styles.referenceLabel,
                  { top: yOf(referenceLine.value) - REFERENCE_LABEL_HEIGHT },
                ]}
              >
                {referenceLine.label}
              </Text>
            </>
          )}
          <LineMarks series={series} xOf={xOf} yOf={yOf} colorOf={colorOf} testId={testId} />
        </View>
      </View>
      <TimeAxis
        startMs={startMs}
        endMs={endMs}
        xOf={xOf}
        marginLeft={yAxisWidth + PLOT_ROW_GAP}
        formatDate={formatDate}
        isToday={isToday}
      />
    </View>
  );
}

function AreaFill({
  points,
  width,
  height,
  color,
  testId,
}: {
  readonly points: Parameters<typeof areaColumnsOf>[0];
  readonly width: number;
  readonly height: number;
  readonly color: string;
  readonly testId: string | undefined;
}): ReactNode {
  return areaColumnsOf(points, width, MAX_AREA_COLUMNS).map((column) => {
    // Whole pixels: translucent columns that overlap or leave a gap draw stripes.
    const left = PixelRatio.roundToNearestPixel(column.left);
    return (
      <View
        key={column.left}
        testID={testId}
        style={{
          position: "absolute",
          left,
          bottom: 0,
          width: PixelRatio.roundToNearestPixel(column.left + column.width) - left,
          height: height - column.y,
          backgroundColor: color,
          opacity: AREA_OPACITY,
        }}
      />
    );
  });
}

function LineMarks({
  series,
  xOf,
  yOf,
  colorOf,
  testId,
}: {
  readonly series: readonly ChartSeries[];
  readonly xOf: (atMs: number) => number;
  readonly yOf: (value: number) => number;
  readonly colorOf: (key: string, index: number) => string;
  readonly testId: string | undefined;
}): ReactNode {
  return series.map((s, seriesIndex) => {
    const color = colorOf(s.key, seriesIndex);
    const showDots = s.points.length <= MAX_DOT_POINTS;
    return s.points.map((point, index) => {
      // A missing value is a gap: no dot, and no segment into or out of it.
      if (point.value === null) return null;
      const x = xOf(point.atMs);
      const y = yOf(point.value);
      const previous = s.points[index - 1];
      return (
        <View key={`${s.key}-${point.atMs}`}>
          {previous !== undefined && previous.value !== null && (
            <LineSegment
              testId={partTestId(testId, "segment")}
              fromX={xOf(previous.atMs)}
              fromY={yOf(previous.value)}
              toX={x}
              toY={y}
              color={color}
            />
          )}
          {showDots && (
            <View
              testID={partTestId(testId, "dot")}
              style={{
                position: "absolute",
                left: x - DOT_SIZE / 2,
                top: y - DOT_SIZE / 2,
                width: DOT_SIZE,
                height: DOT_SIZE,
                borderRadius: DOT_SIZE / 2,
                backgroundColor: color,
              }}
            />
          )}
        </View>
      );
    });
  });
}

function TimeAxis({
  startMs,
  endMs,
  xOf,
  marginLeft,
  formatDate,
  isToday,
}: {
  readonly startMs: number;
  readonly endMs: number;
  readonly xOf: (atMs: number) => number;
  readonly marginLeft: number;
  readonly formatDate: (atMs: number) => string;
  readonly isToday: (atMs: number) => boolean;
}): ReactNode {
  const styles = useThemedStyles(chartStyles);
  const translate = useTranslation();
  const endLabel = isToday(endMs) ? translate("kumiko.timeline.today") : formatDate(endMs);
  const middleStamps =
    endMs === startMs
      ? []
      : X_MIDDLE_FRACTIONS.map((fraction) => startMs + (endMs - startMs) * fraction);
  const middleLabelStyle = { width: X_MIDDLE_LABEL_WIDTH, textAlign: "center" as const };
  return (
    <View style={[styles.xLabels, { marginLeft }]}>
      <Text style={[styles.axisText, styles.xLabel, { left: 0 }]}>{formatDate(startMs)}</Text>
      {middleStamps.map((stamp) => (
        <Text
          key={stamp}
          style={[
            styles.axisText,
            styles.xLabel,
            middleLabelStyle,
            { left: xOf(stamp) - X_MIDDLE_LABEL_WIDTH / 2 },
          ]}
        >
          {formatDate(stamp)}
        </Text>
      ))}
      {endMs !== startMs && (
        <Text style={[styles.axisText, styles.xLabel, { right: 0 }]}>{endLabel}</Text>
      )}
    </View>
  );
}

function LineSegment({
  fromX,
  fromY,
  toX,
  toY,
  color,
  testId,
}: {
  readonly testId: string | undefined;
  readonly fromX: number;
  readonly fromY: number;
  readonly toX: number;
  readonly toY: number;
  readonly color: string;
}): ReactNode {
  // Longer by one stroke so neighbouring segments overlap at the joint instead of leaving a notch.
  const length = Math.hypot(toX - fromX, toY - fromY) + LINE_THICKNESS;
  const angle = Math.atan2(toY - fromY, toX - fromX);
  return (
    <View
      testID={testId}
      style={{
        position: "absolute",
        left: (fromX + toX) / 2 - length / 2,
        top: (fromY + toY) / 2 - LINE_THICKNESS / 2,
        width: length,
        height: LINE_THICKNESS,
        borderRadius: LINE_THICKNESS / 2,
        backgroundColor: color,
        transform: [{ rotate: `${angle}rad` }],
      }}
    />
  );
}

function StackedColumns({
  buckets,
  formatValue,
  formatDate,
  colorOf,
  testId,
}: {
  readonly testId: string | undefined;
  readonly buckets: readonly Bucket[];
  readonly formatValue: (value: number) => string;
  readonly formatDate: (atMs: number) => string;
  readonly colorOf: (key: string) => string;
}): ReactNode {
  const styles = useThemedStyles(chartStyles);
  const top = Math.max(1, ...buckets.map((bucket) => bucket.total));
  const first = buckets[0];
  const last = buckets[buckets.length - 1];
  return (
    <View style={styles.root}>
      <View style={styles.plotRow}>
        <View style={[styles.yAxis, { height: BAR_PLOT_HEIGHT }]}>
          <Text style={styles.axisText}>{formatValue(top)}</Text>
          <Text style={styles.axisText}>{formatValue(0)}</Text>
        </View>
        <View
          style={[
            styles.plot,
            styles.columns,
            { height: BAR_PLOT_HEIGHT, gap: columnGapOf(buckets.length) },
          ]}
        >
          {buckets.map((bucket) => (
            <View
              key={bucket.atMs}
              testID={partTestId(testId, "column")}
              style={[styles.column, { height: `${(bucket.total / top) * 100}%` }]}
            >
              {bucket.parts.map((part) => (
                <View key={part.key} style={barShareStyle(part, colorOf(part.key))} />
              ))}
            </View>
          ))}
        </View>
      </View>
      {first !== undefined && last !== undefined && (
        <View style={styles.xAxis}>
          <Text style={styles.axisText}>{formatDate(first.atMs)}</Text>
          <Text style={styles.axisText}>{formatDate(last.atMs)}</Text>
        </View>
      )}
    </View>
  );
}

function SegmentRows({
  rows,
  formatValue,
  colorOf,
}: {
  readonly rows: ChartData["rows"];
  readonly formatValue: (value: number) => string;
  readonly colorOf: (key: string, index: number) => string;
}): ReactNode {
  const styles = useThemedStyles(chartStyles);
  return (
    <View style={styles.root}>
      {rows.map((row) => (
        <View key={row.key} style={styles.rowLine}>
          <View style={styles.rowHead}>
            <Text style={styles.rowLabel}>{row.label}</Text>
            <Text style={styles.rowValue}>{formatValue(row.value)}</Text>
          </View>
          <View style={styles.rowBar}>
            {row.segments.map((segment, index) => (
              <View key={segment.key} style={barShareStyle(segment, colorOf(segment.key, index))} />
            ))}
          </View>
        </View>
      ))}
    </View>
  );
}
