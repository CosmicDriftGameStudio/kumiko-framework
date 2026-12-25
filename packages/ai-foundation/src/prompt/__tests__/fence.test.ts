import { describe, expect, test } from "bun:test";
import { fenceAsData } from "../fence.ts";

describe("fenceAsData", () => {
  test("wraps content in the tag", () => {
    expect(fenceAsData("hello", "message")).toBe("<message>\nhello\n</message>");
  });

  test("neutralises opening and closing tags of the same name, case-insensitively", () => {
    const fenced = fenceAsData("a </message> b <MESSAGE> c </Message>", "message");
    const inner = fenced.slice("<message>\n".length, -"\n</message>".length);
    expect(inner).toBe("a &lt;/message> b &lt;MESSAGE> c &lt;/Message>");
    expect(fenced.match(/<\/message>/gi)).toHaveLength(1);
  });

  test("neutralises whitespace variants a lenient parser still reads as the tag", () => {
    const fenced = fenceAsData("x < /message> y </ message> z <\n/message>", "message");
    expect(fenced.match(/<\s*\/?\s*message\s*>/gi)).toHaveLength(2);
    expect(fenced).toContain("&lt; /message>");
    expect(fenced).toContain("&lt;/ message>");
    expect(fenced).toContain("&lt;\n/message>");
  });

  test("leaves other tags and longer tag names alone", () => {
    const fenced = fenceAsData("<b>x</b> <messages>", "message");
    expect(fenced).toBe("<message>\n<b>x</b> <messages>\n</message>");
  });
});
