// kumiko-ai-provider-openai-compat — public API.
//
// Plugin-feature for ai-foundation's `llmProvider`, `transcribeProvider` and
// `speechProvider` extension-points, one credential set for all three.
// Mount alongside `aiFoundationFeature` in your runtime.

export { listOpenAiStyleModels, parseModelListing } from "./catalog.ts";
export {
  type AiProviderOpenAICompatFeatureOptions,
  aiProviderOpenAICompatFeature,
  createAiProviderOpenAICompatFeature,
} from "./feature.ts";
export {
  MODEL_PROFILE_ENTITY_NAME,
  modelProfileEntity,
  UNPROFILED_MODEL_PROFILE,
  UNPROFILED_SPEECH_CAPABILITIES,
  UNPROFILED_TRANSCRIBE_CAPABILITIES,
} from "./model-profile.ts";
export {
  assertEmulatedToolCall as assertOpenAICompatEmulatedToolCall,
  buildBody as buildOpenAICompatBody,
  createOpenAICompatProvider,
  mapResponse as mapOpenAICompatResponse,
  mapStopReason as mapOpenAICompatStopReason,
  OpenAICompatMissingToolCallError,
  type OpenAICompatProviderConfig,
} from "./openai-compat.ts";
export {
  type OpenAICompatRealtimeConfig,
  openOpenAICompatRealtimeTranscribe,
  resolveRealtimeUrl as resolveOpenAICompatRealtimeUrl,
} from "./openai-compat-realtime-transcribe.ts";
export {
  createOpenAICompatSpeechProvider,
  type OpenAICompatSpeechConfig,
} from "./openai-compat-speech.ts";
export {
  createOpenAICompatTranscribeProvider,
  type OpenAICompatTranscribeConfig,
} from "./openai-compat-transcribe.ts";
export {
  createOpenRouterTranscribeProvider,
  type OpenRouterTranscribeConfig,
} from "./openrouter-transcribe.ts";
export { aiProviderOpenAICompatTenantDataFeature } from "./tenant-data-feature.ts";
