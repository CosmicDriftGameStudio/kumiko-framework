import { describe, expect, test } from "bun:test";
import { COLORS } from "../palette.ts";
import { themeFromTokens } from "../tokens.ts";

const TOKENS = {
  color: {
    light: {
      bg: "#FBFBFA",
      surface: "#FFFFFF",
      surfaceMuted: "#F7F7F5",
      lineSoft: "#ECEDEA",
      lineStrong: "#CDD1CC",
      fg: "#0B0D12",
      fgMuted: "#4A515E",
      primary: "#0B0D12",
      primaryFg: "#FFFFFF",
      accent: "#2B3FE0",
    },
    dark: { bg: "#0B0D12", surface: "#12151C", fg: "#F4F5F7" },
  },
};

describe("themeFromTokens", () => {
  test("maps the light scheme onto the theme fields", () => {
    expect(themeFromTokens(TOKENS)).toEqual({
      ...COLORS,
      background: "#FBFBFA",
      card: "#FFFFFF",
      secondary: "#F7F7F5",
      foreground: "#0B0D12",
      mutedForeground: "#4A515E",
      primary: "#0B0D12",
      primaryForeground: "#FFFFFF",
      borderStrong: "#CDD1CC",
      borderRow: "#ECEDEA",
    });
  });

  test("the dark scheme reads the dark palette and keeps defaults for what it lacks", () => {
    const theme = themeFromTokens(TOKENS, "dark");
    expect(theme.background).toBe("#0B0D12");
    expect(theme.card).toBe("#12151C");
    expect(theme.borderStrong).toBe(COLORS.borderStrong);
  });

  test("danger colors are never taken from the tokens", () => {
    const theme = themeFromTokens(TOKENS);
    expect(theme.destructive).toBe(COLORS.destructive);
    expect(theme.destructiveForeground).toBe(COLORS.destructiveForeground);
  });

  test("anything that is not a token file yields the default theme", () => {
    expect(themeFromTokens(null)).toEqual(COLORS);
    expect(themeFromTokens({ color: "x" })).toEqual(COLORS);
    expect(themeFromTokens({ color: { light: { bg: 3 } } })).toEqual(COLORS);
  });
});
