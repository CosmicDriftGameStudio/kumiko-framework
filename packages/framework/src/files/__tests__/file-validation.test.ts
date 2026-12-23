import { describe, expect, test } from "bun:test";
import { expectErrorIncludes, zipWithEntries } from "@cosmicdrift/kumiko-testing/helpers";
import { resolveUploadMimeType, validateFile, validateFileContent } from "../file-validation.ts";
import { sniffMimeType } from "../mime-sniffing.ts";
import { parseMaxSize } from "../types.ts";
import { DOCX_MIME, oleBytes, paddedBytes, pngBytes, textBytes } from "./files-stage.ts";

const docxBytes = zipWithEntries("word/document.xml");
const plainBytes = textBytes("just plain text, not any binary format");
const csvBytes = textBytes("name,age\nAda,36\n");
const EXCEL_MIME = "application/vnd.ms-excel";

function expectContentMismatch(
  result: ReturnType<typeof validateFileContent> | ReturnType<typeof resolveUploadMimeType>,
): void {
  expect(result.kind).toBe("rejected");
  expectErrorIncludes(result.kind === "rejected" ? result.error : null, "content_mismatch");
}

describe("parseMaxSize", () => {
  test.each([
    ["1kb", 1024],
    ["2mb", 2 * 1024 * 1024],
    ["1gb", 1024 * 1024 * 1024],
  ])("%s is %d bytes", (size, bytes) => {
    expect(parseMaxSize(size)).toBe(bytes);
  });

  test.each(["abc", "10"])("refuses %s", (size) => {
    expect(() => parseMaxSize(size)).toThrow();
  });
});

describe("validateFile", () => {
  test.each([
    ["big.pdf", "application/pdf", 3 * 1024 * 1024, { maxSize: "2mb" }, "file_too_large"],
    ["doc.exe", "application/exe", 100, { accept: ["pdf", "jpg"] }, "invalid_file_type"],
    ["sneaky.jpg", "application/pdf", 500, { accept: ["jpg", "png"] }, "mime_mismatch"],
    // the excel alias is csv-only
    ["photo.jpg", EXCEL_MIME, 100, { accept: ["jpg"] }, "mime_mismatch"],
    // a property every object has is no known type
    ["photo.jpg", "constructor", 100, { accept: ["jpg"] }, "mime_mismatch"],
  ])("rejects %s declared as %s", (fileName, mimeType, size, options, code) => {
    expectErrorIncludes(validateFile({ fileName, mimeType, size }, options), code);
  });

  test.each([
    ["photo.jpg", "image/jpeg", 500_000, { maxSize: "2mb", accept: ["jpg", "png"] }],
    ["a.jpg", "image/jpeg", 100, { accept: ["jpg"] }],
    ["a.jpg", "image/jpg", 100, { accept: ["jpg"] }],
    ["report.doc", "application/msword", 28, { accept: ["doc", "docx"] }],
    ["report.docx", DOCX_MIME, docxBytes.length, { accept: ["doc", "docx"] }],
    ["x.constructor", "application/octet-stream", 10, { accept: ["constructor"] }],
    ["data.csv", EXCEL_MIME, 100, { accept: ["csv"] }],
  ])("accepts %s as %s", (fileName, mimeType, size, options) => {
    expect(validateFile({ fileName, mimeType, size }, options)).toBeNull();
  });
});

test.each([
  ["gif", textBytes(`GIF89a${"x".repeat(20)}`), "image/gif"],
  ["webp", paddedBytes(textBytes("RIFF\0\0\0\0WEBP"), 32), "image/webp"],
  ["pdf", textBytes(`%PDF-1.4${"x".repeat(20)}`), "application/pdf"],
  ["doc (OLE)", oleBytes, "application/msword"],
  ["docx (ZIP)", docxBytes, DOCX_MIME],
  ["unrecognized bytes", new Uint8Array([0x00, 0x01, 0x02]), null],
  ["too-short text", textBytes("hello world"), null],
])("sniffMimeType on %s", (_name, bytes, expected) => {
  expect(sniffMimeType(bytes)).toBe(expected);
});

describe("validateFileContent", () => {
  test.each([
    ["report.doc", oleBytes],
    ["report.docx", docxBytes],
    // no magic-byte signature, so left unchecked
    ["data.csv", plainBytes],
    ["notes.txt", plainBytes],
    ["readme.md", plainBytes],
    ["data.json", plainBytes],
    ["logo.svg", plainBytes],
    ["file.unknownext", plainBytes],
    // prototype-property extensions are unknown, not a crash
    ["evil.constructor", oleBytes],
    ["evil.__proto__", oleBytes],
    ["evil.toString", oleBytes],
  ])("is ok for %s", (fileName, bytes) => {
    expect(validateFileContent(fileName, bytes)).toEqual({ kind: "ok" });
  });

  test.each([
    [
      "a ZIP without a word/ entry",
      "report.docx",
      textBytes("PK\x03\x04xl/workbook.xml"),
      ["docx"],
    ],
    ["text as .doc", "fake.doc", plainBytes, undefined],
    ["text as .docx", "fake.docx", plainBytes, undefined],
    ["text as .pdf", "fake.pdf", plainBytes, undefined],
  ])("reports content_mismatch: %s", (_name, fileName, bytes, accept) => {
    expectContentMismatch(validateFileContent(fileName, bytes, accept));
  });

  test.each([
    ["PNG as .jpg, png not in accept", "photo.jpg", pngBytes(), ["jpg"]],
    ["a format outside accept", "photo.jpg", textBytes("%PDF-1.4 minimal"), ["jpg", "png"]],
    ["a renamed OLE binary as .csv", "data.csv", oleBytes, ["csv"]],
  ])("rejects %s", (_name, fileName, bytes, accept) => {
    expect(validateFileContent(fileName, bytes, accept).kind).toBe("rejected");
  });

  // No accept list (or an empty one) means there is no restriction to widen.
  test.each([
    ["png in accept", ["jpg", "png"]],
    ["no accept list", undefined],
    ["an empty accept list", []],
  ])("normalizes PNG bytes uploaded as .jpg with %s", (_name, accept) => {
    expect(validateFileContent("photo.jpg", pngBytes(), accept)).toEqual({
      kind: "normalized",
      extension: "png",
      mimeType: "image/png",
    });
  });
});

describe("resolveUploadMimeType", () => {
  test.each([
    ["data.csv", EXCEL_MIME, csvBytes, "text/csv"],
    ["data.csv", "Application/VND.MS-EXCEL; charset=utf-8", csvBytes, "text/csv"],
    ["data.csv", "text/plain", csvBytes, "text/plain"],
    // the alias is csv-only
    ["data.xls", EXCEL_MIME, oleBytes, EXCEL_MIME],
    // prototype properties never resolve as an alias
    ["x.constructor", "name", csvBytes, "name"],
    ["data.csv", "constructor", csvBytes, "constructor"],
  ])("%s declared as %s resolves", (fileName, declared, bytes, mimeType) => {
    expect(resolveUploadMimeType(fileName, declared, bytes)).toEqual({ kind: "ok", mimeType });
  });

  test.each([
    ["a real OLE binary", oleBytes],
    ["a ZIP container (.xlsx)", docxBytes],
  ])("rejects a .csv declared as excel whose bytes are %s", (_name, bytes) => {
    expectContentMismatch(resolveUploadMimeType("data.csv", EXCEL_MIME, bytes));
  });
});
