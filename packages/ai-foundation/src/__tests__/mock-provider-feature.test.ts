// mock-provider-feature.ts contract tests for ai-provider-mock.

import { describe, expect, test } from "bun:test";
import { aiProviderMockFeature, getMockProvider } from "../mock-provider-feature.ts";

describe("aiProviderMockFeature — shape", () => {
  test("has the expected name", () => {
    expect(aiProviderMockFeature.name).toBe("ai-provider-mock");
  });

  test("requires only ai-foundation (no config, no secrets — the mock needs no API key)", () => {
    expect(aiProviderMockFeature.requires).toContain("ai-foundation");
    expect(aiProviderMockFeature.requires).not.toContain("config");
    expect(aiProviderMockFeature.requires).not.toContain("secrets");
  });
});

describe("aiProviderMockFeature — plugin-registration", () => {
  test("registers itself under entityName 'mock' for ai-foundation's llmProvider extension", () => {
    const usages = aiProviderMockFeature.extensionUsages;
    expect(usages.some((u) => u.extensionName === "llmProvider" && u.entityName === "mock")).toBe(
      true,
    );
  });
});

describe("getMockProvider — per-tenant scripting helper", () => {
  test("returns a MockProvider with script, requests and reset", () => {
    const provider = getMockProvider("tenant-mock-test-1");
    expect(typeof provider.script).toBe("function");
    expect(Array.isArray(provider.requests)).toBe(true);
    expect(typeof provider.reset).toBe("function");
  });

  test("the same tenant gets the same provider back (state-stable)", () => {
    const a = getMockProvider("tenant-mock-test-2");
    const b = getMockProvider("tenant-mock-test-2");
    expect(a).toBe(b);
  });

  test("different tenants get different providers (isolation)", () => {
    const a = getMockProvider("tenant-mock-test-3a");
    const b = getMockProvider("tenant-mock-test-3b");
    expect(a).not.toBe(b);
  });
});
