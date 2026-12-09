import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { AppTheme } from "../../app/app-theme.ts";
import { nativeThemeFromAppTheme } from "../app-theme.ts";
import { COLORS, DARK_COLORS } from "../palette.ts";

const PLUGIN_PATH = "../../../../../samples/native-shell/plugins/with-material3-theme.js";
// The checked-in example; app-tokens.json itself is local to each checkout.
const TOKENS_PATH = "../../../../../samples/native-shell/app-tokens.example.json";

type PluginModule = {
  readonly colorRolesForMode: (mode: "light" | "dark", tokens?: unknown) => Record<string, string>;
  readonly deriveColorRoles: (input: {
    readonly primary: string;
    readonly background: string;
    readonly foreground: string;
  }) => Record<string, string>;
};
const plugin: PluginModule = createRequire(import.meta.url)(PLUGIN_PATH);
const exampleTokens: unknown = JSON.parse(
  readFileSync(new URL(TOKENS_PATH, import.meta.url), "utf8"),
);

function luminance(hex: string): number {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((at) => {
    const channel = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(first: string, second: string): number {
  const [lighter = 0, darker = 0] = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (lighter + 0.05) / (darker + 0.05);
}

const BRAND_PRIMARIES = ["#d32f2f", "#1565c0", "#ffb300"] as const;

describe("Material 3 colour roles of the native theme", () => {
  const themes = [
    { name: "light", palette: COLORS },
    { name: "dark", palette: DARK_COLORS },
    ...BRAND_PRIMARIES.flatMap((primary) =>
      (["light", "dark"] as const).map((mode) => ({
        name: `${mode} with brand ${primary}`,
        palette: nativeThemeFromAppTheme({ colors: { primary } }, mode),
      })),
    ),
  ];

  for (const { name, palette } of themes) {
    test(`${name}: container text and the selection check stay readable`, () => {
      expect(contrast(palette.onPrimaryContainer, palette.primaryContainer)).toBeGreaterThanOrEqual(
        4.5,
      );
      expect(
        contrast(palette.onSecondaryContainer, palette.secondaryContainer),
      ).toBeGreaterThanOrEqual(4.5);
      // The check mark is drawn in the row colour on an onSecondaryContainer circle.
      expect(
        contrast(palette.secondaryContainer, palette.onSecondaryContainer),
      ).toBeGreaterThanOrEqual(3);
    });
  }

  test("the dark palette gets its own roles, not the light ones", () => {
    expect(DARK_COLORS.surfaceContainerHighest).not.toBe(COLORS.surfaceContainerHighest);
    expect(luminance(DARK_COLORS.surfaceContainerHighest)).toBeLessThan(
      luminance(DARK_COLORS.onSecondaryContainer),
    );
  });

  test("an app's own primary carries through to the primary container", () => {
    const brand: AppTheme = { colors: { primary: "#d32f2f" } };
    const themed = nativeThemeFromAppTheme(brand, "light");
    expect(themed.primary).toBe("#d32f2f");
    expect(themed.primaryContainer).not.toBe(COLORS.primaryContainer);
    const [red, green, blue] = [1, 3, 5].map((at) =>
      Number.parseInt(themed.primaryContainer.slice(at, at + 2), 16),
    );
    expect(red).toBeGreaterThan(green ?? 0);
    expect(red).toBeGreaterThan(blue ?? 0);
  });

  test("a primary that is not a six-digit hex still yields usable roles", () => {
    const themed = nativeThemeFromAppTheme({ colors: { primary: "rgb(10, 20, 30)" } }, "light");
    expect(themed.primaryContainer).toBe(COLORS.secondary);
  });

  test("the Expo plugin derives the same values as the renderer for the light tokens", () => {
    const { color } = JSON.parse(readFileSync(new URL(TOKENS_PATH, import.meta.url), "utf8"));
    const roles = plugin.deriveColorRoles({
      primary: color.light.primary,
      background: color.light.bg,
      foreground: color.light.fg,
    });
    const rendered = nativeThemeFromAppTheme(
      {
        colors: {
          primary: color.light.primary,
          background: color.light.bg,
          foreground: color.light.fg,
        },
      },
      "light",
    );
    expect(roles["colorPrimaryContainer"]).toBe(rendered.primaryContainer);
    expect(roles["colorOnPrimaryContainer"]).toBe(rendered.onPrimaryContainer);
    expect(roles["colorSecondaryContainer"]).toBe(rendered.secondaryContainer);
    expect(roles["colorOnSecondaryContainer"]).toBe(rendered.onSecondaryContainer);
    expect(roles["colorSurfaceContainerHighest"]).toBe(rendered.surfaceContainerHighest);
    expect(roles["colorOutline"]).toBe(rendered.outline);
    expect(roles["colorSurfaceContainerHigh"]).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe("the Expo plugin's colour resources", () => {
  const tokens = JSON.parse(readFileSync(new URL(TOKENS_PATH, import.meta.url), "utf8")).color;

  for (const mode of ["light", "dark"] as const) {
    test(`${mode}: plugin roles equal the renderer's roles for the ${mode} tokens`, () => {
      const roles = plugin.colorRolesForMode(mode, exampleTokens);
      const rendered = nativeThemeFromAppTheme(
        {
          colors: {
            primary: tokens[mode].primary,
            background: tokens[mode].bg,
            foreground: tokens[mode].fg,
          },
        },
        mode,
      );
      expect(roles["colorPrimaryContainer"]).toBe(rendered.primaryContainer);
      expect(roles["colorOnPrimaryContainer"]).toBe(rendered.onPrimaryContainer);
      expect(roles["colorSecondaryContainer"]).toBe(rendered.secondaryContainer);
      expect(roles["colorOnSecondaryContainer"]).toBe(rendered.onSecondaryContainer);
      expect(roles["colorSurfaceContainerHighest"]).toBe(rendered.surfaceContainerHighest);
      expect(roles["colorOutline"]).toBe(rendered.outline);
    });
  }

  test("dark roles differ from light ones, so values-night is not a copy", () => {
    expect(plugin.colorRolesForMode("dark", exampleTokens)["colorSecondaryContainer"]).not.toBe(
      plugin.colorRolesForMode("light", exampleTokens)["colorSecondaryContainer"],
    );
  });
});
