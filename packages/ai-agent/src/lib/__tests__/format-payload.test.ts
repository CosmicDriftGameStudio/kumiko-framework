import { describe, expect, test } from "bun:test";
import { formatToolPayload } from "../format-payload.ts";

describe("formatToolPayload", () => {
  test("pretty-prints a small payload in full", () => {
    expect(formatToolPayload({ id: "REC-1" })).toBe(JSON.stringify({ id: "REC-1" }, null, 2));
  });

  test("caps a large payload instead of dumping it in full", () => {
    const huge = { blob: "x".repeat(5000) };
    const formatted = formatToolPayload(huge);
    expect(formatted.length).toBeLessThan(JSON.stringify(huge, null, 2).length);
    expect(formatted.endsWith("…")).toBe(true);
  });
});
