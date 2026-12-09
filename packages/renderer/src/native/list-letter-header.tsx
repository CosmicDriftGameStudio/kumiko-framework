import type { ReactNode } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import { useInsetList } from "./detail-section-context.ts";
import { fontFamilyStyle } from "./palette.ts";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

const headerStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    header: { paddingTop: 16, paddingBottom: 6, backgroundColor: colors.background },
    // Contacts: small, bold, grey.
    letterIos: { fontSize: 13, fontWeight: "700", color: colors.mutedForeground, ...font },
    // Material 3 label of a list section.
    letterAndroid: { fontSize: 14, fontWeight: "500", color: colors.primary, ...font },
  });
});

export function ListLetterHeader({ letter }: { readonly letter: string }): ReactNode {
  const styles = useThemedStyles(headerStyles);
  const inset = useInsetList();
  return (
    <View
      testID={`list-letter-${letter}`}
      style={[styles.header, { paddingHorizontal: inset ? 32 : 16 }]}
    >
      <Text
        role="heading"
        style={Platform.OS === "android" ? styles.letterAndroid : styles.letterIos}
      >
        {letter}
      </Text>
    </View>
  );
}
