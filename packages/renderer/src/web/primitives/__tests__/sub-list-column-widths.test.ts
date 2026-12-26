import { describe, expect, test } from "bun:test";
import { narrowedFromEnd } from "../data-table/sub-list-column-widths.tsx";

describe("narrowedFromEnd", () => {
  test("only the last column gives way, so every column keeps its start", () => {
    expect(narrowedFromEnd([600, 200, 100], 40)).toEqual([600, 200, 60]);
  });

  test("a column that is used up passes the rest on to the one before it", () => {
    expect(narrowedFromEnd([600, 200, 30], 50)).toEqual([600, 180, 0]);
  });

  test("without a shortage the widths stay as measured", () => {
    expect(narrowedFromEnd([600, 200], 0)).toEqual([600, 200]);
  });
});
