import { describe, expect, test } from "bun:test";
import { buildThemeCss } from "@cosmicdrift/kumiko-renderer/web/theme-plugin";
import { theme } from "../theme";

describe("public page theme", () => {
  test("sets the brand color per mode and adds a utility for the own color", () => {
    const css = buildThemeCss(theme);
    expect(css.light["--color-primary"]).toBe("#0a7d5a");
    expect(css.dark["--color-primary"]).toBe("#34d399");
    expect(css.extraColorUtilities).toEqual({ "brand-soft": "var(--color-brand-soft)" });
    expect(css.modeInvariant["--font-sans"]).toBe("Manrope, sans-serif");
  });
});
