export type DecodedTextFile = { readonly ok: true; readonly text: string } | { readonly ok: false };

function startsWithUtf16Bom(bytes: Uint8Array): boolean {
  const [first, second] = bytes;
  return (first === 0xff && second === 0xfe) || (first === 0xfe && second === 0xff);
}

// Fatal decoding: a Latin-1 or UTF-16 export must be refused, not turned into replacement characters.
// A UTF-8 byte order mark is dropped by the decoder itself.
export function decodeTextFile(buffer: ArrayBuffer): DecodedTextFile {
  const bytes = new Uint8Array(buffer);
  if (startsWithUtf16Bom(bytes)) return { ok: false };
  try {
    return { ok: true, text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
  } catch {
    return { ok: false };
  }
}

export function countTextLines(text: string): number {
  return text.split(/\r\n|\n|\r/).filter((line) => line.trim() !== "").length;
}
