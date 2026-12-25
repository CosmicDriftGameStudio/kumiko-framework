import { describe, expect, test } from "bun:test";
import {
  MAX_MODEL_SETTINGS_OUTPUT_TOKENS,
  MODEL_SETTINGS_TEXT_MAX_LENGTH,
  modelSettingsSchema,
} from "../types.ts";

describe("modelSettingsSchema — upper bounds", () => {
  test("accepts values at the bounds", () => {
    expect(
      modelSettingsSchema.safeParse({
        providerId: "p".repeat(MODEL_SETTINGS_TEXT_MAX_LENGTH),
        model: "m".repeat(MODEL_SETTINGS_TEXT_MAX_LENGTH),
        maxTokens: MAX_MODEL_SETTINGS_OUTPUT_TOKENS,
      }).success,
    ).toBe(true);
  });

  test("rejects values above the bounds", () => {
    const tooLong = "x".repeat(MODEL_SETTINGS_TEXT_MAX_LENGTH + 1);
    expect(modelSettingsSchema.safeParse({ providerId: tooLong }).success).toBe(false);
    expect(modelSettingsSchema.safeParse({ model: tooLong }).success).toBe(false);
    expect(
      modelSettingsSchema.safeParse({ maxTokens: MAX_MODEL_SETTINGS_OUTPUT_TOKENS + 1 }).success,
    ).toBe(false);
  });
});
