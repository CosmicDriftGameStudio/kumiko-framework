import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { StatusBadgeProps } from "../primitives.tsx";
import { fontFamilyStyle } from "./palette.ts";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";
import { type NativeToneName, toneColors } from "./tone-colors.ts";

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

/** The text carries the meaning; the tone only tints it. Any native tone word, so list badge tones fit too. */
export function NativeStatusBadge({
  value,
  tone = "muted",
  testId,
}: Omit<StatusBadgeProps, "tone"> & { readonly tone?: NativeToneName | undefined }): ReactNode {
  const styles = useThemedStyles(badgeStyles);
  const look = toneColors(useNativeTheme(), tone);
  return (
    <View testID={testId} style={[styles.capsule, { backgroundColor: look.surface }]}>
      <Text style={[styles.label, { color: look.text }]}>{value}</Text>
    </View>
  );
}
