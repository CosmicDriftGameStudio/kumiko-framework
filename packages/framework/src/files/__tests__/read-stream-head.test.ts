import { describe, expect, test } from "bun:test";
import { createTestUser, testTenantId } from "../../seeding/seed-users.ts";
import { readStreamHead, writeAcceptedFileStream } from "../create-file-ref.ts";

const HEAD_BYTES = 64 * 1024;

function readerOf(chunks: readonly Uint8Array[]): {
  reader: ReadableStreamDefaultReader<Uint8Array>;
  pulls: () => number;
} {
  let next = 0;
  let pulled = 0;
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        pulled += 1;
        const chunk = chunks[next];
        next += 1;
        if (chunk === undefined) controller.close();
        else controller.enqueue(chunk);
      },
    },
    { highWaterMark: 0 },
  );
  return { reader: stream.getReader(), pulls: () => pulled };
}

describe("readStreamHead", () => {
  test("an oversized single chunk is not copied: the head is capped, the chunk is handed on as read", async () => {
    const huge = new Uint8Array(8 * 1024 * 1024).fill(7);
    const { reader, pulls } = readerOf([huge, new Uint8Array(10)]);

    const result = await readStreamHead(reader);

    expect(result.complete).toBe(false);
    expect(result.head.byteLength).toBe(HEAD_BYTES);
    expect(result.head.buffer.byteLength).toBe(HEAD_BYTES);
    expect(result.chunks[0]).toBe(huge);
    expect(pulls()).toBe(2);
  });

  test("a stream under the head size is complete whatever the chunk size", async () => {
    const bytes = new Uint8Array(40 * 1024).map((_, index) => index % 251);
    for (const chunkSize of [bytes.byteLength, 4096, 7]) {
      const chunks: Uint8Array[] = [];
      for (let offset = 0; offset < bytes.byteLength; offset += chunkSize) {
        chunks.push(bytes.slice(offset, offset + chunkSize));
      }
      const result = await readStreamHead(readerOf(chunks).reader);
      expect(result.complete).toBe(true);
      expect(result.head).toEqual(bytes);
    }
  });

  test("a stream ending exactly at the head size is complete, one byte more is not", async () => {
    const exact = await readStreamHead(readerOf([new Uint8Array(HEAD_BYTES)]).reader);
    expect(exact.complete).toBe(true);

    const over = await readStreamHead(readerOf([new Uint8Array(HEAD_BYTES + 1)]).reader);
    expect(over.complete).toBe(false);
    expect(over.head.byteLength).toBe(HEAD_BYTES);
  });

  test("the head spans chunk boundaries and keeps the byte order", async () => {
    const first = new Uint8Array(HEAD_BYTES - 5).fill(1);
    const second = new Uint8Array(100).fill(2);
    const result = await readStreamHead(readerOf([first, second]).reader);

    expect(result.complete).toBe(false);
    expect(result.head.byteLength).toBe(HEAD_BYTES);
    expect(result.head[HEAD_BYTES - 6]).toBe(1);
    expect(result.head[HEAD_BYTES - 5]).toBe(2);
    expect(result.chunks).toEqual([first, second]);
  });
});

describe("writeAcceptedFileStream when planning throws", () => {
  test("the source is cancelled instead of left open", async () => {
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new Uint8Array(1024));
      },
      cancel() {
        cancelled = true;
      },
    });

    await expect(
      writeAcceptedFileStream(
        {
          user: createTestUser({ id: 1, tenantId: testTenantId(1), roles: ["Admin"] }),
          registry: undefined,
          defaultMaxUploadSize: "lots",
          writeStream: async () => undefined,
          deleteBytes: async () => undefined,
        },
        { fileName: "a.pdf", declaredMimeType: "application/pdf", stream },
      ),
    ).rejects.toThrow(/Invalid maxSize/);

    expect(cancelled).toBe(true);
  });
});
