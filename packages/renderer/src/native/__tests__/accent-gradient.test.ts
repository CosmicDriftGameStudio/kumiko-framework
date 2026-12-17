import { describe, expect, test } from "bun:test";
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
  test("ends darker under a light label and lighter under a dark one", () => {
    expect(accentGradientOf("#777777", false)).toEndWith("#696969 100%)");
    expect(accentGradientOf("#777777", true)).toEndWith("#878787 100%)");
  });

  test("a colour that is not hex leaves the plain accent", () => {
    expect(accentGradientOf("rebeccapurple", false)).toBeUndefined();
  });
});
