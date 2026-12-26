import type { AppTheme, FrameworkColorName, ThemeColorValue } from "../app/app-theme.ts";
import {
  COLORS,
  DARK_COLORS,
  DEFAULT_RADIUS,
  IOS_SYSTEM_DARK,
  IOS_SYSTEM_LIGHT,
  IOS_TONE_SURFACE_SHARE,
  type NativeColorField,
  type NativeTheme,
} from "./palette.ts";
import { channelsOf, mixHex, withColorRoles } from "./surface-container.ts";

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
// A base colour whose channels differ less than this reads as grey: it is a text colour, not a brand.
const MIN_BRAND_CHANNEL_SPREAD = 32;
const WHITE = "#ffffff";
const DARK_INK = "#1a1c1e";

type PlatformAccent = { readonly primary: string; readonly primaryForeground: string };

// `accent` is the web's hover surface, so it never colours a native main action.
const PLATFORM_ACCENTS: Readonly<
  Record<"ios" | "android", Readonly<Record<NativeColorScheme, PlatformAccent>>>
> = {
  ios: {
    light: { primary: "#007AFF", primaryForeground: WHITE },
    dark: { primary: "#0A84FF", primaryForeground: WHITE },
  },
  android: {
    light: { primary: "#0B57D0", primaryForeground: WHITE },
    dark: { primary: "#A8C7FA", primaryForeground: "#062E6F" },
  },
};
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

export function relativeLuminance(color: string): number | undefined {
  const channels = channelsOf(color);
  if (channels === undefined) return undefined;
  const [red = 0, green = 0, blue = 0] = channels.map((channel) => {
    const share = channel / 255;
    return share <= 0.03928 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

export function contrastRatio(first: number, second: number): number {
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

function readableInkOn(color: string): string {
  const luminance = relativeLuminance(color);
  const darkInk = relativeLuminance(DARK_INK);
  if (luminance === undefined || darkInk === undefined) return WHITE;
  return contrastRatio(luminance, 1) >= contrastRatio(luminance, darkInk) ? WHITE : DARK_INK;
}

function isBrandColor(color: string): boolean {
  const channels = channelsOf(color);
  return (
    channels === undefined ||
    Math.max(...channels) - Math.min(...channels) >= MIN_BRAND_CHANNEL_SPREAD
  );
}

function appPrimaryIsBrand(primary: ThemeColorValue | undefined): boolean {
  const values =
    primary === undefined
      ? [COLORS.primary, DARK_COLORS.primary]
      : typeof primary === "string"
        ? [primary]
        : [primary.light, primary.dark ?? primary.light];
  return values.some(isBrandColor);
}

function nativeColorOf(
  value: ThemeColorValue | undefined,
  scheme: NativeColorScheme,
): string | undefined {
  const color = colorForScheme(value, scheme);
  return color !== undefined && isNativeColor(color) ? color : undefined;
}

/**
 * The main-action colours: the app's tint, else its own primary (kept as mapped), else the platform's system
 * colour. iOS also gives a grey primary way to the system colour.
 */
function accentOverride(
  colors: AppTheme["colors"],
  scheme: NativeColorScheme,
  platform: string | undefined,
): PlatformAccent | undefined {
  const tint = nativeColorOf(colors?.tint, scheme);
  if (tint !== undefined) {
    return {
      primary: tint,
      primaryForeground: nativeColorOf(colors?.["tint-foreground"], scheme) ?? readableInkOn(tint),
    };
  }
  if (platform === "android") {
    return nativeColorOf(colors?.primary, scheme) === undefined
      ? PLATFORM_ACCENTS.android[scheme]
      : undefined;
  }
  if (appPrimaryIsBrand(colors?.primary)) return undefined;
  return platform === "ios" ? PLATFORM_ACCENTS.ios[scheme] : undefined;
}

/** iOS "system" look: the system palette and font; the app contributes its tint (or brand primary) and radius. */
function iosSystemTheme(appTheme: AppTheme | undefined, scheme: NativeColorScheme): NativeTheme {
  const base = scheme === "dark" ? IOS_SYSTEM_DARK : IOS_SYSTEM_LIGHT;
  const colors = appTheme?.colors;
  const brandPrimary = nativeColorOf(colors?.primary, scheme);
  const accent =
    accentOverride(colors, scheme, "ios") ??
    (brandPrimary === undefined
      ? undefined
      : {
          primary: brandPrimary,
          primaryForeground:
            nativeColorOf(colors?.["primary-foreground"], scheme) ?? readableInkOn(brandPrimary),
        });
  const tinted =
    accent === undefined
      ? {}
      : {
          ...accent,
          brand: accent.primary,
          brandForeground: accent.primaryForeground,
          statusActive: accent.primary,
          statusActiveSurface:
            mixHex(base.card, accent.primary, IOS_TONE_SURFACE_SHARE) ?? base.statusActiveSurface,
        };
  return withColorRoles({ ...base, ...tinted, radius: radiusInPoints(appTheme?.radius) });
}

/** Callers must memoize the result: styles are cached per theme object. */
export function nativeThemeFromAppTheme(
  appTheme: AppTheme | undefined,
  scheme: NativeColorScheme,
  platform?: string,
): NativeTheme {
  if (platform === "ios" && appTheme?.nativeLook !== "brand") {
    return iosSystemTheme(appTheme, scheme);
  }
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
    ...accentOverride(appTheme?.colors, scheme, platform),
    brand: mapped["primary"] ?? base.primary,
    brandForeground: mapped["primaryForeground"] ?? base.primaryForeground,
    ...(appTheme?.nativeLook === "brand" && { brandLook: true }),
    radius: radiusInPoints(appTheme?.radius),
    ...(fontFamily === undefined ? {} : { fontFamily }),
    ...(headingFontFamily === undefined ? {} : { headingFontFamily }),
  });
}
