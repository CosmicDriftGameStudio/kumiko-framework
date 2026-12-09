import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { withOccurrenceKeys } from "../app/occurrence-keys.ts";
import type { RecordBreadcrumbProps, RecordSummaryProps } from "../primitives-record-guidance.ts";
import { useIsWideLayout } from "./layout-helpers.tsx";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
import { ControlSymbol } from "./system-symbol.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";
import { toneColors, toneNameOf } from "./tone-colors.ts";

const SEPARATOR = " › ";
const SUMMARY_ICON_SIZE = 20;

const guidanceStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    crumbs: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", paddingVertical: 4 },
    crumb: { fontSize: 14, color: colors.mutedForeground, ...font },
    crumbLink: { color: colors.primary },
    crumbCurrent: { fontWeight: "600" },
    summary: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      padding: 14,
      borderRadius: radiusScale(colors.radius).lg + 4,
      backgroundColor: colors.card,
    },
    summaryText: { flex: 1, fontSize: 15, fontWeight: "600", color: colors.foreground, ...font },
  });
});

function Crumb({
  item,
  isLast,
}: {
  readonly item: RecordBreadcrumbProps["items"][number];
  readonly isLast: boolean;
}): ReactNode {
  const styles = useThemedStyles(guidanceStyles);
  const link = item.link;
  if (link === undefined) {
    return <Text style={[styles.crumb, isLast && styles.crumbCurrent]}>{item.label}</Text>;
  }
  return (
    <Pressable role="link" accessibilityLabel={item.label} onPress={link.onPress}>
      <Text style={[styles.crumb, styles.crumbLink]}>{item.label}</Text>
    </Pressable>
  );
}

export function NativeRecordBreadcrumb({
  items,
  ariaLabel,
  testId,
}: RecordBreadcrumbProps): ReactNode {
  const styles = useThemedStyles(guidanceStyles);
  return (
    <View testID={testId} role="navigation" aria-label={ariaLabel} style={styles.crumbs}>
      {withOccurrenceKeys(items, (item) => item.label).map(({ entry: item, key }, index) => (
        <View key={key} style={{ flexDirection: "row" }}>
          {index > 0 && <Text style={styles.crumb}>{SEPARATOR}</Text>}
          <Crumb item={item} isLast={index === items.length - 1} />
        </View>
      ))}
    </View>
  );
}

export function NativeRecordSummary({
  text,
  narrowText,
  tone,
  icon,
  testId,
}: RecordSummaryProps): ReactNode {
  const styles = useThemedStyles(guidanceStyles);
  const theme = useNativeTheme();
  const wide = useIsWideLayout();
  const toneName = tone === undefined ? undefined : toneNameOf(tone);
  const look = toneName === undefined ? undefined : toneColors(theme, toneName);
  return (
    <View
      testID={testId}
      style={[styles.summary, look === undefined ? undefined : { backgroundColor: look.surface }]}
    >
      {icon === undefined ? null : (
        <ControlSymbol name={icon} size={SUMMARY_ICON_SIZE} color={look?.text} />
      )}
      <Text style={[styles.summaryText, look === undefined ? undefined : { color: look.text }]}>
        {wide ? text : (narrowText ?? text)}
      </Text>
    </View>
  );
}
