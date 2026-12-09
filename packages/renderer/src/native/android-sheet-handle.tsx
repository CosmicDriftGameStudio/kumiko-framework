import type { ReactNode } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

const handleStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    row: { alignItems: "center", paddingTop: 12, paddingBottom: 8 },
    bar: {
      width: 32,
      height: 4,
      borderRadius: 2,
      backgroundColor: colors.mutedForeground,
      opacity: 0.4,
    },
  }),
);

/** The grab bar Material 3 draws at the top of a bottom sheet; Android only. */
export function AndroidSheetHandle(): ReactNode {
  const styles = useThemedStyles(handleStyles);
  if (Platform.OS !== "android") return null;
  return (
    <View style={styles.row} testID="sheet-handle">
      <View style={styles.bar} />
    </View>
  );
}
