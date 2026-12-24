import { describe, expect, test } from "bun:test";
import { stepsThatFit } from "../step-list-fit.ts";

describe("stepsThatFit", () => {
  test.each([
    ["nothing folds while every row fits", [40, 40, 40], 120, 1, undefined],
    ["as many rows as fit above the 'more' row stay", [40, 40, 40, 40], 120, 1, 2],
    ["the minimum shows even when those rows alone overflow", [80, 80, 80, 80], 120, 3, 3],
    ["a minimum covering every row folds nothing", [80, 80], 100, 2, undefined],
  ])("%s", (_case, rowHeights, availableHeight, minimum, expected) => {
    expect(stepsThatFit({ rowHeights, availableHeight, moreRowHeight: 30, minimum })).toBe(
      expected,
    );
  });
});
