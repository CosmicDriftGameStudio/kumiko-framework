// ai-agent-turn — append-only ES entity. One row per turn of an agent tool-loop
// run; the run itself is just the shared conversationId. The conversation list
// needs a title, a rename and a last-activity time that no immutable turn can
// carry, so those live on the separate `ai-agent-conversation` header below.
//
// **Identity:** aggregate-id derives deterministically from
// (tenantId, conversationId, seq) via uuidv5. Two concurrent sends compute
// the same seq → same aggregate-id, and the event-store's unique
// (tenant_id, aggregate_id, version) index rejects the second create as
// `version_conflict` (constraint enforced + tested at framework level; not
// separately re-proven here).
//
// **No softDelete:** turns are immutable history. A wrong turn is answered
// by the next turn (a rejection, a correction), never by deleting a row.

import {
  createEntity,
  createLongTextField,
  createNumberField,
  createSelectField,
  createTextField,
  createTimestampField,
} from "@cosmicdrift/kumiko-framework/engine";
import { APPROVAL_RISK_VALUES, CONVERSATION_ORIGINS, PERMISSION_SCOPES } from "./constants.ts";

export const TURN_ENTITY_NAME = "ai-agent-turn";
export const TOOL_CALL_ENTITY_NAME = "ai-agent-tool-call";

export const aiAgentTurnEntity = createEntity({
  name: "ai-agent-turn",
  table: "ai_agent_turns",
  fields: {
    /** Groups turns into one agent run/conversation. UUID, caller-visible. */
    conversationId: createTextField({
      required: true,
      sortable: true,
      personal: false,
      reason: "technical_reference",
    }),
    /** Monotonic per (tenantId, conversationId), starting at 1. Order of the
     *  loop — never sort by createdAt (clock skew lies). */
    seq: createNumberField({ required: true, sortable: true, integer: true }),
    /** "user" | "assistant" — zod-enforced at the write handler. */
    role: createTextField({ required: true, personal: false, reason: "technical_reference" }),
    /** "text" | "clarify" | "proposal" | "tool" | "error" — see AgentTurnKind. */
    kind: createTextField({ required: true, personal: false, reason: "technical_reference" }),
    /** JSON-serialized AgentTurnPayload. longText, not jsonb: the crypto-
     *  shredding path writes a `kumiko-pii:v1:<subject>:<blob>` STRING —
     *  there is no framework precedent for jsonb + subject-annotation, and a
     *  string ciphertext stored in a jsonb column hits double-encoding.
     *  Readers must therefore only ever read this through the decrypting
     *  entity-read path, never straight off the projection column. */
    payload: createLongTextField({
      required: true,
      maxLength: 1_000_000,
      personal: { of: "authorId", whenAbsent: "tenant" },
      find: "none",
    }),
    /** Session user who triggered this turn's send — server-derived, never
     *  client input. GDPR subject for both the user and the assistant turn
     *  of an exchange. Optional: the Art. 17 anonymize path nulls this link,
     *  which also makes the payload encrypted under this subject key
     *  unreadable — the intended crypto-shredding effect. */
    authorId: createTextField({ required: false, personal: "ref" }),
    /** Links a resolving turn (tool/text) back to the proposal turn it
     *  answers. Absence of any later turn with this value pointing at a
     *  proposal is what makes that proposal "still open" — see
     *  ProposalTurnPayload in types.ts. */
    answersTurnId: createTextField({
      required: false,
      personal: false,
      reason: "technical_reference",
    }),
    /** Groups every turn/tool-call of one tool-loop invocation. */
    runId: createTextField({
      required: false,
      sortable: true,
      personal: false,
      reason: "technical_reference",
    }),
  },
  indexes: [
    {
      columns: ["tenantId", "conversationId", "seq"],
      unique: true,
      name: "ai_agent_turns_tenant_conv_seq_uniq",
    },
  ],
});

// ai-agent-conversation — one header per conversation: the list/rename/
// last-activity state the immutable turns cannot hold. Created with the first
// turn (appendTurn), identity derives from (tenantId, conversationId) so a
// concurrent second first-turn collides as version_conflict, like the turn.
export const aiAgentConversationEntity = createEntity({
  name: "ai-agent-conversation",
  table: "ai_agent_conversations",
  fields: {
    conversationId: createTextField({
      required: true,
      sortable: true,
      personal: false,
      reason: "technical_reference",
    }),
    /** Derived from the first prompt, so it is personal data of the owner. */
    title: createTextField({
      required: true,
      maxLength: 200,
      personal: { of: "ownerId", whenAbsent: "tenant" },
      find: "none",
    }),
    /** Server-derived session user. Anonymize nulls it, which also shreds the title. */
    ownerId: createTextField({ required: false, personal: "ref" }),
    /** Unset on rows from before the field existed, which are chat conversations. */
    origin: createSelectField({ options: CONVERSATION_ORIGINS, required: false, filterable: true }),
    lastActivityAt: createTimestampField({ required: true, sortable: true }),
  },
  indexes: [
    {
      columns: ["tenantId", "conversationId"],
      unique: true,
      name: "ai_agent_conversations_tenant_conv_uniq",
    },
  ],
});

// ai-agent-tool-call — audit row per tool call the agent actually executed.
// The event-store IS the audit trail; this row is written as the calling
// user so `insertedById` answers the "who" question directly.
export const aiAgentToolCallEntity = createEntity({
  name: "ai-agent-tool-call",
  table: "ai_agent_tool_calls",
  fields: {
    conversationId: createTextField({
      required: true,
      sortable: true,
      personal: false,
      reason: "technical_reference",
    }),
    runId: createTextField({
      required: true,
      sortable: true,
      personal: false,
      reason: "technical_reference",
    }),
    toolCallId: createTextField({ required: true, personal: false, reason: "technical_reference" }),
    toolName: createTextField({
      required: true,
      sortable: true,
      personal: false,
      reason: "technical_reference",
    }),
    handlerQn: createTextField({
      required: true,
      sortable: true,
      personal: false,
      reason: "technical_reference",
    }),
    /** See TOOL_CALL_OUTCOMES; a row left at "pending" means the dispatch never reported back. */
    outcome: createTextField({ required: true, personal: false, reason: "is_business_data" }),
    /** How this call was cleared to run — see AGENT_TOOL_APPROVALS. Optional:
     *  rows written before this field existed carry no approval kind. */
    approval: createTextField({
      required: false,
      filterable: true,
      personal: false,
      reason: "technical_reference",
    }),
    /** Risk the tool descriptor declared when the call was dispatched. The
     *  manifest is re-read on every call and can change on deploy, so the row
     *  keeps what applied then. Unset for client tools and older rows. */
    approvalRisk: createSelectField({
      options: APPROVAL_RISK_VALUES,
      required: false,
      filterable: true,
    }),
    /** Scope of the permission rule that auto-approved the call; only set for
     *  `always-rule` approvals. */
    approvalRuleScope: createSelectField({
      options: PERMISSION_SCOPES,
      required: false,
      filterable: true,
    }),
    /** LLMProvider.id of the run that produced this call. */
    providerId: createTextField({
      required: false,
      personal: false,
      reason: "technical_reference",
    }),
    /** ChatResponse.respondedModel of the response that produced this call,
     *  when the provider reported one. */
    model: createTextField({ required: false, personal: false, reason: "technical_reference" }),
  },
  indexes: [
    {
      columns: ["tenantId", "runId", "toolCallId"],
      unique: true,
      name: "ai_agent_tool_calls_tenant_run_call_uniq",
    },
  ],
});
