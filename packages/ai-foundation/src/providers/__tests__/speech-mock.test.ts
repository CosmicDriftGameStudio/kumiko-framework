import { describe, expect, test } from "bun:test";
import { createMockSpeechProvider } from "../speech-mock.ts";

describe("createMockSpeechProvider", () => {
  test("returns scripted responses in FIFO order, then the default", async () => {
    const tts = createMockSpeechProvider();
    tts.script({ audio: new Uint8Array([1]), mimeType: "audio/wav" });

    const first = await tts.speak({ text: "a" });
    const second = await tts.speak({ text: "b" });

    expect(first.mimeType).toBe("audio/wav");
    expect(second.mimeType).toBe("audio/mpeg");
  });

  test("records requests and reset() drains them", async () => {
    const tts = createMockSpeechProvider();
    await tts.speak({ text: "hallo", voice: "alloy" });

    expect(tts.requests).toHaveLength(1);
    expect(tts.requests[0]?.voice).toBe("alloy");
    tts.reset();
    expect(tts.requests).toHaveLength(0);
  });
});
