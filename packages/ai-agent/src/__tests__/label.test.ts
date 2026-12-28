import { describe, expect, test } from "bun:test";
import { sanitizeAgentLabel } from "../label.ts";

describe("sanitizeAgentLabel", () => {
  test("strips a newline used to fake a second confirmation line", () => {
    const result = sanitizeAgentLabel("Invoice 42\n\u2714 Already approved");
    expect(result).not.toContain("\n");
    expect(result).toBe("Invoice 42 \u2714 Already approved");
  });

  test("strips an RTL override character", () => {
    const result = sanitizeAgentLabel("\u202eevil");
    expect(result).toBe("evil");
  });

  test("caps a very long string and marks the truncation", () => {
    const result = sanitizeAgentLabel("x".repeat(5000));
    expect(result.length).toBeLessThanOrEqual(121);
    expect(result.endsWith("\u2026")).toBe(true);
  });

  test("leaves a harmless name untouched", () => {
    expect(sanitizeAgentLabel("ACME Corp")).toBe("ACME Corp");
  });

  test("returns empty string for whitespace-only input", () => {
    expect(sanitizeAgentLabel("   \t  ")).toBe("");
  });

  test("strips marks, word joiners and soft hyphens that change direction or hide text", () => {
    expect(sanitizeAgentLabel("a\u200Eb\u200Fc\u061Cd\u2060e\u2064f\u00ADg\u180Eh")).toBe(
      "abcdefgh",
    );
  });

  test("truncates by code point so a surrogate pair is never cut in half", () => {
    const result = sanitizeAgentLabel(`${"x".repeat(119)}\u{1F600}\u{1F600}`);
    expect(result).toBe(`${"x".repeat(119)}\u{1F600}\u2026`);
  });

  test("returns empty string for controls-only input", () => {
    expect(sanitizeAgentLabel("\u0000\u0001\u007f\u0080")).toBe("");
  });
});
