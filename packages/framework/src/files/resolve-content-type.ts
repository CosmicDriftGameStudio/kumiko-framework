import { normalizeMimeType, sniffMimeType } from "./mime-sniffing.ts";

const OCTET_STREAM = "application/octet-stream";
const GENERIC_MIME_TYPES: ReadonlySet<string> = new Set(["", OCTET_STREAM, "binary/octet-stream"]);

// Signatures that identify exactly one type. sniffMimeType also matches OLE and
// ZIP, which it maps to msword/docx — wrong for .xls/.xlsx/.zip, so they are
// handled separately below.
const UNAMBIGUOUS_SNIFFED_TYPES: ReadonlySet<string> = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/heic",
  "image/heif",
  "audio/mp4",
  "application/pdf",
]);

const ZIP_SIGNATURE = [0x50, 0x4b, 0x03, 0x04];
const XML_PROBE_BYTES = 512;

// Root elements of markup that starts with `<` but is not a document the XML
// ingest providers should receive: HTML (documents and fragments), SVG.
const NON_XML_ROOT_ELEMENTS: ReadonlySet<string> = new Set([
  "html",
  "head",
  "body",
  "script",
  "style",
  "meta",
  "link",
  "title",
  "svg",
  "div",
  "span",
  "p",
  "a",
  "img",
  "br",
  "hr",
  "table",
  "ul",
  "ol",
  "li",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "section",
  "article",
  "font",
  "center",
  "form",
  "iframe",
  "input",
  "button",
  "nav",
  "header",
  "footer",
  "main",
  "pre",
  "code",
  "b",
  "i",
  "strong",
  "em",
  "label",
  "textarea",
  "select",
  "fieldset",
  "legend",
  "tr",
  "td",
  "th",
  "thead",
  "tbody",
  "tfoot",
  "object",
  "embed",
  "video",
  "audio",
  "canvas",
  "math",
  "picture",
  "figure",
  "figcaption",
  "blockquote",
  "dl",
  "dt",
  "dd",
  "aside",
  "details",
  "summary",
  "dialog",
  "noscript",
]);

const ROOT_ELEMENT_PATTERN = /^<(?:[A-Za-z_][\w.-]*:)?([A-Za-z_][\w.-]*)/;

const EXTENSION_FALLBACK: Readonly<Record<string, string>> = {
  xml: "application/xml",
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  m4a: "audio/mp4",
  zip: "application/zip",
  json: "application/json",
  csv: "text/csv",
  txt: "text/plain",
};

const EXTENSION_BY_MIME_TYPE: ReadonlyMap<string, string> = new Map(
  Object.entries(EXTENSION_FALLBACK)
    .reverse()
    .map(([extension, mime]) => [mime, extension]),
);

/** A name derived from the MIME type alone, for places a personal file name must not appear. */
export function neutralFileNameForMimeType(mimeType: string): string {
  const extension = EXTENSION_BY_MIME_TYPE.get(normalizeMimeType(mimeType));
  return extension === undefined ? "download" : `download.${extension}`;
}

function hasPrefix(bytes: Uint8Array, prefix: readonly number[]): boolean {
  return prefix.every((byte, i) => bytes[i] === byte);
}

// Textual start only: a NUL in the probe means binary (or UTF-16, which is
// deliberately not detected). Without an XML declaration the root element
// decides: HTML/SVG roots (also namespace-prefixed) are not relabelled as XML.
function looksLikeXml(bytes: Uint8Array): boolean {
  const probe = bytes.subarray(0, XML_PROBE_BYTES);
  if (probe.includes(0)) return false;
  const text = new TextDecoder().decode(probe).replace(/^﻿/, "").trimStart();
  if (text.startsWith("<?xml")) return true;
  const root = ROOT_ELEMENT_PATTERN.exec(text)?.[1];
  if (root === undefined) return false;
  return !NON_XML_ROOT_ELEMENTS.has(root.toLowerCase());
}

function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot === -1 ? "" : filename.slice(dot + 1).toLowerCase();
}

/**
 * Content type for a file whose sender may not have declared a useful one
 * (mail attachments commonly arrive as application/octet-stream). A concrete
 * declared type is returned untouched; a generic/missing one is resolved from
 * the bytes first and the file extension only as fallback.
 */
export function resolveContentType(args: {
  readonly declared: string | undefined;
  readonly bytes: Uint8Array;
  readonly filename: string | undefined;
}): string {
  const declared = args.declared ?? "";
  if (!GENERIC_MIME_TYPES.has(normalizeMimeType(declared))) return declared;

  // XML first: no binary signature starts with "<", while an XML prolog may quote "%PDF-",
  // which sniffs as PDF anywhere in the first 1024 bytes.
  if (looksLikeXml(args.bytes)) return "application/xml";
  const sniffed = sniffMimeType(args.bytes);
  if (sniffed !== null && UNAMBIGUOUS_SNIFFED_TYPES.has(sniffed)) return sniffed;

  const fromExtension = EXTENSION_FALLBACK[extensionOf(args.filename ?? "")];
  if (fromExtension !== undefined) return fromExtension;
  if (hasPrefix(args.bytes, ZIP_SIGNATURE)) return "application/zip";
  return OCTET_STREAM;
}
