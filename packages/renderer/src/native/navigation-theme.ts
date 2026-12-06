import { DarkTheme, DefaultTheme, type Theme } from "@react-navigation/native";
import type { NativeTheme } from "./palette.ts";

/** Without it the header keeps the light system look in dark mode. */
export function navigationThemeOf(theme: NativeTheme): Theme {
  const base = theme.dark ? DarkTheme : DefaultTheme;
  return {
    ...base,
    colors: {
      ...base.colors,
      primary: theme.primary,
      background: theme.background,
      card: theme.card,
      text: theme.foreground,
      border: theme.borderStrong,
    },
  };
}
