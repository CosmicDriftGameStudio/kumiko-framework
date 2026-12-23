import { describe, expect, test } from "bun:test";
import {
  validateFile,
  validateFileContent,
  validateFileHead,
  verifyDeclaredMimeType,
} from "../file-validation.ts";
import {
  resolveServedContentType,
  SNIFF_PREFIX_BYTE_COUNT,
  sniffMimeType,
} from "../mime-sniffing.ts";
import { DEFAULT_IMAGE_FIELD_ACCEPT } from "../types.ts";

const fromHex = (hex: string): Uint8Array => Uint8Array.from(Buffer.from(hex, "hex"));

// ftyp boxes copied from real encoder output
const APPLE_HEIC = fromHex(
  "000000246674797068656963000000006d6966314d6950726d6961664d69484268656963",
);
const APPLE_AVIF = fromHex("000000206674797061766966000000004d695072617669666d6961666d696631");
const LIBHEIF_AVIF = fromHex("0000001c6674797061766966000000006d696631617669666d696166");
const FFMPEG_ANIMATED_AVIF = fromHex(
  "0000002c66747970617669730000000061766973617669666d73663169736f386d6966316d6961664d413142",
);
const FFMPEG_MP4 = fromHex("000000206674797069736f6d0000020069736f6d69736f32617663316d703431");
const FFMPEG_MOV = fromHex("0000001466747970717420200000020071742020");
const FFMPEG_M4A = fromHex("0000001c667479704d344120000002004d34412069736f6d69736f32");

const encoder = new TextEncoder();
const HTML_BYTES = encoder.encode("<html></html>");
const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]);

function ftypBox(
  majorBrand: string,
  compatibleBrands: readonly string[],
  boxSize?: number,
): Uint8Array {
  const size = 16 + compatibleBrands.length * 4;
  const box = new Uint8Array(size);
  new DataView(box.buffer).setUint32(0, boxSize ?? size);
  box.set(encoder.encode("ftyp"), 4);
  box.set(encoder.encode(majorBrand), 8);
  box.set(encoder.encode(compatibleBrands.join("")), 16);
  return box;
}

const brandCases: readonly [string, Uint8Array, string | null][] = [
  ["mif1 major, heic compatible", ftypBox("mif1", ["mif1", "heic"]), "image/heic"],
  ["heix major", ftypBox("heix", ["mif1", "heix"]), "image/heic"],
  ["msf1 major with heic", ftypBox("msf1", ["msf1", "mif1", "heic", "hevc"]), "image/heic"],
  ["mif1 only", ftypBox("mif1", ["mif1", "miaf"]), "image/heif"],
  ["mif1 with avif", ftypBox("mif1", ["mif1", "avif", "miaf"]), "image/avif"],
  ["hevc sequence only", ftypBox("hevc", ["hevc", "msf1"]), null],
  ["msf1 sequence only", ftypBox("msf1", ["msf1", "iso8"]), null],
  ["mp42 with hvc1", ftypBox("mp42", ["mp42", "isom", "hvc1"]), null],
];

const boundaryCases: readonly [string, Uint8Array, string | null][] = [
  ["brand beyond the box size", ftypBox("isom", ["isom", "heic"], 20), null],
  [
    "12th compatible brand",
    ftypBox("isom", [...Array<string>(11).fill("xxxx"), "heic"]),
    "image/heic",
  ],
  ["13th compatible brand", ftypBox("isom", [...Array<string>(12).fill("xxxx"), "heic"]), null],
  ["truncated to 8 bytes", APPLE_HEIC.subarray(0, 8), null],
  ["truncated to 12 bytes", APPLE_HEIC.subarray(0, 12), "image/heic"],
];

describe("sniffMimeType for ISO-BMFF", () => {
  test("real still-image headers are recognised", () => {
    expect(sniffMimeType(APPLE_HEIC)).toBe("image/heic");
    expect(sniffMimeType(APPLE_AVIF)).toBe("image/avif");
    expect(sniffMimeType(LIBHEIF_AVIF)).toBe("image/avif");
    expect(sniffMimeType(FFMPEG_ANIMATED_AVIF)).toBe("image/avif");
  });

  test("video and audio in the same container are not images", () => {
    expect(sniffMimeType(FFMPEG_MP4)).toBeNull();
    expect(sniffMimeType(FFMPEG_MOV)).toBeNull();
    expect(sniffMimeType(FFMPEG_M4A)?.startsWith("image/")).toBe(false);
  });

  test("only an M4A or M4B brand makes the container audio", () => {
    expect(sniffMimeType(FFMPEG_M4A)).toBe("audio/mp4");
    expect(sniffMimeType(ftypBox("isom", ["isom", "M4B "]))).toBe("audio/mp4");
    expect(sniffMimeType(FFMPEG_MP4)).toBeNull();
  });

  test("a still-image brand wins over an audio brand", () => {
    expect(sniffMimeType(ftypBox("mif1", ["mif1", "heic", "M4A "]))).toBe("image/heic");
  });

  test.each(brandCases)("brand table: %s", (_name, bytes, expected) => {
    expect(sniffMimeType(bytes)).toBe(expected);
  });

  test.each(boundaryCases)("boundary: %s", (_name, bytes, expected) => {
    expect(sniffMimeType(bytes)).toBe(expected);
  });

  test("the serve-path prefix gives the same result as the whole file", () => {
    const all = [
      APPLE_HEIC,
      APPLE_AVIF,
      LIBHEIF_AVIF,
      FFMPEG_ANIMATED_AVIF,
      FFMPEG_MP4,
      FFMPEG_MOV,
      FFMPEG_M4A,
      ...brandCases.map(([, bytes]) => bytes),
      ...boundaryCases.map(([, bytes]) => bytes),
    ];
    for (const bytes of all) {
      expect(sniffMimeType(bytes)).toBe(sniffMimeType(bytes.subarray(0, SNIFF_PREFIX_BYTE_COUNT)));
    }
  });
});

describe("validateFileContent for heic, heif and avif", () => {
  test("an mp4 named .heic is rejected as content_mismatch", () => {
    const result = validateFileContent("clip.heic", FFMPEG_MP4, DEFAULT_IMAGE_FIELD_ACCEPT);
    expect(result.kind).toBe("rejected");
    expect(result.kind === "rejected" ? result.error : "").toContain("content_mismatch");
  });

  test("HTML named .avif is rejected", () => {
    expect(validateFileContent("page.avif", HTML_BYTES, DEFAULT_IMAGE_FIELD_ACCEPT).kind).toBe(
      "rejected",
    );
  });

  test("matching bytes are ok", () => {
    expect(validateFileContent("photo.heic", APPLE_HEIC, DEFAULT_IMAGE_FIELD_ACCEPT)).toEqual({
      kind: "ok",
    });
    expect(validateFileContent("photo.heif", APPLE_HEIC, DEFAULT_IMAGE_FIELD_ACCEPT)).toEqual({
      kind: "ok",
    });
    expect(validateFileContent("photo.avif", LIBHEIF_AVIF, DEFAULT_IMAGE_FIELD_ACCEPT)).toEqual({
      kind: "ok",
    });
  });

  test("other image bytes under .heic are normalized to their real type", () => {
    expect(validateFileContent("photo.heic", JPEG_BYTES, DEFAULT_IMAGE_FIELD_ACCEPT)).toEqual({
      kind: "normalized",
      extension: "jpg",
      mimeType: "image/jpeg",
    });
    expect(validateFileContent("photo.heic", APPLE_AVIF, DEFAULT_IMAGE_FIELD_ACCEPT)).toEqual({
      kind: "normalized",
      extension: "avif",
      mimeType: "image/avif",
    });
  });

  test("heic bytes on a png-only field are rejected", () => {
    expect(validateFileContent("photo.png", APPLE_HEIC, ["png"]).kind).toBe("rejected");
  });
});

describe("m4a voice recordings", () => {
  const accept = ["m4a"];

  test("a real m4a is accepted on an m4a field and declared audio/mp4 stays", () => {
    expect(
      validateFile({ fileName: "memo.m4a", mimeType: "audio/mp4", size: 10 }, { accept }),
    ).toBeNull();
    expect(validateFileContent("memo.m4a", FFMPEG_M4A, accept)).toEqual({ kind: "ok" });
    expect(verifyDeclaredMimeType("audio/mp4", FFMPEG_M4A, accept)).toEqual({ kind: "unchanged" });
  });

  describe("recorded on Android, with the generic mp4 brands", () => {
    const box = (type: string, ...parts: readonly Uint8Array[]): Uint8Array => {
      const body = Buffer.concat([Buffer.from(type, "latin1"), ...parts]);
      const size = Buffer.alloc(4);
      size.writeUInt32BE(body.length + 4);
      return Uint8Array.from(Buffer.concat([size, body]));
    };
    const track = (handler: string): Uint8Array =>
      box(
        "trak",
        box("tkhd", new Uint8Array(20)),
        box("mdia", box("hdlr", new Uint8Array(8), encoder.encode(handler), new Uint8Array(13))),
      );
    const FTYP = ftypBox("mp42", ["isom", "mp42"]);
    const MDAT = box("mdat", new Uint8Array(2000));
    const join = (...parts: readonly Uint8Array[]) => Uint8Array.from(Buffer.concat(parts));
    const recording = join(FTYP, MDAT, box("moov", track("soun")));

    test("is accepted and served as audio/mp4", () => {
      expect(validateFileContent("memo.m4a", recording, accept)).toEqual({ kind: "ok" });
      expect(verifyDeclaredMimeType("audio/x-m4a", recording, accept)).toEqual({
        kind: "unchanged",
      });
      const prefix = recording.subarray(0, SNIFF_PREFIX_BYTE_COUNT);
      expect(resolveServedContentType(prefix, "audio/x-m4a")).toBe("audio/mp4");
    });

    test("is found with the index before the sound data too", () => {
      const indexFirst = join(FTYP, box("moov", track("soun")), MDAT);
      expect(validateFileContent("memo.m4a", indexFirst, accept)).toEqual({ kind: "ok" });
    });

    const sizeOf = (bytes: Uint8Array, size: number): Uint8Array => {
      const copy = Uint8Array.from(bytes);
      new DataView(copy.buffer).setUint32(0, size);
      return copy;
    };
    const largeMdat = join(
      fromHex("00000001"),
      encoder.encode("mdat"),
      fromHex("0000000000000018"),
      new Uint8Array(8),
    );
    test.each([
      [
        "a movie box that runs to the end of the file",
        join(FTYP, sizeOf(box("moov", track("soun")), 0)),
      ],
      ["a 64-bit box size", join(FTYP, largeMdat, box("moov", track("soun")))],
    ])("reads %s", (_name, bytes) => {
      expect(validateFileContent("memo.m4a", bytes, accept)).toEqual({ kind: "ok" });
    });

    test.each([
      ["a sound and a picture track", join(FTYP, box("moov", track("soun"), track("vide")))],
      ["only a picture track", join(FTYP, box("moov", track("vide")))],
      ["no track", join(FTYP, box("moov"))],
      ["no index", join(FTYP, MDAT)],
      ["a broken box size", join(FTYP, sizeOf(MDAT, 3), box("moov", track("soun")))],
      ["no ftyp box", box("moov", track("soun"))],
      ["an index cut off in the middle", recording.subarray(0, recording.length - 30)],
    ])("is rejected with %s", (_name, bytes) => {
      expect(validateFileContent("memo.m4a", bytes, accept).kind).toBe("rejected");
    });

    describe("seen as the head of a stream", () => {
      test("an index behind the sound data is unverifiable and not called unrecognized", () => {
        const result = validateFileHead("memo.m4a", recording.subarray(0, 600), accept);
        expect(result.kind === "rejected" ? result.error : "").toContain("stream_unverifiable");
      });

      test("an index cut off after the sound track and before the picture track is not sound-only", () => {
        const withPicture = join(FTYP, box("moov", track("soun"), track("vide")), MDAT);
        const head = withPicture.subarray(0, FTYP.length + 8 + track("soun").length + 20);
        expect(validateFileHead("memo.m4a", head, accept).kind).not.toBe("ok");
        expect(validateFileContent("memo.m4a", head, accept).kind).toBe("rejected");
      });

      test("an index in front that fits in the head is accepted", () => {
        const indexFirst = join(FTYP, box("moov", track("soun")), MDAT);
        expect(validateFileHead("memo.m4a", indexFirst.subarray(0, 400), accept)).toEqual({
          kind: "ok",
        });
      });
    });
  });

  test("a video or html named .m4a is rejected", () => {
    expect(validateFileContent("memo.m4a", FFMPEG_MP4, accept).kind).toBe("rejected");
    expect(validateFileContent("memo.m4a", HTML_BYTES, accept).kind).toBe("rejected");
  });

  test("an image under .m4a is rejected on an m4a-only field", () => {
    expect(validateFileContent("memo.m4a", JPEG_BYTES, accept).kind).toBe("rejected");
  });

  test("m4a bytes on the default image field are rejected", () => {
    expect(validateFileContent("photo.heic", FFMPEG_M4A, DEFAULT_IMAGE_FIELD_ACCEPT).kind).toBe(
      "rejected",
    );
  });

  test("audio bytes declared as audio/mp4 are served as audio/mp4, anything else as octet-stream", () => {
    expect(resolveServedContentType(FFMPEG_M4A, "audio/mp4")).toBe("audio/mp4");
    expect(resolveServedContentType(FFMPEG_M4A, "text/html")).toBe("application/octet-stream");
    expect(resolveServedContentType(HTML_BYTES, "audio/mp4")).toBe("application/octet-stream");
  });

  test.each(["audio/x-m4a", "audio/m4a"])("%s is the same type under another name", (alias) => {
    expect(resolveServedContentType(FFMPEG_M4A, alias)).toBe("audio/mp4");
    expect(resolveServedContentType(HTML_BYTES, alias)).toBe("application/octet-stream");
    expect(verifyDeclaredMimeType(alias, FFMPEG_M4A, accept)).toEqual({ kind: "unchanged" });
    expect(verifyDeclaredMimeType(alias, HTML_BYTES, accept)).toEqual({
      kind: "replaced",
      mimeType: "application/octet-stream",
    });
  });

  test("declared audio/mp4 over foreign bytes is downgraded", () => {
    expect(verifyDeclaredMimeType("audio/mp4", HTML_BYTES, accept)).toEqual({
      kind: "replaced",
      mimeType: "application/octet-stream",
    });
  });
});

describe("validateFile for heic and heif", () => {
  const options = { accept: DEFAULT_IMAGE_FIELD_ACCEPT };

  test("heic and heif take both declared types", () => {
    expect(
      validateFile({ fileName: "photo.heic", mimeType: "image/heif", size: 10 }, options),
    ).toBeNull();
    expect(
      validateFile({ fileName: "photo.heif", mimeType: "image/heic", size: 10 }, options),
    ).toBeNull();
  });

  test("a png type on .heic is a mime_mismatch", () => {
    expect(
      validateFile({ fileName: "photo.heic", mimeType: "image/png", size: 10 }, options),
    ).toContain("mime_mismatch");
  });
});

describe("verifyDeclaredMimeType for heic, heif and avif", () => {
  test("matching bytes stay unchanged", () => {
    expect(verifyDeclaredMimeType("image/heic", APPLE_HEIC)).toEqual({ kind: "unchanged" });
    expect(verifyDeclaredMimeType("image/avif", LIBHEIF_AVIF)).toEqual({ kind: "unchanged" });
  });

  test("HTML and mp4 bytes are downgraded to octet-stream", () => {
    const downgraded = { kind: "replaced", mimeType: "application/octet-stream" } as const;
    expect(verifyDeclaredMimeType("image/heic", HTML_BYTES)).toEqual(downgraded);
    expect(verifyDeclaredMimeType("image/heic", FFMPEG_MP4)).toEqual(downgraded);
  });

  test("heic bytes declared as heif are replaced with heic", () => {
    expect(verifyDeclaredMimeType("image/heif", APPLE_HEIC, DEFAULT_IMAGE_FIELD_ACCEPT)).toEqual({
      kind: "replaced",
      mimeType: "image/heic",
      extension: "heic",
    });
  });

  test("heic bytes declared as png on a png-only field are rejected", () => {
    expect(verifyDeclaredMimeType("image/png", APPLE_HEIC, ["png"]).kind).toBe("rejected");
  });
});

describe("resolveServedContentType for heic and avif", () => {
  const serve = (bytes: Uint8Array, declared: string): string =>
    resolveServedContentType(bytes.subarray(0, SNIFF_PREFIX_BYTE_COUNT), declared);

  test("agreeing bytes and type are served as the image type", () => {
    expect(serve(APPLE_HEIC, "image/heic")).toBe("image/heic");
    expect(serve(APPLE_AVIF, "image/avif")).toBe("image/avif");
  });

  test("contradicting bytes and type are served as octet-stream", () => {
    expect(serve(FFMPEG_MP4, "image/heic")).toBe("application/octet-stream");
    expect(serve(APPLE_HEIC, "image/heif")).toBe("application/octet-stream");
  });
});
