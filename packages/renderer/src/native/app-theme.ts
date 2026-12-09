import type { AppTheme, FrameworkColorName, ThemeColorValue } from "../app/app-theme.ts";
import {
  COLORS,
  DARK_COLORS,
  DEFAULT_RADIUS,
  type NativeColorField,
  type NativeTheme,
} from "./palette.ts";
import { withColorRoles } from "./surface-container.ts";

export type NativeColorScheme = "light" | "dark";

const FRAMEWORK_COLOR_BY_FIELD: Record<NativeColorField, FrameworkColorName> = {
  primary: "primary",
  primaryForeground: "primary-foreground",
  card: "card",
  foreground: "foreground",
  mutedForeground: "muted-foreground",
  background: "background",
  secondary: "secondary",
  destructive: "destructive",
  destructiveForeground: "destructive-foreground",
  borderStrong: "border-strong",
  borderRow: "border-row",
  statusOk: "status-ok",
  statusOkSurface: "status-ok-surface",
  statusWarn: "status-warn",
  statusWarnSurface: "status-warn-surface",
  statusBad: "status-bad",
  statusBadSurface: "status-bad-surface",
  statusCritical: "status-critical",
  statusCriticalSurface: "status-critical-surface",
  statusNeutral: "status-neutral",
  statusNeutralSurface: "status-neutral-surface",
  statusActive: "status-active",
  statusActiveSurface: "status-active-surface",
};

const PX_PER_REM = 16;
const HEX_COLOR = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const FUNCTIONAL_COLOR = /^(?:rgb|rgba|hsl|hsla)\(([^()]*)\)$/i;
const COLOR_COMPONENT = /^[\d.]+(?:%|deg)?$/;
const GENERIC_FAMILIES: ReadonlySet<string> = new Set([
  "serif",
  "sans-serif",
  "monospace",
  "cursive",
  "fantasy",
  "system-ui",
  "ui-sans-serif",
  "ui-serif",
  "ui-monospace",
  "ui-rounded",
  "emoji",
  "math",
  "fangsong",
]);

// React Native throws on color strings it cannot parse (oklch, var(), named CSS colors it lacks).
function isFunctionalColor(value: string): boolean {
  const components =
    FUNCTIONAL_COLOR.exec(value)?.[1]
      ?.split(/[\s,/]+/)
      .filter(Boolean) ?? [];
  return (
    (components.length === 3 || components.length === 4) &&
    components.every((component) => COLOR_COMPONENT.test(component))
  );
}

function isNativeColor(value: string): boolean {
  return HEX_COLOR.test(value) || isFunctionalColor(value);
}

function colorForScheme(
  value: ThemeColorValue | undefined,
  scheme: NativeColorScheme,
): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value === "string") return value;
  return scheme === "dark" ? (value.dark ?? value.light) : value.light;
}

function radiusInPoints(radius: string | undefined): number {
  const match = radius === undefined ? null : /^(\d+(?:\.\d+)?)(px|rem)?$/.exec(radius.trim());
  if (match === null) return DEFAULT_RADIUS;
  const amount = Number(match[1]);
  return match[2] === "rem" ? amount * PX_PER_REM : amount;
}

function firstFontFamily(stack: string | undefined): string | undefined {
  const first = stack
    ?.split(",")[0]
    ?.trim()
    .replace(/^["']|["']$/g, "");
  if (first === undefined || first === "" || first.startsWith("var(")) return undefined;
  return GENERIC_FAMILIES.has(first.toLowerCase()) ? undefined : first;
}

/** Callers must memoize the result: styles are cached per theme object. */
export function nativeThemeFromAppTheme(
  appTheme: AppTheme | undefined,
  scheme: NativeColorScheme,
): NativeTheme {
  const base = scheme === "dark" ? DARK_COLORS : COLORS;
  const colors = appTheme?.colors ?? {};
  const mapped: Record<string, string> = {};
  for (const [field, frameworkName] of Object.entries(FRAMEWORK_COLOR_BY_FIELD)) {
    const value = colorForScheme(colors[frameworkName], scheme);
    if (value !== undefined && isNativeColor(value)) mapped[field] = value;
  }
  const fontFamily = firstFontFamily(appTheme?.fonts?.sans);
  const headingFontFamily = firstFontFamily(appTheme?.fonts?.heading);
  return withColorRoles({
    ...base,
    ...mapped,
    radius: radiusInPoints(appTheme?.radius),
    ...(fontFamily === undefined ? {} : { fontFamily }),
    ...(headingFontFamily === undefined ? {} : { headingFontFamily }),
  });
}
