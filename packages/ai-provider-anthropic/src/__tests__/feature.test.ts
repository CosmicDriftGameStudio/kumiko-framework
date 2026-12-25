// feature.ts contract tests for ai-provider-anthropic: a pure adapter, no config, secrets or screens.

import { describe, expect, test } from "bun:test";
import { aiProviderAnthropicFeature } from "../feature.ts";

describe("aiProviderAnthropicFeature — shape", () => {
  test("has the expected name and requires ai-foundation only", () => {
    expect(aiProviderAnthropicFeature.name).toBe("ai-provider-anthropic");
    expect(aiProviderAnthropicFeature.requires).toContain("ai-foundation");
    expect(aiProviderAnthropicFeature.requires).not.toContain("secrets");
  });

  test("owns no config keys, secrets, screens or navs: keys and choices live in ai-foundation", () => {
    expect(Object.keys(aiProviderAnthropicFeature.configKeys)).toEqual([]);
    expect(Object.keys(aiProviderAnthropicFeature.secretKeys)).toEqual([]);
    expect(Object.keys(aiProviderAnthropicFeature.screens)).toEqual([]);
    expect(Object.keys(aiProviderAnthropicFeature.navs)).toEqual([]);
  });
});

describe("aiProviderAnthropicFeature — plugin-registration", () => {
  test("registers the adapter for connections of kind 'anthropic' at llmProvider only", () => {
    const usages = aiProviderAnthropicFeature.extensionUsages;
    expect(usages.map((u) => `${u.extensionName}:${u.entityName}`)).toEqual([
      "llmProvider:anthropic",
    ]);
  });
});
