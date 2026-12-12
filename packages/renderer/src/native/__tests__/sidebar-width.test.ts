import { describe, expect, test } from "bun:test";
import { drawnSidebarWidthOf, isPortraitWindow } from "../sidebar-width.ts";

describe("sidebar width", () => {
  test("a portrait window gets the narrow sidebar, a landscape one the wide one", () => {
    expect(drawnSidebarWidthOf({ width: 820, height: 1180 })).toBe(270);
    expect(drawnSidebarWidthOf({ width: 1180, height: 820 })).toBe(320);
  });

  test("a square window counts as landscape", () => {
    expect(isPortraitWindow({ width: 800, height: 800 })).toBe(false);
  });
});
