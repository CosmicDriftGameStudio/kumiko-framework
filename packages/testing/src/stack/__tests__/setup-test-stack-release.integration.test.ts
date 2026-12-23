import { describe, expect, test } from "bun:test";
import { setupTestStack } from "../test-stack.ts";

describe("setupTestStack after cleanup()", () => {
  test("reading a field names it, and a second cleanup() is harmless", async () => {
    const stack = await setupTestStack({ features: [] });
    await stack.cleanup();

    expect(() => stack.db).toThrow('TestStack: "db" was read after cleanup()');
    expect(() => stack.registry).toThrow('TestStack: "registry" was read after cleanup()');
    await stack.cleanup();
    expect(Object.keys(stack)).toContain("cleanup");
  });
});
