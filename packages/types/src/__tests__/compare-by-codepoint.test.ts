import { describe, expect, test } from "bun:test";
import { compareByCodepoint } from "../compare-by-codepoint.ts";

describe("compareByCodepoint", () => {
  test("orders uppercase before lowercase, independent of locale", () => {
    expect(["b", "A", "a", "B"].sort(compareByCodepoint)).toEqual(["A", "B", "a", "b"]);
  });

  test("matches the default string sort", () => {
    const input = ["é", "z", "10", "9", "Z", "a-b", "a_b", ""];
    expect([...input].sort(compareByCodepoint)).toEqual([...input].sort());
  });

  test("returns 0 for equal strings", () => {
    expect(compareByCodepoint("x", "x")).toBe(0);
  });
});
