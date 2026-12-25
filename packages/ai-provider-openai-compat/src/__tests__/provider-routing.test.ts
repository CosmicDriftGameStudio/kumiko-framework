import { afterEach, describe, expect, test } from "bun:test";
import type {
  LLMProviderPlugin,
  ProviderRoute,
  SpeechProviderPlugin,
  TranscribeProviderPlugin,
} from "@cosmicdrift/kumiko-ai-foundation";
import { AiFoundationReasons } from "@cosmicdrift/kumiko-ai-foundation";
import * as z from "zod";
import { aiProviderOpenAICompatFeature } from "../feature.ts";
import { buildBody } from "../openai-compat.ts";
import {
  chatProviderRoutingFor,
  isOpenRouterEndpoint,
  transcriptionProviderRoutingFor,
} from "../provider-routing.ts";
import { type FetchMock, installFetchMock, minimalChatRequest } from "./mock-fetch.ts";

const EU = "https://eu.openrouter.ai";
const EU_ENDPOINT = `${EU}/api/v1`;
const ROUTING = { allow_fallbacks: false, order: ["mistral"] };

const route = (fields: Partial<ProviderRoute>): ProviderRoute => ({
  apiKey: "sk-test",
  endpoint: undefined,
  source: "tenant",
  ...fields,
});

const reasonOf = (error: unknown) =>
  z.object({ details: z.looseObject({ reason: z.string() }) }).parse(error).details.reason;

function reasonOfThrown(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    return reasonOf(error);
  }
  throw new Error("expected a refusal");
}

describe("isOpenRouterEndpoint", () => {
  test.each([
    ["https://openrouter.ai/api/v1", true],
    [EU_ENDPOINT, true],
    ["http://openrouter.ai/api/v1", false],
    ["https://openrouter.ai.attacker.example/api/v1", false],
    ["https://notopenrouter.ai/api/v1", false],
    ["http://localhost:11434/v1", false],
  ])("%s → %s", (endpoint, expected) => {
    expect(isOpenRouterEndpoint(endpoint)).toBe(expected);
  });
});

describe("chatProviderRoutingFor", () => {
  test("sends the connection's routing to OpenRouter only", () => {
    const routed = route({ providerRouting: ROUTING });
    expect(
      chatProviderRoutingFor("openai-compatible", routed, "https://openrouter.ai/api/v1"),
    ).toEqual(ROUTING);
    expect(chatProviderRoutingFor("openai-compatible", routed, "http://localhost:11434/v1")).toBe(
      undefined,
    );
    expect(chatProviderRoutingFor("openai", routed, undefined)).toBeUndefined();
  });

  test("under EU/ZDR forces zdr and data_collection deny on an allow-listed endpoint", () => {
    const routed = route({
      endpoint: EU_ENDPOINT,
      providerRouting: { ...ROUTING, data_collection: "allow", zdr: false },
      euZdrRequired: true,
      euZdrEndpoints: [EU],
    });
    expect(chatProviderRoutingFor("openai-compatible", routed, EU_ENDPOINT)).toEqual({
      ...ROUTING,
      zdr: true,
      data_collection: "deny",
    });
  });

  test.each([
    ["another endpoint", "openai-compatible", "https://openrouter.ai/api/v1", [EU]],
    ["no endpoint", "openai-compatible", undefined, [EU]],
    ["an empty allow-list", "openai-compatible", EU_ENDPOINT, []],
    ["another kind", "openai", EU_ENDPOINT, [EU]],
  ])("under EU/ZDR fails closed on %s", (_label, kind, endpoint, allowed) => {
    const routed = route({ endpoint, euZdrRequired: true, euZdrEndpoints: allowed });
    expect(reasonOfThrown(() => chatProviderRoutingFor(kind, routed, endpoint))).toBe(
      AiFoundationReasons.euZdrEndpointNotAllowed,
    );
  });
});

describe("transcriptionProviderRoutingFor", () => {
  test("under EU/ZDR sends exactly zdr and data_collection deny, whatever the connection pins", () => {
    const routed = route({
      endpoint: EU_ENDPOINT,
      providerRouting: { ...ROUTING, only: ["mistral"], data_collection: "allow", zdr: false },
      euZdrRequired: true,
      euZdrEndpoints: [EU],
    });
    expect(transcriptionProviderRoutingFor("openai-compatible", routed, EU_ENDPOINT)).toEqual({
      zdr: true,
      data_collection: "deny",
    });
  });

  test("outside EU/ZDR an OpenRouter endpoint gets the pinned zdr and data_collection only", () => {
    const routed = route({ providerRouting: { ...ROUTING, zdr: true } });
    expect(
      transcriptionProviderRoutingFor("openai-compatible", routed, "https://openrouter.ai/api/v1"),
    ).toEqual({ zdr: true });
  });

  test("outside EU/ZDR nothing is sent without pinned zdr or data_collection", () => {
    const routed = route({ providerRouting: ROUTING });
    expect(
      transcriptionProviderRoutingFor("openai-compatible", routed, "https://openrouter.ai/api/v1"),
    ).toBeUndefined();
  });

  test("another host never gets the object", () => {
    const routed = route({ providerRouting: { zdr: true } });
    expect(
      transcriptionProviderRoutingFor("openai-compatible", routed, "http://localhost:11434/v1"),
    ).toBeUndefined();
  });

  test("under EU/ZDR an endpoint outside the allow-list is refused", () => {
    const routed = route({ euZdrRequired: true, euZdrEndpoints: [EU] });
    expect(
      reasonOfThrown(() =>
        transcriptionProviderRoutingFor(
          "openai-compatible",
          routed,
          "https://openrouter.ai/api/v1",
        ),
      ),
    ).toBe(AiFoundationReasons.euZdrEndpointNotAllowed);
  });
});

describe("buildBody", () => {
  test("carries the routing as the `provider` object", () => {
    const body = buildBody(minimalChatRequest, "m", false, { zdr: true, data_collection: "deny" });
    expect(body.provider).toEqual({ zdr: true, data_collection: "deny" });
  });

  test("has no `provider` field without routing", () => {
    expect("provider" in buildBody(minimalChatRequest, "m")).toBe(false);
  });
});

function pluginOf<T>(extensionName: string): T {
  const usage = aiProviderOpenAICompatFeature.extensionUsages.find(
    (u) => u.extensionName === extensionName && u.entityName === "openai-compatible",
  );
  if (!usage) throw new Error(`openai-compatible ${extensionName} plugin not registered`);
  // @cast-boundary engine-payload — extension-usage carries unknown options
  return usage.options as T;
}

type BuildCtx = Parameters<SpeechProviderPlugin["build"]>[0];
const ctx = {} as unknown as BuildCtx; // @cast-boundary test stub of HandlerContext

let fetchMock: FetchMock | null = null;
afterEach(() => {
  fetchMock?.restore();
  fetchMock = null;
});

describe("audio under EU/ZDR", () => {
  const euRoute = route({ endpoint: EU_ENDPOINT, euZdrRequired: true, euZdrEndpoints: [EU] });

  test("transcription builds the JSON provider, which cannot stream, without any request", async () => {
    fetchMock = installFetchMock(() => Response.json({ text: "x" }));
    const provider = await pluginOf<TranscribeProviderPlugin>("transcribeProvider").build(
      ctx,
      "t1",
      { model: "whisper-1", connectionId: "c1" },
      euRoute,
    );
    expect(provider.id).toBe("openrouter");
    expect(provider.openStream).toBeUndefined();
    expect(fetchMock.captured).toHaveLength(0);
  });

  test("transcription towards an endpoint outside the allow-list is refused before any request", async () => {
    fetchMock = installFetchMock(() => Response.json({ text: "x" }));
    const build = pluginOf<TranscribeProviderPlugin>("transcribeProvider").build(
      ctx,
      "t1",
      { model: "whisper-1", connectionId: "c1" },
      route({
        endpoint: "https://openrouter.ai/api/v1",
        euZdrRequired: true,
        euZdrEndpoints: [EU],
      }),
    );
    expect(
      reasonOf(
        await build.then(
          () => undefined,
          (error: unknown) => error,
        ),
      ),
    ).toBe(AiFoundationReasons.euZdrEndpointNotAllowed);
    expect(fetchMock.captured).toHaveLength(0);
  });

  test("speech is refused before any request", async () => {
    fetchMock = installFetchMock(() => new Response(new Uint8Array([1])));
    const build = pluginOf<SpeechProviderPlugin>("speechProvider").build(
      ctx,
      "t1",
      { model: "tts-1", connectionId: "c1", voice: "alloy" },
      euRoute,
    );
    expect(
      reasonOf(
        await build.then(
          () => undefined,
          (error: unknown) => error,
        ),
      ),
    ).toBe(AiFoundationReasons.euZdrRequestNotRoutable);
    expect(fetchMock.captured).toHaveLength(0);
  });
});

describe("model listing under EU/ZDR", () => {
  test("is refused before any request when the endpoint is off the allow-list", async () => {
    fetchMock = installFetchMock(() => Response.json({ data: [] }));
    const listModels = pluginOf<LLMProviderPlugin>("llmProvider").listModels;
    if (!listModels) throw new Error("openai-compatible llmProvider has no listing");
    const offList = route({
      endpoint: "https://openrouter.ai/api/v1",
      euZdrRequired: true,
      euZdrEndpoints: [EU],
    });
    const outcome = await listModels(offList, fetch).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(reasonOf(outcome)).toBe(AiFoundationReasons.euZdrEndpointNotAllowed);
    expect(fetchMock.captured).toHaveLength(0);
  });
});
