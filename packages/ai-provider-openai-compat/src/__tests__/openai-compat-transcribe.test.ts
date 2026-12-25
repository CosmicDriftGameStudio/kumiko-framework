// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
import { afterEach, describe, expect, test } from "bun:test";
import { useLoopbackEndpointOptIn } from "@cosmicdrift/kumiko-ai-foundation/testing";
import {
  createOpenAICompatTranscribeProvider,
  resolveTranscriptionsUrl,
} from "../openai-compat-transcribe.ts";

type CapturedCall = {
  url: string;
  method: string | undefined;
  headers: Record<string, string>;
  body: unknown;
};

function installMockFetch(opts: { ok?: boolean; status?: number; json?: unknown; text?: string }) {
  const calls: CapturedCall[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    calls.push({ url: String(input), method: init?.method, headers, body: init?.body });
    return {
      ok: opts.ok ?? true,
      status: opts.status ?? 200,
      statusText: opts.ok === false ? "Error" : "OK",
      json: async () => opts.json ?? { text: "hallo welt" },
      // The provider reads the body as text and parses it itself (guard
      // against non-JSON 200s) — the stub must serve the JSON here too.
      text: async () => opts.text ?? JSON.stringify(opts.json ?? { text: "hallo welt" }),
    } as unknown as Response;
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

const AUDIO = new Uint8Array([1, 2, 3, 4]);
const formOf = (c: CapturedCall) => c.body as FormData;

// 203.0.113.10 is TEST-NET-3 (RFC 5737) — reserved for documentation, never
// routable, and not in any range policy.ts blocks — so `external` egress
// accepts it as a literal IP with no DNS lookup involved.
const PUBLIC_IP_ENDPOINT = "https://203.0.113.10/v1";

useLoopbackEndpointOptIn();

describe("endpoint + policy resolution (pure)", () => {
  test("resolveTranscriptionsUrl() defaults to api.openai.com/v1", () => {
    expect(resolveTranscriptionsUrl()).toBe("https://api.openai.com/v1/audio/transcriptions");
  });

  test("resolveTranscriptionsUrl() strips trailing slashes from a custom endpoint", () => {
    expect(resolveTranscriptionsUrl("http://localhost:8000/v1///")).toBe(
      "http://localhost:8000/v1/audio/transcriptions",
    );
  });
});

describe("createOpenAICompatTranscribeProvider", () => {
  test("POSTs audio to {endpoint}/audio/transcriptions, returns text + language + duration", async () => {
    mockFetch = installMockFetch({
      json: { text: "die heizung ist kaputt", language: "de", duration: 1.5 },
    });
    const stt = createOpenAICompatTranscribeProvider({
      apiKey: "",
      model: "whisper-1",
      endpoint: "http://localhost:8000/v1",
    });

    const r = await stt.transcribe({ audio: AUDIO, mimeType: "audio/webm" });

    expect(r.text).toBe("die heizung ist kaputt");
    expect(r.language).toBe("de");
    expect(r.durationSeconds).toBe(1.5);
    expect(mockFetch.calls[0]?.url).toBe("http://localhost:8000/v1/audio/transcriptions");
    expect(mockFetch.calls[0]?.method).toBe("POST");
    expect(formOf(mockFetch.calls[0]!).get("model")).toBe("whisper-1");
  });

  test("omits Authorization when apiKey empty; sends Bearer when set", async () => {
    const m1 = installMockFetch({});
    await createOpenAICompatTranscribeProvider({
      apiKey: "",
      model: "w",
      endpoint: PUBLIC_IP_ENDPOINT,
    }).transcribe({
      audio: AUDIO,
      mimeType: "audio/wav",
    });
    expect(m1.calls[0]?.headers["authorization"]).toBeUndefined();
    m1.restore();

    mockFetch = installMockFetch({});
    await createOpenAICompatTranscribeProvider({
      apiKey: "sk-xyz",
      model: "w",
      endpoint: PUBLIC_IP_ENDPOINT,
    }).transcribe({ audio: AUDIO, mimeType: "audio/wav" });
    expect(mockFetch.calls[0]?.headers["authorization"]).toBe("Bearer sk-xyz");
  });

  test("forwards the language hint into the form", async () => {
    mockFetch = installMockFetch({});
    await createOpenAICompatTranscribeProvider({
      apiKey: "",
      model: "w",
      endpoint: PUBLIC_IP_ENDPOINT,
    }).transcribe({
      audio: AUDIO,
      mimeType: "audio/webm",
      language: "de",
    });
    expect(formOf(mockFetch.calls[0]!).get("language")).toBe("de");
  });

  test("throws on a non-ok response (e.g. 401)", async () => {
    mockFetch = installMockFetch({ ok: false, status: 401, text: "unauthorized" });
    await expect(
      createOpenAICompatTranscribeProvider({
        apiKey: "",
        model: "w",
        endpoint: PUBLIC_IP_ENDPOINT,
      }).transcribe({
        audio: AUDIO,
        mimeType: "audio/wav",
      }),
    ).rejects.toThrow(/401/);
  });

  test("throws when the response has no text field", async () => {
    mockFetch = installMockFetch({ json: { language: "de" } });
    await expect(
      createOpenAICompatTranscribeProvider({
        apiKey: "",
        model: "w",
        endpoint: PUBLIC_IP_ENDPOINT,
      }).transcribe({
        audio: AUDIO,
        mimeType: "audio/wav",
      }),
    ).rejects.toThrow(/missing 'text'/);
  });

  test("a null language and a string duration are dropped, the text still comes back", async () => {
    mockFetch = installMockFetch({ json: { text: "hallo welt", language: null, duration: "3.2" } });
    const result = await createOpenAICompatTranscribeProvider({
      apiKey: "",
      model: "w",
      endpoint: PUBLIC_IP_ENDPOINT,
    }).transcribe({ audio: AUDIO, mimeType: "audio/wav" });
    expect(result).toEqual({ text: "hallo welt" });
  });

  test("a JSON null body ends in the missing-text error, not a TypeError", async () => {
    mockFetch = installMockFetch({ text: "null" });
    await expect(
      createOpenAICompatTranscribeProvider({
        apiKey: "",
        model: "w",
        endpoint: PUBLIC_IP_ENDPOINT,
      }).transcribe({ audio: AUDIO, mimeType: "audio/wav" }),
    ).rejects.toThrow("transcribe response missing 'text'");
  });
});

describe("createOpenAICompatTranscribeProvider — egress policy on the endpoint", () => {
  test("rejects a private-IP endpoint BEFORE any fetch is attempted", async () => {
    mockFetch = installMockFetch({});
    const provider = createOpenAICompatTranscribeProvider({
      apiKey: "",
      model: "w",
      endpoint: "http://10.0.0.5:8080/v1",
    });

    const err = await provider.transcribe({ audio: AUDIO, mimeType: "audio/wav" }).then(
      () => {
        throw new Error("expected reject");
      },
      (e: unknown) => e as Error,
    );
    expect(err.message).toMatch(
      /transcribe \(openai-compat\): request to http:\/\/10\.0\.0\.5:8080\/v1\/audio\/transcriptions failed/,
    );
    expect(err.cause).toBeInstanceOf(Error);
    expect((err.cause as Error).message).toMatch(/^egress: /);
    expect(mockFetch.calls).toHaveLength(0); // fetch must never have been called
  });

  test("rejects the cloud-metadata endpoint BEFORE any fetch is attempted", async () => {
    mockFetch = installMockFetch({});
    const provider = createOpenAICompatTranscribeProvider({
      apiKey: "k",
      model: "w",
      endpoint: "http://169.254.169.254/latest",
    });

    const err = await provider.transcribe({ audio: AUDIO, mimeType: "audio/wav" }).then(
      () => {
        throw new Error("expected reject");
      },
      (e: unknown) => e as Error,
    );
    expect(err.message).toMatch(/transcribe \(openai-compat\): request to .* failed/);
    expect(err.cause).toBeInstanceOf(Error);
    expect((err.cause as Error).message).toMatch(/^egress: /);
    expect(mockFetch.calls).toHaveLength(0);
  });

  test("allows a localhost endpoint (local whisper server) through the guard", async () => {
    mockFetch = installMockFetch({ json: { text: "hallo" } });
    const provider = createOpenAICompatTranscribeProvider({
      apiKey: "",
      model: "w",
      endpoint: "http://localhost:8000/v1",
    });

    const result = await provider.transcribe({ audio: AUDIO, mimeType: "audio/wav" });

    expect(result.text).toBe("hallo");
    expect(mockFetch.calls).toHaveLength(1);
  });

  test("schemeless endpoint wraps as request-failed instead of a raw TypeError", async () => {
    mockFetch = installMockFetch({});
    const provider = createOpenAICompatTranscribeProvider({
      apiKey: "",
      model: "w",
      endpoint: "localhost:8000",
    });

    const err = await provider.transcribe({ audio: AUDIO, mimeType: "audio/wav" }).then(
      () => {
        throw new Error("expected reject");
      },
      (e: unknown) => e as Error,
    );
    // Bun parses "localhost:8000/…" as scheme "localhost:" → egress rejects
    // the scheme; other runtimes may throw TypeError from new URL. Either
    // way the outer message must name the target, not leak a raw TypeError.
    expect(err).toBeInstanceOf(Error);
    expect(err.name).not.toBe("TypeError");
    expect(err.message).toMatch(
      /transcribe \(openai-compat\): request to localhost:8000\/audio\/transcriptions failed/,
    );
    expect(err.cause).toBeInstanceOf(Error);
    expect((err.cause as Error).message).toMatch(/egress:|Invalid URL/i);
    expect(mockFetch.calls).toHaveLength(0);
  });
});

test("200 with a non-JSON body → clear error instead of SyntaxError", async () => {
  mockFetch = installMockFetch({ text: "<html>proxy error</html>" });
  const provider = createOpenAICompatTranscribeProvider({
    apiKey: "k",
    model: "whisper-1",
    endpoint: PUBLIC_IP_ENDPOINT,
  });
  await expect(provider.transcribe({ audio: AUDIO, mimeType: "audio/wav" })).rejects.toThrow(
    /not JSON/,
  );
});

describe("response_format per model", () => {
  test.each([
    ["gpt-4o-transcribe", "json"],
    ["gpt-4o-mini-transcribe", "json"],
    ["whisper-1", "verbose_json"],
  ] as const)("%s asks for %s", async (model, format) => {
    mockFetch = installMockFetch({});
    const provider = createOpenAICompatTranscribeProvider({
      apiKey: "sk-test",
      model,
      endpoint: PUBLIC_IP_ENDPOINT,
    });

    await provider.transcribe({ audio: AUDIO, mimeType: "audio/wav" });

    const call = mockFetch.calls[0];
    if (!call) throw new Error("no request captured");
    expect(formOf(call).get("response_format")).toBe(format);
  });
});
