import type { TenantId } from "../engine/types/identifiers.ts";
import { hasOnlySoundTracks } from "./iso-bmff-tracks.ts";
import { readZipEntryNames } from "./zip-entry-names.ts";

// Defined next to the field types so the renderer can derive the same picker list.
export {
  DEFAULT_IMAGE_FIELD_ACCEPT,
  effectiveFileFieldAccept,
} from "@cosmicdrift/kumiko-types/file-field-accept";

// Lives here (not in file-ref-entity.ts) so engine code can name the entity without importing
// a module that calls createEntity at load time.
export const FILE_REF_ENTITY_NAME = "fileRef";

export type FileMetadata = {
  readonly fileName: string;
  readonly mimeType: string;
  readonly size: number;
};

export type {
  FileStorageProvider,
  ReadStreamRange,
  SignedUrlOptions,
  WriteStreamOptions,
} from "@cosmicdrift/kumiko-types/file-storage-provider-types";

// Providers throw this when read() finds no object for a key, so callers can tell a permanently
// missing object from transient storage errors.
export class FileObjectMissingError extends Error {
  constructor(
    readonly storageKey: string,
    message = `file object not found: ${storageKey}`,
  ) {
    super(message);
    this.name = "FileObjectMissingError";
  }
}

export type FileValidationOptions = {
  /** "10mb"-style string or a byte count. */
  readonly maxSize?: string | number | undefined;
  readonly accept?: readonly string[] | undefined;
};

export function parseMaxSize(maxSize: string): number {
  const match = maxSize.match(/^(\d+)(kb|mb|gb)$/i);
  if (!match) throw new Error(`Invalid maxSize format: "${maxSize}". Use e.g. "10mb", "500kb".`);
  const value = Number(match[1]);
  const unit = (match[2] ?? "").toLowerCase();
  switch (unit) {
    case "kb":
      return value * 1024;
    case "mb":
      return value * 1024 * 1024;
    case "gb":
      return value * 1024 * 1024 * 1024;
    default:
      throw new Error(`Unknown unit: ${unit}`);
  }
}

function extractExtension(fileName: string): string | undefined {
  const dot = fileName.lastIndexOf(".");
  if (dot === -1 || dot === fileName.length - 1) return undefined;
  return fileName.slice(dot + 1).toLowerCase();
}

// Extension → acceptable MIME-type whitelist. Backs the cheap metadata
// pre-check in validateFile AND the signature lookup in validateFileContent.
// Kept small & conservative; add entries on demand rather than importing a
// heavyweight mime DB.
const AUDIO_MP4_MIME_TYPE = "audio/mp4";

const EXTENSION_MIME_WHITELIST: Record<string, readonly string[]> = {
  jpg: ["image/jpeg", "image/jpg"],
  jpeg: ["image/jpeg", "image/jpg"],
  png: ["image/png"],
  gif: ["image/gif"],
  webp: ["image/webp"],
  avif: ["image/avif"],
  // .heic and .heif name the same container and senders mix the two types (freedesktop maps
  // both extensions to image/heif), so each extension takes both.
  heic: ["image/heic", "image/heif"],
  heif: ["image/heif", "image/heic"],
  svg: ["image/svg+xml"],
  pdf: ["application/pdf"],
  txt: ["text/plain"],
  csv: ["text/csv", "application/csv", "text/plain"],
  json: ["application/json", "text/json"],
  md: ["text/markdown", "text/plain"],
  doc: ["application/msword"],
  docx: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
  // Voice recordings of the native app: iOS and Android record m4a (AAC in an ISO-BMFF container).
  m4a: [AUDIO_MP4_MIME_TYPE, "audio/x-m4a", "audio/m4a"],
} satisfies Record<string, readonly string[]>;

// Extension → declared MIME → canonical MIME. Windows resolves .csv's upload
// MIME from Explorer's Excel file association, sending "application/vnd.ms-excel" for plain-text CSV.
const EXTENSION_MIME_ALIASES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  csv: { "application/vnd.ms-excel": "text/csv" },
};

// Object.hasOwn at both levels: a plain `in` check on `{}` resolves to
// Object.prototype members ("constructor", …) for any ext/mimeType.
function lookupMimeAlias(ext: string, normalizedMimeType: string): string | undefined {
  if (!Object.hasOwn(EXTENSION_MIME_ALIASES, ext)) return undefined;
  const aliasesForExt = EXTENSION_MIME_ALIASES[ext];
  if (!aliasesForExt || !Object.hasOwn(aliasesForExt, normalizedMimeType)) return undefined;
  return aliasesForExt[normalizedMimeType];
}

// Same hasOwn guard as lookupMimeAlias above, for the ext-keyed whitelist.
function lookupExtensionWhitelist(ext: string): readonly string[] | undefined {
  if (!Object.hasOwn(EXTENSION_MIME_WHITELIST, ext)) return undefined;
  return EXTENSION_MIME_WHITELIST[ext];
}

// Reverse of lookupExtensionWhitelist: every extension whose whitelist entry
// includes this MIME type (e.g. "image/jpeg" -> ["jpg", "jpeg"]) — backs
// validateFileContent's accept-based normalization below.
function extensionsForMimeType(mimeType: string): readonly string[] {
  return Object.entries(EXTENSION_MIME_WHITELIST)
    .filter(([, mimeTypes]) => mimeTypes.includes(mimeType))
    .map(([ext]) => ext);
}

// Magic-byte signatures for the subset of EXTENSION_MIME_WHITELIST that has
// a reliable binary signature. Used both at upload time (validateFileContent)
// and at serve time (resolveServedContentType) — never trust the stored/
// client-declared mimeType for Content-Type on its own, sniff the actual
// bytes instead. Types without a stable signature (svg, txt, csv, json, md)
// and anything that matches none of these fall back to
// application/octet-stream in resolveServedContentType below — this also
// guarantees text/html and image/svg+xml are never served inline, even for
// an honestly-declared upload.
const PDF_MIME_TYPE = "application/pdf";
const DOCX_MIME_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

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

function readIsoBmffBrands(bytes: Uint8Array): readonly string[] {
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
function sniffUploadMimeType(bytes: Uint8Array): string | null {
  const sniffed = sniffMimeType(bytes);
  if (sniffed !== null || readIsoBmffBrands(bytes).length === 0) return sniffed;
  return hasOnlySoundTracks(bytes) ? AUDIO_MP4_MIME_TYPE : null;
}

// ZIP entry names are stored uncompressed in the local and central headers,
// so a byte search finds the docx part directory without unzipping. The main
// part is resolved via _rels/.rels and may be named e.g. word/document2.xml.
const DOCX_PART_PREFIX = "word/";

function hasDocxPart(zipBytes: Uint8Array): boolean {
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
  for (const signature of MAGIC_BYTE_SIGNATURES) {
    if (signature.matches(bytes)) return signature.mimeType;
  }
  return null;
}

// Text formats must not be refused for quoting a PDF header in a cell, so PDF counts only at byte 0 here.
function sniffSignatureAtStart(bytes: Uint8Array): string | null {
  for (const signature of MAGIC_BYTE_SIGNATURES) {
    const matches =
      signature.mimeType === PDF_MIME_TYPE
        ? startsWithAscii(bytes, PDF_HEADER)
        : signature.matches(bytes);
    if (matches) return signature.mimeType;
  }
  return null;
}

// Strips a `; charset=…`-style suffix and trims/lowercases — the one
// normalization every mimeType comparison needs before comparing values.
export function normalizeMimeType(mimeType: string): string {
  return mimeType.toLowerCase().split(";")[0]?.trim() ?? "";
}

// image/jpg is not a registered IANA type but EXTENSION_MIME_WHITELIST above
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
  const normalizedDeclared = normalizeMimeType(declaredMimeType);
  const declared = DECLARED_MIME_ALIASES[normalizedDeclared] ?? normalizedDeclared;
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

export function validateFile(
  metadata: FileMetadata,
  options: FileValidationOptions,
): string | null {
  if (options.maxSize) {
    const maxBytes =
      typeof options.maxSize === "number" ? options.maxSize : parseMaxSize(options.maxSize);
    if (metadata.size > maxBytes) {
      return `file_too_large: ${metadata.size} bytes exceeds ${options.maxSize}`;
    }
  }

  if (options.accept && options.accept.length > 0) {
    const ext = extractExtension(metadata.fileName);
    if (!ext || !options.accept.includes(ext)) {
      const shownExtension = ext ? `".${ext}"` : "no extension";
      return `invalid_file_type: ${shownExtension} is not in [${options.accept.join(", ")}]`;
    }
    // Cheap metadata pre-check only: the client/runtime mimeType is no
    // evidence of file content (Bun derives it from the filename itself).
    const allowedMimes = lookupExtensionWhitelist(ext);
    if (allowedMimes && metadata.mimeType) {
      const normalized = normalizeMimeType(metadata.mimeType);
      const isAliasedMime = lookupMimeAlias(ext, normalized) !== undefined;
      if (!allowedMimes.includes(normalized) && !isAliasedMime) {
        return `mime_mismatch: extension ".${ext}" does not match mimeType "${metadata.mimeType}"`;
      }
    }
  }

  return null;
}

function pickExtensionForMimeType(
  mimeType: string,
  accept: readonly string[] | undefined,
): string | undefined {
  const candidateExtensions = extensionsForMimeType(mimeType);
  const hasAcceptRestriction = accept !== undefined && accept.length > 0;
  return hasAcceptRestriction
    ? candidateExtensions.find((candidate) => accept.includes(candidate))
    : candidateExtensions[0];
}

function signatureMimeTypesForExtension(ext: string): readonly string[] {
  const whitelist = lookupExtensionWhitelist(ext);
  if (!whitelist) return [];
  return whitelist.filter((candidate) =>
    MAGIC_BYTE_SIGNATURES.some((signature) => signature.mimeType === candidate),
  );
}

export type FileContentValidationResult =
  | { readonly kind: "ok" }
  | { readonly kind: "normalized"; readonly extension: string; readonly mimeType: string }
  | { readonly kind: "rejected"; readonly error: string };

function streamUnverifiableRejection(
  ext: string,
  sniffed: string | null,
  head: Uint8Array,
): FileContentValidationResult | undefined {
  // The track directory (moov) often sits at the end of the file, so a head cannot tell a recording from a video.
  if (sniffed === null && readIsoBmffBrands(head).length > 0) {
    return {
      kind: "rejected",
      error: `stream_unverifiable: ".${ext}" is an MP4-family file whose tracks cannot be checked on a stream; use createFileRefFromBytes`,
    };
  }
  // The entry names sit in the central directory at the end of the ZIP; a head cannot show them.
  if (sniffed === DOCX_MIME_TYPE) {
    return {
      kind: "rejected",
      error: `stream_unverifiable: ".${ext}" is a ZIP-based type whose entries cannot be checked on a stream; use createFileRefFromBytes`,
    };
  }
  return undefined;
}

// Separate from validateFile: metadata is known before the upload body is
// fully read, content-verification only after — callers reject early on
// metadata without buffering bytes they'll then have to reject anyway.
//
// When the sniffed signature doesn't match the declared extension but the
// sniffed type's OWN extension is in a non-empty `accept`, the upload
// normalizes to that type instead of being rejected — this only widens which
// of the field's own allowed formats a mislabeled upload can settle into,
// never which formats are accepted. With no `accept` restriction at all
// (undefined or empty, same "unrestricted" meaning validateFile gives it),
// any recognized signature normalizes the same way, since there is no
// declared list left to widen.
export function validateFileContent(
  fileName: string,
  content: Uint8Array,
  accept?: readonly string[],
  options: { readonly headOnly?: boolean } = {},
): FileContentValidationResult {
  const ext = extractExtension(fileName);
  if (!ext) return { kind: "ok" };
  // validateFile accepts aliased declared MIMEs (csv as vnd.ms-excel) on
  // metadata alone, so the byte check has to live on this exported path too:
  // a text-format extension with an alias must never carry a binary signature.
  if (Object.hasOwn(EXTENSION_MIME_ALIASES, ext) && sniffSignatureAtStart(content) !== null) {
    return {
      kind: "rejected",
      error: `content_mismatch: ".${ext}" upload bytes are a binary format`,
    };
  }
  const signatureMimeTypes = signatureMimeTypesForExtension(ext);
  if (signatureMimeTypes.length === 0) return { kind: "ok" };
  const sniffed = sniffUploadMimeType(content);
  if (options.headOnly === true) {
    const unverifiable = streamUnverifiableRejection(ext, sniffed, content);
    if (unverifiable !== undefined) return unverifiable;
  }
  if (sniffed === DOCX_MIME_TYPE && !hasDocxPart(content)) {
    return {
      kind: "rejected",
      error: `content_mismatch: ".${ext}" upload bytes are a ZIP archive without ${DOCX_PART_PREFIX} entries, not a docx`,
    };
  }
  if (sniffed && signatureMimeTypes.includes(sniffed)) return { kind: "ok" };
  if (sniffed) {
    const normalizedExtension = pickExtensionForMimeType(sniffed, accept);
    if (normalizedExtension) {
      return { kind: "normalized", extension: normalizedExtension, mimeType: sniffed };
    }
  }
  return {
    kind: "rejected",
    error: `content_mismatch: ".${ext}" upload bytes are ${sniffed ?? "unrecognized"}, expected ${signatureMimeTypes.join(" or ")}`,
  };
}

/** Content check for the first bytes of a stream that continues beyond `head`. Checks that need the whole file (the ZIP entries of a docx) reject instead of guessing. */
export function validateFileHead(
  fileName: string,
  head: Uint8Array,
  accept?: readonly string[],
): FileContentValidationResult {
  return validateFileContent(fileName, head, accept, { headOnly: true });
}

// OLE and ZIP are left out on purpose: their signature is shared by several formats (doc/xls,
// docx/xlsx/zip), so a mismatch there proves nothing.
const VERIFIABLE_DECLARED_MIME_TYPES: ReadonlySet<string> = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/tiff",
  "image/avif",
  "image/heic",
  "image/heif",
  AUDIO_MP4_MIME_TYPE,
  "application/pdf",
]);

export type DeclaredMimeVerification =
  | { readonly kind: "unchanged" }
  | { readonly kind: "replaced"; readonly mimeType: string; readonly extension?: string }
  | { readonly kind: "rejected"; readonly error: string };

function declaredTypeFitsNoAcceptedExtension(
  canonicalMimeType: string,
  accept: readonly string[] | undefined,
): boolean {
  if (accept === undefined || accept.length === 0) return false;
  const extensions = extensionsForMimeType(canonicalMimeType);
  return extensions.length > 0 && pickExtensionForMimeType(canonicalMimeType, accept) === undefined;
}

// Names without an extension signature path (no extension, txt, csv, unknown) would otherwise
// store the declared type unchecked. Unknown bytes are downgraded, not rejected, so mail
// attachments and copy paths with a historically wrong mimeType keep their data.
export function verifyDeclaredMimeType(
  declaredMimeType: string,
  content: Uint8Array,
  accept?: readonly string[],
): DeclaredMimeVerification {
  const normalizedDeclared = normalizeMimeType(declaredMimeType);
  const canonical = Object.hasOwn(DECLARED_MIME_ALIASES, normalizedDeclared)
    ? (DECLARED_MIME_ALIASES[normalizedDeclared] ?? normalizedDeclared)
    : normalizedDeclared;
  if (!VERIFIABLE_DECLARED_MIME_TYPES.has(canonical)) {
    // A declared type whose extensions are all outside accept can only get here through an
    // extension without a signature (bmp, unknown): the bytes cannot back the declared type.
    return declaredTypeFitsNoAcceptedExtension(canonical, accept)
      ? { kind: "replaced", mimeType: "application/octet-stream" }
      : { kind: "unchanged" };
  }
  const sniffed = sniffUploadMimeType(content);
  if (sniffed === canonical) return { kind: "unchanged" };
  if (sniffed !== null && VERIFIABLE_DECLARED_MIME_TYPES.has(sniffed)) {
    const extension = pickExtensionForMimeType(sniffed, accept);
    if (extension) return { kind: "replaced", mimeType: sniffed, extension };
    if (accept !== undefined && accept.length > 0) {
      return {
        kind: "rejected",
        error: `content_mismatch: bytes declared as "${declaredMimeType}" are ${sniffed}`,
      };
    }
    return { kind: "replaced", mimeType: sniffed };
  }
  return { kind: "replaced", mimeType: "application/octet-stream" };
}

export type UploadMimeTypeResolution =
  | { readonly kind: "ok"; readonly mimeType: string }
  | { readonly kind: "rejected"; readonly error: string };

/**
 * Rewrites an aliased declared mimeType to its canonical form and, in the
 * same call, sniffs the bytes — a renamed binary (a real .xls/.xlsx saved
 * as .csv) must fail here rather than through an optional, skippable step.
 */
export function resolveUploadMimeType(
  fileName: string,
  declaredMimeType: string,
  content: Uint8Array,
): UploadMimeTypeResolution {
  const ext = extractExtension(fileName);
  const normalizedDeclared = normalizeMimeType(declaredMimeType);
  const canonical = ext ? lookupMimeAlias(ext, normalizedDeclared) : undefined;
  if (!canonical) return { kind: "ok", mimeType: declaredMimeType };
  if (sniffMimeType(content) !== null) {
    return {
      kind: "rejected",
      error: `content_mismatch: bytes of ".${ext}" upload declared as "${declaredMimeType}" are a binary format`,
    };
  }
  return { kind: "ok", mimeType: canonical };
}

export function assertSafeStorageKey(key: string): void {
  if (key.split("/").some((segment) => segment === "." || segment === "..")) {
    throw new Error(`storage key contains a path-traversal segment: "${key}"`);
  }
}

// Object stores (S3/MinIO) reject keys with an empty path segment, so an
// upload without an owning entity needs a placeholder id segment.
const NO_ENTITY_ID_SEGMENT = "none";

export function buildStorageKey(
  tenantId: TenantId,
  entityType: string,
  entityId: number | string | undefined,
  fieldName: string,
  fileName: string,
  uniqueId: string,
  // Set when validateFileContent normalized the upload to a different real
  // type — the storage key then reflects the sniffed type, not the user's
  // (wrong) original extension.
  extensionOverride?: string,
  // App-chosen kebab-case segment after the tenant, so an app can list its own throwaway files by prefix.
  keyCategory?: string,
): string {
  const rawExt = extensionOverride ?? extractExtension(fileName) ?? "";
  const ext = /^[A-Za-z0-9]+$/.test(rawExt) ? rawExt.toLowerCase() : "bin";
  const entitySegment = entityId === undefined || entityId === "" ? NO_ENTITY_ID_SEGMENT : entityId;
  const categorySegment =
    keyCategory === undefined ? "" : `${KEY_CATEGORY_SEGMENT}/${keyCategory}/`;
  return `${tenantId}/${categorySegment}${entityType}/${entitySegment}/${fieldName}/${uniqueId}.${ext}`;
}

// "~" is outside the identifier alphabet of entityType, so a category path can't collide with an upload's `<entityType>/` segment.
const KEY_CATEGORY_SEGMENT = "~cat";

const EXPORTS_PREFIX_SEGMENT = "exports";
const NO_BACKUP_PREFIX_SEGMENT = "nobackup";

/** Leading path of every key stored with `backup: false`; the offsite mirror excludes it (rclone `--exclude "nobackup/**"`). */
export const NO_BACKUP_STORAGE_PREFIX = `${NO_BACKUP_PREFIX_SEGMENT}/`;

/** Same layout as buildStorageKey, moved under the fixed `nobackup/` segment so one exclude rule covers every tenant. */
export function buildNoBackupStorageKey(...args: Parameters<typeof buildStorageKey>): string {
  return `${NO_BACKUP_STORAGE_PREFIX}${buildStorageKey(...args)}`;
}

export function tenantNoBackupPrefix(tenantId: TenantId): string {
  if (tenantId === NO_BACKUP_PREFIX_SEGMENT) {
    throw new Error(`tenantId "${tenantId}" collides with the reserved storage segment`);
  }
  return `${NO_BACKUP_STORAGE_PREFIX}${tenantId}/`;
}

/** True for a key a tenant's own uploads may use: `<tenant>/…` or `nobackup/<tenant>/…`. */
export function isOwnUploadKey(tenantId: string, key: string): boolean {
  return (
    key.startsWith(`${tenantId}/`) || key.startsWith(`${NO_BACKUP_STORAGE_PREFIX}${tenantId}/`)
  );
}

/** Fixed leading segment so one S3 lifecycle rule (Prefix: "exports/") can expire export bundles for every tenant without matching a buildStorageKey() upload. */
export function tenantExportPrefix(tenantId: TenantId): string {
  // A tenant named like the reserved segment would make the sweep prefix
  // "exports/" match every tenant's export bundles.
  if (tenantId === EXPORTS_PREFIX_SEGMENT) {
    throw new Error(`tenantId "${tenantId}" collides with the reserved storage segment`);
  }
  return `${EXPORTS_PREFIX_SEGMENT}/${tenantId}/`;
}

/**
 * Every storage-key prefix a tenant's binaries can live under. A tenant-destroy
 * prefix sweep must list ALL of these, not just buildStorageKey()'s
 * `${tenantId}/` — new key layouts (like tenantExportPrefix) that don't put
 * the tenant first need adding here too, or a sweep silently stops covering them.
 */
export function tenantStoragePrefixes(tenantId: TenantId): readonly string[] {
  return [`${tenantId}/`, tenantExportPrefix(tenantId), tenantNoBackupPrefix(tenantId)];
}

const KEY_CATEGORY_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** True for a key category an app may pass to createFileRefFromBytes/Stream: kebab-case, no `/`. */
export function isValidKeyCategory(keyCategory: string): boolean {
  return KEY_CATEGORY_PATTERN.test(keyCategory);
}

/**
 * Prefix of every key stored with the given `keyCategory`: `<tenant>/~cat/<category>/`, or
 * `nobackup/<tenant>/~cat/<category>/` with `backup: false`. List it to find an app's own files.
 */
export function tenantKeyCategoryPrefix(
  tenantId: TenantId,
  keyCategory: string,
  options?: { readonly backup?: false },
): string {
  if (!isValidKeyCategory(keyCategory)) {
    throw new Error(`keyCategory "${keyCategory}" must be kebab-case without "/"`);
  }
  const base = options?.backup === false ? tenantNoBackupPrefix(tenantId) : `${tenantId}/`;
  return `${base}${KEY_CATEGORY_SEGMENT}/${keyCategory}/`;
}
