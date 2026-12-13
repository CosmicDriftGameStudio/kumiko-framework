import { Platform, StyleSheet } from "react-native";
import { cardEdgeStyle, type NativeTheme, radiusScale } from "./palette.ts";
import { createThemedStyles } from "./theme.tsx";

export const FIELD_MIN_HEIGHT = 44;
// The body size of each system.
export const FIELD_FONT_SIZE = Platform.OS === "ios" ? 17 : 16;

/** The card that holds neighbouring form rows; on iOS it has no hairline, like every grouped list there. */
export function fieldCardShape(colors: NativeTheme): {
  readonly borderRadius: number;
  readonly borderWidth?: number;
  readonly borderColor?: string;
} {
  return {
    borderRadius: radiusScale(colors.radius).xl + 6,
    ...(Platform.OS === "ios"
      ? cardEdgeStyle(colors)
      : { borderWidth: 1, borderColor: colors.borderRow }),
  };
}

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
