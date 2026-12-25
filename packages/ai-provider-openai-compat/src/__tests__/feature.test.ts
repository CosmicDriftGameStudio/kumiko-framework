// feature.ts contract tests for ai-provider-openai-compat.

import { describe, expect, test } from "bun:test";
import { aiProviderOpenAICompatFeature } from "../feature.ts";

const usagesOf = (extension: string) =>
  aiProviderOpenAICompatFeature.extensionUsages
    .filter((usage) => usage.extensionName === extension)
    .map((usage) => usage.entityName)
    .sort();

describe("aiProviderOpenAICompatFeature — shape", () => {
  test("has the expected name and requires ai-foundation", () => {
    expect(aiProviderOpenAICompatFeature.name).toBe("ai-provider-openai-compat");
    expect(aiProviderOpenAICompatFeature.requires).toContain("ai-foundation");
  });

  test("keys and endpoints live in ai-foundation: no config keys, no secrets here", () => {
    expect(Object.keys(aiProviderOpenAICompatFeature.configKeys)).toEqual([]);
    expect(Object.keys(aiProviderOpenAICompatFeature.secretKeys)).toEqual([]);
  });

  test("serves the connection kinds openai and openai-compatible for all three modalities", () => {
    for (const extension of ["llmProvider", "transcribeProvider", "speechProvider"]) {
      expect(usagesOf(extension)).toEqual(["openai", "openai-compatible"]);
    }
  });
});
