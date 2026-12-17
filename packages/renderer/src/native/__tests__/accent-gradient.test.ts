import { describe, expect, test } from "bun:test";
import { contrastRatio, relativeLuminance } from "../app-theme.ts";
import { accentGradientOf, turnHue } from "../notifications/accent-gradient.ts";

describe("turnHue", () => {
  test("turns pure colours along the wheel and keeps brightness and saturation", () => {
    expect(turnHue("#ff0000", 120)).toBe("#00ff00");
    expect(turnHue("#00ff00", 120)).toBe("#0000ff");
    expect(turnHue("#0000ff", 120)).toBe("#ff0000");
    expect(turnHue("#ff0000", 60)).toBe("#ffff00");
    expect(turnHue("#007aff", 360)).toBe("#007aff");
  });

  test("a grey has no hue to turn", () => {
    expect(turnHue("#777777", 28)).toBe("#777777");
  });
});

describe("accentGradientOf", () => {
  const endOf = (gradient: string | undefined): string =>
    /(#[0-9a-f]{6}) 100%/.exec(gradient ?? "")?.[1] ?? "";
  const contrast = (first: string, second: string): number =>
    contrastRatio(relativeLuminance(first) ?? 0, relativeLuminance(second) ?? 0);

  test("a label reads at the end at least as well as on the accent", () => {
    const pairs = [
      ["#007aff", "#ffffff"],
      ["#9b2c23", "#ffffff"],
      ["#c2410c", "#ffffff"],
      ["#15803d", "#ffffff"],
      ["#1a1c1e", "#ffffff"],
      ["#000000", "#ffffff"],
      ["#facc15", "#1a1c1e"],
      ["#ecebe7", "#1a1a19"],
    ] as const;
    for (const [accent, label] of pairs) {
      const end = endOf(accentGradientOf(accent, label));
      expect(end).toMatch(/^#[0-9a-f]{6}$/);
      expect(contrast(end, label)).toBeGreaterThanOrEqual(contrast(accent, label));
    }
  });

  test("the system blue runs into a soft indigo", () => {
    expect(endOf(accentGradientOf("#007aff", "#ffffff"))).toBe("#3b1ce3");
  });

  test("a colour that is not hex leaves the plain accent", () => {
    expect(accentGradientOf("rebeccapurple", "#ffffff")).toBeUndefined();
  });
});
