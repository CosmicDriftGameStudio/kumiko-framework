import { describe, expect, test } from "bun:test";
import { resolveContentType } from "../resolve-content-type.ts";

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);
const OCTET = "application/octet-stream";

describe("resolveContentType", () => {
  test("octet-stream XML resolves to application/xml", () => {
    const bytes = encode('<?xml version="1.0"?><Invoice/>');
    expect(resolveContentType({ declared: OCTET, bytes, filename: "invoice" })).toBe(
      "application/xml",
    );
  });

  test("XML behind a BOM and whitespace, without declaration, is still XML", () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...encode("  \n<Invoice><a/></Invoice>")]);
    expect(resolveContentType({ declared: "", bytes, filename: undefined })).toBe(
      "application/xml",
    );
  });

  test("an m4a recording resolves to audio/mp4 by its ftyp brand and by its extension", () => {
    const m4aFtyp = Uint8Array.from(
      Buffer.from("0000001c667479704d344120000002004d34412069736f6d69736f32", "hex"),
    );
    expect(resolveContentType({ declared: OCTET, bytes: m4aFtyp, filename: "memo" })).toBe(
      "audio/mp4",
    );
    expect(resolveContentType({ declared: OCTET, bytes: encode("x"), filename: "memo.m4a" })).toBe(
      "audio/mp4",
    );
  });

  test("octet-stream PDF resolves to application/pdf", () => {
    const bytes = encode("%PDF-1.7\n...");
    expect(resolveContentType({ declared: OCTET, bytes, filename: "scan.bin" })).toBe(
      "application/pdf",
    );
  });

  test("content wins over a misleading extension", () => {
    const bytes = encode("%PDF-1.4");
    expect(resolveContentType({ declared: OCTET, bytes, filename: "invoice.xml" })).toBe(
      "application/pdf",
    );
  });

  test("PNG, JPEG, GIF signatures resolve", () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
    const gif = encode("GIF89a...");
    expect(resolveContentType({ declared: OCTET, bytes: png, filename: "a" })).toBe("image/png");
    expect(resolveContentType({ declared: OCTET, bytes: jpeg, filename: "a" })).toBe("image/jpeg");
    expect(resolveContentType({ declared: OCTET, bytes: gif, filename: "a" })).toBe("image/gif");
  });

  test("HEIC and AVIF headers resolve, an mp4 header does not", () => {
    const fromHex = (hex: string): Uint8Array => Uint8Array.from(Buffer.from(hex, "hex"));
    const appleHeic = fromHex(
      "000000246674797068656963000000006d6966314d6950726d6961664d69484268656963",
    );
    const libheifAvif = fromHex("0000001c6674797061766966000000006d696631617669666d696166");
    const ffmpegMp4 = fromHex("000000206674797069736f6d0000020069736f6d69736f32617663316d703431");
    expect(resolveContentType({ declared: OCTET, bytes: appleHeic, filename: "IMG_0001" })).toBe(
      "image/heic",
    );
    expect(resolveContentType({ declared: OCTET, bytes: libheifAvif, filename: "IMG_0001" })).toBe(
      "image/avif",
    );
    expect(resolveContentType({ declared: OCTET, bytes: ffmpegMp4, filename: "clip" })).toBe(OCTET);
  });

  test("ZIP bytes are application/zip, not docx", () => {
    const bytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0]);
    expect(resolveContentType({ declared: OCTET, bytes, filename: "archive" })).toBe(
      "application/zip",
    );
  });

  test("unrecognised content falls back to the extension", () => {
    const bytes = encode("a,b\n1,2\n");
    expect(resolveContentType({ declared: OCTET, bytes, filename: "export.CSV" })).toBe("text/csv");
  });

  test("unknown content without a known extension stays octet-stream", () => {
    const bytes = new Uint8Array([0x00, 0x01, 0x02, 0x03]);
    expect(resolveContentType({ declared: OCTET, bytes, filename: "blob.dat" })).toBe(OCTET);
    expect(resolveContentType({ declared: undefined, bytes, filename: undefined })).toBe(OCTET);
  });

  test("binary data with a leading angle bracket is not XML", () => {
    const bytes = new Uint8Array([0x3c, 0x00, 0x3f, 0x00]);
    expect(resolveContentType({ declared: OCTET, bytes, filename: "x" })).toBe(OCTET);
  });

  test("HTML is not relabelled as XML", () => {
    const bytes = encode("<html><body>hi</body></html>");
    expect(resolveContentType({ declared: OCTET, bytes, filename: "x" })).toBe(OCTET);
  });

  test("SVG, HTML fragments and prefixed XHTML are not relabelled as XML", () => {
    const samples = [
      '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
      "<div>hello</div>",
      '<form action="/x"><input name="a"></form>',
      '<iframe src="https://example.test"></iframe>',
      '<x:html xmlns:x="http://www.w3.org/1999/xhtml"><x:body/></x:html>',
    ];
    for (const sample of samples) {
      expect(resolveContentType({ declared: OCTET, bytes: encode(sample), filename: "x" })).toBe(
        OCTET,
      );
    }
  });

  test("a prefixed non-HTML root without declaration is still XML", () => {
    const bytes = encode('<inv:Invoice xmlns:inv="urn:x"/>');
    expect(resolveContentType({ declared: OCTET, bytes, filename: "x" })).toBe("application/xml");
  });

  test("a concrete declared type is never overridden", () => {
    const pdfBytes = encode("%PDF-1.7");
    const xmlBytes = encode("<?xml version='1.0'?><a/>");
    expect(resolveContentType({ declared: "text/plain", bytes: pdfBytes, filename: "a.pdf" })).toBe(
      "text/plain",
    );
    expect(resolveContentType({ declared: "image/png", bytes: xmlBytes, filename: "a.xml" })).toBe(
      "image/png",
    );
  });

  test("declared type with parameters counts as concrete", () => {
    const bytes = encode("%PDF-1.7");
    expect(
      resolveContentType({ declared: "text/plain; charset=utf-8", bytes, filename: "a" }),
    ).toBe("text/plain; charset=utf-8");
  });
});

describe("resolveContentType with an embedded PDF header", () => {
  test("XML quoting %PDF- in its prolog stays XML", () => {
    const xml = encode('<?xml version="1.0"?><!-- %PDF- --><nfeProc/>');
    expect(resolveContentType({ declared: OCTET, bytes: xml, filename: "a.xml" })).toBe(
      "application/xml",
    );
  });

  test("a PDF with bytes before the header resolves to application/pdf", () => {
    const pdf = encode("\r\n\r\n%PDF-1.4 body");
    expect(resolveContentType({ declared: OCTET, bytes: pdf, filename: undefined })).toBe(
      "application/pdf",
    );
  });
});
