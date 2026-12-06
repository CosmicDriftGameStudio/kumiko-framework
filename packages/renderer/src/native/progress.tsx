import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import type { ProgressProps } from "../primitives.tsx";
import { radiusScale } from "./palette.ts";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";
import { toneColors } from "./tone-colors.ts";

const progressStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    track: {
      height: 8,
      overflow: "hidden",
      borderRadius: radiusScale(colors.radius).sm,
      backgroundColor: colors.borderRow,
    },
    fill: { height: "100%" },
  }),
);

export function NativeProgress({
  value,
  tone = "default",
  ariaLabel,
  testId,
}: ProgressProps): ReactNode {
  const styles = useThemedStyles(progressStyles);
  const look = toneColors(useNativeTheme(), tone);
  // A NaN fraction (total 0) must not reach the width or the announced value.
  const percent = Number.isFinite(value) ? Math.round(Math.max(0, Math.min(1, value)) * 100) : 0;
  return (
    <View
      role="progressbar"
      aria-label={ariaLabel}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      testID={testId}
      style={styles.track}
    >
      <View style={[styles.fill, { width: `${percent}%`, backgroundColor: look.text }]} />
    </View>
  );
}
