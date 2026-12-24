import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { render, screen } from "@testing-library/react";
import type { AppTheme } from "../../app/app-theme.ts";

await import("../test-setup/react-native-web-alias.ts");
const { Appearance } = await import("react-native");
const { nativeThemeFromAppTheme } = await import("../app-theme.ts");
const { cardEdgeStyle, COLORS, DARK_COLORS, DEFAULT_RADIUS, mainButtonColors } = await import(
  "../palette.ts"
);
const { useNativeColorScheme } = await import("../theme.tsx");

const light = (appTheme: AppTheme) => nativeThemeFromAppTheme(appTheme, "light");
const primaryOf = (primary: string) => light({ colors: { primary } }).primary;

describe("nativeThemeFromAppTheme", () => {
  test.each([
    ["light", COLORS],
    ["dark", DARK_COLORS],
  ] as const)("without an app theme the defaults of the %s scheme apply", (scheme, defaults) => {
    const theme = nativeThemeFromAppTheme(undefined, scheme);
    expect(theme).toEqual(defaults);
    expect(theme.brand).toBe(defaults.primary);
    expect(theme.brandForeground).toBe(defaults.primaryForeground);
  });

  test("only the brand look puts the app's main colour on main buttons and cards", () => {
    const colors = { primary: "#112233", "primary-foreground": "#ffeedd", tint: "#ff0000" };
    const system = nativeThemeFromAppTheme({ colors }, "light", "ios");
    expect(mainButtonColors(system).fill).toBe("#ff0000");
    expect(cardEdgeStyle(system)).toEqual({});
    const brand = nativeThemeFromAppTheme({ colors, nativeLook: "brand" }, "light", "ios");
    expect(brand).toMatchObject({
      primary: "#ff0000",
      brand: "#112233",
      brandForeground: "#ffeedd",
    });
    expect(mainButtonColors(brand)).toEqual({ fill: "#112233", label: "#ffeedd" });
    expect(cardEdgeStyle(brand).borderWidth).toBe(1);
  });

  test("brand survives the system accent that replaces a grey base colour", () => {
    const colors = { primary: "#1a1c1e", "primary-foreground": "#ffffff" };
    const theme = nativeThemeFromAppTheme({ colors, nativeLook: "brand" }, "light", "ios");
    expect(theme).toMatchObject({ primary: "#007AFF", brand: "#1a1c1e" });
  });

  test("a color takes the value of the requested mode", () => {
    const appTheme: AppTheme = { colors: { primary: { light: "#112233", dark: "#aabbcc" } } };
    expect(light(appTheme).primary).toBe("#112233");
    expect(nativeThemeFromAppTheme(appTheme, "dark").primary).toBe("#aabbcc");
  });

  test("dark falls back to the light value, a plain string applies to both", () => {
    const colors = { primary: { light: "#112233" }, "status-ok": "#00aa00" };
    expect(nativeThemeFromAppTheme({ colors }, "dark")).toMatchObject({
      primary: "#112233",
      statusOk: "#00aa00",
      background: DARK_COLORS.background,
    });
  });

  test("a color React Native cannot parse falls back to the default of the scheme", () => {
    const colors = {
      primary: "oklch(0.5 0.1 200)",
      foreground: "var(--brand)",
      background: "#fff",
      "status-bad": "rgb(10, 20, 30)",
    };
    expect(light({ colors })).toMatchObject({
      primary: COLORS.primary,
      foreground: COLORS.foreground,
      background: "#fff",
      statusBad: "rgb(10, 20, 30)",
    });
  });

  test.each(["hsl(210 40% 50% / 0.5)", "rgba(10,20,30,0.4)", "hsl(210deg, 40%, 50%)"])(
    "%s has three or four numeric components and passes",
    (color) => expect(primaryOf(color)).toBe(color),
  );

  test.each(["rgb(10, 20)", "rgb(red, 20, 30)", "rgb(1 2 3 4 5)", "rgb(calc(1), 2, 3)"])(
    "%s falls back to the default",
    (color) => expect(primaryOf(color)).toBe(COLORS.primary),
  );

  test.each([
    ["12px", 12],
    ["0.75rem", 12],
    ["0", 0],
    ["calc(1vw)", DEFAULT_RADIUS],
    [undefined, DEFAULT_RADIUS],
  ])("the radius %p is read as %p", (radius, points) => {
    expect(light(radius === undefined ? {} : { radius }).radius).toBe(points);
  });

  test("a font stack yields its first family without quotes, generic names yield none", () => {
    const sans = '"Inter Tight", ui-sans-serif, sans-serif';
    const theme = light({ fonts: { sans, heading: "system-ui, serif" } });
    expect(theme.fontFamily).toBe("Inter Tight");
    expect(theme.headingFontFamily).toBeUndefined();
    expect(light({ fonts: { sans: "'Lora', serif" } }).fontFamily).toBe("Lora");
  });
});

function Probe({ preference }: { readonly preference?: "auto" | "light" | "dark" | undefined }) {
  return <span>{useNativeColorScheme(preference)}</span>;
}

describe("useNativeColorScheme", () => {
  let schemeSpy: ReturnType<typeof spyOn<typeof Appearance, "getColorScheme">>;
  beforeEach(() => {
    schemeSpy = spyOn(Appearance, "getColorScheme");
  });
  afterEach(() => schemeSpy.mockRestore());

  test.each([
    { device: "dark", preference: undefined, shown: "dark" },
    { device: "dark", preference: "auto", shown: "dark" },
    { device: null, preference: undefined, shown: "light" },
    { device: "dark", preference: "light", shown: "light" },
    { device: "light", preference: "dark", shown: "dark" },
  ] as const)("device $device, app preference $preference: $shown", (scheme) => {
    schemeSpy.mockReturnValue(scheme.device);
    render(<Probe preference={scheme.preference} />);
    screen.getByText(scheme.shown);
  });
});
