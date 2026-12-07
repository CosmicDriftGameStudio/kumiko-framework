import type { ReactNode } from "react";
import { ScrollView, StyleSheet, Text } from "react-native";
import { safeStringify } from "../headless/format/safe-json.ts";
import type { JsonViewProps } from "../primitives-value-display-types.ts";
import { radiusScale } from "./palette.ts";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

const jsonViewStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    card: {
      backgroundColor: colors.card,
      borderRadius: radiusScale(colors.radius).lg,
      borderWidth: 1,
      borderColor: colors.borderRow,
      maxHeight: 320,
    },
    content: { padding: 12 },
    text: { fontFamily: "monospace", fontSize: 12, color: colors.foreground },
  }),
);

export function NativeJsonView({ value, indent = 2, testId }: JsonViewProps): ReactNode {
  const styles = useThemedStyles(jsonViewStyles);
  return (
    <ScrollView testID={testId} style={styles.card} nestedScrollEnabled>
      <ScrollView horizontal contentContainerStyle={styles.content}>
        <Text selectable style={styles.text}>
          {safeStringify(value, indent)}
        </Text>
      </ScrollView>
    </ScrollView>
  );
}
