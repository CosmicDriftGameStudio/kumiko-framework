import { Platform, type StyleProp, type TextStyle } from "react-native";
import { fontFamilyStyle, type NativeTheme } from "./palette.ts";

/** Material 3 label of a section: sentence case, no tracking, accent colour. */
export function androidSectionHeading(colors: NativeTheme): TextStyle {
  return {
    fontSize: 14,
    fontWeight: "500",
    letterSpacing: 0,
    textTransform: "none",
    color: colors.brandLook === true ? colors.foreground : colors.primary,
  };
}

/** The heading over a page's cards in the brand look; nothing in the system look. */
export function brandSectionHeading(colors: NativeTheme, inset: TextStyle): TextStyle {
  if (colors.brandLook !== true) return {};
  return {
    fontSize: 20,
    fontWeight: "700",
    letterSpacing: -0.4,
    lineHeight: 26,
    textTransform: "none",
    color: colors.foreground,
    ...fontFamilyStyle(colors.headingFontFamily ?? colors.fontFamily),
    ...inset,
  };
}

// Chosen at render time: the themed style sheets are cached per theme, not per platform.
export function sectionHeadingStyle(base: TextStyle, android: TextStyle): StyleProp<TextStyle> {
  return Platform.OS === "android" ? [base, android] : base;
}

export function sectionHeadingText(title: string, colors: NativeTheme): string {
  return Platform.OS === "android" || colors.brandLook === true ? title : title.toLocaleUpperCase();
}
