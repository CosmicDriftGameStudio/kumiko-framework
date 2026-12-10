export type ByteRange =
  | { readonly kind: "full" }
  | { readonly kind: "partial"; readonly start: number; readonly end: number }
  | { readonly kind: "unsatisfiable" };

const SINGLE_RANGE = /^bytes=(\d*)-(\d*)$/;

// ponytail: multi-range requests (`bytes=0-1,5-6`) answer with the full body; a multipart/byteranges
// response is not worth it, AVPlayer and browsers only send single ranges.
export function parseByteRange(header: string | undefined, size: number): ByteRange {
  if (header === undefined || !header.startsWith("bytes=")) return { kind: "full" };
  if (header.includes(",")) return { kind: "full" };
  const match = SINGLE_RANGE.exec(header.trim());
  // RFC 9110 14.2: a malformed range is ignored, only a well-formed one can be unsatisfiable.
  if (match === null) return { kind: "full" };
  const [, rawStart = "", rawEnd = ""] = match;
  if (rawStart === "" && rawEnd === "") return { kind: "full" };
  if (rawStart === "") {
    const suffixLength = Number(rawEnd);
    if (suffixLength === 0 || size === 0) return { kind: "unsatisfiable" };
    return { kind: "partial", start: Math.max(0, size - suffixLength), end: size - 1 };
  }
  const start = Number(rawStart);
  if (rawEnd !== "" && Number(rawEnd) < start) return { kind: "full" };
  const end = rawEnd === "" ? size - 1 : Math.min(Number(rawEnd), size - 1);
  if (start >= size) return { kind: "unsatisfiable" };
  return { kind: "partial", start, end };
}

/** Fallback for sources that cannot seek: keeps bytes [start, end] (inclusive), cancels the source once served. */
export function sliceByteStream(
  source: ReadableStream<Uint8Array>,
  start: number,
  end: number,
): ReadableStream<Uint8Array> {
  const reader = source.getReader();
  let position = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      while (true) {
        const next = await reader.read();
        if (next.done) {
          controller.close();
          return;
        }
        const chunkStart = position;
        position += next.value.length;
        if (position <= start) continue;
        const from = Math.max(0, start - chunkStart);
        const to = Math.min(next.value.length, end + 1 - chunkStart);
        controller.enqueue(next.value.subarray(from, to));
        if (position > end) {
          controller.close();
          await reader.cancel();
        }
        return;
      }
    },
    async cancel() {
      await reader.cancel();
    },
  });
}
