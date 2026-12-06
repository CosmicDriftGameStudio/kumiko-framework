import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { EmptyStateProps } from "../primitives.tsx";
import { asText } from "./layout-helpers.tsx";
import { fontFamilyStyle } from "./palette.ts";
import { ReportGap } from "./placeholders.tsx";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

const emptyStateStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    box: { alignItems: "center", gap: 10, paddingHorizontal: 24, paddingVertical: 48 },
    title: {
      fontSize: 20,
      fontWeight: "600",
      textAlign: "center",
      color: colors.foreground,
      ...fontFamilyStyle(colors.headingFontFamily ?? colors.fontFamily),
    },
    description: { fontSize: 15, textAlign: "center", color: colors.mutedForeground, ...font },
    actions: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 8 },
  });
});

export function NativeEmptyState({
  title,
  description,
  actions,
  testId,
}: EmptyStateProps): ReactNode {
  const styles = useThemedStyles(emptyStateStyles);
  return (
    <View testID={testId} style={styles.box}>
      <ReportGap name="EmptyState icon" />
      <Text
        role="heading"
        aria-level={2}
        style={styles.title}
        testID={testId === undefined ? undefined : `${testId}-title`}
      >
        {title}
      </Text>
      {description === undefined ? null : asText(description, styles.description)}
      {actions === undefined ? null : <View style={styles.actions}>{actions}</View>}
    </View>
  );
}
