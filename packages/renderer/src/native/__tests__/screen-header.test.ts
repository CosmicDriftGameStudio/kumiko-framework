import { describe, expect, test } from "bun:test";

await import("../test-setup/react-native-web-alias.ts");
const { Platform } = await import("react-native");
const { largeTitleOptions, pageLookOptions, withHeadingFont } = await import("../screen-header.ts");

describe("page look and large title", () => {
  test("the page look colours the bar, a large title screen leaves it transparent", () => {
    const merged = { ...pageLookOptions("#f2f2f7"), ...largeTitleOptions() };
    expect(pageLookOptions("#f2f2f7").headerStyle).toEqual({ backgroundColor: "#f2f2f7" });
    expect(merged.headerLargeTitleEnabled).toBe(true);
    expect(merged.headerStyle).not.toHaveProperty("backgroundColor");
    expect(merged.headerShadowVisible).toBe(false);
    expect(merged.contentStyle).toEqual({ backgroundColor: "#f2f2f7" });
  });

  test("on iOS the bar has no background of its own, so the scroll-edge effect of iOS 26 applies", () => {
    const previousOs = Platform.OS;
    Platform.OS = "ios";
    try {
      const options = pageLookOptions("#f2f2f7", undefined, false);
      expect(options.headerStyle).toEqual({ backgroundColor: "transparent" });
      expect(options.contentStyle).toEqual({ backgroundColor: "#f2f2f7" });
    } finally {
      Platform.OS = previousOs;
    }
  });

  test("the brand look keeps its own bar background on iOS", () => {
    const previousOs = Platform.OS;
    Platform.OS = "ios";
    try {
      expect(pageLookOptions("#f6f4ef", undefined, true).headerStyle).toEqual({
        backgroundColor: "#f6f4ef",
      });
    } finally {
      Platform.OS = previousOs;
    }
  });

  test("on Android, without a system large title, the bar keeps the page's colour", () => {
    const previousOs = Platform.OS;
    Platform.OS = "android";
    try {
      const merged = { ...pageLookOptions("#f2f2f7"), ...largeTitleOptions() };
      expect(merged.headerStyle).toEqual({ backgroundColor: "#f2f2f7" });
    } finally {
      Platform.OS = previousOs;
    }
  });

  test("a title too long for a phone is set smaller, a short one keeps the system size", () => {
    expect(largeTitleOptions("Dienstleistungsverträge").headerLargeTitleStyle).toEqual({
      fontSize: 26,
      fontWeight: "bold",
    });
    expect(largeTitleOptions("x".repeat(80)).headerLargeTitleStyle).toEqual({
      fontSize: 20,
      fontWeight: "bold",
    });
    expect(largeTitleOptions("Offene Vorfälle").headerLargeTitleStyle).toEqual({});
  });

  test("the size stops shrinking at 20 points, so a title past ~30 characters is still cut off", () => {
    expect(largeTitleOptions("x".repeat(30)).headerLargeTitleStyle).toEqual({
      fontSize: 20,
      fontWeight: "bold",
    });
    expect(largeTitleOptions("x".repeat(31)).headerLargeTitleStyle).toEqual({
      fontSize: 20,
      fontWeight: "bold",
    });
    expect(largeTitleOptions("x".repeat(29)).headerLargeTitleStyle).toEqual({
      fontSize: 21,
      fontWeight: "bold",
    });
  });
});

describe("heading font in the header", () => {
  test("a custom font reaches the title and the large title, even next to a long-title size", () => {
    const options = withHeadingFont(largeTitleOptions("Dienstleistungsverträge"), "Fraunces");
    expect(options.headerTitleStyle).toEqual({ fontFamily: "Fraunces" });
    expect(options.headerLargeTitleStyle).toEqual({
      fontSize: 26,
      fontWeight: "bold",
      fontFamily: "Fraunces",
    });
    expect(pageLookOptions("#fff", "Fraunces").headerTitleStyle).toEqual({
      fontFamily: "Fraunces",
    });
  });

  test("without a custom font the system font stays", () => {
    const plain = largeTitleOptions("Offene Vorfälle");
    expect(withHeadingFont(plain, undefined)).toBe(plain);
    expect(pageLookOptions("#fff").headerTitleStyle).toBeUndefined();
  });
});
