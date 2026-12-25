import { describe, expect, test } from "bun:test";
import { withoutTrailingSlashes } from "../trailing-slashes.ts";

describe("withoutTrailingSlashes", () => {
  test("removes every slash at the end and none before it", () => {
    expect(withoutTrailingSlashes("https://llm.example/v1///")).toBe("https://llm.example/v1");
    expect(withoutTrailingSlashes("https://llm.example//v1")).toBe("https://llm.example//v1");
    expect(withoutTrailingSlashes("///")).toBe("");
    expect(withoutTrailingSlashes("")).toBe("");
  });

  test("a long run of slashes inside the value is scanned once", () => {
    const hostile = `${"/".repeat(400_000)}x`;
    const startedAt = performance.now();
    expect(withoutTrailingSlashes(hostile)).toBe(hostile);
    expect(performance.now() - startedAt).toBeLessThan(1_000);
  });
});
