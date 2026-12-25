import { describe, expect, test } from "bun:test";
import { aiProviderOpenAICompatFeature } from "../feature.ts";

const REQUIRED_LOCALES = ["en", "de", "es"] as const;

describe("ai-provider-openai-compat translations", () => {
  const entries = Object.entries(aiProviderOpenAICompatFeature.translations);

  test("feature declares translations", () => {
    expect(entries.length).toBeGreaterThan(0);
  });

  test("every key has a non-empty string for en, de and es", () => {
    const missing = entries.flatMap(([key, byLocale]) =>
      REQUIRED_LOCALES.filter((locale) => {
        const text = byLocale[locale];
        return typeof text !== "string" || text.trim() === "";
      }).map((locale) => `${key}:${locale}`),
    );
    expect(missing).toEqual([]);
  });
});
