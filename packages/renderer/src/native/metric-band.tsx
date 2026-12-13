import { Children, type ReactNode } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import type { MetricBandProps } from "../metric-types.ts";
import { RowRule } from "./layout-helpers.tsx";
import { MetricRowContext } from "./metric-row-context.ts";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

const metricBandStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    band: { gap: 12 },
    subtitle: {
      fontSize: 13,
      color: colors.mutedForeground,
      ...fontFamilyStyle(colors.fontFamily),
    },
    grid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    // Two per row on a phone. No grow, so an odd last cell keeps its column; 48% leaves 4% of the row for the gap (RN has no calc()).
    cell: { flexGrow: 0, flexBasis: "48%", minWidth: 0 },
    rows: {
      backgroundColor: colors.card,
      borderRadius: radiusScale(colors.radius).lg + 4,
      overflow: "hidden",
    },
    list: {
      backgroundColor: colors.card,
      borderRadius: radiusScale(colors.radius).lg + 4,
      paddingVertical: 4,
      paddingHorizontal: 16,
    },
  }),
);

export function NativeMetricBand({
  lead,
  subtitle,
  children,
  tiles = false,
  flush = false,
  testId,
}: MetricBandProps): ReactNode {
  const styles = useThemedStyles(metricBandStyles);
  const asRows = Platform.OS === "ios" && tiles && flush;
  const hasCells = Children.toArray(children).length > 0;
  return (
    <View testID={testId} style={styles.band}>
      {lead === undefined ? null : <View>{lead}</View>}
      {subtitle === undefined ? null : typeof subtitle === "string" ? (
        <Text style={styles.subtitle}>{subtitle}</Text>
      ) : (
        <View>{subtitle}</View>
      )}
      {hasCells && asRows ? (
        <MetricRowContext value={true}>
          <View style={styles.rows}>
            {Children.map(children, (cell, index) => (
              <View>
                {index === 0 ? null : <RowRule />}
                {cell}
              </View>
            ))}
          </View>
        </MetricRowContext>
      ) : null}
      {hasCells && !asRows ? (
        <View style={[styles.grid, tiles ? undefined : styles.list]}>
          {Children.map(children, (cell) => (
            <View style={styles.cell}>{cell}</View>
          ))}
        </View>
      ) : null}
    </View>
  );
}
