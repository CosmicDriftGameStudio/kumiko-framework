// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
import { describe, expect, test } from "bun:test";
import { UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import { clampEffort, resolveChatRequest, withModelSettings } from "../model-settings.ts";
import type {
  AiEffort,
  ChatRequest,
  ChatResponse,
  ChatStreamDelta,
  LLMProvider,
  ModelCapabilities,
} from "../types.ts";
import { isUsageBearingError } from "../usage-settlement.ts";

const CAPABILITIES: ModelCapabilities = {
  efforts: ["low", "medium", "high", "max"],
  maxOutputTokens: 64_000,
  maxNonStreamingOutputTokens: 16_000,
  inputMimeTypes: ["image/png"],
  toolUse: true,
  forcedToolChoice: true,
  streaming: true,
};

const TENANT_DEFAULTS = { effort: "high", maxTokens: 8_000 } as const;
const REQUEST: ChatRequest = { cacheable: [], messages: [{ role: "user", content: "hi" }] };

function resolve(
  request: ChatRequest,
  overrides: {
    promptSettings?: { effort?: AiEffort; maxTokens?: number };
    capabilities?: Partial<ModelCapabilities>;
    canStream?: boolean;
  } = {},
) {
  return resolveChatRequest(request, {
    promptSettings: overrides.promptSettings ?? {},
    tenantDefaults: TENANT_DEFAULTS,
    capabilities: { ...CAPABILITIES, ...overrides.capabilities },
    canStream: overrides.canStream ?? true,
  });
}

describe("resolveChatRequest — tool use", () => {
  const withTools: ChatRequest = {
    ...REQUEST,
    tools: [{ name: "t", description: "t", inputSchema: { type: "object" } }],
  };

  test("tools on a model without tool use are rejected with a 422 naming the model", () => {
    const error = (() => {
      try {
        resolveChatRequest(withTools, {
          promptSettings: {},
          tenantDefaults: TENANT_DEFAULTS,
          capabilities: { ...CAPABILITIES, toolUse: false },
          canStream: true,
          modelLabel: "llama3",
        });
      } catch (e) {
        return e;
      }
      return undefined;
    })();
    expect(error).toBeInstanceOf(UnprocessableError);
    expect(error).toMatchObject({
      details: { reason: "ai_foundation.tool_use_not_supported", model: "llama3" },
    });
  });

  test("a model without tool use still serves requests without tools", () => {
    expect(() => resolve(REQUEST, { capabilities: { toolUse: false } })).not.toThrow();
    expect(() =>
      resolve({ ...REQUEST, tools: [] }, { capabilities: { toolUse: false } }),
    ).not.toThrow();
  });
});

describe("resolveChatRequest — maxTokensCeiling", () => {
  test("caps the applied maxTokens, keeps requested in the provenance and never reaches the provider", () => {
    const resolved = resolve({ ...REQUEST, maxTokens: 30_000, maxTokensCeiling: 900 });
    expect(resolved.request.maxTokens).toBe(900);
    expect(resolved.request).not.toHaveProperty("maxTokensCeiling");
    expect(resolved.applied.maxTokens).toEqual({ requested: 30_000, applied: 900 });
  });

  test("a ceiling below the non-streaming limit turns streaming off", () => {
    const withoutCeiling = resolve({ ...REQUEST, maxTokens: 30_000 });
    expect(withoutCeiling.useStream).toBe(true);
    const withCeiling = resolve({ ...REQUEST, maxTokens: 30_000, maxTokensCeiling: 5_000 });
    expect(withCeiling.useStream).toBe(false);
    expect(withCeiling.request.maxTokens).toBe(5_000);
  });
});

describe("clampEffort", () => {
  test("clamps down to the highest supported level at or below the request", () => {
    expect(clampEffort("xhigh", ["low", "medium", "high", "max"])).toBe("high");
  });

  test("falls back to the lowest supported level when everything supported is higher", () => {
    expect(clampEffort("low", ["high", "max"])).toBe("high");
  });

  test("a model without efforts has no effort to apply", () => {
    expect(clampEffort("high", [])).toBeUndefined();
  });
});

describe("resolveChatRequest — priority", () => {
  test("prompt settings beat the request, the request beats tenant defaults", () => {
    const fromPrompt = resolve(
      { ...REQUEST, effort: "low", maxTokens: 2_000 },
      { promptSettings: { effort: "medium", maxTokens: 3_000 } },
    );
    expect(fromPrompt.request).toMatchObject({ effort: "medium", maxTokens: 3_000 });

    const fromRequest = resolve({ ...REQUEST, effort: "low", maxTokens: 2_000 });
    expect(fromRequest.request).toMatchObject({ effort: "low", maxTokens: 2_000 });

    const fromTenant = resolve(REQUEST);
    expect(fromTenant.request).toMatchObject({ effort: "high", maxTokens: 8_000 });
  });
});

describe("resolveChatRequest — clamping", () => {
  test("xhigh on a model without xhigh is clamped to high and both values are reported", () => {
    const { request, applied } = resolve({ ...REQUEST, effort: "xhigh" });
    expect(request.effort).toBe("high");
    expect(applied.effort).toEqual({ requested: "xhigh", applied: "high" });
  });

  test("a model without efforts drops the effort from the request", () => {
    const { request, applied } = resolve(REQUEST, { capabilities: { efforts: [] } });
    expect(request).not.toHaveProperty("effort");
    expect(applied.effort).toEqual({ requested: "high" });
  });

  test("maxTokens above the model's output limit is clamped to it", () => {
    const { request, applied } = resolve(
      { ...REQUEST, maxTokens: 500_000 },
      { capabilities: { maxOutputTokens: 10_000, maxNonStreamingOutputTokens: 10_000 } },
    );
    expect(request.maxTokens).toBe(10_000);
    expect(applied.maxTokens).toEqual({ requested: 500_000, applied: 10_000 });
  });
});

describe("resolveChatRequest — streaming switch", () => {
  test("maxTokens above the non-streaming limit switches to streaming when the model and provider can", () => {
    const { useStream, applied } = resolve({ ...REQUEST, maxTokens: 32_000 });
    expect(useStream).toBe(true);
    expect(applied).toMatchObject({ streamed: true, maxTokens: { applied: 32_000 } });
  });

  test("without a provider stream the value is clamped to the non-streaming limit", () => {
    const { useStream, request } = resolve({ ...REQUEST, maxTokens: 32_000 }, { canStream: false });
    expect(useStream).toBe(false);
    expect(request.maxTokens).toBe(16_000);
  });

  test("a model that cannot stream is clamped, not streamed", () => {
    const { useStream, request } = resolve(
      { ...REQUEST, maxTokens: 32_000 },
      { capabilities: { streaming: false } },
    );
    expect(useStream).toBe(false);
    expect(request.maxTokens).toBe(16_000);
  });
});

describe("resolveChatRequest — input MIME types", () => {
  test("a document the model cannot read fails with an unprocessable error naming the model", () => {
    const request: ChatRequest = {
      cacheable: [],
      messages: [
        {
          role: "user",
          content: [{ type: "document", mimeType: "application/pdf", data: "AAAA" }],
        },
      ],
    };
    expect(() =>
      resolveChatRequest(request, {
        promptSettings: {},
        tenantDefaults: TENANT_DEFAULTS,
        capabilities: CAPABILITIES,
        canStream: true,
        modelLabel: "test-model",
      }),
    ).toThrow(UnprocessableError);
  });
});

const RESPONSE: ChatResponse = {
  text: "done",
  toolCalls: [],
  usage: { inputTokens: 5, outputTokens: 7 },
  stopReason: "end_turn",
};

function streamingProvider(
  script: (request: ChatRequest) => AsyncIterable<ChatStreamDelta>,
  seen: ChatRequest[],
): LLMProvider {
  return {
    id: "scripted",
    displayName: "Scripted",
    capabilities: CAPABILITIES,
    chat: async (request) => {
      seen.push(request);
      return RESPONSE;
    },
    chatStream: (request) => {
      seen.push(request);
      return script(request);
    },
  };
}

const WRAPPER_OPTIONS = {
  promptSettings: {},
  tenantDefaults: TENANT_DEFAULTS,
  capabilities: CAPABILITIES,
  model: "scripted",
} as const;

describe("withModelSettings", () => {
  test("a small request goes through chat() and the applied settings are attached", async () => {
    const seen: ChatRequest[] = [];
    const provider = withModelSettings(
      streamingProvider(async function* () {}, seen),
      WRAPPER_OPTIONS,
    );
    const response = await provider.chat({ ...REQUEST, effort: "xhigh" });
    expect(seen[0]).toMatchObject({ effort: "high", maxTokens: 8_000 });
    expect(response.appliedSettings).toMatchObject({
      effort: { requested: "xhigh", applied: "high" },
      streamed: false,
    });
  });

  test("an oversized maxTokens is served by consuming the stream inside chat()", async () => {
    const seen: ChatRequest[] = [];
    const provider = withModelSettings(
      streamingProvider(async function* () {
        yield { kind: "text", text: "d" };
        yield { kind: "done", response: RESPONSE };
      }, seen),
      WRAPPER_OPTIONS,
    );
    const response = await provider.chat({ ...REQUEST, maxTokens: 32_000 });
    expect(response.text).toBe("done");
    expect(response.appliedSettings?.streamed).toBe(true);
    expect(seen[0]?.maxTokens).toBe(32_000);
  });

  test("a stream that breaks after a usage delta throws an error carrying that usage", async () => {
    const provider = withModelSettings(
      streamingProvider(async function* () {
        yield { kind: "usage", usage: { inputTokens: 11, outputTokens: 3 } };
        throw new Error("connection reset");
      }, []),
      WRAPPER_OPTIONS,
    );
    const error = await provider.chat({ ...REQUEST, maxTokens: 32_000 }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect(isUsageBearingError(error) && error.usage).toEqual({
      inputTokens: 11,
      outputTokens: 3,
    });
  });

  test("a stream that ends without a final response is an error, not an empty answer", async () => {
    const provider = withModelSettings(
      streamingProvider(async function* () {
        yield { kind: "usage", usage: { inputTokens: 4, outputTokens: 1 } };
      }, []),
      WRAPPER_OPTIONS,
    );
    const error = await provider.chat({ ...REQUEST, maxTokens: 32_000 }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect(isUsageBearingError(error) && error.usage).toEqual({
      inputTokens: 4,
      outputTokens: 1,
    });
  });

  test("chatStream stamps the applied settings on the done delta", async () => {
    const provider = withModelSettings(
      streamingProvider(async function* () {
        yield { kind: "done", response: RESPONSE };
      }, []),
      WRAPPER_OPTIONS,
    );
    const deltas: ChatStreamDelta[] = [];
    for await (const delta of provider.chatStream?.(REQUEST) ?? []) deltas.push(delta);
    const done = deltas.find((d) => d.kind === "done");
    expect(done?.kind === "done" && done.response.appliedSettings?.maxTokens).toEqual({
      requested: 8_000,
      applied: 8_000,
    });
  });
});
