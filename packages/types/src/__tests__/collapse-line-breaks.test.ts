import { describe, expect, test } from "bun:test";
import { collapseLineBreaks } from "../collapse-line-breaks.ts";

describe("collapseLineBreaks", () => {
  test("a break with whitespace on both sides becomes one separator", () => {
    expect(collapseLineBreaks("a \n\n b", " · ")).toBe("a · b");
  });

  test("CRLF and a lone CR count as breaks", () => {
    expect(collapseLineBreaks("a\r\nb", " ")).toBe("a b");
    expect(collapseLineBreaks("a\rb", " ")).toBe("a b");
  });

  test("a leading break is replaced as well", () => {
    expect(collapseLineBreaks("\n x", " ")).toBe(" x");
  });

  test("text without a break stays unchanged", () => {
    expect(collapseLineBreaks("a b  c", " ")).toBe("a b  c");
  });

  test("a long run of spaces without a break stays linear", () => {
    const input = `a${" ".repeat(50_000)}b`;
    const start = performance.now();
    expect(collapseLineBreaks(input, " ")).toBe(input);
    expect(performance.now() - start).toBeLessThan(500);
  });

  test("a separator containing replacement patterns is inserted literally", () => {
    expect(collapseLineBreaks("a\nb", "$&")).toBe("a$&b");
  });
});
