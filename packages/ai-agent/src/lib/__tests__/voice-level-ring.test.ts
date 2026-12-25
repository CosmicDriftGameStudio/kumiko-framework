import { describe, expect, test } from "bun:test";
import { levelRingScaleClass } from "../voice-level-ring.ts";

describe("levelRingScaleClass", () => {
  test("silence stays at the base scale", () => {
    expect(levelRingScaleClass(0)).toBe("scale-100");
  });

  test("steps up at each third of the meter", () => {
    expect(levelRingScaleClass(0.32)).toBe("scale-100");
    expect(levelRingScaleClass(0.34)).toBe("scale-105");
    expect(levelRingScaleClass(0.67)).toBe("scale-110");
  });

  test("a full meter is clamped to the largest scale", () => {
    expect(levelRingScaleClass(1)).toBe("scale-110");
  });
});
