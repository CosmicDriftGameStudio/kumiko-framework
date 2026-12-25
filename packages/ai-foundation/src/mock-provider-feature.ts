// kumiko-feature-version: 1
//
// ai-provider-mock — mock LLMProvider plugin for ai-foundation's plugin API.
// Lives in ai-foundation but is exported only through the `./testing` subpath.
// Registers as the "mock" provider; a tenant picks it up by setting
// "ai-foundation:config:text-connection" to "mock". Provider state (scripts +
// recorded requests) is isolated per tenant. Mirrors ai-provider-anthropic's
// plugin shape. Not for production — see r.describe() below.

import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { type LLMProviderPlugin, singleModelTranscribePlugin } from "./connections/plugins.ts";
import { createMockProvider, type MockProvider } from "./providers/mock.ts";
import { createMockTranscribeProvider } from "./providers/transcribe-mock.ts";
import type { LLMProvider } from "./providers/types.ts";

const FEATURE_NAME = "ai-provider-mock";

/** The single model id this plugin advertises in the provider catalog. */
export const MOCK_MODEL = "mock";

// =============================================================================
// Per-tenant mock-provider store
// =============================================================================

const providersByTenant = new Map<string, MockProvider>();

const DEFAULT_MOCK_RESPONSE = {
  text: "This is a mock response from ai-provider-mock — no real LLM call was made. Mount ai-provider-anthropic or ai-provider-openai-compat for real LLM calls.",
  toolCalls: [],
  usage: { inputTokens: 0, outputTokens: 0 },
  stopReason: "end_turn" as const,
};

function getOrCreateProviderForTenant(tenantId: string): MockProvider {
  let provider = providersByTenant.get(tenantId);
  if (!provider) {
    provider = createMockProvider({ defaultResponse: DEFAULT_MOCK_RESPONSE });
    providersByTenant.set(tenantId, provider);
  }
  return provider;
}

/** Test/demo helper: gets a tenant's mock provider so its responses can be scripted. */
// @wrapper-known test-helper
export function getMockProvider(tenantId: string): MockProvider {
  return getOrCreateProviderForTenant(tenantId);
}

// =============================================================================
// Feature-definition
// =============================================================================

export const DEFAULT_MOCK_TRANSCRIPTION_TEXT =
  "Mock dictation: this text came from the mock provider.";

export type AiProviderMockOptions = {
  /** What the mock transcribe provider returns for every clip. */
  readonly transcriptionText?: string;
};

export function createAiProviderMockFeature(options: AiProviderMockOptions = {}) {
  const transcribeProvider = createMockTranscribeProvider({
    defaultResponse: { text: options.transcriptionText ?? DEFAULT_MOCK_TRANSCRIPTION_TEXT },
  });
  return defineFeature(FEATURE_NAME, (r) => {
    r.describe(
      'Registers a scriptable in-memory LLM as the `"mock"` provider in ai-foundation, for use in demos, sample apps, and integration tests that need the full ai-foundation roundtrip without a real API call. Call `getMockProvider(tenantId).script(...)` to pre-load responses before exercising a feature handler. Not for production \u2014 returns a placeholder message when no script is queued.',
    );
    // No config/secrets in r.requires({ features }) — the mock has neither config nor an
    // API key, only ai-foundation as plugin host.
    r.requires({ features: ["ai-foundation"] });

    const plugin: LLMProviderPlugin = {
      build: async (_ctx, tenantId): Promise<LLMProvider> => {
        // Identity-stable per tenant across calls so scripted responses and
        // recorded requests accumulate.
        return getOrCreateProviderForTenant(tenantId);
      }, // @wrapper-known semantic-alias
      // Closed set of exactly one pseudo-model: there is no real backend to pick
      // from, and a per-step `model` other than this one would be a typo.
      capabilitiesFor: async (_ctx, scope, model) =>
        model === MOCK_MODEL
          ? getOrCreateProviderForTenant(scope.tenantId).capabilities
          : undefined,
      modelsFor: async () => [MOCK_MODEL],
      defaultModel: MOCK_MODEL,
    };
    r.applyExtension({ name: "llmProvider", entity: "mock", ...plugin });
    r.applyExtension({
      name: "transcribeProvider",
      entity: "mock",
      ...singleModelTranscribePlugin(transcribeProvider, { model: MOCK_MODEL }),
    });
  });
}

export const aiProviderMockFeature = createAiProviderMockFeature();
