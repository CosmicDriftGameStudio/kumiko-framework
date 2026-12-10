import { Platform, type StyleProp, type TextStyle } from "react-native";
import type { NativeTheme } from "./palette.ts";

/** Material 3 label of a section: sentence case, no tracking, accent colour. */
export function androidSectionHeading(colors: NativeTheme): TextStyle {
  return {
    fontSize: 14,
    fontWeight: "500",
    letterSpacing: 0,
    textTransform: "none",
    color: colors.primary,
  };
}

// Chosen at render time: the themed style sheets are cached per theme, not per platform.
export function sectionHeadingStyle(base: TextStyle, android: TextStyle): StyleProp<TextStyle> {
  return Platform.OS === "android" ? [base, android] : base;
}

export function sectionHeadingText(title: string): string {
  return Platform.OS === "android" ? title : title.toLocaleUpperCase();
}
