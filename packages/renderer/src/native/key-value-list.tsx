import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { KeyValueListProps } from "../primitives-value-display-types.ts";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
import { ReportGap } from "./placeholders.tsx";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

const keyValueStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    group: {
      backgroundColor: colors.card,
      borderRadius: radiusScale(colors.radius).lg + 4,
      overflow: "hidden",
    },
    row: {
      flexDirection: "row",
      alignItems: "flex-start",
      justifyContent: "space-between",
      gap: 16,
      minHeight: 44,
      paddingVertical: 11,
      paddingHorizontal: 16,
    },
    separated: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.borderRow },
    label: { flexShrink: 0, maxWidth: "45%", fontSize: 15, color: colors.mutedForeground, ...font },
    labelStart: { width: "35%" },
    value: {
      flex: 1,
      flexShrink: 1,
      fontSize: 15,
      color: colors.foreground,
      textAlign: "right",
      ...font,
    },
    valueStart: { textAlign: "left" },
    emphasized: { fontWeight: "600", color: colors.foreground },
  });
});

export function NativeKeyValueList({ rows, valueAlign }: KeyValueListProps): ReactNode {
  const styles = useThemedStyles(keyValueStyles);
  const start = valueAlign === "start";
  return (
    <View style={styles.group}>
      {rows.some((row) => row.copyable !== undefined) ? (
        <ReportGap name="KeyValueList copyable" />
      ) : null}
      {rows.map((row, index) => (
        <View
          key={row.key}
          testID={`key-value-${row.key}`}
          accessible
          accessibilityLabel={`${row.label}: ${row.value}`}
          style={[styles.row, index === 0 ? undefined : styles.separated]}
        >
          <Text
            style={[
              styles.label,
              start ? styles.labelStart : undefined,
              row.emphasize === true ? styles.emphasized : undefined,
            ]}
          >
            {row.label}
          </Text>
          <Text
            style={[
              styles.value,
              start ? styles.valueStart : undefined,
              row.emphasize === true ? styles.emphasized : undefined,
            ]}
          >
            {row.value}
          </Text>
        </View>
      ))}
    </View>
  );
}
