import { describe, expect, test } from "bun:test";
import {
  defaultCellRender,
  isEmptyCellValue,
  isMoneyValue,
  NUMERIC_COLUMN_TYPES,
} from "../cell-text.ts";

describe("isEmptyCellValue", () => {
  test("null, undefined and whitespace-only strings are empty", () => {
    expect(isEmptyCellValue(null)).toBe(true);
    expect(isEmptyCellValue(undefined)).toBe(true);
    expect(isEmptyCellValue("   ")).toBe(true);
  });

  test("zero, false and text are not empty", () => {
    expect(isEmptyCellValue(0)).toBe(false);
    expect(isEmptyCellValue(false)).toBe(false);
    expect(isEmptyCellValue("a")).toBe(false);
  });
});

describe("isMoneyValue", () => {
  test("needs a numeric amount and a three-letter currency", () => {
    expect(isMoneyValue({ amount: 100, currency: "EUR" })).toBe(true);
    expect(isMoneyValue({ amount: 100, currency: "" })).toBe(false);
    expect(isMoneyValue({ amount: "100", currency: "EUR" })).toBe(false);
    expect(isMoneyValue(100)).toBe(false);
  });
});

describe("NUMERIC_COLUMN_TYPES", () => {
  test("covers numbers and money, not text", () => {
    expect(NUMERIC_COLUMN_TYPES.has("money")).toBe(true);
    expect(NUMERIC_COLUMN_TYPES.has("decimal")).toBe(true);
    expect(NUMERIC_COLUMN_TYPES.has("text")).toBe(false);
  });
});

describe("defaultCellRender", () => {
  test("empty values render as empty text", () => {
    expect(defaultCellRender(null, "text")).toBe("");
    expect(defaultCellRender("", "select")).toBe("");
  });

  test("boolean true shows a check mark, false nothing", () => {
    expect(defaultCellRender(true, "boolean")).toBe("✓");
    expect(defaultCellRender(false, "boolean")).toBe("");
  });

  test("money is formatted for the locale", () => {
    const shown = defaultCellRender(
      { amount: 45000, currency: "EUR" },
      "money",
      undefined,
      "de-DE",
    );
    expect(shown).toContain("450,00");
    expect(shown).toContain("€");
  });

  test("a malformed money value falls back to String()", () => {
    expect(defaultCellRender(45000, "money")).toBe("45000");
  });

  test("select uses the option label, else a humanized slug", () => {
    expect(defaultCellRender("op-x", "select", { "op-x": "Operativ X" })).toBe("Operativ X");
    expect(defaultCellRender("degraded-performance", "select")).toBe("Degraded performance");
    expect(defaultCellRender("mobile.de", "select")).toBe("mobile.de");
  });

  test("multiSelect joins the labels", () => {
    expect(
      defaultCellRender(["op-x", "degraded-performance"], "multiSelect", { "op-x": "Operativ X" }),
    ).toBe("Operativ X, Degraded performance");
  });
});
