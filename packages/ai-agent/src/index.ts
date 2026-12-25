// ai-agent barrel — public surface for consumers: the tool-loop core
// (agent-loop, prompt assembly, tool dispatcher), the mountable feature
// (stream:turn / approve / reject), its GDPR companion, and the shared
// types/entities. ai-agent-edit, the ai-agent-permission screens,
// write:transcribe and the ai-agent screens build on these exports.

export {
  type AgentLoopDeps,
  driveAgentTurn,
  type EmittedTurn,
  withoutApprovalRequiredToolsInReadOnly,
} from "./agent-loop.ts";
export type { AppContextResolver } from "./app-context.ts";
export { requiresApproval } from "./approval-requirement.ts";
export {
  type AiAgentAttachmentRow,
  type AiAgentAttachmentSummaryRow,
  type AttachmentResolveCtx,
  aiAgentAttachmentEntity,
  aiAgentAttachmentTableFromRegistry,
  attachmentBytesMatchMimeType,
  loadAttachmentDetail,
  loadAttachmentSummariesByIds,
  loadAttachmentsForConversation,
  resolveAttachmentContentBlocks,
  resolveIngestProviderForMimeType,
  resolveIngestReadiness,
} from "./attachment-store.ts";
export {
  AI_AGENT_ATTACHMENT_EXTENSIONS,
  AI_AGENT_ATTACHMENT_FIELD_MAX_SIZE,
  AI_AGENT_ATTACHMENT_TYPES,
  AI_AGENT_ATTACHMENTS_FEATURE_NAME,
  AI_AGENT_INGEST_ONLY_MIME_TYPES,
  ATTACH_QN,
  ATTACHMENT_DELIVERIES,
  ATTACHMENT_ENTITY_NAME,
  ATTACHMENT_FILE_FIELD,
  ATTACHMENT_POLICY_QN,
  ATTACHMENT_STATUS_QN,
  ATTACHMENT_STATUS_STATES,
  type AttachmentDelivery,
  type AttachmentMimeType,
  type AttachmentPolicy,
  type AttachmentRef,
  type AttachmentStatusEntry,
  type AttachmentStatusState,
  type AttachmentTypeSpec,
  attachmentTypeForExtension,
  type EffectiveAttachmentType,
  INGEST_FAILURE_REASON,
  MAX_ATTACHMENT_BYTES_PER_CONVERSATION,
  MAX_ATTACHMENTS_PER_CONVERSATION,
  MAX_INGESTED_TEXT_CHARS,
  MAX_INGESTED_TEXT_CHARS_PER_CONVERSATION,
  resolveAttachmentDelivery,
} from "./attachments.ts";
export { createAiAgentAttachmentsFeature } from "./attachments-feature.ts";
export { aiAgentAttachmentsUserDataFeature } from "./attachments-user-data-feature.ts";
export {
  BACKGROUND_TURN_FAILURES,
  type BackgroundAgentTurnInput,
  type BackgroundAgentTurnResult,
  type BackgroundPreparedConversation,
  type BackgroundTurnFailure,
  runBackgroundAgentTurn,
} from "./background-turn.ts";
export { isCallResultReference } from "./call-references.ts";
export {
  AI_AGENT_MODE_CONFIG_KEY,
  AI_AGENT_MONTHLY_TOKEN_LIMIT_CONFIG_KEY,
  BACKGROUND_PREPARED_QN,
  HANDS_FREE_CONFIG_KEY,
  LIVE_TRANSCRIBE_BOOK_QN,
  LIVE_TRANSCRIBE_MAX_SESSION_SECONDS,
  LIVE_TRANSCRIBE_RESERVE_QN,
  LIVE_TRANSCRIBE_START_QN,
  LIVE_TRANSCRIBE_WS_PATH,
  MAX_SPEAK_TEXT_CHARS,
  PROVIDER_ERROR_CODES,
  SEND_AFTER_DICTATION_CONFIG_KEY,
  SLASH_COMMANDS_QN,
} from "./constants.ts";
export {
  aiAgentConversationEntity,
  aiAgentToolCallEntity,
  aiAgentTurnEntity,
} from "./entity.ts";
export {
  AI_AGENT_FEATURE_NAME,
  type AiAgentFeatureOptions,
  type AiAgentTurnRow,
  APPROVE_ALWAYS_QN,
  APPROVE_QN,
  aiAgentConversationAggregateId,
  aiAgentConversationTableFromRegistry,
  aiAgentToolCallTableFromRegistry,
  aiAgentTurnAggregateId,
  aiAgentTurnTableFromRegistry,
  CONVERSATION_LIST_QN,
  CONVERSATION_TURNS_QN,
  createAiAgentFeature,
  PERMISSION_LIST_QN,
  REJECT_QN,
  RENAME_CONVERSATION_QN,
  REOPEN_QN,
  SET_PERMISSION_QN,
  SPEAK_QN,
  SPEECH_POLICY_QN,
  TOOL_CALL_LIST_QN,
  TRANSCRIBE_POLICY_QN,
  TRANSCRIBE_QN,
  TURN_LIST_QN,
  TURN_STREAM_QN,
} from "./feature.ts";
export { AI_AGENT_I18N } from "./i18n/index.ts";
export { sanitizeAgentLabel } from "./label.ts";
export { clampAgentMode, isAgentMode } from "./mode.ts";
export { assertOwnFileRefs } from "./own-file-refs.ts";
export {
  AI_AGENT_PERMISSION_ENTITY_NAME,
  type AiAgentPermissionRow,
  aiAgentPermissionEntity,
  aiAgentPermissionTableFromRegistry,
} from "./permission-entity.ts";
export {
  filterCatalogByPermissions,
  loadPermissionRules,
  PERMISSION_DECISIONS,
  PERMISSION_SCOPES,
  type PermissionDecision,
  type PermissionRule,
  type PermissionScope,
  resolvePermission,
} from "./permissions.ts";
export {
  AI_AGENT_ATTACHMENT_RULES,
  AI_AGENT_FLOW_RULES,
  AI_AGENT_SECURITY_RULES,
  AI_AGENT_SYSTEM_PROMPT,
  buildApprovedStepNote,
  buildCacheablePrefix,
  buildToolResultMessages,
  buildTurnMessages,
  type TurnMessagesOptions,
} from "./prompt.ts";
export type {
  AgentSlashCommand,
  AgentSlashCommandAction,
  AgentSlashCommandCompose,
  AgentSlashCommandNavigate,
  AgentSlashCommandOpenForm,
  AvailableSlashCommand,
  SlashCommandsResult,
} from "./slash-command-types.ts";
export type { SpeakResult } from "./speak.ts";
export {
  AI_AGENT_ATTACHMENTS_TENANT_DATA_FEATURE_NAME,
  AI_AGENT_TENANT_DATA_FEATURE_NAME,
  aiAgentAttachmentsTenantDataFeature,
  aiAgentTenantDataFeature,
} from "./tenant-data-feature.ts";
export {
  MAX_PREVIEW_BODY_LENGTH,
  MAX_PREVIEW_ROWS,
  type ToolCallNotesResolver,
} from "./tool-call-notes.ts";
export { createContextToolDispatcher } from "./tool-dispatcher.ts";
export {
  KUMIKO_FILE_FIELD_META_KEY,
  type KumikoFileFieldMeta,
  kumikoFileField,
} from "./tool-file-fields.ts";
export { AGENT_MISSING_INPUTS_FIELD } from "./tool-outcome.ts";
export {
  MAX_AUDIO_BASE64_CHARS,
  type TranscribeResult,
} from "./transcribe.ts";
export {
  AGENT_CONSEQUENCE_KINDS,
  AGENT_MODES,
  AGENT_REASONS,
  AGENT_TURN_BUDGET_MS,
  AGENT_TURN_KINDS,
  AGENT_TURN_ROLES,
  type AgentAppContext,
  type AgentConsequence,
  type AgentConsequenceKind,
  type AgentConsequencePreview,
  type AgentContext,
  type AgentMode,
  type AgentReason,
  type AgentStreamFrame,
  type AgentTextDeltaFrame,
  type AgentToolCallNotes,
  type AgentTurn,
  type AgentTurnKind,
  type AgentTurnPayload,
  type AgentTurnRole,
  type ClarifyTurnPayload,
  DESCRIBE_ACTION_TOOL_NAME,
  type ErrorTurnPayload,
  isAgentTextDeltaFrame,
  isAgentTurnFrame,
  MAX_AGENT_ROUNDS,
  type OpenStep,
  type ProposalTurnPayload,
  type ProposedToolCall,
  RUN_ACTION_TOOL_NAME,
  type TextTurnPayload,
  type ToolTurnPayload,
} from "./types.ts";
export { aiAgentUserDataFeature } from "./user-data-feature.ts";
