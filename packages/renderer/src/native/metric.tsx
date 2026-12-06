import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { MetricProps } from "../metric-types.ts";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
import { ReportGap } from "./placeholders.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";
import { toneColors } from "./tone-colors.ts";

const metricStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    entry: { gap: 2, minHeight: 44, justifyContent: "center" },
    tile: {
      gap: 4,
      minHeight: 44,
      padding: 14,
      borderRadius: radiusScale(colors.radius).lg + 4,
      backgroundColor: colors.card,
    },
    emphasized: { borderWidth: 2, borderColor: colors.primary },
    label: { fontSize: 13, color: colors.mutedForeground, ...font },
    value: { fontSize: 20, fontWeight: "600", color: colors.foreground, ...font },
    valueEmphasized: { fontSize: 26, fontWeight: "700" },
    sub: { fontSize: 12, color: colors.mutedForeground, ...font },
  });
});

export function NativeMetric({
  label,
  value,
  testId,
  onPress,
  tile = false,
  emphasize = false,
  tone,
  icon,
  sub,
  narrowSub,
}: MetricProps): ReactNode {
  const styles = useThemedStyles(metricStyles);
  const theme = useNativeTheme();
  // A native app is always the phone layout, so the narrow wording always applies.
  const subLine = narrowSub ?? sub;
  const derived = (suffix: string): string | undefined =>
    testId === undefined ? undefined : `${testId}-${suffix}`;
  // Without a tone (or the neutral "default") the value keeps the plain text color.
  const valueColor =
    tone === undefined || tone === "default" ? undefined : { color: toneColors(theme, tone).text };
  const body = (
    <>
      {icon === undefined ? null : <ReportGap name="Metric icon" />}
      <Text style={styles.label} testID={derived("label")}>
        {label}
      </Text>
      <Text
        style={[styles.value, tile && emphasize ? styles.valueEmphasized : undefined, valueColor]}
        testID={derived("value")}
      >
        {value}
      </Text>
      {subLine === undefined ? null : (
        <Text style={styles.sub} testID={derived("sub")}>
          {subLine}
        </Text>
      )}
    </>
  );
  const frame = [
    tile ? styles.tile : styles.entry,
    tile && emphasize ? styles.emphasized : undefined,
  ];
  if (onPress === undefined) {
    return (
      <View testID={testId} style={frame}>
        {body}
      </View>
    );
  }
  return (
    <Pressable
      role="button"
      accessibilityLabel={`${label}: ${value}`}
      testID={testId}
      onPress={onPress}
      style={frame}
    >
      {body}
    </Pressable>
  );
}
