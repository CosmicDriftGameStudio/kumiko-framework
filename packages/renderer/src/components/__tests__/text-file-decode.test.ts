import { describe, expect, test } from "bun:test";
import { countTextLines, decodeTextFile } from "../text-file-decode.ts";

function bytesOf(...values: number[]): ArrayBuffer {
  return new Uint8Array(values).buffer;
}

describe("decodeTextFile", () => {
  test("reads UTF-8 with umlauts", () => {
    const buffer = new TextEncoder().encode("Müller;Köln").buffer as ArrayBuffer;
    expect(decodeTextFile(buffer)).toEqual({ ok: true, text: "Müller;Köln" });
  });

  test("drops a UTF-8 byte order mark", () => {
    expect(decodeTextFile(bytesOf(0xef, 0xbb, 0xbf, 0x61))).toEqual({ ok: true, text: "a" });
  });

  test("refuses Latin-1 text with an umlaut", () => {
    expect(decodeTextFile(bytesOf(0x4d, 0xfc, 0x6c, 0x6c, 0x65, 0x72)).ok).toBe(false);
  });

  test("refuses UTF-16 in both byte orders", () => {
    expect(decodeTextFile(bytesOf(0xff, 0xfe, 0x61, 0x00)).ok).toBe(false);
    expect(decodeTextFile(bytesOf(0xfe, 0xff, 0x00, 0x61)).ok).toBe(false);
  });
});

describe("countTextLines", () => {
  test("counts non-blank lines whatever the line ending", () => {
    expect(countTextLines("a\r\nb\nc\r\n\r\n")).toBe(3);
    expect(countTextLines("")).toBe(0);
  });
});
