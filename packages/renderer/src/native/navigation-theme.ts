import { DarkTheme, DefaultTheme, type Theme } from "@react-navigation/native";
import type { NativeTheme } from "./palette.ts";
import { headingFontOf } from "./screen-header.ts";

/** Without it the header keeps the light system look in dark mode. */
export function navigationThemeOf(theme: NativeTheme, transparent = false): Theme {
  const base = theme.dark ? DarkTheme : DefaultTheme;
  const bodyFont = theme.fontFamily;
  const headingFont = headingFontOf(theme);
  return {
    ...base,
    // The bar's titles and the tab labels read these; without a custom font the system fonts stay.
    ...(bodyFont !== undefined &&
      headingFont !== undefined && {
        fonts: {
          regular: { ...base.fonts.regular, fontFamily: bodyFont },
          medium: { ...base.fonts.medium, fontFamily: bodyFont },
          bold: { ...base.fonts.bold, fontFamily: headingFont },
          heavy: { ...base.fonts.heavy, fontFamily: headingFont },
        },
      }),
    colors: {
      ...base.colors,
      primary: theme.primary,
      background: transparent ? "transparent" : theme.background,
      card: theme.card,
      text: theme.foreground,
      border: theme.borderStrong,
    },
  };
}
