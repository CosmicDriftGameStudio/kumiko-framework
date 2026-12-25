// kumiko-ai-provider-anthropic — public API.
//
// Plugin-feature for ai-foundation's `llmProvider` extension-point.
// Mount alongside `aiFoundationFeature` in your runtime.

export {
  AnthropicMissingToolCallError,
  type AnthropicProviderConfig,
  anthropicModelPrefixes,
  assertEmulatedToolCall,
  buildParams,
  createAnthropicProvider,
  isStrictToolSchemaCompatible,
  mapResponse,
  mapStopReason,
  resolveModelCapabilities,
} from "./anthropic.ts";
export {
  aiProviderAnthropicFeature,
  createAiProviderAnthropicFeature,
} from "./feature.ts";
