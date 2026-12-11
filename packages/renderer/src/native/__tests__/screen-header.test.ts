import { describe, expect, test } from "bun:test";

await import("../test-setup/react-native-web-alias.ts");
const { largeTitleOptions, pageLookOptions } = await import("../screen-header.ts");

describe("page look and large title", () => {
  test("the page look colours the bar, a large title screen leaves it transparent", () => {
    const merged = { ...pageLookOptions("#f2f2f7"), ...largeTitleOptions() };
    expect(pageLookOptions("#f2f2f7").headerStyle).toEqual({ backgroundColor: "#f2f2f7" });
    expect(merged.headerLargeTitleEnabled).toBe(true);
    expect(merged.headerStyle).not.toHaveProperty("backgroundColor");
    expect(merged.headerShadowVisible).toBe(false);
    expect(merged.contentStyle).toEqual({ backgroundColor: "#f2f2f7" });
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
    expect(largeTitleOptions("Offene Vorfälle")).not.toHaveProperty("headerLargeTitleStyle");
  });
});
