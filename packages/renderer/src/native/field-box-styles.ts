import { Platform, StyleSheet } from "react-native";
import { cardEdgeStyle, type NativeTheme, radiusScale } from "./palette.ts";
import { isSystemLook } from "./system-look.ts";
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
export const fieldBoxStyles = createThemedStyles((colors) => {
  const system = isSystemLook(colors);
  return StyleSheet.create({
    box: {
      minHeight: FIELD_MIN_HEIGHT,
      // iPhone system look: the cell carries the fill and the group the rounding, so the field has no frame.
      borderWidth: system ? 0 : 1,
      borderColor: colors.borderStrong,
      borderRadius: radiusScale(colors.radius).md,
      backgroundColor: colors.card,
    },
    // Without a frame an error shows as a tinted cell.
    boxError: system
      ? { backgroundColor: colors.statusBadSurface }
      : { borderColor: colors.destructive },
    boxReadOnly: { backgroundColor: colors.secondary },
    boxDim: { opacity: 0.5 },
  });
});
