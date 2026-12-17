import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

type Item = { $: { name: string }; _: string };
type Style = { $: { name: string; parent?: string }; item: Item[] };
type Resources = { resources: { style?: Style[]; color?: Item[] } };
type PluginModule = {
  readonly writeColorResources: (
    config: { modResults: Resources },
    mode: "light" | "dark",
    tokens?: unknown,
  ) => unknown;
  readonly addPickerDialogStyle: (resources: Resources, roleNames: string[]) => void;
  readonly pickerHeaderTextColorXml: () => string;
  readonly colorRolesForMode: (mode: "light" | "dark", tokens?: unknown) => Record<string, string>;
  readonly pickerStylesSupported: (roleNames: string[]) => boolean;
};
const plugin: PluginModule = createRequire(import.meta.url)("../with-material3-theme.js");
// The checked-in example; app-tokens.json itself is local to each checkout.
const exampleTokens: unknown = JSON.parse(
  readFileSync(new URL("../../app-tokens.example.json", import.meta.url), "utf8"),
);

function colorsFor(mode: "light" | "dark"): Item[] {
  const config = { modResults: { resources: {} } as Resources };
  plugin.writeColorResources(config, mode, exampleTokens);
  return config.modResults.resources.color ?? [];
}

function styleNamed(resources: Resources, name: string): Style {
  const found = resources.resources.style?.find((style) => style.$.name === name);
  if (found === undefined) throw new Error(`style ${name} missing`);
  return found;
}

function styleItemValue(style: Style, name: string): string | undefined {
  return style.item.find((item) => item.$.name === name)?._;
}

describe("with-material3-theme plugin output", () => {
  test("writes m3 colour resources for light and dark that differ", () => {
    const light = colorsFor("light");
    const dark = colorsFor("dark");
    expect(light.length).toBeGreaterThan(0);
    expect(dark.map((color) => color.$.name)).toEqual(light.map((color) => color.$.name));
    expect(light.every((color) => color.$.name.startsWith("m3_"))).toBe(true);
    const primaryContainer = (list: Item[]) =>
      list.find((color) => color.$.name === "m3_colorPrimaryContainer")?._;
    expect(primaryContainer(light)).toBeDefined();
    expect(primaryContainer(light)).not.toBe(primaryContainer(dark));
  });

  test("dialog and picker styles reference m3 colours and the header colour list", () => {
    const resources: Resources = { resources: {} };
    plugin.addPickerDialogStyle(resources, ["colorPrimary", "colorPrimaryContainer"]);
    const dialog = styleNamed(resources, "AppPickerDialog");
    expect(styleItemValue(dialog, "colorAccent")).toBe("@color/m3_colorPrimary");
    expect(styleItemValue(dialog, "colorPrimaryContainer")).toBe("@color/m3_colorPrimaryContainer");
    for (const name of ["AppDatePicker", "AppTimePicker"]) {
      const picker = styleNamed(resources, name);
      expect(styleItemValue(picker, "android:headerBackground")).toBe(
        "@color/m3_colorPrimaryContainer",
      );
      expect(picker.item.some((item) => item.$.name === "android:headerTextColor")).toBe(false);
    }
    const appearanceAttrs: Record<string, string[]> = {
      AppDatePicker: ["Year", "Month", "DayOfMonth"],
      AppTimePicker: ["Time", "AmPm"],
    };
    for (const [pickerName, fields] of Object.entries(appearanceAttrs)) {
      const picker = styleNamed(resources, pickerName);
      for (const field of fields) {
        const appearance = styleItemValue(picker, `android:header${field}TextAppearance`);
        expect(appearance).toMatch(/^@style\/AppPickerHeader/);
        const appearanceStyle = styleNamed(resources, (appearance ?? "").slice("@style/".length));
        expect(styleItemValue(appearanceStyle, "android:textColor")).toBe(
          "@color/m3_picker_header_text",
        );
      }
    }
    const timePicker = styleNamed(resources, "AppTimePicker");
    expect(styleItemValue(timePicker, "android:numbersBackgroundColor")).toBe(
      "@color/m3_colorSurfaceContainerHighest",
    );
    expect(styleItemValue(timePicker, "android:numbersTextColor")).toBe(
      "?android:attr/textColorPrimary",
    );
  });

  test("header colour list keeps the activated state distinct", () => {
    const xml = plugin.pickerHeaderTextColorXml();
    expect(xml).toContain('android:state_activated="true"');
    expect(xml).toContain("@color/m3_colorOnPrimaryContainer");
    expect(xml).toContain("android:alpha=");
  });

  test("picker styles and the header colour list are only written when every colour they reference exists", () => {
    const supported = (tokens: unknown): boolean =>
      plugin.pickerStylesSupported(Object.keys(plugin.colorRolesForMode("light", tokens)));
    expect(supported(exampleTokens)).toBe(true);
    expect(supported({})).toBe(false);
    // `undefined` would trigger the default parameter and read app-tokens.json from disk; null exercises the path without any token data.
    expect(supported(null)).toBe(false);
    expect(supported({ color: { light: { primary: "#336699" } } })).toBe(false);
    expect(
      supported({ color: { light: { primary: "#336699", bg: "#ffffff", fg: "#111111" } } }),
    ).toBe(true);
  });
});
