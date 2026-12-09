import { type ReactNode, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "../i18n.tsx";
import type { ChartProps } from "../primitives.tsx";
import {
  axisLabelFormatterOf,
  type Bucket,
  bucketsOf,
  type ChartData,
  type ChartSeries,
  chartSummary,
  columnGapOf,
  isChartEmpty,
  readChartData,
  seriesColorOf,
  withinDays,
  withinMonths,
} from "./chart-model.ts";
import { useNativeDashboardFormats } from "./dashboard-format.ts";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
import { useSystemControls } from "./system-controls.ts";
import { ControlSymbol } from "./system-symbol.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";

const DEFAULT_PLOT_HEIGHT = 160;
const BAR_PLOT_HEIGHT = 140;
const LINE_THICKNESS = 2;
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
    plotRow: { flexDirection: "row", gap: 8 },
    yAxis: { justifyContent: "space-between", alignItems: "flex-end" },
    axisText: { fontSize: 11, color: colors.mutedForeground, ...font },
    gridline: {
      position: "absolute",
      top: 0,
      left: 0,
      right: 0,
      height: StyleSheet.hairlineWidth,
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

type Styles = ReturnType<typeof chartStyles.create>;

export function NativeChart({ spec, data, label, testId }: ChartProps): ReactNode {
  const styles = useThemedStyles(chartStyles);
  const theme = useNativeTheme();
  const translate = useTranslation();
  const formats = useNativeDashboardFormats();
  const [rangeValue, setRangeValue] = useState(spec.ranges?.default);
  const readData = readChartData(data, label, translate);
  const rangeOption = spec.ranges?.options.find((option) => option.value === rangeValue);
  const rangeDays = rangeOption?.days;
  const rangeMonths = rangeOption?.months;
  const visible: ChartData = {
    ...readData,
    series:
      rangeMonths === undefined
        ? withinDays(readData.series, rangeDays)
        : withinMonths(readData.series, rangeMonths, readData.todayMs),
  };
  const formatValue = (value: number): string => formats.formatStatValue(value, spec.valueFormat);

  if (isChartEmpty(spec, visible) && rangeDays === undefined && rangeMonths === undefined) {
    return <Text style={styles.empty}>{translate("kumiko.list.no-entries")}</Text>;
  }
  const summary = chartSummary(spec, visible, label, formatValue, formats.formatMedium);
  const colorOf = (key: string, index: number): string => seriesColorOf(spec, theme, key, index);
  const formatAxisDate = axisLabelFormatterOf(
    visible.series,
    formats.formatClock,
    formats.formatMedium,
  );
  const hideLegend = spec.hideLegend === true || visible.series.length < 2;

  return (
    <View style={styles.root} testID={testId}>
      {spec.ranges !== undefined && spec.chart !== "segment-bars" && (
        <RangeSelector
          options={spec.ranges.options}
          value={rangeValue}
          label={label}
          testId={testId}
          styles={styles}
          onChange={setRangeValue}
        />
      )}
      <View
        accessible
        role="img"
        accessibilityLabel={summary}
        testID={testId === undefined ? undefined : `${testId}-plot`}
      >
        {spec.chart === "segment-bars" ? (
          <SegmentRows
            rows={visible.rows}
            styles={styles}
            formatValue={formatValue}
            colorOf={colorOf}
          />
        ) : spec.chart === "timeseries" ? (
          <LinePlot
            testId={testId}
            series={visible.series}
            height={spec.plotHeight ?? DEFAULT_PLOT_HEIGHT}
            yMax={spec.yMax}
            styles={styles}
            formatValue={formatValue}
            formatDate={formatAxisDate}
            colorOf={colorOf}
          />
        ) : (
          // ponytail: stacked-area draws as stacked columns; no forecast shading, markers, brush or lines
          <StackedColumns
            buckets={bucketsOf(visible.series)}
            testId={testId}
            styles={styles}
            formatValue={formatValue}
            formatDate={formatAxisDate}
            colorOf={(key) =>
              colorOf(
                key,
                visible.series.findIndex((s) => s.key === key),
              )
            }
          />
        )}
      </View>
      {!hideLegend && spec.chart !== "segment-bars" && (
        <View style={styles.legend}>
          {visible.series.map((s, index) => (
            <View key={s.key} style={styles.legendItem}>
              <View style={[styles.legendDot, { backgroundColor: colorOf(s.key, index) }]} />
              <Text style={styles.legendText}>{s.label}</Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

type PlotCommon = {
  readonly styles: Styles;
  readonly formatValue: (value: number) => string;
};

type RangeOption = { readonly value: string; readonly label: string };

function RangeSelector({
  options,
  value,
  label,
  testId,
  styles,
  onChange,
}: {
  readonly options: readonly RangeOption[];
  readonly value: string | undefined;
  readonly label: string;
  readonly testId: string | undefined;
  readonly styles: Styles;
  readonly onChange: (value: string) => void;
}): ReactNode {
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
            testID={testId === undefined ? undefined : `${testId}-range-${option.value}`}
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

function AxisEnds({
  styles,
  start,
  end,
}: {
  readonly styles: Styles;
  readonly start: string;
  readonly end: string;
}): ReactNode {
  return (
    <View style={styles.xAxis}>
      <Text style={styles.axisText}>{start}</Text>
      <Text style={styles.axisText}>{end}</Text>
    </View>
  );
}

function LinePlot({
  series,
  height,
  yMax,
  styles,
  formatValue,
  formatDate,
  colorOf,
  testId,
}: PlotCommon & {
  readonly testId: string | undefined;
  readonly series: readonly ChartSeries[];
  readonly height: number;
  readonly yMax: number | undefined;
  readonly formatDate: (atMs: number) => string;
  readonly colorOf: (key: string, index: number) => string;
}): ReactNode {
  const [width, setWidth] = useState(UNMEASURED_WIDTH);
  const points = series.flatMap((s) => s.points);
  const times = points.map((p) => p.atMs);
  const startMs = Math.min(...times);
  const endMs = Math.max(...times);
  const top = yMax ?? Math.max(1, ...points.map((p) => p.value ?? 0));
  const xOf = (atMs: number): number =>
    endMs === startMs ? width / 2 : ((atMs - startMs) / (endMs - startMs)) * width;
  const yOf = (value: number): number =>
    height - (Math.min(Math.max(value, 0), top) / top) * height;

  return (
    <View style={styles.root}>
      <View style={styles.plotRow}>
        <View style={[styles.yAxis, { height }]}>
          <Text style={styles.axisText}>{formatValue(top)}</Text>
          <Text style={styles.axisText}>{formatValue(0)}</Text>
        </View>
        <View
          style={[styles.plot, { height }]}
          onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        >
          <View
            testID={testId === undefined ? undefined : `${testId}-gridline`}
            style={styles.gridline}
          />
          {series.map((s, seriesIndex) => {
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
                      testId={testId === undefined ? undefined : `${testId}-segment`}
                      fromX={xOf(previous.atMs)}
                      fromY={yOf(previous.value)}
                      toX={x}
                      toY={y}
                      color={color}
                    />
                  )}
                  {showDots && (
                    <View
                      testID={testId === undefined ? undefined : `${testId}-dot`}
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
          })}
        </View>
      </View>
      <AxisEnds styles={styles} start={formatDate(startMs)} end={formatDate(endMs)} />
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
  const length = Math.hypot(toX - fromX, toY - fromY);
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
        backgroundColor: color,
        transform: [{ rotate: `${angle}rad` }],
      }}
    />
  );
}

function StackedColumns({
  buckets,
  styles,
  formatValue,
  formatDate,
  colorOf,
  testId,
}: PlotCommon & {
  readonly testId: string | undefined;
  readonly buckets: readonly Bucket[];
  readonly formatDate: (atMs: number) => string;
  readonly colorOf: (key: string) => string;
}): ReactNode {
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
              testID={testId === undefined ? undefined : `${testId}-column`}
              style={[styles.column, { height: `${(bucket.total / top) * 100}%` }]}
            >
              {bucket.parts.map((part) => (
                <View
                  key={part.key}
                  style={{
                    flexGrow: Math.max(part.value, 0),
                    flexBasis: 0,
                    backgroundColor: colorOf(part.key),
                  }}
                />
              ))}
            </View>
          ))}
        </View>
      </View>
      {first !== undefined && last !== undefined && (
        <AxisEnds styles={styles} start={formatDate(first.atMs)} end={formatDate(last.atMs)} />
      )}
    </View>
  );
}

function SegmentRows({
  rows,
  styles,
  formatValue,
  colorOf,
}: PlotCommon & {
  readonly rows: ChartData["rows"];
  readonly colorOf: (key: string, index: number) => string;
}): ReactNode {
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
              <View
                key={segment.key}
                style={{
                  flexGrow: Math.max(segment.value, 0),
                  flexBasis: 0,
                  backgroundColor: colorOf(segment.key, index),
                }}
              />
            ))}
          </View>
        </View>
      ))}
    </View>
  );
}
