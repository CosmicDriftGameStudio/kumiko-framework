import { describe, expect, test } from "bun:test";
import { parseByteRange, sliceByteStream } from "../byte-range.ts";

const CHUNK_SIZE = 7;
const BODY = Uint8Array.from({ length: 30 }, (_, index) => index);

function chunkedStream(onCancel?: () => void): ReadableStream<Uint8Array> {
  let offset = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= BODY.length) {
        controller.close();
        return;
      }
      controller.enqueue(BODY.slice(offset, offset + CHUNK_SIZE));
      offset += CHUNK_SIZE;
    },
    cancel() {
      onCancel?.();
    },
  });
}

async function collect(stream: ReadableStream<Uint8Array>): Promise<number[]> {
  const bytes: number[] = [];
  for await (const chunk of stream) bytes.push(...chunk);
  return bytes;
}

function expectedRange(start: number, end: number): number[] {
  return Array.from(BODY.subarray(start, end + 1));
}

describe("sliceByteStream", () => {
  test("serves a range inside one chunk", async () => {
    expect(await collect(sliceByteStream(chunkedStream(), 8, 11))).toEqual(expectedRange(8, 11));
  });

  test("serves a range across chunk boundaries", async () => {
    expect(await collect(sliceByteStream(chunkedStream(), 5, 16))).toEqual(expectedRange(5, 16));
  });

  test("serves a range ending exactly on a chunk boundary", async () => {
    expect(await collect(sliceByteStream(chunkedStream(), 7, 13))).toEqual(expectedRange(7, 13));
  });

  test("serves the tail of a body whose last chunk is short", async () => {
    expect(await collect(sliceByteStream(chunkedStream(), 25, 29))).toEqual(expectedRange(25, 29));
  });

  test("serves a single byte", async () => {
    expect(await collect(sliceByteStream(chunkedStream(), 0, 0))).toEqual([0]);
  });

  test("cancels the source once the range end is served", async () => {
    let cancelled = false;
    const served = await collect(
      sliceByteStream(
        chunkedStream(() => {
          cancelled = true;
        }),
        2,
        9,
      ),
    );
    expect(served).toEqual(expectedRange(2, 9));
    expect(cancelled).toBe(true);
  });
});

describe("parseByteRange", () => {
  test("a suffix range asks for the last bytes only", () => {
    expect(parseByteRange("bytes=-1", 30)).toEqual({ kind: "partial", start: 29, end: 29 });
  });

  test("an end past the size is clamped to the last byte", () => {
    expect(parseByteRange("bytes=10-999", 30)).toEqual({ kind: "partial", start: 10, end: 29 });
  });

  test.each(["bytes=abc", "bytes=1-2-3", "bytes=5-2", "bytes=-"])(
    "the malformed range %s is ignored",
    (header) => {
      expect(parseByteRange(header, 30)).toEqual({ kind: "full" });
    },
  );

  test("a start past the size is unsatisfiable", () => {
    expect(parseByteRange("bytes=30-", 30)).toEqual({ kind: "unsatisfiable" });
  });
});
