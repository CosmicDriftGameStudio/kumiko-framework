import { describe, expect, test } from "bun:test";
import { onPlatform } from "./native-test-utils.tsx";

const { largeTitleOptions, pageLookOptions, withHeadingFont } = await import("../screen-header.ts");

const GREY = "#f2f2f7";
const largeTitlePage = () => ({ ...pageLookOptions(GREY), ...largeTitleOptions() });

test("the page look colours the bar, a large title screen leaves it transparent", () => {
  expect(pageLookOptions(GREY).headerStyle).toEqual({ backgroundColor: GREY });
  const merged = largeTitlePage();
  expect(merged.headerLargeTitleEnabled).toBe(true);
  expect(merged.headerStyle).not.toHaveProperty("backgroundColor");
  expect(merged.headerShadowVisible).toBe(false);
  expect(merged.contentStyle).toEqual({ backgroundColor: GREY });
});

describe("on iOS", () => {
  onPlatform("ios");

  test("the bar has no background, so the scroll-edge effect of iOS 26 applies", () => {
    const options = pageLookOptions(GREY, undefined, false);
    expect(options.headerStyle).toEqual({ backgroundColor: "transparent" });
    expect(options.contentStyle).toEqual({ backgroundColor: GREY });
  });

  test("the brand look keeps its own bar background", () => {
    const { headerStyle } = pageLookOptions("#f6f4ef", undefined, true);
    expect(headerStyle).toEqual({ backgroundColor: "#f6f4ef" });
  });
});

describe("on Android", () => {
  onPlatform("android");

  test("without a system large title the bar keeps the page's colour", () => {
    expect(largeTitlePage().headerStyle).toEqual({ backgroundColor: GREY });
  });
});

const bold = (fontSize: number) => ({ fontSize, fontWeight: "bold" as const });

// The size stops shrinking at 20 points, so a title past ~30 characters is still cut off.
test.each([
  ["Offene Vorfälle", {}],
  ["Dienstleistungsverträge", bold(26)],
  ["x".repeat(29), bold(21)],
  ["x".repeat(30), bold(20)],
  ["x".repeat(31), bold(20)],
  ["x".repeat(80), bold(20)],
])("the large title %s fits its size to a phone", (title, style) => {
  expect(largeTitleOptions(title).headerLargeTitleStyle).toEqual(style);
});

describe("heading font in the header", () => {
  const fontFamily = "Fraunces";

  test("a custom font reaches both titles, even next to a long-title size", () => {
    const options = withHeadingFont(largeTitleOptions("Dienstleistungsverträge"), fontFamily);
    expect(options.headerTitleStyle).toEqual({ fontFamily });
    expect(options.headerLargeTitleStyle).toEqual({ fontSize: 26, fontWeight: "bold", fontFamily });
    expect(pageLookOptions("#fff", fontFamily).headerTitleStyle).toEqual({ fontFamily });
  });

  test("without a custom font the system font stays", () => {
    const plain = largeTitleOptions("Offene Vorfälle");
    expect(withHeadingFont(plain, undefined)).toBe(plain);
    expect(pageLookOptions("#fff").headerTitleStyle).toBeUndefined();
  });
});
