import { ownPropertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import {
  AUDIO_MP4_MIME_TYPE,
  canonicalDeclaredMimeType,
  DOCX_MIME_TYPE,
  DOCX_PART_PREFIX,
  hasByteSignature,
  hasDocxPart,
  normalizeMimeType,
  readIsoBmffBrands,
  sniffMimeType,
  sniffSignatureAtStart,
  sniffUploadMimeType,
} from "./mime-sniffing.ts";
import { type FileMetadata, type FileValidationOptions, parseMaxSize } from "./types.ts";

export function extractExtension(fileName: string): string | undefined {
  const dot = fileName.lastIndexOf(".");
  if (dot === -1 || dot === fileName.length - 1) return undefined;
  return fileName.slice(dot + 1).toLowerCase();
}

// Extension → acceptable MIME-type whitelist. Backs the cheap metadata
// pre-check in validateFile AND the signature lookup in validateFileContent.
// Kept small & conservative; add entries on demand rather than importing a
// heavyweight mime DB.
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

// Own properties only at both levels: a plain `in` check on `{}` resolves to
// Object.prototype members ("constructor", …) for any ext/mimeType.
function lookupMimeAlias(ext: string, normalizedMimeType: string): string | undefined {
  const aliasesForExt = ownPropertyOf(EXTENSION_MIME_ALIASES, ext);
  return aliasesForExt ? ownPropertyOf(aliasesForExt, normalizedMimeType) : undefined;
}

// Same own-property guard as lookupMimeAlias, for the ext-keyed whitelist.
function lookupExtensionWhitelist(ext: string): readonly string[] | undefined {
  return ownPropertyOf(EXTENSION_MIME_WHITELIST, ext);
}

// Reverse of lookupExtensionWhitelist: every extension whose whitelist entry
// includes this MIME type (e.g. "image/jpeg" -> ["jpg", "jpeg"]) — backs
// validateFileContent's accept-based normalization below.
function extensionsForMimeType(mimeType: string): readonly string[] {
  return Object.entries(EXTENSION_MIME_WHITELIST)
    .filter(([, mimeTypes]) => mimeTypes.includes(mimeType))
    .map(([ext]) => ext);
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
    return acceptError(metadata, options.accept);
  }

  return null;
}

function acceptError(metadata: FileMetadata, accept: readonly string[]): string | null {
  const ext = extractExtension(metadata.fileName);
  if (!ext || !accept.includes(ext)) {
    const shownExtension = ext ? `".${ext}"` : "no extension";
    return `invalid_file_type: ${shownExtension} is not in [${accept.join(", ")}]`;
  }
  // Cheap metadata pre-check only: the client/runtime mimeType is no
  // evidence of file content (Bun derives it from the filename itself).
  const allowedMimes = lookupExtensionWhitelist(ext);
  if (!allowedMimes || !metadata.mimeType) return null;
  const normalized = normalizeMimeType(metadata.mimeType);
  if (allowedMimes.includes(normalized) || lookupMimeAlias(ext, normalized) !== undefined) {
    return null;
  }
  return `mime_mismatch: extension ".${ext}" does not match mimeType "${metadata.mimeType}"`;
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
  return whitelist.filter(hasByteSignature);
}

export type FileContentValidationResult =
  | { readonly kind: "ok" }
  | { readonly kind: "normalized"; readonly extension: string; readonly mimeType: string }
  | { readonly kind: "rejected"; readonly error: string };

function rejected(error: string): { readonly kind: "rejected"; readonly error: string } {
  return { kind: "rejected", error };
}

function streamUnverifiableRejection(
  ext: string,
  sniffed: string | null,
  head: Uint8Array,
): FileContentValidationResult | undefined {
  // The track directory (moov) often sits at the end of the file, so a head cannot tell a recording from a video.
  if (sniffed === null && readIsoBmffBrands(head).length > 0) {
    return rejected(
      `stream_unverifiable: ".${ext}" is an MP4-family file whose tracks cannot be checked on a stream; use createFileRefFromBytes`,
    );
  }
  // The entry names sit in the central directory at the end of the ZIP; a head cannot show them.
  if (sniffed === DOCX_MIME_TYPE) {
    return rejected(
      `stream_unverifiable: ".${ext}" is a ZIP-based type whose entries cannot be checked on a stream; use createFileRefFromBytes`,
    );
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
    return rejected(`content_mismatch: ".${ext}" upload bytes are a binary format`);
  }
  const signatureMimeTypes = signatureMimeTypesForExtension(ext);
  if (signatureMimeTypes.length === 0) return { kind: "ok" };
  const sniffed = sniffUploadMimeType(content);
  if (options.headOnly === true) {
    const unverifiable = streamUnverifiableRejection(ext, sniffed, content);
    if (unverifiable !== undefined) return unverifiable;
  }
  if (sniffed === DOCX_MIME_TYPE && !hasDocxPart(content)) {
    return rejected(
      `content_mismatch: ".${ext}" upload bytes are a ZIP archive without ${DOCX_PART_PREFIX} entries, not a docx`,
    );
  }
  if (sniffed && signatureMimeTypes.includes(sniffed)) return { kind: "ok" };
  if (sniffed) {
    const normalizedExtension = pickExtensionForMimeType(sniffed, accept);
    if (normalizedExtension) {
      return { kind: "normalized", extension: normalizedExtension, mimeType: sniffed };
    }
  }
  return rejected(
    `content_mismatch: ".${ext}" upload bytes are ${sniffed ?? "unrecognized"}, expected ${signatureMimeTypes.join(" or ")}`,
  );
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
  const canonical = canonicalDeclaredMimeType(normalizeMimeType(declaredMimeType));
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
      return rejected(`content_mismatch: bytes declared as "${declaredMimeType}" are ${sniffed}`);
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
    return rejected(
      `content_mismatch: bytes of ".${ext}" upload declared as "${declaredMimeType}" are a binary format`,
    );
  }
  return { kind: "ok", mimeType: canonical };
}
