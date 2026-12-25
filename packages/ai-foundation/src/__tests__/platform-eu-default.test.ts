import { describe, expect, test } from "bun:test";
import { DEFAULT_EU_ZDR_ENDPOINTS, isEuZdrEndpoint } from "../connections/data-policy.ts";
import { OPENROUTER_BASE_URL, OPENROUTER_EU_BASE_URL } from "../connections/platform.ts";

describe("OpenRouter EU default address", () => {
  test("sits on the default EU/ZDR allow-list", () => {
    expect(isEuZdrEndpoint(OPENROUTER_EU_BASE_URL, DEFAULT_EU_ZDR_ENDPOINTS)).toBe(true);
  });

  test("the global address does not", () => {
    expect(isEuZdrEndpoint(OPENROUTER_BASE_URL, DEFAULT_EU_ZDR_ENDPOINTS)).toBe(false);
  });
});
