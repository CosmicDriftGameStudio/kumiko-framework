import { describe, expect, test } from "bun:test";
import { meterPosition, rmsLevel } from "../use-audio-level.ts";

describe("rmsLevel", () => {
  test("silence is 0, also for empty input", () => {
    expect(rmsLevel([])).toBe(0);
    expect(rmsLevel([0, 0, 0])).toBe(0);
  });

  test("float samples: known RMS and clamping to 1", () => {
    expect(rmsLevel([0.5, -0.5, 0.5, -0.5])).toBeCloseTo(0.5, 10);
    expect(rmsLevel([3, -3])).toBe(1);
  });
});

describe("meterPosition", () => {
  test("maps dBFS -60..0 onto 0..1 and clamps", () => {
    expect(meterPosition(0)).toBe(0);
    expect(meterPosition(0.0001)).toBe(0);
    expect(meterPosition(1)).toBe(1);
    expect(meterPosition(2)).toBe(1);
    expect(meterPosition(0.1)).toBeCloseTo(40 / 60, 10);
    expect(meterPosition(0.01)).toBeCloseTo(20 / 60, 10);
  });

  test("quiet speech is far more visible than the linear level", () => {
    expect(meterPosition(0.02)).toBeGreaterThan(0.4);
  });
});
