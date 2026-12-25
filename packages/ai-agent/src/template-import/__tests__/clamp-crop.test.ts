import { describe, expect, test } from "bun:test";
import { clampCropToPage } from "../feature.ts";

const PAGE = { widthPx: 100, heightPx: 50 };

describe("clampCropToPage", () => {
  test("keeps a box inside the page", () => {
    expect(clampCropToPage({ x: 10, y: 5, width: 20, height: 10 }, PAGE)).toEqual({
      left: 10,
      top: 5,
      width: 20,
      height: 10,
    });
  });

  test("cuts a box that crosses the page edge", () => {
    expect(clampCropToPage({ x: 90, y: 40, width: 30, height: 30 }, PAGE)).toEqual({
      left: 90,
      top: 40,
      width: 10,
      height: 10,
    });
  });

  test("returns undefined for a box fully outside the page", () => {
    expect(clampCropToPage({ x: 100, y: 0, width: 10, height: 10 }, PAGE)).toBeUndefined();
    expect(clampCropToPage({ x: 0, y: 60, width: 10, height: 10 }, PAGE)).toBeUndefined();
  });
});
