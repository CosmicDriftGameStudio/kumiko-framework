import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { StatusBadgeProps } from "../primitives.tsx";
import { fontFamilyStyle } from "./palette.ts";
import { isSystemLook } from "./system-look.ts";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";
import { type NativeToneName, toneColors } from "./tone-colors.ts";

const badgeStyles = createThemedStyles((colors) => {
  const system = isSystemLook(colors);
  return StyleSheet.create({
    capsule: {
      alignSelf: "flex-start",
      borderRadius: 999,
      paddingVertical: 3,
      paddingHorizontal: 10,
    },
    // iPhone system look: coloured text without a fill.
    bare: { alignSelf: "flex-start" },
    label: {
      fontSize: system ? 13 : 12,
      fontWeight: "600",
      ...fontFamilyStyle(colors.fontFamily),
    },
  });
});

/** The text carries the meaning; the tone only tints it. Any native tone word, so list badge tones fit too. */
export function NativeStatusBadge({
  value,
  tone = "muted",
  testId,
}: Omit<StatusBadgeProps, "tone"> & { readonly tone?: NativeToneName | undefined }): ReactNode {
  const styles = useThemedStyles(badgeStyles);
  const theme = useNativeTheme();
  const look = toneColors(theme, tone);
  if (isSystemLook(theme)) {
    return (
      <View testID={testId} style={styles.bare}>
        <Text style={[styles.label, { color: look.text }]}>{value}</Text>
      </View>
    );
  }
  return (
    <View testID={testId} style={[styles.capsule, { backgroundColor: look.surface }]}>
      <Text style={[styles.label, { color: look.text }]}>{value}</Text>
    </View>
  );
}
