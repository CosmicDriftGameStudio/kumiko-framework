import { ownPropertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { hasOnlySoundTracks } from "./iso-bmff-tracks.ts";
import { readZipEntryNames } from "./zip-entry-names.ts";

// Magic-byte signatures for the subset of the extension whitelist that has
// a reliable binary signature. Used both at upload time (validateFileContent)
// and at serve time (resolveServedContentType) — never trust the stored/
// client-declared mimeType for Content-Type on its own, sniff the actual
// bytes instead. Types without a stable signature (svg, txt, csv, json, md)
// and anything that matches none of these fall back to
// application/octet-stream in resolveServedContentType below — this also
// guarantees text/html and image/svg+xml are never served inline, even for
// an honestly-declared upload.
export const AUDIO_MP4_MIME_TYPE = "audio/mp4";
const PDF_MIME_TYPE = "application/pdf";
export const DOCX_MIME_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

const MAGIC_BYTE_SIGNATURES: ReadonlyArray<{
  readonly mimeType: string;
  readonly matches: (bytes: Uint8Array) => boolean;
}> = [
  {
    mimeType: "image/png",
    matches: (bytes) => startsWithBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  },
  { mimeType: "image/jpeg", matches: (bytes) => startsWithBytes(bytes, [0xff, 0xd8, 0xff]) },
  {
    mimeType: "image/gif",
    matches: (bytes) => startsWithAscii(bytes, "GIF87a") || startsWithAscii(bytes, "GIF89a"),
  },
  {
    mimeType: "image/webp",
    matches: (bytes) => startsWithAscii(bytes, "RIFF") && startsWithAscii(bytes, "WEBP", 8),
  },
  {
    mimeType: "image/tiff",
    matches: (bytes) =>
      startsWithBytes(bytes, [0x49, 0x49, 0x2a, 0x00]) ||
      startsWithBytes(bytes, [0x4d, 0x4d, 0x00, 0x2a]),
  },
  { mimeType: "image/avif", matches: (bytes) => sniffIsoBmffImageType(bytes) === "image/avif" },
  { mimeType: "image/heic", matches: (bytes) => sniffIsoBmffImageType(bytes) === "image/heic" },
  { mimeType: "image/heif", matches: (bytes) => sniffIsoBmffImageType(bytes) === "image/heif" },
  // After the image rows: a file listing a still-image brand stays an image.
  { mimeType: AUDIO_MP4_MIME_TYPE, matches: (bytes) => sniffIsoBmffIsAudio(bytes) },
  // Full 8-byte OLE Compound File signature — legacy .doc/.xls/.ppt share it,
  // so any OLE file sniffs as msword regardless of which one it really is.
  {
    mimeType: "application/msword",
    matches: (bytes) => startsWithBytes(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
  },
  // ZIP local-file-header signature — .docx/.xlsx/.pptx/plain .zip all share
  // it; same caveat as OLE above.
  {
    mimeType: DOCX_MIME_TYPE,
    matches: (bytes) => startsWithBytes(bytes, [0x50, 0x4b, 0x03, 0x04]),
  },
  // Last, so a file with an exact signature at byte 0 never sniffs as PDF from an embedded header.
  { mimeType: PDF_MIME_TYPE, matches: hasPdfHeader },
];

const PDF_HEADER = "%PDF-";
// Acrobat accepts the header anywhere in the first 1024 bytes, and some scanner and ERP exports
// write bytes before it; requiring offset 0 rejected PDFs every reader opens.
const PDF_HEADER_SEARCH_BYTES = 1024;

function hasPdfHeader(bytes: Uint8Array): boolean {
  const lastOffset = Math.min(bytes.length - PDF_HEADER.length, PDF_HEADER_SEARCH_BYTES - 1);
  for (let offset = 0; offset <= lastOffset; offset++) {
    if (startsWithAscii(bytes, PDF_HEADER, offset)) return true;
  }
  return false;
}

// The longest MAGIC_BYTE_SIGNATURES check is the PDF header search. The serve path sniffs only
// this prefix, so no check may read past it.
export const SNIFF_PREFIX_BYTE_COUNT = PDF_HEADER_SEARCH_BYTES + PDF_HEADER.length - 1;

// 16 bytes of ftyp header plus 12 compatible brands: Apple's HEIC writer uses 36 bytes and an
// animated AVIF 44.
const ISO_BMFF_BRAND_SCAN_BYTES = 64;

const ISO_BMFF_MAJOR_BRAND_OFFSET = 8;
const ISO_BMFF_COMPATIBLE_BRANDS_OFFSET = 16;
const ISO_BMFF_BRAND_LENGTH = 4;

const AVIF_BRANDS: ReadonlySet<string> = new Set(["avif", "avis"]);
const HEIC_BRANDS: ReadonlySet<string> = new Set(["heic", "heix", "heim", "heis"]);
const HEIF_BRAND = "mif1";
const AUDIO_BRANDS: ReadonlySet<string> = new Set(["M4A ", "M4B "]);

export function readIsoBmffBrands(bytes: Uint8Array): readonly string[] {
  if (!startsWithAscii(bytes, "ftyp", 4)) return [];
  if (bytes.length < ISO_BMFF_MAJOR_BRAND_OFFSET + ISO_BMFF_BRAND_LENGTH) return [];
  const brandAt = (offset: number): string =>
    String.fromCharCode(...bytes.subarray(offset, offset + ISO_BMFF_BRAND_LENGTH));
  const brands = [brandAt(ISO_BMFF_MAJOR_BRAND_OFFSET)];
  const boxSize = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0);
  const end = Math.min(boxSize, bytes.length, ISO_BMFF_BRAND_SCAN_BYTES);
  for (
    let offset = ISO_BMFF_COMPATIBLE_BRANDS_OFFSET;
    offset + ISO_BMFF_BRAND_LENGTH <= end;
    offset += ISO_BMFF_BRAND_LENGTH
  ) {
    brands.push(brandAt(offset));
  }
  return brands;
}

// mp4, mov, m4a and 3gp share the container and differ only in their brands, so a file is an
// image only when it lists a still-image brand. The sequence brands hevc, hevx and msf1 belong
// to image/heic-sequence and image/heif-sequence and do not count on their own.
function sniffIsoBmffImageType(bytes: Uint8Array): string | null {
  const brands = readIsoBmffBrands(bytes);
  if (brands.some((brand) => AVIF_BRANDS.has(brand))) return "image/avif";
  if (brands.some((brand) => HEIC_BRANDS.has(brand))) return "image/heic";
  if (brands.includes(HEIF_BRAND)) return "image/heif";
  return null;
}

// mp4 and mov carry no audio brand, so only files that declare themselves m4a or m4b match.
function sniffIsoBmffIsAudio(bytes: Uint8Array): boolean {
  return readIsoBmffBrands(bytes).some((brand) => AUDIO_BRANDS.has(brand));
}

// Android's recorder writes the generic mp4 brands, so a recording there is told apart from a
// video only by its tracks. Reads the whole file, hence not part of MAGIC_BYTE_SIGNATURES, which
// the serve path runs on a prefix.
export function sniffUploadMimeType(bytes: Uint8Array): string | null {
  const sniffed = sniffMimeType(bytes);
  if (sniffed !== null || readIsoBmffBrands(bytes).length === 0) return sniffed;
  return hasOnlySoundTracks(bytes) ? AUDIO_MP4_MIME_TYPE : null;
}

// ZIP entry names are stored uncompressed in the local and central headers,
// so a byte search finds the docx part directory without unzipping. The main
// part is resolved via _rels/.rels and may be named e.g. word/document2.xml.
export const DOCX_PART_PREFIX = "word/";

export function hasDocxPart(zipBytes: Uint8Array): boolean {
  const names = readZipEntryNames(zipBytes);
  return names?.some((name) => name.startsWith(DOCX_PART_PREFIX)) ?? false;
}

function startsWithBytes(bytes: Uint8Array, signature: readonly number[]): boolean {
  if (bytes.length < signature.length) return false;
  return signature.every((byte, i) => bytes[i] === byte);
}

function startsWithAscii(bytes: Uint8Array, ascii: string, offset = 0): boolean {
  if (bytes.length < offset + ascii.length) return false;
  for (let i = 0; i < ascii.length; i++) {
    if (bytes[offset + i] !== ascii.charCodeAt(i)) return false;
  }
  return true;
}

/**
 * Canonical MIME type for a known binary magic-byte signature (png, jpeg,
 * gif, webp, tiff, avif, heic, heif, pdf, OLE, ZIP), or null for everything else — text formats
 * (csv, txt, json, svg, md) have no signature and always return null. Every
 * OLE Compound File (.doc/.xls/.ppt) returns "application/msword" and every
 * ZIP (.docx/.xlsx/.pptx/.zip) returns the docx MIME — callers can't tell
 * those apart by bytes alone.
 */
export function sniffMimeType(bytes: Uint8Array): string | null {
  return MAGIC_BYTE_SIGNATURES.find((signature) => signature.matches(bytes))?.mimeType ?? null;
}

export function hasByteSignature(mimeType: string): boolean {
  return MAGIC_BYTE_SIGNATURES.some((signature) => signature.mimeType === mimeType);
}

// Text formats must not be refused for quoting a PDF header in a cell, so PDF counts only at byte 0 here.
export function sniffSignatureAtStart(bytes: Uint8Array): string | null {
  const found = MAGIC_BYTE_SIGNATURES.find((signature) =>
    signature.mimeType === PDF_MIME_TYPE
      ? startsWithAscii(bytes, PDF_HEADER)
      : signature.matches(bytes),
  );
  return found?.mimeType ?? null;
}

// Strips a `; charset=…`-style suffix and trims/lowercases — the one
// normalization every mimeType comparison needs before comparing values.
export function normalizeMimeType(mimeType: string): string {
  return mimeType.toLowerCase().split(";")[0]?.trim() ?? "";
}

// image/jpg is not a registered IANA type but the extension whitelist
// accepts it as a jpg alias — sniffMimeType only ever returns the canonical
// image/jpeg, so without this a legitimately-declared "image/jpg" upload
// would mismatch its own sniffed type and get needlessly downgraded.
const DECLARED_MIME_ALIASES: Readonly<Record<string, string>> = {
  "image/jpg": "image/jpeg",
  // Bun's formData() names a part's type after its file extension, so every .m4a upload arrives
  // as audio/x-m4a, whatever the client declared.
  "audio/x-m4a": AUDIO_MP4_MIME_TYPE,
  "audio/m4a": AUDIO_MP4_MIME_TYPE,
};

export function canonicalDeclaredMimeType(normalizedMimeType: string): string {
  return ownPropertyOf(DECLARED_MIME_ALIASES, normalizedMimeType) ?? normalizedMimeType;
}

const MEDIA_MIME_TYPE = /^(audio|video)\/[a-z0-9][a-z0-9.+-]*$/;

// The Content-Type a served file's bytes are safe to go out with. Bytes that
// don't sniff as one of the known-safe binary signatures (including
// svg/html/text formats, which have no reliable magic bytes) always
// downgrade to application/octet-stream. Bytes that DO sniff safely still
// downgrade unless the sniffed type matches what was declared at upload —
// a mismatch (e.g. real PNG bytes uploaded as "text/html") is itself a
// spoofing signal and is never trusted enough to pick a Content-Type from,
// even one that would otherwise be harmless.
export function resolveServedContentType(bytes: Uint8Array, declaredMimeType: string): string {
  const declared = canonicalDeclaredMimeType(normalizeMimeType(declaredMimeType));
  const sniffed = sniffMimeType(bytes);
  if (!sniffed) {
    // Audio/video containers (mp3, wav, ogg, mp4 video) have no signature in the table, but
    // players such as AVPlayer refuse octet-stream; they are not active content under nosniff.
    // Bytes that open like markup stay octet-stream so a relabelled HTML/SVG never goes out as media.
    const isMarkup = new TextDecoder().decode(bytes.subarray(0, 64)).trimStart().startsWith("<");
    return MEDIA_MIME_TYPE.test(declared) && !isMarkup ? declared : "application/octet-stream";
  }
  return sniffed === declared ? sniffed : "application/octet-stream";
}
