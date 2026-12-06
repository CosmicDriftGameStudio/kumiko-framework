import { StyleSheet } from "react-native";
import { radiusScale } from "./palette.ts";
import { createThemedStyles } from "./theme.tsx";

export const FIELD_MIN_HEIGHT = 44;
export const FIELD_FONT_SIZE = 16;

/** The bordered box every form field shares: height, border, radius, error and dimmed state. */
export const fieldBoxStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    box: {
      minHeight: FIELD_MIN_HEIGHT,
      borderWidth: 1,
      borderColor: colors.borderStrong,
      borderRadius: radiusScale(colors.radius).md,
      backgroundColor: colors.card,
    },
    boxError: { borderColor: colors.destructive },
    boxReadOnly: { backgroundColor: colors.secondary },
    boxDim: { opacity: 0.5 },
  }),
);
