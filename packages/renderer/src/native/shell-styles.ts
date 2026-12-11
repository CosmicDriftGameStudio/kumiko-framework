import { StyleSheet } from "react-native";
import { fontFamilyStyle } from "./palette.ts";
import { createThemedStyles } from "./theme.tsx";

export const shellStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    fill: { flex: 1, backgroundColor: colors.background },
    center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24, gap: 12 },
    message: { fontSize: 15, color: colors.foreground, textAlign: "center", ...font },
    retry: {
      paddingHorizontal: 16,
      paddingVertical: 10,
      borderRadius: colors.radius,
      backgroundColor: colors.primary,
    },
    retryLabel: { color: colors.primaryForeground, fontSize: 14, fontWeight: "500", ...font },
    group: {
      fontSize: 12,
      fontWeight: "600",
      color: colors.mutedForeground,
      ...font,
      paddingHorizontal: 16,
      paddingTop: 20,
      paddingBottom: 6,
    },
    navRow: {
      paddingVertical: 14,
      paddingHorizontal: 16,
      backgroundColor: colors.card,
      borderBottomWidth: 1,
      borderColor: colors.borderRow,
    },
    navRowSelected: { backgroundColor: colors.secondary },
    navLabel: { fontSize: 16, color: colors.foreground, ...font },
    navLabelSelected: { fontWeight: "600" },
    signOutRow: { marginTop: 24 },
    footer: {
      padding: 8,
      borderTopWidth: 1,
      borderColor: colors.borderStrong,
      backgroundColor: colors.card,
    },
    footerText: { fontSize: 11, color: colors.mutedForeground, ...font },
  });
});
