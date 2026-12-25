import { describe, expect, test } from "bun:test";
import { withPrefill } from "../agent-request-channel.ts";

describe("withPrefill", () => {
  test("fills an empty composer", () => {
    expect(withPrefill("  ", "Rebuild it")).toBe("Rebuild it");
  });

  test("appends below text the user already typed", () => {
    expect(withPrefill("my note", "Rebuild it")).toBe("my note\n\nRebuild it");
  });
});
