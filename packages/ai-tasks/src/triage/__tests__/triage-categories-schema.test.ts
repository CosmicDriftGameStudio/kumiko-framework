import { describe, expect, test } from "bun:test";
import { triageCategoriesSchema } from "../feature.ts";

const category = (value: string, description = "A category.") => ({ value, description });

describe("triageCategoriesSchema", () => {
  test("accepts a vocabulary within the limits", () => {
    const categories = Array.from({ length: 50 }, (_, i) => category(`c${i}`));
    expect(triageCategoriesSchema.safeParse(categories).success).toBe(true);
  });

  test("rejects more than 50 categories", () => {
    const categories = Array.from({ length: 51 }, (_, i) => category(`c${i}`));
    expect(triageCategoriesSchema.safeParse(categories).success).toBe(false);
  });

  test("rejects a value above 64 and a description above 300 characters", () => {
    expect(triageCategoriesSchema.safeParse([category("v".repeat(65))]).success).toBe(false);
    expect(triageCategoriesSchema.safeParse([category("ok", "d".repeat(301))]).success).toBe(false);
    expect(
      triageCategoriesSchema.safeParse([category("v".repeat(64), "d".repeat(300))]).success,
    ).toBe(true);
  });

  test("rejects a repeated value instead of letting the last description win", () => {
    const result = triageCategoriesSchema.safeParse([
      category("maintenance", "First."),
      category("maintenance", "Second."),
    ]);
    expect(result.success).toBe(false);
  });
});
