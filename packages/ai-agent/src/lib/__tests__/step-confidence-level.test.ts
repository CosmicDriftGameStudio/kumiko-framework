import { describe, expect, test } from "bun:test";
import { confidenceLevelOf } from "../step-confidence-level.ts";

describe("confidenceLevelOf", () => {
  test.each([
    [0.95, "high"],
    [0.9, "high"],
    [0.89, "mid"],
    [0.7, "mid"],
    [0.69, "low"],
    [0, "low"],
  ] as const)("model confidence %p is %s", (confidence, level) => {
    expect(confidenceLevelOf({ confidence })).toBe(level);
  });

  test("no model confidence reads mid", () => {
    expect(confidenceLevelOf({})).toBe("mid");
  });

  test("a missing required field is low whatever the model says", () => {
    expect(confidenceLevelOf({ confidence: 1, missingRequired: ["lastName"] })).toBe("low");
    expect(confidenceLevelOf({ missingRequired: [] })).toBe("mid");
  });
});
