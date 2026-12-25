import { describe, expect, test } from "bun:test";
import { readPlatformLimit } from "../providers/platform-limits.ts";

describe("readPlatformLimit fails closed", () => {
  test("a context without a config accessor falls back to the default instead of lifting the limit", async () => {
    expect(await readPlatformLimit({}, "platformMonthlyTokens", 100)).toBe(100);
  });
});
