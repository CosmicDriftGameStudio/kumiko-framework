// kumiko-ai-foundation — public API.
//
// Provider abstraction, AI connections and metering. AI feature packages and
// the provider plugins (`kumiko-ai-provider-anthropic`,
// `kumiko-ai-provider-openai-compat`) depend on it; the plugins implement the
// `LLMProviderPlugin` contract and register against the `llmProvider`
// extension point.
//
// Consumers never reach past this barrel into provider-internal
// modules — that lets us refactor the inside (e.g. add a new provider
// plugin, reshape `buildParams`) without touching the consumers.

export type { AiMeteringContext, AiProviderContext } from "./ai-provider-context.ts";
export { asRecord } from "./as-record.ts";
export type { SelectOption } from "./connections/capability-filter.ts";
export {
  type ConnectionFetch,
  createConnectionFetchForTenant,
} from "./connections/connection-fetch.ts";
export {
  assertEuZdrConnection,
  type ConnectionDataPolicy,
  type ConnectionOrigin,
  DEFAULT_EU_ZDR_ENDPOINTS,
  effectiveProviderRouting,
  isEuZdrEndpoint,
  type ProviderRouting,
  providerRoutingSchema,
  refuseUnroutableEuZdrRequest,
} from "./connections/data-policy.ts";
export {
  type LLMProviderBuildOverrides,
  type LLMProviderOverrides,
  type LLMProviderPlugin,
  type ModalityProviderBuildOverrides,
  type ProviderModelSurface,
  type SpeechProviderBuildOverrides,
  type SpeechProviderPlugin,
  singleModelPlugin,
  singleModelSpeechPlugin,
  singleModelTranscribePlugin,
  type TranscribeProviderPlugin,
} from "./connections/plugins.ts";
export { type ConnectionCtx, platformConnectionIdOf } from "./connections/resolver.ts";
export {
  createForgetTenantRowsHook,
  warnIfTenantDestroyIsUncovered,
} from "./connections/tenant-destroy-hooks.ts";
export type { CatalogModelRecord, ModelScope } from "./connections/types.ts";
export {
  assertKnownModelSettings,
  type CapabilityAvailability,
  capabilityAvailability,
  createLLMProviderForTenant,
  createSpeechProviderForTenant,
  createStreamingTranscribeProviderForTenant,
  createTranscribeProviderForTenant,
  type LLMProviderCatalogEntry,
  llmProviderCatalog,
  type ProviderCatalogEntry,
  providerCatalog,
  resolveProviderForModelSettings,
  transcriptionBudgetFromConfig,
} from "./factory.ts";
export {
  aiFoundationEnvSchema,
  aiFoundationFeature,
  createAiFoundationFeature,
  type HandlerContext,
} from "./feature.ts";
export {
  type AiCallsCosts,
  type AiCallsHandlerLabels,
  type AiFoundationFeatureOptions,
  DEFAULT_AI_CALLS_COSTS,
  euZdrEndpointsOf,
  isEuZdrEnforced,
  isSystemAdminUser,
  isTenantConfigurationLocked,
  mayChangeModelSettings,
  type PlatformModelsResolver,
  type PlatformModelsScope,
} from "./foundation-options.ts";
export { fenceAsData } from "./prompt/fence.ts";
export {
  isConfidence,
  type ParsedProposedAction,
  parseProposedActions,
} from "./proposed-actions.ts";
export {
  type AggregateUsage,
  ANTHROPIC_PRICING,
  addUsage,
  type CostBreakdown,
  computeCost,
  emptyUsage,
  formatCostReport,
  isKnownModel,
  isPricedModel,
  type KnownModel,
  type PricingRow,
  resolvePricing,
} from "./providers/cost.ts";
export { openEndpointWebSocket } from "./providers/endpoint-websocket.ts";
export {
  AI_AVAILABILITY_REASONS,
  AI_EFFORTS,
  type AiAvailabilityReason,
  type AiEffort,
  type AppliedModelSettings,
  attachSettledUsage,
  BINARY_DOCUMENT_MIME_TYPES,
  CHAT_CALL_TIMEOUT_MS,
  type ChatMessage,
  type ChatRequest,
  type ChatResponse,
  type ChatRetryOptions,
  type ChatRole,
  type ChatStreamDelta,
  CONTENT_INPUT_MIME_TYPES,
  type ContentBlock,
  type ContentInputMimeType,
  type CostableAiCall,
  classifyProviderFailure,
  createMockProvider,
  createMockSpeechProvider,
  createMockTranscribeProvider,
  createUsageTracker,
  estimateAudioSecondsFromBytes,
  estimateInputTokens,
  IMAGE_INPUT_MIME_TYPES,
  isAiEffort,
  isCallAbortError,
  isUsageBearingError,
  type LLMProvider,
  MAX_MODEL_SETTINGS_OUTPUT_TOKENS,
  MAX_RETRY_AFTER_SECONDS,
  MIN_OUTPUT_TOKENS,
  MODEL_LISTING_TIMEOUT_MS,
  MODEL_SETTINGS_TEXT_MAX_LENGTH,
  type MockProvider,
  type MockProviderConfig,
  type MockSpeechProvider,
  type MockSpeechProviderConfig,
  type MockStreamScript,
  type MockStreamSession,
  type MockTranscribeProvider,
  type MockTranscribeProviderConfig,
  type ModelCapabilities,
  type ModelSettings,
  measureAudioSeconds,
  modelSettingsSchema,
  PROVIDER_FAILURE_CLASSES,
  type ProviderFailure,
  type ProviderFailureClass,
  resolveAiCallCostUsd,
  retryAfterSecondsFromHeader,
  SPEECH_AUDIO_FORMATS,
  type SpeechAudioFormat,
  type SpeechModelCapabilities,
  type SpeechProvider,
  type SpeechRequest,
  type SpeechResponse,
  TEXT_DOCUMENT_MIME_TYPES,
  type TokenUsage,
  type ToolCall,
  type ToolDefinition,
  TRANSCRIBE_STREAM_SAMPLE_RATE,
  type TranscribeModelCapabilities,
  type TranscribeProvider,
  type TranscribeRequest,
  type TranscribeResponse,
  type TranscribeStreamOptions,
  type TranscribeStreamProvider,
  type TranscribeStreamSession,
  type UsageBearingError,
  unprocessableReasonOf,
  withChatRetries,
} from "./providers/index.ts";
export { ModelListingHttpError } from "./providers/model-listing-error.ts";
export {
  type CatalogCapabilities,
  CONNECTION_OPTIONS_QUERY,
  MODEL_OPTIONS_QUERY,
} from "./providers/model-serving.ts";
export {
  clampEffort,
  type ModelSettingsTenantDefaults,
  type PromptModelSettings,
  type ResolveChatRequestOptions,
  type ResolvedChatRequest,
  resolveChatRequest,
  withModelSettings,
} from "./providers/model-settings.ts";
export {
  enforceMonthlyCap,
  type MonthlyCap,
  releaseMonthlyCapReservation,
  reserveMonthlyCap,
  settleMonthlyCapReservation,
} from "./providers/monthly-cap.ts";
export {
  DEFAULT_PLATFORM_MONTHLY_SPEECH_CHARACTERS,
  DEFAULT_PLATFORM_MONTHLY_TOKENS,
  DEFAULT_PLATFORM_MONTHLY_TRANSCRIPTION_SECONDS,
} from "./providers/platform-limits.ts";
export {
  currentIsoWeekStartIso,
  PLATFORM_TOKENS_CAP_NAME,
  type PlatformTokenBudget,
  type PlatformTokenBudgetResolver,
} from "./providers/platform-metering.ts";
export {
  egressFetchFor,
  endpointEgressPolicy,
  type ProviderKeySource,
  type ProviderRoute,
  requireProviderRoute,
} from "./providers/provider-credentials.ts";
export {
  SPEAK_CAP_NAME,
  type SpeechBudget,
  type SpeechBudgetResolver,
} from "./providers/speech-metering.ts";
export { withoutTrailingSlashes } from "./providers/trailing-slashes.ts";
export {
  TRANSCRIPTION_SECONDS_CAP_NAME,
  type TranscriptionBudget,
  type TranscriptionBudgetResolver,
} from "./providers/transcription-metering.ts";
export { AiFoundationReasons } from "./reasons.ts";
export {
  AI_FOUNDATION_TENANT_DATA_FEATURE_NAME,
  aiFoundationTenantDataFeature,
} from "./tenant-data-feature.ts";
export {
  AI_CAPABILITIES,
  AI_MODALITIES,
  type AiCapability,
  AiFoundationI18nKeys,
  type AiModality,
  CAPABILITY_AVAILABILITY_QN,
  CONNECTION_ERROR_DISPLAYS,
  CONNECTION_ERROR_REASONS,
  CONNECTION_KINDS,
  type ConnectionErrorDisplay,
  type ConnectionErrorReason,
  type ConnectionKind,
  connectionErrorDisplayOf,
  isAiCapability,
  isAiModality,
  PLATFORM_CONNECTION_IDS,
  PLATFORM_SCREEN_ID,
  PLATFORM_STANDARD_MODELS_NAV_QN,
  PLATFORM_STANDARD_MODELS_SCREEN_ID,
  PLATFORM_STANDARD_MODELS_SCREEN_QN,
  type PlatformConnectionId,
  STANDARD_MODELS_SCREEN_ID,
} from "./web.ts";
