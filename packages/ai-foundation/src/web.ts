// Client-safe slice of ai-foundation: the root barrel pulls in the server feature.
export const AI_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type AiEffort = (typeof AI_EFFORTS)[number];

/** Sample rate of the PCM16 mono little-endian audio a live transcription session takes. */
export const TRANSCRIBE_STREAM_SAMPLE_RATE = 24_000;

export const AI_MODALITIES = ["text", "transcription", "speech"] as const;
export type AiModality = (typeof AI_MODALITIES)[number];

export function isAiModality(value: unknown): value is AiModality {
  return AI_MODALITIES.some((modality) => modality === value);
}

/** What a standard model assignment is for. `image` reads photos and runs on a text-capable build. */
export const AI_CAPABILITIES = ["text", "image", "transcription", "speech"] as const;
export type AiCapability = (typeof AI_CAPABILITIES)[number];

export function isAiCapability(value: unknown): value is AiCapability {
  return AI_CAPABILITIES.some((capability) => capability === value);
}

/** Why a capability (text, transcription, speech) cannot be used for a tenant. */
export const AI_AVAILABILITY_REASONS = [
  "noModelSelected",
  "noKey",
  "noProviderCapable",
  "modelNotAllowed",
  "notConfigured",
  "euZdrBlocked",
] as const;
export type AiAvailabilityReason = (typeof AI_AVAILABILITY_REASONS)[number];

export const CONNECTION_KINDS = ["anthropic", "openai", "openai-compatible"] as const;
export type ConnectionKind = (typeof CONNECTION_KINDS)[number];

export function isConnectionKind(value: unknown): value is ConnectionKind {
  return CONNECTION_KINDS.some((kind) => kind === value);
}

export const CONNECTION_STATUSES = ["connected", "error", "unchecked"] as const;
export type ConnectionStatus = (typeof CONNECTION_STATUSES)[number];

/** Why a connection's last listing or resolution failed; the screens map each to a plain-language hint. */
export const CONNECTION_ERROR_REASONS = [
  "euZdrEndpointNotAllowed",
  "keyMissing",
  "keyRejected",
  "endpointInvalid",
  "unreachable",
  "listingFailed",
] as const;
export type ConnectionErrorReason = (typeof CONNECTION_ERROR_REASONS)[number];

const OPERATOR_FIX_SUFFIX = "ByOperator";

/** What the connection list shows: the stored reason, or the same reason worded for someone who cannot fix a platform connection. */
export type ConnectionErrorDisplay =
  ConnectionErrorReason | `${ConnectionErrorReason}${typeof OPERATOR_FIX_SUFFIX}`;

export const CONNECTION_ERROR_DISPLAYS: readonly ConnectionErrorDisplay[] =
  CONNECTION_ERROR_REASONS.flatMap((reason): readonly ConnectionErrorDisplay[] => [
    reason,
    `${reason}${OPERATOR_FIX_SUFFIX}`,
  ]);

export function connectionErrorDisplayOf(
  reason: ConnectionErrorReason | null,
  operatorMustFix: boolean,
): ConnectionErrorDisplay | null {
  if (reason === null) return null;
  return operatorMustFix ? `${reason}${OPERATOR_FIX_SUFFIX}` : reason;
}

/** Short screen ids and nav/screen qualified names of the settings screens. */
export const CONNECTIONS_SCREEN_ID = "connections";
export const PLATFORM_SCREEN_ID = "platform";
export const STANDARD_MODELS_SCREEN_ID = "standard-models";
export const PLATFORM_STANDARD_MODELS_SCREEN_ID = "platform-standard-models";
export const PLATFORM_STANDARD_MODELS_NAV_QN = "ai-foundation:nav:platform-standard-models";
export const PLATFORM_STANDARD_MODELS_SCREEN_QN = "ai-foundation:screen:platform-standard-models";

export const CAPABILITY_AVAILABILITY_QN = "ai-foundation:query:capability-availability";

export const PLATFORM_CONNECTION_ID_PREFIX = "platform:";

/** The platform connections a SystemAdmin can provide; the id is what a tenant references. */
export const PLATFORM_CONNECTION_IDS = {
  anthropic: "platform:anthropic",
  openaiCompat: "platform:openai-compat",
  openrouter: "platform:openrouter",
} as const;
export type PlatformConnectionId =
  (typeof PLATFORM_CONNECTION_IDS)[keyof typeof PLATFORM_CONNECTION_IDS];

export const AiFoundationI18nKeys = {
  platformBudgetExceeded: "ai-foundation:errors.platform-budget-exceeded",
  platformBudgetExceededNoReset: "ai-foundation:errors.platform-budget-exceeded-no-reset",
  platformKeyNotInTier: "ai-foundation:errors.platform-key-not-in-tier",
  // Variants for tenantConfigurable: false, where the tenant cannot set its own key.
  platformBudgetExceededLocked: "ai-foundation:errors.platform-budget-exceeded-locked",
  platformBudgetExceededNoResetLocked:
    "ai-foundation:errors.platform-budget-exceeded-no-reset-locked",
  platformKeyNotInTierLocked: "ai-foundation:errors.platform-key-not-in-tier-locked",
  speechBudgetExceeded: "ai-foundation:errors.speech-budget-exceeded",
  transcriptionBudgetExceeded: "ai-foundation:errors.transcription-budget-exceeded",
  apiKeyRequiredOnAddressChange: "ai-foundation:errors.api-key-required-on-address-change",
  standardModelLockedOnPlatform: "ai-foundation:errors.standard-model-locked-on-platform",
  systemDefaultNotPlatformConnection: "ai-foundation:errors.system-default-not-platform-connection",
} as const;
