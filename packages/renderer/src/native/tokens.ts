import { COLORS, type NativeTheme } from "./palette.ts";

export type TokenColorScheme = "light" | "dark";

// Theme field -> color token. destructive and destructiveForeground are not listed: the token file
// carries status colors (outage bar, text, soft) but no pair that is unambiguously "danger button".
const COLOR_TOKEN_BY_THEME_FIELD: Partial<Record<keyof NativeTheme, string>> = {
  background: "bg",
  card: "surface",
  secondary: "surfaceMuted",
  foreground: "fg",
  mutedForeground: "fgMuted",
  primary: "primary",
  primaryForeground: "primaryFg",
  borderStrong: "lineStrong",
  borderRow: "lineSoft",
};

function propertyAt(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null && key in value
    ? Object.getOwnPropertyDescriptor(value, key)?.value
    : undefined;
}

/** Maps a design-token file (`color.<scheme>.<token>`) to the native theme; unmapped fields keep the default. */
export function themeFromTokens(tokens: unknown, scheme: TokenColorScheme = "light"): NativeTheme {
  const palette = propertyAt(propertyAt(tokens, "color"), scheme);
  const theme: Record<keyof NativeTheme, string> = { ...COLORS };
  for (const [field, token] of Object.entries(COLOR_TOKEN_BY_THEME_FIELD)) {
    const value = propertyAt(palette, token);
    if (typeof value === "string" && value !== "" && isThemeField(field)) theme[field] = value;
  }
  return theme;
}

function isThemeField(field: string): field is keyof NativeTheme {
  return Object.hasOwn(COLORS, field);
}
