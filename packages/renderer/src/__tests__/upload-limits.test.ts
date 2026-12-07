import { describe, expect, test } from "bun:test";
import { FileTooLargeError, FileTypeRejectedError } from "../upload-error-key.ts";
import {
  assertPickedFileAllowed,
  matchesAccept,
  maxSizeBytes,
  spacedSize,
} from "../upload-limits.ts";

describe("maxSizeBytes", () => {
  test("reads the endpoint's size format", () => {
    expect(maxSizeBytes("10MB")).toBe(10 * 1024 * 1024);
    expect(maxSizeBytes("500 kb")).toBe(500 * 1024);
    expect(maxSizeBytes("1.5gb")).toBe(1.5 * 1024 * 1024 * 1024);
  });

  test("a string outside that format has no limit to enforce", () => {
    expect(maxSizeBytes("big")).toBeUndefined();
  });
});

describe("matchesAccept", () => {
  test("matches by extension, MIME type and MIME wildcard", () => {
    expect(matchesAccept({ name: "A.PDF", type: "" }, ["pdf"])).toBe(true);
    expect(matchesAccept({ name: "a", type: "image/png" }, ["image/*"])).toBe(true);
    expect(matchesAccept({ name: "a.png", type: "image/png" }, ["application/pdf"])).toBe(false);
    expect(matchesAccept({ name: "a.png", type: "image/png" }, undefined)).toBe(true);
  });
});

describe("assertPickedFileAllowed", () => {
  test("refuses a wrong type and an oversize file, lets a fitting one pass", () => {
    const limits = { accept: ["pdf"], maxSize: "1MB" };
    expect(() =>
      assertPickedFileAllowed({ name: "a.png", mimeType: "image/png", size: 1 }, limits),
    ).toThrow(FileTypeRejectedError);
    expect(() => assertPickedFileAllowed({ name: "a.pdf", size: 2 * 1024 * 1024 }, limits)).toThrow(
      FileTooLargeError,
    );
    expect(() => assertPickedFileAllowed({ name: "a.pdf", size: 1024 }, limits)).not.toThrow();
  });
});

describe("spacedSize", () => {
  test("puts a space between number and unit", () => {
    expect(spacedSize("10MB")).toBe("10 MB");
  });
});
