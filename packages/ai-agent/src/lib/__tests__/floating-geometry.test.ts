import { describe, expect, test } from "bun:test";
import { initialFloatingGeometry, shellHeaderHeightPxFrom } from "../floating-geometry.ts";

describe("initialFloatingGeometry", () => {
  test("a desktop viewport gets a chat-sized window top right, below the header and off the edges", () => {
    expect(initialFloatingGeometry({ width: 1440, height: 900 })).toEqual({
      x: 920,
      y: 88,
      width: 480,
      height: 720,
    });
  });

  test("a short viewport shrinks the height so the bottom margin stays free", () => {
    expect(initialFloatingGeometry({ width: 1280, height: 700 }).height).toBe(572);
  });
});

describe("header-aware geometry", () => {
  test("a layout without a shell header starts the window just below the gap", () => {
    expect(initialFloatingGeometry({ width: 1440, height: 900 }, 0).y).toBe(32);
  });

  test("the shell header custom property resolves px and rem values", () => {
    expect(shellHeaderHeightPxFrom("0px", 16)).toBe(0);
    expect(shellHeaderHeightPxFrom(" 3.5rem ", 16)).toBe(56);
    expect(shellHeaderHeightPxFrom("", 16)).toBeNull();
    expect(shellHeaderHeightPxFrom("calc(1px + 2px)", 16)).toBeNull();
  });
});
