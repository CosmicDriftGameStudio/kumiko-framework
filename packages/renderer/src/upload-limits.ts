import { FileTooLargeError, FileTypeRejectedError } from "./upload-error-key.ts";

// The `accept` attribute of a native input only filters the picker dialog; a dropped or
// device-picked file is never routed through it. Same matching rules as the attribute:
// MIME type (with an optional "type/*" wildcard) or file extension.
export function matchesAccept(
  file: { readonly name: string; readonly type: string },
  accept?: readonly string[],
): boolean {
  if (accept === undefined || accept.length === 0) return true;
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();
  return accept.some((raw) => {
    const a = raw.toLowerCase();
    if (a.includes("/")) return a.endsWith("/*") ? type.startsWith(a.slice(0, -1)) : type === a;
    return name.endsWith(a.startsWith(".") ? a : `.${a}`);
  });
}

// The field definition carries the size as the upload endpoint parses it ("10MB"); a reader
// expects a space between number and unit.
export function spacedSize(size: string): string {
  return size.replace(/^(\d+(?:[.,]\d+)?)\s*([A-Za-z]+)$/, "$1 $2");
}

const BYTES_PER_UNIT: Readonly<Record<string, number>> = {
  b: 1,
  kb: 1024,
  mb: 1024 * 1024,
  gb: 1024 * 1024 * 1024,
};

/** Bytes of a "10MB"-style size; undefined for a string the endpoint's format does not cover. */
export function maxSizeBytes(maxSize: string): number | undefined {
  const match = /^(\d+(?:[.,]\d+)?)\s*(b|kb|mb|gb)$/i.exec(maxSize.trim());
  const factor = BYTES_PER_UNIT[(match?.[2] ?? "").toLowerCase()];
  if (match?.[1] === undefined || factor === undefined) return undefined;
  return Number(match[1].replace(",", ".")) * factor;
}

/** Throws before any upload when a picked file breaks the field's `accept` or `maxSize`. */
export function assertPickedFileAllowed(
  file: {
    readonly name: string;
    readonly mimeType?: string | undefined;
    readonly size?: number | undefined;
  },
  limits: {
    readonly accept?: readonly string[] | undefined;
    readonly maxSize?: string | undefined;
  },
): void {
  if (!matchesAccept({ name: file.name, type: file.mimeType ?? "" }, limits.accept)) {
    throw new FileTypeRejectedError(file.name);
  }
  const maxBytes = limits.maxSize === undefined ? undefined : maxSizeBytes(limits.maxSize);
  if (maxBytes !== undefined && file.size !== undefined && file.size > maxBytes) {
    throw new FileTooLargeError(file.name);
  }
}
