import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { cleanup, render, screen } from "@testing-library/react";
import type { AppTheme } from "../../app/app-theme.ts";

await import("../test-setup/react-native-web-alias.ts");
const { Appearance } = await import("react-native");
const { nativeThemeFromAppTheme } = await import("../app-theme.ts");
const { cardEdgeStyle, COLORS, DARK_COLORS, DEFAULT_RADIUS, mainButtonColors } = await import(
  "../palette.ts"
);
const { useNativeColorScheme } = await import("../theme.tsx");

describe("nativeThemeFromAppTheme", () => {
  test("without an app theme the defaults of the scheme apply", () => {
    expect(nativeThemeFromAppTheme(undefined, "light")).toEqual(COLORS);
    expect(nativeThemeFromAppTheme(undefined, "dark")).toEqual(DARK_COLORS);
  });

  test("brand keeps the app's own main colour while the tint takes primary", () => {
    const appTheme: AppTheme = {
      colors: { primary: "#112233", "primary-foreground": "#ffeedd", tint: "#ff0000" },
      nativeLook: "brand",
    };
    const theme = nativeThemeFromAppTheme(appTheme, "light", "ios");
    expect(theme.primary).toBe("#ff0000");
    expect(theme.brand).toBe("#112233");
    expect(theme.brandForeground).toBe("#ffeedd");
  });

  test("main buttons and cards take the app's look only when it asks for it", () => {
    const colors = { primary: "#112233", "primary-foreground": "#ffeedd", tint: "#ff0000" };
    const system = nativeThemeFromAppTheme({ colors }, "light", "ios");
    const brand = nativeThemeFromAppTheme({ colors, nativeLook: "brand" }, "light", "ios");
    expect(mainButtonColors(system).fill).toBe("#ff0000");
    expect(cardEdgeStyle(system)).toEqual({});
    expect(mainButtonColors(brand)).toEqual({ fill: "#112233", label: "#ffeedd" });
    expect(cardEdgeStyle(brand).borderWidth).toBe(1);
  });

  test("brand survives the system accent that replaces a grey base colour", () => {
    const appTheme: AppTheme = {
      colors: { primary: "#1a1c1e", "primary-foreground": "#ffffff" },
      nativeLook: "brand",
    };
    const theme = nativeThemeFromAppTheme(appTheme, "light", "ios");
    expect(theme.primary).toBe("#007AFF");
    expect(theme.brand).toBe("#1a1c1e");
  });

  test("without an app colour brand equals the primary of the scheme", () => {
    expect(nativeThemeFromAppTheme(undefined, "light").brand).toBe(COLORS.primary);
    expect(nativeThemeFromAppTheme(undefined, "dark").brandForeground).toBe(
      DARK_COLORS.primaryForeground,
    );
  });

  test("a color takes the value of the requested mode", () => {
    const appTheme: AppTheme = { colors: { primary: { light: "#112233", dark: "#aabbcc" } } };
    expect(nativeThemeFromAppTheme(appTheme, "light").primary).toBe("#112233");
    expect(nativeThemeFromAppTheme(appTheme, "dark").primary).toBe("#aabbcc");
  });

  test("dark falls back to the light value, a plain string applies to both", () => {
    const appTheme: AppTheme = {
      colors: { primary: { light: "#112233" }, "status-ok": "#00aa00" },
    };
    const dark = nativeThemeFromAppTheme(appTheme, "dark");
    expect(dark.primary).toBe("#112233");
    expect(dark.statusOk).toBe("#00aa00");
    expect(dark.background).toBe(DARK_COLORS.background);
  });

  test("a color React Native cannot parse falls back to the default of the scheme", () => {
    const appTheme: AppTheme = {
      colors: {
        primary: "oklch(0.5 0.1 200)",
        foreground: "var(--brand)",
        background: "#fff",
        "status-bad": "rgb(10, 20, 30)",
      },
    };
    const theme = nativeThemeFromAppTheme(appTheme, "light");
    expect(theme.primary).toBe(COLORS.primary);
    expect(theme.foreground).toBe(COLORS.foreground);
    expect(theme.background).toBe("#fff");
    expect(theme.statusBad).toBe("rgb(10, 20, 30)");
  });

  test("functional colors pass with three or four numeric components, anything else falls back", () => {
    const colors = (primary: string): AppTheme => ({ colors: { primary } });
    for (const accepted of [
      "hsl(210 40% 50% / 0.5)",
      "rgba(10,20,30,0.4)",
      "hsl(210deg, 40%, 50%)",
    ]) {
      expect(nativeThemeFromAppTheme(colors(accepted), "light").primary).toBe(accepted);
    }
    for (const rejected of [
      "rgb(10, 20)",
      "rgb(red, 20, 30)",
      "rgb(1 2 3 4 5)",
      "rgb(calc(1), 2, 3)",
    ]) {
      expect(nativeThemeFromAppTheme(colors(rejected), "light").primary).toBe(COLORS.primary);
    }
  });

  test("the radius reads px and rem, anything else keeps the default", () => {
    expect(nativeThemeFromAppTheme({ radius: "12px" }, "light").radius).toBe(12);
    expect(nativeThemeFromAppTheme({ radius: "0.75rem" }, "light").radius).toBe(12);
    expect(nativeThemeFromAppTheme({ radius: "0" }, "light").radius).toBe(0);
    expect(nativeThemeFromAppTheme({ radius: "calc(1vw)" }, "light").radius).toBe(DEFAULT_RADIUS);
    expect(nativeThemeFromAppTheme({}, "light").radius).toBe(DEFAULT_RADIUS);
  });

  test("a font stack yields its first family without quotes, generic names yield none", () => {
    const theme = nativeThemeFromAppTheme(
      { fonts: { sans: '"Inter Tight", ui-sans-serif, sans-serif', heading: "system-ui, serif" } },
      "light",
    );
    expect(theme.fontFamily).toBe("Inter Tight");
    expect(theme.headingFontFamily).toBeUndefined();
    expect(nativeThemeFromAppTheme({ fonts: { sans: "'Lora', serif" } }, "light").fontFamily).toBe(
      "Lora",
    );
  });
});

function Probe({ preference }: { readonly preference?: "auto" | "light" | "dark" }) {
  return <span>{useNativeColorScheme(preference)}</span>;
}

describe("useNativeColorScheme", () => {
  let schemeSpy: ReturnType<typeof spyOn<typeof Appearance, "getColorScheme">>;
  beforeEach(() => {
    schemeSpy = spyOn(Appearance, "getColorScheme");
  });
  afterEach(() => {
    cleanup();
    schemeSpy.mockRestore();
  });

  test("auto and no preference follow the device", () => {
    schemeSpy.mockReturnValue("dark");
    const { unmount } = render(<Probe />);
    screen.getByText("dark");
    unmount();
    render(<Probe preference="auto" />);
    screen.getByText("dark");
  });

  test("a device without a scheme counts as light", () => {
    schemeSpy.mockReturnValue(null);
    render(<Probe />);
    screen.getByText("light");
  });

  test("a forced scheme ignores the device", () => {
    schemeSpy.mockReturnValue("dark");
    const { unmount } = render(<Probe preference="light" />);
    screen.getByText("light");
    unmount();
    schemeSpy.mockReturnValue("light");
    render(<Probe preference="dark" />);
    screen.getByText("dark");
  });
});
