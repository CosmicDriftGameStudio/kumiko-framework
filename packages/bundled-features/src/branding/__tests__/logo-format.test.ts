import { describe, expect, test } from "bun:test";
import { isLogoMimeType, sniffLogoMimeType } from "../logo-format.ts";

const ascii = (text: string) => [...text].map((char) => char.charCodeAt(0));

describe("sniffLogoMimeType", () => {
  test("recognises PNG by its signature", () => {
    expect(sniffLogoMimeType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d]))).toBe("image/png");
  });

  test("recognises JPEG by its signature", () => {
    expect(sniffLogoMimeType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
  });

  test("recognises WebP by RIFF at offset 0 and WEBP at offset 8", () => {
    const bytes = new Uint8Array([...ascii("RIFF"), 0, 0, 0, 0, ...ascii("WEBP"), 0]);
    expect(sniffLogoMimeType(bytes)).toBe("image/webp");
  });

  test("a RIFF file that is not WebP is no logo", () => {
    const bytes = new Uint8Array([...ascii("RIFF"), 0, 0, 0, 0, ...ascii("WAVE"), 0]);
    expect(sniffLogoMimeType(bytes)).toBeNull();
  });

  test("a buffer shorter than any signature is no logo", () => {
    expect(sniffLogoMimeType(new Uint8Array([0x89, 0x50, 0x4e]))).toBeNull();
    expect(sniffLogoMimeType(new Uint8Array([]))).toBeNull();
  });

  test("SVG text is no logo", () => {
    expect(sniffLogoMimeType(new Uint8Array(ascii("<svg xmlns=...")))).toBeNull();
  });
});

describe("isLogoMimeType", () => {
  test("accepts png, jpeg and webp only", () => {
    expect(isLogoMimeType("image/png")).toBe(true);
    expect(isLogoMimeType("image/jpeg")).toBe(true);
    expect(isLogoMimeType("image/webp")).toBe(true);
    expect(isLogoMimeType("image/svg+xml")).toBe(false);
  });
});
