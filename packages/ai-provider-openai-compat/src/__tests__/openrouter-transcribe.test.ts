import { describe, expect, test } from "bun:test";
import { createOpenRouterTranscribeProvider } from "../openrouter-transcribe.ts";

type Call = { url: string; init: { method?: string; headers?: unknown; body?: unknown } };

function mockFetch(opts: { ok?: boolean; status?: number; json?: unknown; text?: string }) {
  const calls: Call[] = [];
  const fn = (async (url: string, init: Call["init"]) => {
    calls.push({ url, init });
    return {
      ok: opts.ok ?? true,
      status: opts.status ?? 200,
      statusText: opts.ok === false ? "Error" : "OK",
      text: async () => opts.text ?? JSON.stringify(opts.json ?? { text: "hallo welt" }),
    } as unknown as Response;
  }) as unknown as typeof fetch;
  return { fn, calls };
}

const AUDIO = new Uint8Array([1, 2, 3, 4]);
const headersOf = (c: Call) => c.init.headers as Record<string, string>;
const bodyOf = (c: Call) => JSON.parse(c.init.body as string);

describe("createOpenRouterTranscribeProvider", () => {
  test("POSTs JSON+base64 input_audio to {endpoint}/audio/transcriptions", async () => {
    const { fn, calls } = mockFetch({ json: { text: "die heizung ist kaputt" } });
    const stt = createOpenRouterTranscribeProvider({
      apiKey: "sk-or-xyz",
      model: "qwen/qwen3-asr-flash-2026-02-10",
      fetchImpl: fn,
    });

    const r = await stt.transcribe({ audio: AUDIO, mimeType: "audio/wav" });

    expect(r.text).toBe("die heizung ist kaputt");
    expect(calls[0]?.url).toBe("https://openrouter.ai/api/v1/audio/transcriptions");
    expect(calls[0]?.init.method).toBe("POST");
    const body = bodyOf(calls[0]!);
    expect(body.model).toBe("qwen/qwen3-asr-flash-2026-02-10");
    expect(body.input_audio.format).toBe("wav");
    expect(body.input_audio.data).toBe(Buffer.from(AUDIO).toString("base64"));
    expect(headersOf(calls[0]!)["Authorization"]).toBe("Bearer sk-or-xyz");
    expect(headersOf(calls[0]!)["Content-Type"]).toBe("application/json");
  });

  test("sends provider and the ISO-639-1 part of the language", async () => {
    const { fn, calls } = mockFetch({});
    await createOpenRouterTranscribeProvider({
      apiKey: "k",
      model: "m",
      providerRouting: { zdr: true, data_collection: "deny" },
      fetchImpl: fn,
    }).transcribe({ audio: AUDIO, mimeType: "audio/wav", language: "de-DE" });

    expect(bodyOf(calls[0]!).provider).toEqual({ zdr: true, data_collection: "deny" });
    expect(bodyOf(calls[0]!).language).toBe("de");
  });

  test("omits provider and language when none are given", async () => {
    const { fn, calls } = mockFetch({});
    await createOpenRouterTranscribeProvider({ apiKey: "k", model: "m", fetchImpl: fn }).transcribe(
      { audio: AUDIO, mimeType: "audio/wav" },
    );

    expect("provider" in bodyOf(calls[0]!)).toBe(false);
    expect("language" in bodyOf(calls[0]!)).toBe(false);
  });

  test("maps audio/mpeg to mp3", async () => {
    const { fn, calls } = mockFetch({});
    await createOpenRouterTranscribeProvider({ apiKey: "k", model: "m", fetchImpl: fn }).transcribe(
      {
        audio: AUDIO,
        mimeType: "audio/mpeg",
      },
    );

    expect(bodyOf(calls[0]!).input_audio.format).toBe("mp3");
  });

  test.each(["audio/unknown", "constructor", "toString;codecs=x", "__proto__"])(
    "rejects unsupported MIME type %s",
    async (mimeType) => {
      const { fn, calls } = mockFetch({});
      await expect(
        createOpenRouterTranscribeProvider({ apiKey: "k", model: "m", fetchImpl: fn }).transcribe({
          audio: AUDIO,
          mimeType,
        }),
      ).rejects.toThrow(/unsupported mimeType/);
      expect(calls).toHaveLength(0);
    },
  );

  test("strips MIME parameters before format lookup (MediaRecorder codecs)", async () => {
    const { fn, calls } = mockFetch({});
    await createOpenRouterTranscribeProvider({ apiKey: "k", model: "m", fetchImpl: fn }).transcribe(
      {
        audio: AUDIO,
        mimeType: "audio/webm;codecs=opus",
      },
    );
    expect(bodyOf(calls[0]!).input_audio.format).toBe("webm");
  });

  test("sends optional HTTP-Referer / X-OpenRouter-Title headers when configured", async () => {
    const { fn, calls } = mockFetch({});
    await createOpenRouterTranscribeProvider({
      apiKey: "k",
      model: "m",
      siteUrl: "https://demo-app.example",
      siteName: "Demo App",
      fetchImpl: fn,
    }).transcribe({ audio: AUDIO, mimeType: "audio/wav" });

    expect(headersOf(calls[0]!)["HTTP-Referer"]).toBe("https://demo-app.example");
    expect(headersOf(calls[0]!)["X-OpenRouter-Title"]).toBe("Demo App");
  });

  test("throws on a non-ok response (e.g. 401)", async () => {
    const { fn } = mockFetch({ ok: false, status: 401, text: "unauthorized" });
    await expect(
      createOpenRouterTranscribeProvider({ apiKey: "k", model: "m", fetchImpl: fn }).transcribe({
        audio: AUDIO,
        mimeType: "audio/wav",
      }),
    ).rejects.toThrow(/401/);
  });

  test("throws when the response has no text field", async () => {
    const { fn } = mockFetch({ json: { foo: "bar" } });
    await expect(
      createOpenRouterTranscribeProvider({ apiKey: "k", model: "m", fetchImpl: fn }).transcribe({
        audio: AUDIO,
        mimeType: "audio/wav",
      }),
    ).rejects.toThrow(/missing 'text'/);
  });

  test("a JSON null body ends in the missing-text error, not a TypeError", async () => {
    const { fn } = mockFetch({ text: "null" });
    await expect(
      createOpenRouterTranscribeProvider({ apiKey: "k", model: "m", fetchImpl: fn }).transcribe({
        audio: AUDIO,
        mimeType: "audio/wav",
      }),
    ).rejects.toThrow("transcribe response missing 'text'");
  });

  test("200 with a non-JSON body → clear error instead of SyntaxError", async () => {
    const { fn } = mockFetch({ text: "<html>proxy error</html>" });
    await expect(
      createOpenRouterTranscribeProvider({ apiKey: "k", model: "m", fetchImpl: fn }).transcribe({
        audio: AUDIO,
        mimeType: "audio/wav",
      }),
    ).rejects.toThrow(/not JSON/);
  });
});
