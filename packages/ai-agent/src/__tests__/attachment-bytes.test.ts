import { describe, expect, test } from "bun:test";
import { attachmentBytesMatchMimeType } from "../attachment-store.ts";

const pdfBytes = Buffer.from("%PDF-1.4\n");
const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
const gifBytes = Buffer.from("GIF89a");
const webpBytes = Buffer.from("RIFF....WEBP");
const zipBytes = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
const oleBytes = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

describe("attachmentBytesMatchMimeType", () => {
  test("matches each binary type's own signature", () => {
    expect(attachmentBytesMatchMimeType("application/pdf", pdfBytes)).toBe(true);
    expect(attachmentBytesMatchMimeType("image/png", pngBytes)).toBe(true);
    expect(attachmentBytesMatchMimeType("image/jpeg", jpegBytes)).toBe(true);
    expect(attachmentBytesMatchMimeType("image/gif", gifBytes)).toBe(true);
    expect(attachmentBytesMatchMimeType("image/webp", webpBytes)).toBe(true);
    expect(
      attachmentBytesMatchMimeType(
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        zipBytes,
      ),
    ).toBe(true);
    expect(attachmentBytesMatchMimeType("application/msword", oleBytes)).toBe(true);
  });

  test("rejects bytes that sniff as a different binary type", () => {
    expect(attachmentBytesMatchMimeType("image/jpeg", pngBytes)).toBe(false);
    expect(attachmentBytesMatchMimeType("application/msword", zipBytes)).toBe(false);
    expect(
      attachmentBytesMatchMimeType(
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        oleBytes,
      ),
    ).toBe(false);
    expect(attachmentBytesMatchMimeType("image/png", new Uint8Array())).toBe(false);
  });

  test("checks text/plain and text/csv via UTF-8 validity, not sniffing", () => {
    expect(attachmentBytesMatchMimeType("text/plain", Buffer.from("hello world"))).toBe(true);
    expect(attachmentBytesMatchMimeType("text/csv", Buffer.from("a,b\n1,2\n"))).toBe(true);
    const invalidUtf8 = new Uint8Array([0xff, 0xfe, 0xfd]);
    expect(attachmentBytesMatchMimeType("text/plain", invalidUtf8)).toBe(false);
    expect(attachmentBytesMatchMimeType("text/csv", invalidUtf8)).toBe(false);
  });
});
