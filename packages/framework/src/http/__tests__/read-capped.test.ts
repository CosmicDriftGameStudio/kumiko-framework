import { describe, expect, test } from "bun:test";
import { readResponseCapped } from "../read-capped.ts";

function chunked(chunks: readonly string[], onCancel?: () => void): Response {
  const pending = [...chunks];
  return new Response(
    new ReadableStream<Uint8Array>({
      pull(controller) {
        const next = pending.shift();
        if (next === undefined) return controller.close();
        controller.enqueue(new TextEncoder().encode(next));
      },
      cancel: onCancel,
    }),
  );
}

describe("readResponseCapped", () => {
  test("joins the chunks of a body within the cap", async () => {
    const result = await readResponseCapped(chunked(["ab", "cd"]), 4);
    expect(result).toEqual({ kind: "ok", bytes: new TextEncoder().encode("abcd") });
  });

  test("cancels a body that passes the cap without announcing its length", async () => {
    let cancelled = false;
    const response = chunked(["ab", "cd", "ef", "gh"], () => {
      cancelled = true;
    });
    expect(await readResponseCapped(response, 3)).toEqual({ kind: "too-large" });
    expect(cancelled).toBe(true);
  });

  test("refuses an announced length above the cap", async () => {
    const response = new Response("abcd", { headers: { "content-length": "4" } });
    expect(await readResponseCapped(response, 3)).toEqual({ kind: "too-large" });
  });
});
