import { describe, expect, test } from "bun:test";
import type { AppTheme } from "../../app/app-theme.ts";

await import("../test-setup/react-native-web-alias.ts");
const { Platform } = await import("react-native");
const { contrastRatio, nativeThemeFromAppTheme, relativeLuminance } = await import(
  "../app-theme.ts"
);
const { DARK_COLORS, cardEdgeStyle, mainButtonColors } = await import("../palette.ts");
const { brandSectionHeading } = await import("../section-heading.ts");
const { barAccentOf } = await import("../header-bridge.ts");
const { toneColors } = await import("../tone-colors.ts");
const { toneFill } = await import("../tone-fill.ts");

const solonLike: AppTheme = {
  colors: {
    background: "#F6F4EF",
    card: "#FBFAF6",
    foreground: "#1B2A3A",
    "muted-foreground": "#6B6A63",
    primary: "#24566A",
    "primary-foreground": "#FFFFFF",
    "status-ok": "#2F6B3E",
    "status-warn": "#B07A1E",
    "status-bad": "#9B2C23",
  },
  fonts: { sans: '"IBM Plex Sans", sans-serif', heading: '"Fraunces", serif' },
  radius: "0.75rem",
};

const HEX = /^#[0-9a-f]{6}$/i;

function colorValues(theme: Record<string, unknown>): string[] {
  return Object.entries(theme).flatMap(([key, value]) =>
    typeof value === "string" && key !== "fontFamily" && key !== "headingFontFamily" ? [value] : [],
  );
}

describe("iOS system look", () => {
  test("light: system grouped background, white cells, system font, tint from the app", () => {
    const theme = nativeThemeFromAppTheme(solonLike, "light", "ios");
    expect(theme.background).toBe("#f2f2f7");
    expect(theme.card).toBe("#ffffff");
    expect(theme.foreground).toBe("#000000");
    expect(theme.secondary).toBe("#e5e5ea");
    expect(theme.borderRow).toBe("#c6c6c8");
    expect(theme.statusOk).toBe("#217a38");
    expect(theme.statusWarn).toBe("#c93400");
    expect(theme.statusBad).toBe("#d70015");
    expect(theme.fontFamily).toBeUndefined();
    expect(theme.headingFontFamily).toBeUndefined();
    expect(theme.primary).toBe("#24566A");
    expect(theme.brand).toBe("#24566A");
    expect(theme.statusActive).toBe("#24566A");
    expect(theme.radius).toBe(12);
  });

  test("dark: real black with #1C1C1E cells", () => {
    const theme = nativeThemeFromAppTheme(
      {
        ...solonLike,
        colors: { ...solonLike.colors, tint: { light: "#24566A", dark: "#9DBBE0" } },
      },
      "dark",
      "ios",
    );
    expect(theme.background).toBe("#000000");
    expect(theme.card).toBe("#1c1c1e");
    expect(theme.statusOk).toBe("#30d158");
    expect(theme.primary).toBe("#9DBBE0");
    expect(theme.dark).toBe(true);
    expect(theme.fontFamily).toBeUndefined();
  });

  test("tone fills and colours come from the system tones", () => {
    const theme = nativeThemeFromAppTheme(solonLike, "light", "ios");
    expect(toneColors(theme, "bad").text).toBe("#d70015");
    expect(toneColors(theme, "ok")).toEqual({ text: "#217a38", surface: "#e7f8eb" });
  });

  test("status text on the white cell reads at 4.5:1 in the light scheme", () => {
    const theme = nativeThemeFromAppTheme(solonLike, "light", "ios");
    for (const tone of ["ok", "warn", "bad", "critical"] as const) {
      const ink = relativeLuminance(toneColors(theme, tone).text);
      if (ink === undefined) throw new Error("not a hex color");
      expect(contrastRatio(ink, 1)).toBeGreaterThanOrEqual(4.5);
    }
  });

  test("a tint the app cannot give in hex falls back to the system blue", () => {
    const oklch: AppTheme = {
      ...solonLike,
      colors: { ...solonLike.colors, primary: "oklch(0.5 0.1 200)" },
    };
    expect(nativeThemeFromAppTheme(oklch, "light", "ios").primary).toBe("#007aff");
    expect(nativeThemeFromAppTheme(oklch, "dark", "ios").primary).toBe("#0a84ff");
  });

  test("status dots in the system look are systemGreen, systemOrange and systemRed", () => {
    const previousOs = Platform.OS;
    Platform.OS = "ios";
    try {
      const theme = nativeThemeFromAppTheme(solonLike, "light", "ios");
      expect(toneFill(theme, "ok")).toBe("#34c759");
      expect(toneFill(theme, "warn")).toBe("#ff9500");
      expect(toneFill(theme, "bad")).toBe("#ff3b30");
      expect(toneFill(theme, "info")).toBe("#24566A");
      const brand = nativeThemeFromAppTheme({ ...solonLike, nativeLook: "brand" }, "light", "ios");
      expect(toneFill(brand, "ok")).toBe("#22B35E");
    } finally {
      Platform.OS = previousOs;
    }
  });

  test("bar buttons take the tint in the system look; the brand look keeps its own accent rule", () => {
    const previousOs = Platform.OS;
    Platform.OS = "ios";
    try {
      const system = nativeThemeFromAppTheme(solonLike, "light", "ios");
      expect(barAccentOf(system)).toBe("#24566A");
      const brand = nativeThemeFromAppTheme({ ...solonLike, nativeLook: "brand" }, "light", "ios");
      expect(barAccentOf(brand)).toBe(brand.primary);
    } finally {
      Platform.OS = previousOs;
    }
    expect(barAccentOf(nativeThemeFromAppTheme(solonLike, "light", "android"))).toBeUndefined();
  });

  test("the system look draws no edge and the main button takes the tint", () => {
    const theme = nativeThemeFromAppTheme(solonLike, "light", "ios");
    expect(cardEdgeStyle(theme)).toEqual({});
    expect(mainButtonColors(theme).fill).toBe("#24566A");
    expect(brandSectionHeading(theme, {})).toEqual({});
  });

  test("every colour is a six-digit hex value", () => {
    for (const scheme of ["light", "dark"] as const) {
      const theme = nativeThemeFromAppTheme(solonLike, scheme, "ios");
      for (const value of colorValues(theme)) {
        if (typeof value === "string" && value.startsWith("#")) expect(value).toMatch(HEX);
      }
    }
  });

  test("brand look on iOS keeps the app's fonts and colours", () => {
    const theme = nativeThemeFromAppTheme({ ...solonLike, nativeLook: "brand" }, "light", "ios");
    expect(theme.background).toBe("#F6F4EF");
    expect(theme.fontFamily).toBe("IBM Plex Sans");
    expect(theme.headingFontFamily).toBe("Fraunces");
    expect(theme.brandLook).toBe(true);
  });

  test("Android and the web preview are unchanged by the system look", () => {
    const android = nativeThemeFromAppTheme(solonLike, "light", "android");
    expect(android.background).toBe("#F6F4EF");
    expect(android.fontFamily).toBe("IBM Plex Sans");
    expect(nativeThemeFromAppTheme(undefined, "dark")).toEqual(DARK_COLORS);
    expect(nativeThemeFromAppTheme(solonLike, "light").background).toBe("#F6F4EF");
  });
});
