import { describe, expect, test } from "bun:test";
import { appThemeFromTokens } from "./theme-from-tokens.ts";

const TOKENS = {
  color: {
    light: { bg: "#FBFBFA", surface: "#FFFFFF", fg: "#0B0D12", primary: "#0B0D12" },
    dark: { bg: "#0B0D12", surface: "#12151C", fg: "#F4F5F7" },
  },
};

describe("appThemeFromTokens", () => {
  test("pairs light and dark per framework color", () => {
    expect(appThemeFromTokens(TOKENS).colors).toEqual({
      background: { light: "#FBFBFA", dark: "#0B0D12" },
      card: { light: "#FFFFFF", dark: "#12151C" },
      foreground: { light: "#0B0D12", dark: "#F4F5F7" },
      primary: { light: "#0B0D12" },
    });
  });

  test("without a dark block every color is light only", () => {
    const { dark: _dark, ...lightOnly } = TOKENS.color;
    expect(appThemeFromTokens({ color: lightOnly }).colors?.["background"]).toEqual({
      light: "#FBFBFA",
    });
  });

  test("the brand look is opt-in per token file", () => {
    expect(
      appThemeFromTokens({ color: { light: { primary: "#111111" } } }).nativeLook,
    ).toBeUndefined();
    expect(
      appThemeFromTokens({ nativeLook: "brand", color: { light: { primary: "#111111" } } })
        .nativeLook,
    ).toBe("brand");
    expect(appThemeFromTokens({ nativeLook: "fancy" }).nativeLook).toBeUndefined();
  });

  test("anything that is not a token file yields no colors", () => {
    expect(appThemeFromTokens(null).colors).toEqual({});
    expect(appThemeFromTokens({ color: { light: { bg: 3 } } }).colors).toEqual({});
  });
});
