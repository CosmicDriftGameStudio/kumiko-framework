import { describe, expect, test } from "bun:test";
import { niceTicks } from "../chart-scale.ts";

describe("niceTicks", () => {
  test.each([
    ["rounds the range outward to a 1/2/5 step", 0, 95, 5, [0, 50, 100]],
    ["covers a range that crosses zero", -30, 70, 6, [-40, -20, 0, 20, 40, 60, 80]],
    ["a flat range yields two ticks", 0, 0, 5, [0, 1]],
    ["fractional steps are rounded to their decimals", 0, 0.9, 4, [0, 0.5, 1]],
  ])("%s", (_case, min, max, count, expected) => {
    expect(niceTicks(min, max, count)).toEqual(expected);
  });
});
