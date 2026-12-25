// @runtime client
// Shared identity + access-role constants for ai-agent's permission
// screens (screens.ts) and write/query handlers (feature.ts) — kept in one
// place so the two can't drift on who's allowed to call
// ai-agent:write:set-permission.

import type { AgentRisk } from "@cosmicdrift/kumiko-framework/engine";

export const AI_AGENT_FEATURE_NAME = "ai-agent";
export const MY_PERMISSIONS_SCREEN_ID = "my-permissions";
export const SET_PERMISSION_QN = "ai-agent:write:set-permission";

export const TURN_STREAM_QN = "ai-agent:stream:turn";
export const AGENT_CAP_EXCEEDED_I18N_KEY = "ai-agent:errors.cap-exceeded";
/** Error codes of a failed provider call, keyed by ProviderFailureClass. */
export const PROVIDER_ERROR_CODES = {
  rate_limited: "provider_rate_limited",
  unavailable: "provider_unavailable",
  timeout: "provider_timeout",
  failed: "provider_failed",
} as const;
const PROVIDER_ERROR_CODE_SET: ReadonlySet<string> = new Set(Object.values(PROVIDER_ERROR_CODES));
export function isProviderErrorCode(code: string): boolean {
  return PROVIDER_ERROR_CODE_SET.has(code);
}
export const APPROVE_QN = "ai-agent:write:approve";
export const REJECT_QN = "ai-agent:write:reject";
export const REOPEN_QN = "ai-agent:write:reopen";
export const TURN_LIST_QN = "ai-agent:query:ai-agent-turn:list";
export const TOOL_CALL_LIST_QN = "ai-agent:query:ai-agent-tool-call:list";
export const APPROVE_ALWAYS_QN = "ai-agent:write:approve-always";
export const PERMISSION_LIST_QN = "ai-agent:query:ai-agent-permission:list";
export const TRANSCRIBE_QN = "ai-agent:write:transcribe";
export const LIVE_TRANSCRIBE_START_QN = "ai-agent:write:live-transcription-start";
export const LIVE_TRANSCRIBE_BOOK_QN = "ai-agent:write:live-transcription-book";
export const LIVE_TRANSCRIBE_RESERVE_QN = "ai-agent:write:live-transcription-reserve";
export const SPEAK_QN = "ai-agent:write:speak";
export const CONVERSATION_LIST_QN = "ai-agent:query:ai-agent-conversation:list";
export const CONVERSATION_TURNS_QN = "ai-agent:query:conversation-turns";
export const RENAME_CONVERSATION_QN = "ai-agent:write:rename-conversation";
export const TRANSCRIBE_POLICY_QN = "ai-agent:query:transcribe-policy";
export const SPEECH_POLICY_QN = "ai-agent:query:speech-policy";
export const SLASH_COMMANDS_QN = "ai-agent:query:slash-commands";
export { CAPABILITY_AVAILABILITY_QN } from "@cosmicdrift/kumiko-ai-foundation/web";

export const LIVE_TRANSCRIBE_WS_PATH = "/api/ws/ai-agent/transcribe";
/** Error reason on the live socket; also an i18n key the panel shows. */
export const TRANSCRIPTION_QUOTA_EXHAUSTED_REASON = "agent.transcription_quota_exhausted";
/** Why the server ended a live dictation on its own; server, client parser and i18n keys derive from this. */
export const LIVE_TRANSCRIBE_END_REASONS = ["limit", "max-duration"] as const;
export type LiveTranscribeEndReason = (typeof LIVE_TRANSCRIBE_END_REASONS)[number];
export const LIVE_TRANSCRIBE_MAX_SESSION_SECONDS = 300;
export const LIVE_TRANSCRIBE_IDLE_TIMEOUT_MS = 10_000;
export const LIVE_TRANSCRIBE_BOOK_INTERVAL_SECONDS = 10;
export const LIVE_TRANSCRIBE_TICKET_TTL_MS = 30_000;
export const LIVE_TRANSCRIBE_MAX_SESSIONS_PER_USER = 2;
/** Application close code for a session the server ended after reporting an error message. */
export const LIVE_TRANSCRIBE_CLOSE_APP_ERROR = 4000;
/** Optional query parameter of the live-transcription socket: spoken-language hint, same pattern as transcribe. */
export const TRANSCRIBE_LANGUAGE_PATTERN = /^[a-z]{2}(-[A-Za-z0-9]{2,8})?$/;

/** Upper bound of one speak call; the client splits longer answers into chunks of at most this size. */
export const MAX_SPEAK_TEXT_CHARS = 1_000;

export const DEFAULT_CALLER_ROLES = ["User", "TenantAdmin", "SystemAdmin"] as const;
export const ADMIN_ROLES = ["TenantAdmin", "SystemAdmin"] as const;

/** ADMIN_ROLES first, then the consumer's additions, without duplicates. */
export function adminRolesWith(additionalAdminRoles: readonly string[] = []): readonly string[] {
  return [...new Set<string>([...ADMIN_ROLES, ...additionalAdminRoles])];
}

/** Default roles first, then the consumer's additions and the admin roles, without duplicates. */
export function callerRolesWith(
  additionalCallerRoles: readonly string[] = [],
  adminRoles: readonly string[] = ADMIN_ROLES,
): readonly string[] {
  return [...new Set<string>([...DEFAULT_CALLER_ROLES, ...additionalCallerRoles, ...adminRoles])];
}

/** The caller roles plus the voice-input-only roles, without duplicates. */
export function transcribeRolesWith(
  callerRoles: readonly string[],
  additionalTranscribeRoles: readonly string[] = [],
): readonly string[] {
  return [...new Set<string>([...callerRoles, ...additionalTranscribeRoles])];
}

/** Write/query-handler shape: `{ access: { roles: [...] } }`. */
export type CallerAccess = { readonly access: { readonly roles: readonly string[] } };

export function callerAccessFor(callerRoles: readonly string[]): CallerAccess {
  return { access: { roles: callerRoles } };
}

/** Screen-definition `access` shape: `{ roles: [...] }`; the caller screens carry the default roles. */
export const CALLER_SCREEN_ACCESS = { roles: DEFAULT_CALLER_ROLES } as const;
export const ADMIN_SCREEN_ACCESS = { roles: ADMIN_ROLES } as const;

export const ADMIN_ACCESS = { access: ADMIN_SCREEN_ACCESS } as const;

// Qualified user-config key (r.config("sendAfterDictation") in feature.ts) for client reads/writes.
export const SEND_AFTER_DICTATION_CONFIG_KEY = "ai-agent:config:send-after-dictation";

export const HANDS_FREE_CONFIG_KEY = "ai-agent:config:hands-free";

// Plain constants: deriving them from createAiAgentFeature() would construct a FeatureDefinition as an import side effect.
export const AI_AGENT_MODE_CONFIG_KEY = "ai-agent:config:mode" as const;
export const AI_AGENT_MONTHLY_TOKEN_LIMIT_CONFIG_KEY =
  "ai-agent:config:monthly-token-limit" as const;
export const AI_AGENT_USER_CAP_SHARE_ENABLED_CONFIG_KEY =
  "ai-agent:config:user-cap-share-enabled" as const;
export const AI_AGENT_USER_CAP_SHARE_PERCENT_CONFIG_KEY =
  "ai-agent:config:user-cap-share-percent" as const;

export const PUSH_TO_TALK_KEY_CODE = "Space";

/** Where a conversation came from; rows from before the field existed count as "chat". */
export const CONVERSATION_ORIGINS = ["chat", "background"] as const;
export type ConversationOrigin = (typeof CONVERSATION_ORIGINS)[number];

/** Label of the provider calls of a run without a session (see runBackgroundAgentTurn). */
export const BACKGROUND_TURN_QN = "ai-agent:background:turn";

export const BACKGROUND_PREPARED_QN = "ai-agent:query:background-prepared";

/** Client action that opens the assistant with a question; payload `{ prompt, send? }`. */
export const AI_AGENT_ASK_CLIENT_ACTION = "ai-agent:ask";

export const AI_AGENT_ASK_INVALID_REQUEST_KEY = "ai-agent:ui.askInvalidRequest";

export const PERMISSION_SCOPES = ["user", "tenant"] as const;
export type PermissionScope = (typeof PERMISSION_SCOPES)[number];

export const APPROVAL_RISK_VALUES = ["low", "mid", "high"] as const satisfies readonly AgentRisk[];

export const PERMISSION_DECISIONS = ["always", "ask", "never"] as const;
export type PermissionDecision = (typeof PERMISSION_DECISIONS)[number];

export const MAX_APP_CONTEXT_KEYS = 20;
/** Upper bound for a partial approval's step ids; the proposal turn itself has no step cap, so a larger plan can only be approved whole. */
export const MAX_APPROVE_SELECTION = 100;
export const MAX_APP_CONTEXT_KEY_LENGTH = 64;
export const MAX_APP_CONTEXT_STRING_LENGTH = 500;
