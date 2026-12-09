import { describe, expect, test } from "bun:test";
import { formatTotalValue } from "../embedded-list-format.ts";

describe("formatTotalValue", () => {
  test("a malformed locale does not throw for a plain number total", () => {
    const total = { field: "qty", label: "Qty", value: 1234.5 };
    expect(formatTotalValue(total, [], "EUR", "not a locale!!")).toContain("1");
  });

  test("a plain total groups digits like the cells do", () => {
    const total = { field: "qty", label: "Qty", value: 1234567 };
    expect(formatTotalValue(total, [], "EUR", "en-US")).toBe("1,234,567");
  });
});
