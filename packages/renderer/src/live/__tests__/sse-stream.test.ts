import { describe, expect, test } from "bun:test";
import { iterateSseChunks, parseSseFrames } from "../sse-stream.ts";

/** One `event`/`data` frame per pair, each closed by a newline. */
function frames(...pairs: readonly (readonly [string, string])[]): string {
  return pairs.map(([event, data]) => `event: ${event}\ndata: ${data}\n`).join("\n");
}

function streamOf(
  text: string,
  { open = false, cancel }: { readonly open?: boolean; readonly cancel?: () => void } = {},
) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(text));
      if (!open) controller.close();
    },
    cancel,
  });
}

async function drain(text: string, into: unknown[] = []): Promise<unknown[]> {
  for await (const chunk of iterateSseChunks(streamOf(text))) into.push(chunk);
  return into;
}

const full = frames(["chunk", '{"i":0}'], ["ping", ""], ["chunk", '{"i":1}'], ["done", ""]);

describe("parseSseFrames", () => {
  test("parses chunk + done frames from a complete body", () => {
    const text = frames(["chunk", '{"i":0}'], ["chunk", '{"i":1}'], ["ping", ""], ["done", ""]);

    expect(parseSseFrames(text)).toEqual([
      { event: "chunk", data: '{"i":0}' },
      { event: "chunk", data: '{"i":1}' },
      { event: "ping", data: "" },
      { event: "done", data: "" },
    ]);
  });
});

describe("iterateSseChunks", () => {
  test("yields JSON chunks, swallows ping, stops on done", async () => {
    expect(await drain(full)).toEqual([{ i: 0 }, { i: 1 }]);
  });

  test("error frame throws mapped DispatcherError", async () => {
    const data =
      '{"code":"access_denied","httpStatus":403,"i18nKey":"errors.access","message":"nope"}';
    await expect(async () => drain(frames(["error", data]))).toThrow(/nope/);
  });

  test("error frame with non-string code falls back to stream_error", async () => {
    const data = '{"code":42,"i18nKey":"errors.access","message":"nope"}';
    await expect(drain(`event: error\ndata: ${data}\n\n`)).rejects.toEqual({
      code: "stream_error",
      httpStatus: 200,
      i18nKey: "errors.unknown",
      message: data,
    });
  });

  test("stream closed without a done frame throws instead of ending cleanly", async () => {
    const chunks: unknown[] = [];
    await expect(async () => drain(frames(["chunk", '{"i":0}']), chunks)).toThrow(
      /without a done frame/,
    );
    expect(chunks).toEqual([{ i: 0 }]);
  });

  test("malformed chunk JSON throws a DispatcherError instead of a raw SyntaxError", async () => {
    const text = frames(["chunk", "{not json"], ["done", ""]);
    await expect(async () => drain(text)).toThrow(/malformed chunk frame/);
  });

  test("cancels the reader on early break instead of leaving the response open", async () => {
    let cancelled = false;
    const stream = streamOf(frames(["chunk", '{"i":0}'], ["chunk", '{"i":1}']), {
      open: true,
      cancel: () => {
        cancelled = true;
      },
    });

    for await (const _ of iterateSseChunks(stream)) {
      break;
    }
    expect(cancelled).toBe(true);
  });
});
