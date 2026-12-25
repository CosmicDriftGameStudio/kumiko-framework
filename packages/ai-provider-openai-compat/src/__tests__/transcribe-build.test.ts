// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// build() hands the route ai-foundation resolved (key + endpoint) to the
// transport; the plugin itself reads neither a key nor an endpoint.

import { afterEach, describe, expect, test } from "bun:test";
import type { ProviderRoute, TranscribeProviderPlugin } from "@cosmicdrift/kumiko-ai-foundation";
import { useLoopbackEndpointOptIn } from "@cosmicdrift/kumiko-ai-foundation/testing";
import { aiProviderOpenAICompatFeature } from "../feature.ts";

type BuildCtx = Parameters<TranscribeProviderPlugin["build"]>[0];

function plugin(): TranscribeProviderPlugin {
  const usage = aiProviderOpenAICompatFeature.extensionUsages.find(
    (u) => u.extensionName === "transcribeProvider" && u.entityName === "openai-compatible",
  );
  if (!usage) throw new Error("openai-compatible transcribeProvider plugin not registered");
  // @cast-boundary engine-payload — extension-usage carries unknown options
  return usage.options as TranscribeProviderPlugin;
}

const ctx = {} as unknown as BuildCtx; // @cast-boundary test stub of HandlerContext

let restoreFetch: (() => void) | null = null;
afterEach(() => {
  restoreFetch?.();
  restoreFetch = null;
});

async function transcribeWith(route: ProviderRoute) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    calls.push({
      url: String(input),
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
    });
    return Response.json({ text: "hallo" });
  }) as unknown as typeof fetch;
  restoreFetch = () => {
    globalThis.fetch = original;
  };
  const provider = await plugin().build(
    ctx,
    "t1",
    { model: "whisper-1", connectionId: "c1" },
    route,
  );
  await provider.transcribe({ audio: new Uint8Array([1]), mimeType: "audio/webm" });
  return calls[0];
}

useLoopbackEndpointOptIn();

describe("ai-provider-openai-compat transcription — plugin.build()", () => {
  test("the route's key and endpoint reach the transport", async () => {
    const call = await transcribeWith({
      apiKey: "sk-route-key",
      endpoint: "http://localhost:8000/v1",
      source: "tenant",
    });
    expect(call?.url).toBe("http://localhost:8000/v1/audio/transcriptions");
    expect(call?.headers["authorization"]).toBe("Bearer sk-route-key");
  });

  test("a keyless route (local server needs no key) sends no Authorization header", async () => {
    const call = await transcribeWith({
      apiKey: undefined,
      endpoint: "http://localhost:8000/v1",
      source: "none",
    });
    expect(call?.url).toBe("http://localhost:8000/v1/audio/transcriptions");
    expect(call?.headers["authorization"]).toBeUndefined();
  });
});
