import { describe, expect, test } from "bun:test";
import { translateOrFallback } from "../translate.ts";

describe("translateOrFallback", () => {
  test("a resolved translation is returned as-is", () => {
    const t = (key: string) => (key === "known.key" ? "Translated" : key);
    expect(translateOrFallback(t, "known.key", "fallback")).toBe("Translated");
  });

  test("a missing key (t returns the key unchanged) falls back", () => {
    const t = (key: string) => key;
    expect(translateOrFallback(t, "missing.key", "fallback text")).toBe("fallback text");
  });
});
