// @runtime client

import type { AgentEffect, AgentRisk } from "@cosmicdrift/kumiko-framework/engine";
import type { AttachmentRef } from "./attachments.ts";
import { TRANSCRIPTION_QUOTA_EXHAUSTED_REASON } from "./constants.ts";
import type { ToolImagesNote } from "./tool-images.ts";

export const AGENT_MODES = ["read-only", "approval", "edit"] as const;
export type AgentMode = (typeof AGENT_MODES)[number];

export const AGENT_TURN_ROLES = ["user", "assistant"] as const;
export type AgentTurnRole = (typeof AGENT_TURN_ROLES)[number];

/** Output tokens a round may use; with the input estimate it is what a round reserves from the monthly cap. */
// A template patch carries a whole document body; 4096 cut reasoning models off mid tool call.
export const ROUND_OUTPUT_RESERVE_TOKENS = 16_000;

export const AGENT_TURN_KINDS = ["text", "clarify", "proposal", "tool", "error"] as const;
export type AgentTurnKind = (typeof AGENT_TURN_KINDS)[number];

export const DESCRIBE_ACTION_TOOL_NAME = "describe_action";
export const RUN_ACTION_TOOL_NAME = "run_action";

/** Hard stop for the tool loop. Reaching it ends in a clarify turn, never a guess. */
// describe_action costs a round of its own; a template import with three preview rounds needs about 14.
export const MAX_AGENT_ROUNDS = 16;

/** One deadline for a whole turn across all rounds; the per-call deadline still applies inside it. */
export const AGENT_TURN_BUDGET_MS = 300_000;

/** How a dispatched tool call was cleared to run — audited on every
 *  ai_agent_tool_calls row. */
export const AGENT_TOOL_APPROVALS = {
  /** A call whose risk didn't require approval at all — a low-risk query, or
   *  the get_/list_/search_/findBy_ tools, which are never risk-annotated. */
  notRequired: "not-required",
  /** Dispatched directly because the caller has an `always` permission rule
   *  for this handler (agent-loop's `isAutoApprovedCall`). */
  alwaysRule: "always-rule",
  /** A human approved this exact call via `write:approve` / `write:approve-always`. */
  userApproved: "user-approved",
} as const;
export type AgentToolApproval = (typeof AGENT_TOOL_APPROVALS)[keyof typeof AGENT_TOOL_APPROVALS];

/** Stored on the audit row: "pending" is written before the dispatch, the final value after it. */
export const TOOL_CALL_OUTCOMES = ["pending", "ok", "error"] as const;
export type ToolCallOutcome = (typeof TOOL_CALL_OUTCOMES)[number];
export type FinishedToolCallOutcome = Exclude<ToolCallOutcome, "pending">;

export const AGENT_REASONS = {
  iterationLimit: "agent.iteration_limit",
  toolNotAllowed: "agent.tool_not_allowed",
  toolFailed: "agent.tool_failed",
  stepResultNotSaved: "agent.step_result_not_saved",
  providerError: "agent.provider_error",
  providerRateLimited: "agent.provider_rate_limited",
  providerUnavailable: "agent.provider_unavailable",
  providerTimeout: "agent.provider_timeout",
  modelCannotUseTools: "agent.model_cannot_use_tools",
  modelCannotReadImages: "agent.model_cannot_read_images",
  turnBudgetExceeded: "agent.turn_budget_exceeded",
  capExceeded: "agent.cap_exceeded",
  proposalRejected: "agent.proposal_rejected",
  proposalApproved: "agent.proposal_approved",
  proposalNotFound: "agent.proposal_not_found",
  proposalAlreadyResolved: "agent.proposal_already_resolved",
  proposalNotPostponed: "agent.proposal_not_postponed",
  selectionEmpty: "agent.selection_empty",
  selectionUnknownStep: "agent.selection_unknown_step",
  selectionDependency: "agent.selection_dependency",
  selectionHighRisk: "agent.selection_high_risk",
  conversationForbidden: "agent.conversation_forbidden",
  answersTurnInvalid: "agent.answers_turn_invalid",
  highRiskNoAlways: "agent.high_risk_no_always",
  outboundNoAlways: "agent.outbound_no_always",
  tenantScopeForbidden: "agent.tenant_scope_forbidden",
  transcribeUnavailable: "agent.transcribe_unavailable",
  transcribeFailed: "agent.transcribe_failed",
  transcribeFormatUnsupported: "agent.transcribe_format_unsupported",
  liveTranscribeUnavailable: "agent.live_transcribe_unavailable",
  transcriptionQuotaExhausted: TRANSCRIPTION_QUOTA_EXHAUSTED_REASON,
  speakUnavailable: "agent.speak_unavailable",
  speakFailed: "agent.speak_failed",
  attachmentNotFound: "agent.attachment_not_found",
  attachmentNotAccepted: "agent.attachment_not_accepted",
  attachmentForbidden: "agent.attachment_forbidden",
  attachmentTypeInvalid: "agent.attachment_type_invalid",
  attachmentTooLarge: "agent.attachment_too_large",
  attachmentContentInvalid: "agent.attachment_content_invalid",
  attachmentBudgetExceeded: "agent.attachment_budget_exceeded",
  attachmentAlreadyAttached: "agent.attachment_already_attached",
  attachmentDuplicate: "agent.attachment_duplicate",
  attachmentsDisabled: "agent.attachments_disabled",
  attachmentNotReady: "agent.attachment_not_ready",
  attachmentIngestFailed: "agent.attachment_ingest_failed",
  stepReferenceInvalid: "agent.step_reference_invalid",
  consequenceNoAlways: "agent.consequence_no_always",
  previewInvalid: "agent.preview_invalid",
  notesUnavailable: "agent.notes_unavailable",
} as const;
export type AgentReason = (typeof AGENT_REASONS)[keyof typeof AGENT_REASONS];

/** What screen/record/selection the agent run is scoped to — resolved server-side. */
export type AgentContext = {
  readonly workspaceId?: string;
  readonly screenId?: string;
  readonly entityName?: string;
  readonly recordId?: string;
  readonly selectedIds?: readonly string[];
  readonly locale: string;
  /** UI-only chip text, may contain PII; stripped before the context goes to the server. */
  readonly label?: string;
};

/** Tenant settings the app hands to the model each turn (market, language, ...); stored only inside the rendered `TextTurnPayload.sentContext` of the prompt turn it was sent with. */
export type AgentAppContext = Readonly<Record<string, string | number | boolean>>;

export const AGENT_CONSEQUENCE_KINDS = ["public", "costs", "irreversible"] as const;
export type AgentConsequenceKind = (typeof AGENT_CONSEQUENCE_KINDS)[number];

/** What a step does beyond the app: such a step is never bundled into a plan, never auto-approved and
 *  never allowed an `always` rule; the user confirms it on its own card. */
export type AgentConsequence = {
  /** Empty = its own card without a badge (e.g. when the text already explains the consequence). */
  readonly kinds: readonly AgentConsequenceKind[];
  /** i18n key or literal, read by the user before confirming (e.g. "These posts go public today."). */
  readonly text: string;
  /** i18n key or literal for the confirm button (e.g. "Start campaign"); absent = a generic label. */
  readonly confirmLabel?: string;
  /** Screen where the user can change the step first; `screenId` is the short screen id as used by navigate actions (e.g. `campaign-composer`), `params` become its search params. */
  readonly edit?: {
    readonly label: string;
    readonly screenId: string;
    readonly params?: Readonly<Record<string, string>>;
  };
};

/** What the step will publish or send, as server-resolved plain text shown above the confirm button. */
export type AgentConsequencePreview = {
  readonly rows: readonly {
    readonly heading: string;
    /** ISO date, or ISO datetime with offset, e.g. when a post goes live. */
    readonly date?: string;
    /** Plain text; line breaks are kept, nothing is interpreted as markup. */
    readonly body: string;
  }[];
};

export type AgentToolCallNotes = {
  readonly consequence?: AgentConsequence;
  readonly preview?: AgentConsequencePreview;
  /** Set by the server when the resolver failed or its `consequence` was invalid; never read from the resolver. */
  readonly notesUnavailable?: true;
  /** Set by the server when the resolver's `preview` was invalid; never read from the resolver. */
  readonly previewInvalid?: true;
  /** What the step costs; `unit` is an i18n key or literal. */
  readonly cost?: { readonly amount: number; readonly unit: string };
  /** i18n key or literal; replaces the handler title on this call's card. */
  readonly title?: string;
  /** Heading of a plan card, e.g. "Handover on Tue 01.12.2026, 10:00"; the first step that sets it wins. App code only, never the model's words. */
  readonly planTitle?: string;
  /** Second line of this step on a plan card; replaces the record label, the raw fields stay one tap away. */
  readonly stepDetail?: string;
};

export type ProposedReferenceLabel = { readonly id: string; readonly label: string };

/** A bare string is a name stored before the resolved id was kept next to it. An array belongs to a
 *  `multiple` field and holds only the elements that resolved; `id` is the element's value (a record
 *  id, or the `by` field's value for a `by` reference), so an element is matched by value, not position. */
export type ProposedReferences = Readonly<
  Record<string, string | ProposedReferenceLabel | readonly ProposedReferenceLabel[]>
>;

export type ProposedToolCall = {
  readonly toolCallId: string;
  readonly toolName: string;
  readonly handlerQn: string;
  /** Entity the handler writes, from the registry; labels the approve card's fields for a QN without an entity segment. */
  readonly entity?: string;
  readonly risk: AgentRisk;
  readonly input: Readonly<Record<string, unknown>>;
  /** Resolved, human-readable reference label for the approve dialog (e.g. "Vertrag ACME-2024") — never just raw ids. */
  readonly label: string;
  /** Current values of the fields this update changes, taken from a row the run already read — lets the approve card show old → new. Absent for creates and when the row was not read. */
  readonly current?: Readonly<Record<string, string | number | boolean>>;
  /** Display name and resolved id per input field that references a record (`rows.customerId` inside a list of objects), read as the caller; display only, never sent to the model. */
  readonly references?: ProposedReferences;
  /** App-declared consequence, see `resolveToolCallNotes`; such a call is the only call of its proposal. */
  readonly consequence?: AgentConsequence;
  /** App-declared preview of a consequence step, see `resolveToolCallNotes`; display only, never dispatched. */
  readonly preview?: AgentConsequencePreview;
  /** The app's preview could not be loaded or was invalid: the step cannot be approved, only postponed or cancelled. */
  readonly previewInvalid?: true;
  /** The app's notes could not be read, so a consequence may be missing: the step cannot be approved, only re-checked, postponed or cancelled. */
  readonly notesUnavailable?: true;
  /** App-declared cost of the step, see `resolveToolCallNotes`. */
  readonly cost?: { readonly amount: number; readonly unit: string };
  /** App-declared card title, see `resolveToolCallNotes`; replaces the handler title. */
  readonly title?: string;
  /** See `AgentToolCallNotes.planTitle`. */
  readonly planTitle?: string;
  /** See `AgentToolCallNotes.stepDetail`. */
  readonly stepDetail?: string;
  /** How sure the model says it is about every input value, 0..1; model-reported, display only. */
  readonly confidence?: number;
  /** What the model is unsure about, up to 120 characters; display only. */
  readonly unsure?: string;
  /** Required top-level input fields of the action that are missing, null or blank; set by the server from the action's schema, forces the red level. */
  readonly missingRequired?: readonly string[];
};

export type ToolErrorParams = Readonly<Record<string, string | number>>;

/** A write the user asked for that did not run, shown under the closing text so a wrong "done" cannot stand. */
export type FailedStep = {
  readonly handlerQn: string;
  /** The app's title of the approved call, see `AgentToolCallNotes.title`. */
  readonly title?: string;
  readonly toolCallId: string;
  readonly error: string;
  readonly errorI18nKey?: string;
  readonly errorParams?: ToolErrorParams;
};

/** A step with a consequence the user postponed; listed under the closing as still to do. */
export type OpenStep = {
  /** The postponed proposal; `reopen` offers its call again, unchanged. */
  readonly proposalTurnId: string;
  readonly toolCallId: string;
  readonly handlerQn: string;
  readonly title?: string;
  /** Records the step acts on, by name; absent when none is known (never a tool name). */
  readonly label?: string;
  readonly confirmLabel?: string;
  /** Waits behind the postponed call of its proposal: offered once that one ran, so no button of its own. */
  readonly heldBack?: true;
};

/** On the first turn a prompt-less call emits: the text it sent after the history (the resolved-step
 *  note, or the generic nudge after a trailing assistant message), stored as sent so the history replay
 *  rebuilds the same request the model saw. */
export type ContinuationReplay = {
  readonly continuationText?: string;
};

export type TextTurnPayload = ContinuationReplay & {
  readonly kind: "text";
  readonly text: string;
  readonly reason?: AgentReason;
  /** Only on a model-authored closing text: write steps of this exchange that failed. */
  readonly failedSteps?: readonly FailedStep[];
  /** Only on a model-authored closing text: steps with a consequence the user postponed in this exchange. */
  readonly openSteps?: readonly OpenStep[];
  /** Only ever set on a user-authored text turn (the send that attached
   *  files) — captured once at attach time via `.detail()`, never re-derived
   *  from a raw read at replay time (see attachment-store.ts). */
  readonly attachments?: readonly AttachmentRef[];
  /** Only ever set on a user-authored text turn, and only when the client
   *  shared its context with that send. Display snapshot for the transcript
   *  label; the model replay never reads it. */
  readonly context?: AgentContext;
  /** Only ever set on a user-authored text turn: the app language of the send, kept even when the
   *  client shared no context. An approve runs the proposed write in this language. */
  readonly locale?: string;
  /** Only ever set on a user-authored text turn that carried a context block: the block as the model
   *  saw it (reply language, panel context, app context), sent right before this turn's text and replayed
   *  from here, so a later prompt keeps the earlier request as its prefix. Not shown in the transcript. */
  readonly sentContext?: string;
  /** Only ever set on a user-authored text turn sent with `hidePrompt`: the transcript shows no bubble for it. */
  readonly hidden?: boolean;
};

/** An ask_user option: a bare string, or a label with the text the agent writes if it is chosen. */
export type ClarifyChoice = { readonly label: string; readonly preview?: string };

export type ClarifyOption = string | ClarifyChoice;

export type ClarifyTurnPayload = ContinuationReplay & {
  readonly kind: "clarify";
  readonly question: string;
  /** What the model wrote before asking; shown above the question and replayed before it. */
  readonly leadText?: string;
  readonly options?: readonly ClarifyOption[];
  readonly reason?: AgentReason;
};

export type ProposalTurnPayload = ContinuationReplay & {
  readonly kind: "proposal";
  readonly calls: readonly ProposedToolCall[];
  readonly summary?: string;
  /** Provider/model that produced this batch of proposed calls — carried
   *  through to the audit row of whichever call the user later approves. */
  readonly providerId?: string;
  readonly model?: string;
  /** Calls of the same response that need their own confirmation: the app proposes them itself once
   *  this proposal ran, with the record ids its steps wrote. */
  readonly heldBack?: readonly ProposedToolCall[];
  /** The server would save an "always" rule for these calls and it would take effect. */
  readonly alwaysApprovable?: true;
  /** Set on a proposal that offers a postponed proposal's call again, unchanged. */
  readonly reopens?: string;
};

export type WrittenRecordKey = { readonly entity: string; readonly id: string };

export type ToolTurnPayload = ContinuationReplay & {
  readonly kind: "tool";
  /** Provider-issued id of the tool_use block this turn resolves. Required to
   *  rebuild the matching tool_use/tool_result ContentBlock pair when this
   *  turn is replayed back into a later prompt (buildTurnMessages). */
  readonly toolCallId: string;
  readonly toolName: string;
  /** Args the model called the tool with — replayed into the tool_use block. */
  readonly input: Readonly<Record<string, unknown>>;
  readonly handlerQn?: string;
  /** What the model wrote next to this call; replayed as the text block before the tool_use block. */
  readonly leadText?: string;
  readonly ok: boolean;
  /** The user left this step out of a partial approval; it never ran and the model sees it as declined. */
  readonly declined?: true;
  readonly data?: unknown;
  readonly error?: string;
  /** Entity a write handler without a registry entity wrote, read from its full result. */
  readonly writtenEntity?: string;
  /** Records of registered entities a write result carried under their entity name (a composite write returns several). */
  readonly writtenRecords?: readonly WrittenRecordKey[];
  /** Name of the written record, read as the caller after an approved write; shown on the checklist. */
  readonly recordLabel?: string;
  /** Set on a write the agent ran as a proposal change; the client shows the "plan changed" card. */
  readonly effect?: AgentEffect;
  readonly errorI18nKey?: string;
  readonly errorParams?: ToolErrorParams;
  /** Machine code of a client error the tool dispatch returned (for example `unprocessable`, `rate_limited`). */
  readonly errorCode?: string;
  /** Code of the first field issue of a validation error (for example `required_placeholder_removed`); the model reads it instead of the generic code. */
  readonly errorFieldCode?: string;
  /** Input path of that field issue (for example `ops.2.content`); without it a union error leaves the model guessing which part was wrong. */
  readonly errorFieldPath?: string;
  /** Set on a temporary limit (429): the same call works again later, not by changing the input. */
  readonly retryable?: boolean;
  readonly retryAfterSeconds?: number;
  /** The app's title of the approved call, see `AgentToolCallNotes.title`; display only, never sent to the model. */
  readonly title?: string;
  /** Inputs the handler reported as missing (result `missing` or error `details.missing`); told to the model, never shown as data. */
  readonly missingInputs?: readonly string[];
  /** The result carried page images; the model sees them in the producing run only, they are never stored. */
  readonly toolImages?: ToolImagesNote;
};

export type ErrorTurnPayload = ContinuationReplay & {
  readonly kind: "error";
  readonly reason: AgentReason;
  readonly message: string;
  /** Set on a provider rate limit: the same request works again after this many seconds. */
  readonly retryAfterSeconds?: number;
};

export type AgentTurnPayload =
  TextTurnPayload | ClarifyTurnPayload | ProposalTurnPayload | ToolTurnPayload | ErrorTurnPayload;

/**
 * Turns are append-only, immutable history — `ProposalTurnPayload` has no
 * `status` field on purpose. Whether a proposal is still open is derived: it
 * counts as resolved once some later turn carries
 * `answersTurnId === <proposalTurnId>`. Approve appends `tool` turns with
 * that link; reject appends a `text` turn with `reason: "agent.proposal_rejected"`.
 * The same link doubles as the idempotency guard against a double approve.
 */
export type AgentTurn = {
  readonly id: string;
  readonly conversationId: string;
  readonly seq: number;
  readonly role: AgentTurnRole;
  readonly kind: AgentTurnKind;
  readonly payload: AgentTurnPayload;
  readonly answersTurnId?: string;
  readonly runId?: string;
};

/** Ephemeral frame on `stream:turn`: the text the model is writing in the running round. Never persisted; the finished text arrives later as a normal turn. */
export type AgentTextDeltaFrame = {
  readonly frameType: "text-delta";
  readonly text: string;
};

/** Everything `stream:turn` can send: persisted turns, plus text-delta frames while the provider streams. */
export type AgentStreamFrame = AgentTurn | AgentTextDeltaFrame;

export function isAgentTextDeltaFrame(frame: AgentStreamFrame): frame is AgentTextDeltaFrame {
  return "frameType" in frame;
}

export function isAgentTurnFrame(frame: AgentStreamFrame): frame is AgentTurn {
  return !("frameType" in frame);
}
