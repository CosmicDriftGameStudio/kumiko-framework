// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
import { afterEach, describe, expect, test } from "bun:test";
import { useLoopbackEndpointOptIn } from "@cosmicdrift/kumiko-ai-foundation/testing";
import { createOpenAICompatSpeechProvider, resolveSpeechUrl } from "../openai-compat-speech.ts";

type CapturedCall = {
  url: string;
  method: string | undefined;
  headers: Record<string, string>;
  body: Record<string, unknown> | undefined;
};

function installMockFetch(opts: {
  ok?: boolean;
  status?: number;
  contentType?: string | null;
  bytes?: Uint8Array;
  text?: string;
}) {
  const calls: CapturedCall[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    calls.push({
      url: String(input),
      method: init?.method,
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body:
        init?.body === undefined
          ? undefined
          : (JSON.parse(String(init.body)) as Record<string, unknown>), // @cast-boundary test's own JSON body
    });
    const headers = new Headers();
    if (opts.contentType !== null) headers.set("content-type", opts.contentType ?? "audio/mpeg");
    return new Response(opts.text ?? new Uint8Array(opts.bytes ?? [1, 2, 3]), {
      status: opts.status ?? 200,
      headers,
    });
  }) as unknown as typeof fetch;
  return {
    calls,
    restore: () => {
      globalThis.fetch = original;
    },
  };
}

let mockFetch: ReturnType<typeof installMockFetch> | null = null;
afterEach(() => {
  mockFetch?.restore();
  mockFetch = null;
});

// TEST-NET-3 (RFC 5737): a literal public IP that `external` egress accepts without DNS.
const PUBLIC_IP_ENDPOINT = "https://203.0.113.10/v1";

useLoopbackEndpointOptIn();

describe("resolveSpeechUrl", () => {
  test("defaults to api.openai.com/v1", () => {
    expect(resolveSpeechUrl()).toBe("https://api.openai.com/v1/audio/speech");
  });

  test("strips trailing slashes from a custom endpoint", () => {
    expect(resolveSpeechUrl("http://localhost:8880/v1///")).toBe(
      "http://localhost:8880/v1/audio/speech",
    );
  });
});

describe("createOpenAICompatSpeechProvider", () => {
  test("POSTs model/input/voice/response_format to {endpoint}/audio/speech and returns the bytes", async () => {
    mockFetch = installMockFetch({ bytes: new Uint8Array([9, 8, 7]) });
    const tts = createOpenAICompatSpeechProvider({
      apiKey: "",
      model: "kokoro",
      voice: "af_bella",
      endpoint: "http://localhost:8880/v1",
    });

    const r = await tts.speak({ text: "hallo welt" });

    expect(Array.from(r.audio)).toEqual([9, 8, 7]);
    expect(r.mimeType).toBe("audio/mpeg");
    expect(mockFetch.calls[0]?.url).toBe("http://localhost:8880/v1/audio/speech");
    expect(mockFetch.calls[0]?.method).toBe("POST");
    expect(mockFetch.calls[0]?.body).toEqual({
      model: "kokoro",
      input: "hallo welt",
      voice: "af_bella",
      response_format: "mp3",
    });
  });

  test("a voice on the request wins over the configured default", async () => {
    mockFetch = installMockFetch({});
    await createOpenAICompatSpeechProvider({
      apiKey: "",
      model: "m",
      voice: "default-voice",
      endpoint: PUBLIC_IP_ENDPOINT,
    }).speak({ text: "x", voice: "other" });
    expect(mockFetch.calls[0]?.body?.["voice"]).toBe("other");
  });

  test("omits Authorization when apiKey is empty; sends Bearer when set", async () => {
    const empty = installMockFetch({});
    await createOpenAICompatSpeechProvider({
      apiKey: "",
      model: "m",
      voice: "v",
      endpoint: PUBLIC_IP_ENDPOINT,
    }).speak({ text: "x" });
    expect(empty.calls[0]?.headers["authorization"]).toBeUndefined();
    empty.restore();

    mockFetch = installMockFetch({});
    await createOpenAICompatSpeechProvider({
      apiKey: "sk-xyz",
      model: "m",
      voice: "v",
      endpoint: PUBLIC_IP_ENDPOINT,
    }).speak({ text: "x" });
    expect(mockFetch.calls[0]?.headers["authorization"]).toBe("Bearer sk-xyz");
  });

  test("falls back to the requested format's mime type when the server sends no content-type", async () => {
    mockFetch = installMockFetch({ contentType: null });
    const r = await createOpenAICompatSpeechProvider({
      apiKey: "",
      model: "m",
      voice: "v",
      endpoint: PUBLIC_IP_ENDPOINT,
    }).speak({ text: "x", format: "wav" });
    expect(r.mimeType).toBe("audio/wav");
    expect(mockFetch.calls[0]?.body?.["response_format"]).toBe("wav");
  });

  test("throws on a non-ok response", async () => {
    mockFetch = installMockFetch({ status: 401, text: "unauthorized", contentType: "text/plain" });
    await expect(
      createOpenAICompatSpeechProvider({
        apiKey: "",
        model: "m",
        voice: "v",
        endpoint: PUBLIC_IP_ENDPOINT,
      }).speak({ text: "x" }),
    ).rejects.toThrow(/401/);
  });

  test("a 200 with a non-audio body (proxy page) is rejected", async () => {
    mockFetch = installMockFetch({ text: "<html>proxy error</html>", contentType: "text/html" });
    await expect(
      createOpenAICompatSpeechProvider({
        apiKey: "",
        model: "m",
        voice: "v",
        endpoint: PUBLIC_IP_ENDPOINT,
      }).speak({ text: "x" }),
    ).rejects.toThrow(/not audio/);
  });

  test("an empty audio body is rejected", async () => {
    mockFetch = installMockFetch({ bytes: new Uint8Array() });
    await expect(
      createOpenAICompatSpeechProvider({
        apiKey: "",
        model: "m",
        voice: "v",
        endpoint: PUBLIC_IP_ENDPOINT,
      }).speak({ text: "x" }),
    ).rejects.toThrow(/empty/);
  });
});

describe("createOpenAICompatSpeechProvider — egress policy on the endpoint", () => {
  test("rejects a private-IP endpoint BEFORE any fetch is attempted", async () => {
    mockFetch = installMockFetch({});
    const err = await createOpenAICompatSpeechProvider({
      apiKey: "",
      model: "m",
      voice: "v",
      endpoint: "http://10.0.0.5:8080/v1",
    })
      .speak({ text: "x" })
      .then(
        () => {
          throw new Error("expected reject");
        },
        (e: unknown) => e as Error,
      );
    expect(err.message).toMatch(
      /speech \(openai-compat\): request to http:\/\/10\.0\.0\.5:8080\/v1\/audio\/speech failed/,
    );
    expect((err.cause as Error).message).toMatch(/^egress: /);
    expect(mockFetch.calls).toHaveLength(0);
  });

  test("allows a localhost endpoint (local TTS server) through the guard", async () => {
    mockFetch = installMockFetch({});
    const r = await createOpenAICompatSpeechProvider({
      apiKey: "",
      model: "m",
      voice: "v",
      endpoint: "http://localhost:8880/v1",
    }).speak({ text: "x" });
    expect(r.audio.length).toBeGreaterThan(0);
    expect(mockFetch.calls).toHaveLength(1);
  });
});

describe("createOpenAICompatSpeechProvider — response size cap", () => {
  test("a body larger than the cap is rejected instead of buffered", async () => {
    mockFetch = installMockFetch({ bytes: new Uint8Array(10 * 1024 * 1024 + 1) });
    await expect(
      createOpenAICompatSpeechProvider({
        apiKey: "",
        model: "m",
        voice: "v",
        endpoint: PUBLIC_IP_ENDPOINT,
      }).speak({ text: "x" }),
    ).rejects.toThrow(/exceeds/);
  });
});
