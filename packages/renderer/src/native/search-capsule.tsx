import { createContext, type ReactNode, useContext } from "react";
import { StyleSheet, Text } from "react-native";
import { FIELD_MIN_HEIGHT } from "./field-box-styles.ts";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

/** Set around the search field of a list: its box becomes a capsule with a magnifier. */
export const SearchCapsuleContext = createContext(false);

const capsuleStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    capsule: {
      borderRadius: FIELD_MIN_HEIGHT / 2,
      borderWidth: 0,
      backgroundColor: colors.secondary,
      paddingHorizontal: 14,
    },
    glyph: { fontSize: 16, color: colors.mutedForeground },
  }),
);

export function useSearchCapsuleStyle(): object | undefined {
  const inCapsule = useContext(SearchCapsuleContext);
  const styles = useThemedStyles(capsuleStyles);
  return inCapsule ? styles.capsule : undefined;
}

export function SearchGlyph(): ReactNode {
  const styles = useThemedStyles(capsuleStyles);
  return <Text style={styles.glyph}>🔍</Text>;
}
