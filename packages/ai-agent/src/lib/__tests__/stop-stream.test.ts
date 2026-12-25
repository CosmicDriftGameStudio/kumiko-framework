import { describe, expect, test } from "bun:test";
import { stopStream } from "../stop-stream.ts";

describe("stopStream", () => {
  test("stops every track", () => {
    let stopped = 0;
    const track = { stop: () => stopped++ };
    stopStream({ getTracks: () => [track, track] } as unknown as MediaStream);
    expect(stopped).toBe(2);
  });

  test("null is a no-op", () => {
    expect(() => stopStream(null)).not.toThrow();
  });
});
