import { describe, expect, test } from "bun:test";
import { createMockTranscribeProvider } from "../transcribe-mock.ts";

const AUDIO = new Uint8Array([1, 2, 3, 4]);

describe("createMockTranscribeProvider", () => {
  test("returns scripted responses in FIFO order", async () => {
    const stt = createMockTranscribeProvider();
    stt.scriptText("erste");
    stt.script({ text: "zweite", language: "de", durationSeconds: 2 });

    const r1 = await stt.transcribe({ audio: AUDIO, mimeType: "audio/webm" });
    const r2 = await stt.transcribe({ audio: AUDIO, mimeType: "audio/webm" });

    expect(r1.text).toBe("erste");
    expect(r2.text).toBe("zweite");
    expect(r2.language).toBe("de");
  });

  test("falls back to the default response when the queue is empty", async () => {
    const stt = createMockTranscribeProvider({ defaultResponse: { text: "fallback" } });
    const r = await stt.transcribe({ audio: AUDIO, mimeType: "audio/wav" });
    expect(r.text).toBe("fallback");
  });

  test("records requests for assertions (audio length, mimeType, language)", async () => {
    const stt = createMockTranscribeProvider();
    stt.scriptText("ok");
    await stt.transcribe({ audio: AUDIO, mimeType: "audio/mp4", language: "de" });

    expect(stt.requests).toHaveLength(1);
    expect(stt.requests[0]?.mimeType).toBe("audio/mp4");
    expect(stt.requests[0]?.language).toBe("de");
    expect(stt.requests[0]?.audio.length).toBe(4);
  });

  test("requests getter returns a clone (readonly contract is honest)", async () => {
    const stt = createMockTranscribeProvider();
    stt.scriptText("ok");
    await stt.transcribe({ audio: AUDIO, mimeType: "audio/webm" });

    const snapshot = stt.requests;
    (snapshot as unknown as unknown[]).push("tampered");
    expect(stt.requests).toHaveLength(1);
  });

  test("reset drains queue + recorded requests", async () => {
    const stt = createMockTranscribeProvider();
    stt.scriptText("a");
    await stt.transcribe({ audio: AUDIO, mimeType: "audio/webm" });

    stt.reset();
    expect(stt.requests).toHaveLength(0);

    const r = await stt.transcribe({ audio: AUDIO, mimeType: "audio/webm" });
    expect(r.text).toContain("mock transcription");
  });

  test("implements the TranscribeProvider contract", () => {
    const stt = createMockTranscribeProvider();
    expect(stt.id).toBe("mock");
    expect(typeof stt.displayName).toBe("string");
    expect(typeof stt.transcribe).toBe("function");
  });

  describe("openStream", () => {
    const PCM = new Uint8Array(480);

    test("emits one scripted partial per append, finishes with the scripted final, and records the session", async () => {
      const stt = createMockTranscribeProvider();
      stt.scriptStream({
        partials: ["hall", "hallo wel"],
        final: { text: "hallo welt", language: "de" },
      });
      const partials: string[] = [];

      const session = await stt.openStream({
        signal: new AbortController().signal,
        onPartial: (text) => partials.push(text),
        onError: () => {},
      });
      session.appendAudio(PCM);
      session.appendAudio(PCM);
      session.appendAudio(PCM);
      const final = await session.finish();
      session.close();
      session.close();

      expect(partials).toEqual(["hall", "hallo wel"]);
      expect(final).toEqual({ text: "hallo welt", language: "de" });
      expect(stt.streamSessions).toEqual([{ appendedBytes: 1440, finished: true, closed: true }]);
    });

    test("without a script the session finishes with the default response", async () => {
      const stt = createMockTranscribeProvider({ defaultResponse: { text: "fallback" } });
      const session = await stt.openStream({
        signal: new AbortController().signal,
        onPartial: () => {},
        onError: () => {},
      });

      expect(await session.finish()).toEqual({ text: "fallback" });
    });

    test("rejects when the signal is already aborted and opens no session", async () => {
      const stt = createMockTranscribeProvider();

      await expect(
        stt.openStream({ signal: AbortSignal.abort(), onPartial: () => {}, onError: () => {} }),
      ).rejects.toThrow("aborted");
      expect(stt.streamSessions).toEqual([]);
    });

    test("an abort after opening closes the session", async () => {
      const stt = createMockTranscribeProvider();
      const controller = new AbortController();
      await stt.openStream({ signal: controller.signal, onPartial: () => {}, onError: () => {} });

      controller.abort();

      expect(stt.streamSessions[0]?.closed).toBe(true);
    });
  });
});
