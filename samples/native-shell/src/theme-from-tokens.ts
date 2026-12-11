import type { AppTheme, FrameworkColorName } from "@cosmicdrift/kumiko-renderer/native";

type Scheme = "light" | "dark";

// Framework color -> color token of the app's private token file (`color.<scheme>.<token>`).
// destructive is not listed: the file has status colors but no unambiguous "danger button" pair.
const TOKEN_BY_FRAMEWORK_COLOR: Partial<Record<FrameworkColorName, string>> = {
  background: "bg",
  card: "surface",
  secondary: "surfaceMuted",
  foreground: "fg",
  "muted-foreground": "fgMuted",
  primary: "primary",
  "primary-foreground": "primaryFg",
  tint: "tint",
  "tint-foreground": "tintFg",
  "border-strong": "lineStrong",
  "border-row": "lineSoft",
};

function propertyAt(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null && key in value
    ? Object.getOwnPropertyDescriptor(value, key)?.value
    : undefined;
}

function tokenColor(tokens: unknown, scheme: Scheme, token: string): string | undefined {
  const value = propertyAt(propertyAt(propertyAt(tokens, "color"), scheme), token);
  return typeof value === "string" && value !== "" ? value : undefined;
}

/** A token file can ask for the app's own look on the signed-in pages too (`"nativeLook": "brand"`). */
function nativeLookOf(tokens: unknown): AppTheme["nativeLook"] {
  return propertyAt(tokens, "nativeLook") === "brand" ? "brand" : undefined;
}

/** Maps a token file to the app theme; without a `color.dark` block the theme is light only. */
export function appThemeFromTokens(tokens: unknown): AppTheme {
  const colors: Record<string, { light: string; dark?: string }> = {};
  for (const [name, token] of Object.entries(TOKEN_BY_FRAMEWORK_COLOR)) {
    const light = tokenColor(tokens, "light", token);
    if (light === undefined) continue;
    const dark = tokenColor(tokens, "dark", token);
    colors[name] = dark === undefined ? { light } : { light, dark };
  }
  const nativeLook = nativeLookOf(tokens);
  return { defaultColorScheme: "auto", colors, ...(nativeLook !== undefined && { nativeLook }) };
}
