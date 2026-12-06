import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { StatusBadgeProps } from "../primitives.tsx";
import { fontFamilyStyle } from "./palette.ts";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";
import { toneColors } from "./tone-colors.ts";

const badgeStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    capsule: {
      alignSelf: "flex-start",
      borderRadius: 999,
      paddingVertical: 3,
      paddingHorizontal: 10,
    },
    label: { fontSize: 12, fontWeight: "600", ...fontFamilyStyle(colors.fontFamily) },
  }),
);

/** The text carries the meaning; the tone only tints it. */
export function NativeStatusBadge({ value, tone = "muted", testId }: StatusBadgeProps): ReactNode {
  const styles = useThemedStyles(badgeStyles);
  const look = toneColors(useNativeTheme(), tone);
  return (
    <View testID={testId} style={[styles.capsule, { backgroundColor: look.surface }]}>
      <Text style={[styles.label, { color: look.text }]}>{value}</Text>
    </View>
  );
}
