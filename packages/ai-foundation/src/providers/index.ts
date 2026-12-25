// Provider-public surface of kumiko-ai-foundation.
//
// **Concrete provider implementations live in dedicated packages:**
//   kumiko-ai-provider-anthropic     — Anthropic Claude (SDK-bound)
//   kumiko-ai-provider-openai-compat — OpenAI Chat-Completions API
//                                        (covers OpenAI/Ollama/vLLM/...)
// Each plugin owns its own SDK dep + config + secret schema and
// registers against the `llmProvider` extension-point declared in
// ai-foundation/feature.ts. Mount the plugin-feature alongside the
// foundation in your runtime.
//
// What stays HERE (in ai-foundation):
//   - The `LLMProvider` contract every provider implements.
//   - `mock` — test helper, no SDK dep, used by the unit tests of the
//     AI feature packages to drive the provider interface without going to a
//     real API.
//
// What's deliberately NOT here: `provenance` (node:async_hooks,
// node:crypto) and `query-ai-calls` (raw kumiko_events SQL) — this barrel
// is reachable from client bundles, and even a type-only import of a
// server-only module can pull its whole graph in under Metro's static
// resolution. feature.ts, the only consumer, imports them directly from
// their submodule paths instead of through this barrel.

export { estimateAudioSecondsFromBytes, measureAudioSeconds } from "./audio-duration.ts";
export {
  AI_AVAILABILITY_REASONS,
  type AiAvailabilityReason,
  unprocessableReasonOf,
} from "./availability.ts";
export { type ChatRetryOptions, withChatRetries } from "./chat-retry.ts";
export {
  type CostableAiCall,
  resolveAiCallCostUsd,
} from "./cost-resolution.ts";
export {
  createMockProvider,
  type MockProvider,
  type MockProviderConfig,
} from "./mock.ts";
export {
  classifyProviderFailure,
  isCallAbortError,
  MAX_RETRY_AFTER_SECONDS,
  PROVIDER_FAILURE_CLASSES,
  type ProviderFailure,
  type ProviderFailureClass,
  retryAfterSecondsFromHeader,
} from "./provider-failure.ts";
export {
  createMockSpeechProvider,
  type MockSpeechProvider,
  type MockSpeechProviderConfig,
} from "./speech-mock.ts";
export {
  createMockTranscribeProvider,
  type MockStreamScript,
  type MockStreamSession,
  type MockTranscribeProvider,
  type MockTranscribeProviderConfig,
} from "./transcribe-mock.ts";
export type {
  AiEffort,
  AppliedModelSettings,
  ChatMessage,
  ChatRequest,
  ChatResponse,
  ChatRole,
  ChatStreamDelta,
  ContentBlock,
  ContentInputMimeType,
  LLMProvider,
  ModelCapabilities,
  ModelSettings,
  SpeechAudioFormat,
  SpeechModelCapabilities,
  SpeechProvider,
  SpeechRequest,
  SpeechResponse,
  TokenUsage,
  ToolCall,
  ToolDefinition,
  TranscribeModelCapabilities,
  TranscribeProvider,
  TranscribeRequest,
  TranscribeResponse,
  TranscribeStreamOptions,
  TranscribeStreamProvider,
  TranscribeStreamSession,
} from "./types.ts";
export {
  AI_EFFORTS,
  BINARY_DOCUMENT_MIME_TYPES,
  CHAT_CALL_TIMEOUT_MS,
  CONTENT_INPUT_MIME_TYPES,
  IMAGE_INPUT_MIME_TYPES,
  isAiEffort,
  MAX_MODEL_SETTINGS_OUTPUT_TOKENS,
  MIN_OUTPUT_TOKENS,
  MODEL_LISTING_TIMEOUT_MS,
  MODEL_SETTINGS_TEXT_MAX_LENGTH,
  modelSettingsSchema,
  SPEECH_AUDIO_FORMATS,
  TEXT_DOCUMENT_MIME_TYPES,
  TRANSCRIBE_STREAM_SAMPLE_RATE,
} from "./types.ts";
export {
  attachSettledUsage,
  createUsageTracker,
  estimateInputTokens,
  isUsageBearingError,
  type UsageBearingError,
} from "./usage-settlement.ts";
