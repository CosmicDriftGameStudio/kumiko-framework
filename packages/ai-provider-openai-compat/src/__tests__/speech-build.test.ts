// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// build() hands the route ai-foundation resolved (key + endpoint) to the
// transport; the plugin itself reads neither a key nor an endpoint.

import { afterEach, describe, expect, test } from "bun:test";
import type { ProviderRoute, SpeechProviderPlugin } from "@cosmicdrift/kumiko-ai-foundation";
import { useLoopbackEndpointOptIn } from "@cosmicdrift/kumiko-ai-foundation/testing";
import { aiProviderOpenAICompatFeature } from "../feature.ts";

type BuildCtx = Parameters<SpeechProviderPlugin["build"]>[0];

function plugin(): SpeechProviderPlugin {
  const usage = aiProviderOpenAICompatFeature.extensionUsages.find(
    (u) => u.extensionName === "speechProvider" && u.entityName === "openai-compatible",
  );
  if (!usage) throw new Error("openai-compatible speechProvider plugin not registered");
  // @cast-boundary engine-payload — extension-usage carries unknown options
  return usage.options as SpeechProviderPlugin;
}

const ctx = {} as unknown as BuildCtx; // @cast-boundary test stub of HandlerContext

let restoreFetch: (() => void) | null = null;
afterEach(() => {
  restoreFetch?.();
  restoreFetch = null;
});

async function speakWith(route: ProviderRoute) {
  const calls: { url: string; headers: Record<string, string>; body: unknown }[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    calls.push({
      url: String(input),
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: JSON.parse(String(init?.body)),
    });
    return new Response(new Uint8Array([1]), { headers: { "content-type": "audio/mpeg" } });
  }) as unknown as typeof fetch;
  restoreFetch = () => {
    globalThis.fetch = original;
  };
  const provider = await plugin().build(
    ctx,
    "t1",
    { model: "tts-1", connectionId: "c1", voice: "alloy" },
    route,
  );
  await provider.speak({ text: "hallo" });
  return calls[0];
}

useLoopbackEndpointOptIn();

describe("ai-provider-openai-compat speech — plugin.build()", () => {
  test("the route's key and endpoint reach the transport, model and voice come from the call", async () => {
    const call = await speakWith({
      apiKey: "sk-route-key",
      endpoint: "http://localhost:8880/v1",
      source: "tenant",
    });
    expect(call?.url).toBe("http://localhost:8880/v1/audio/speech");
    expect(call?.headers["authorization"]).toBe("Bearer sk-route-key");
    expect(call?.body).toMatchObject({ model: "tts-1", voice: "alloy" });
  });

  test("a keyless route (local server needs no key) sends no Authorization header", async () => {
    const call = await speakWith({
      apiKey: undefined,
      endpoint: "http://localhost:8880/v1",
      source: "none",
    });
    expect(call?.headers["authorization"]).toBeUndefined();
  });

  test("an unset voice fails the build with the setting named", async () => {
    await expect(
      plugin().build(
        ctx,
        "t1",
        { model: "tts-1", connectionId: "c1", voice: "" },
        {
          apiKey: undefined,
          endpoint: undefined,
          source: "none",
        },
      ),
    ).rejects.toThrow(/speechVoice/);
  });

  test.each([{ zdr: true }, { data_collection: "deny" as const }])(
    "a route with privacy settings read-aloud cannot send is refused: %j",
    async (providerRouting) => {
      await expect(
        speakWith({
          apiKey: "sk-route-key",
          endpoint: "https://openrouter.ai/api/v1",
          source: "tenant",
          providerRouting,
        }),
      ).rejects.toMatchObject({
        details: { reason: "ai_foundation.connection_eu_zdr_request_not_routable" },
      });
    },
  );
});
