import type { ReactNode } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import type { EmptyStateProps } from "../primitives.tsx";
import { PillButtonLookContext } from "./field-context.ts";
import { asText } from "./layout-helpers.tsx";
import { fontFamilyStyle } from "./palette.ts";
import { ReportGap } from "./placeholders.tsx";
import { ControlSymbol } from "./system-symbol.tsx";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

const emptyStateStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    box: { alignItems: "center", gap: 10, paddingHorizontal: 24, paddingVertical: 64 },
    title: {
      fontSize: 20,
      fontWeight: "600",
      textAlign: "center",
      color: colors.foreground,
      ...fontFamilyStyle(colors.headingFontFamily ?? colors.fontFamily),
    },
    titleAndroid: {
      fontSize: 16,
      lineHeight: 24,
      fontWeight: "400",
      color: colors.mutedForeground,
    },
    description: { fontSize: 15, textAlign: "center", color: colors.mutedForeground, ...font },
    wayOut: { marginTop: 10, alignItems: "center", gap: 10 },
    actions: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 8 },
  });
});

/** Like the system's content-unavailable view: centred symbol, title, description, then the way out. */
export function EmptyStateLayout({
  symbol,
  title,
  description,
  children,
  testId,
}: {
  readonly symbol: string;
  readonly title?: string | undefined;
  readonly description?: ReactNode;
  readonly children?: ReactNode;
  readonly testId?: string | undefined;
}): ReactNode {
  const styles = useThemedStyles(emptyStateStyles);
  const android = Platform.OS === "android";
  return (
    <View testID={testId} style={styles.box}>
      <ControlSymbol name={symbol} size={44} />
      {title === undefined ? null : (
        <Text
          role="heading"
          aria-level={2}
          style={[styles.title, android && styles.titleAndroid]}
          testID={testId === undefined ? undefined : `${testId}-title`}
        >
          {title}
        </Text>
      )}
      {description === undefined ? null : asText(description, styles.description)}
      <PillButtonLookContext value={true}>
        {children === undefined || children === null ? null : (
          <View style={styles.wayOut}>{children}</View>
        )}
      </PillButtonLookContext>
    </View>
  );
}

export function NativeEmptyState({
  title,
  description,
  actions,
  testId,
  icon,
}: EmptyStateProps): ReactNode {
  const styles = useThemedStyles(emptyStateStyles);
  return (
    <EmptyStateLayout symbol="inbox" title={title} description={description} testId={testId}>
      {icon === undefined ? null : <ReportGap name="EmptyState icon" />}
      {actions === undefined ? null : <View style={styles.actions}>{actions}</View>}
    </EmptyStateLayout>
  );
}
