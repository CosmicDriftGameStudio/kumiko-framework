import type { ContentBlock, ContentInputMimeType } from "@cosmicdrift/kumiko-ai-foundation";
import { listIngestibleMimeTypes } from "@cosmicdrift/kumiko-bundled-features/document-ingest-foundation";
import type { HandlerContext, SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { reraiseAsKumikoError, UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";
import {
  type AttachmentResolveCtx,
  labelledAttachmentContentBlocks,
  loadAttachmentContents,
  loadAttachmentDetail,
  loadAttachmentsForConversation,
  resolveIngestReadiness,
} from "./attachment-store.ts";
import { listToolReadableMimeTypes } from "./attachment-tool-readable.ts";
import {
  AI_AGENT_ATTACHMENTS_FEATURE_NAME,
  type AttachmentRef,
  MAX_ATTACHMENTS_PER_CONVERSATION,
  resolveAttachmentDelivery,
} from "./attachments.ts";
import { type AiAgentTurnRow, loadTurns } from "./conversation-ownership.ts";
import { localeSchema } from "./locale-schema.ts";
import {
  type AppendTurnFields,
  appendedTurn,
  appendTurnInOwnTransaction,
  isProposalClaimSeqConflict,
} from "./turn-persistence.ts";
import { AGENT_MODES, AGENT_REASONS, type AgentTurn } from "./types.ts";

// =============================================================================
// stream:turn
// =============================================================================

const agentContextSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  screenId: z.string().optional(),
  entityName: z.string().optional(),
  recordId: z.string().optional(),
  selectedIds: z.array(z.string()).optional(),
  locale: localeSchema,
});

export const streamTurnSchema = z
  .object({
    conversationId: z.uuid(),
    /** Omitted = continuation after an approve/reject; the loop resumes from
     *  the persisted history instead of a fresh prompt. */
    prompt: z.string().min(1).optional(),
    modeOverride: z.enum(AGENT_MODES).optional(),
    answersTurnId: z.string().optional(),
    /** Omitted when the user switched context sharing off for this turn. */
    context: agentContextSchema.optional(),
    /** Locale for the tool manifest when no `context` carries one. */
    locale: localeSchema.optional(),
    /** Ids returned by `ai-agent-attachments:write:attach` for THIS send only
     *  — a file already attached to an earlier turn is already part of
     *  history and must not be listed again (see the dedupe check below). */
    attachmentIds: z.array(z.uuid()).max(MAX_ATTACHMENTS_PER_CONVERSATION).optional(),
    /** Stored on the prompt turn so a reloaded transcript omits the bubble too. */
    hidePrompt: z.boolean().optional(),
  })
  .refine((payload) => payload.context !== undefined || payload.locale !== undefined, {
    message: "context or locale is required",
  })
  // Attachments are only persisted on the new prompt's turn; without a prompt
  // they would be read from storage and then silently dropped.
  .refine((payload) => payload.attachmentIds === undefined || payload.prompt !== undefined, {
    message: "attachmentIds requires a prompt",
    path: ["attachmentIds"],
  })
  // Without the answer turn nothing records the question as answered.
  .refine((payload) => payload.answersTurnId === undefined || payload.prompt !== undefined, {
    message: "answersTurnId requires a prompt",
    path: ["answersTurnId"],
  });
export type StreamTurnPayload = z.infer<typeof streamTurnSchema>;

export function attachmentsAvailable(ctx: HandlerContext): boolean {
  return (
    ctx.registry.features.has(AI_AGENT_ATTACHMENTS_FEATURE_NAME) && ctx.services.files !== undefined
  );
}

export function turnCapabilityOf(payload: StreamTurnPayload): "text" | "image" {
  return payload.attachmentIds !== undefined && payload.attachmentIds.length > 0 ? "image" : "text";
}

export function turnLocaleOf(payload: StreamTurnPayload): string {
  const locale = payload.context?.locale ?? payload.locale;
  if (locale === undefined) {
    throw new Error("stream:turn schema guarantees a context or a locale");
  }
  return locale;
}

/** Every attachmentId already referenced by some earlier turn's
 *  `TextTurnPayload.attachments` in this conversation — a file can be sent
 *  once, never re-attached to a second turn (would double it in every
 *  future replay's byte budget). */
function attachedElsewhereIn(history: readonly AgentTurn[]): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const turn of history) {
    if (turn.payload.kind !== "text") continue;
    for (const attachment of turn.payload.attachments ?? []) ids.add(attachment.id);
  }
  return ids;
}

/** Validates `attachmentIds` against the conversation's own attached rows
 *  (ownership was already enforced by `attach`, re-checked here via
 *  `conversationId` match) and against reuse across turns, then returns the
 *  `AttachmentRef[]` to persist on the new turn — with `fileName` read via
 *  `.detail()` (never the raw, possibly-ciphertext row). Empty/undefined
 *  `attachmentIds` short-circuits without touching the feature-gate, so a
 *  tenant that never mounted ai-agent-attachments is unaffected. */
export async function resolveNewAttachments(
  ctx: HandlerContext,
  user: SessionUser,
  conversationId: string,
  attachmentIds: readonly string[] | undefined,
  history: readonly AgentTurn[],
  providerInputMimeTypes: readonly ContentInputMimeType[],
): Promise<readonly AttachmentRef[]> {
  if (!attachmentIds || attachmentIds.length === 0) return [];
  if (!ctx.registry.features.has(AI_AGENT_ATTACHMENTS_FEATURE_NAME) || !ctx.services.files) {
    throw new UnprocessableError(AGENT_REASONS.attachmentsDisabled);
  }

  const existingRows = await loadAttachmentsForConversation(ctx.db, ctx.registry, conversationId);
  const ingestibleMimeTypes = new Set(listIngestibleMimeTypes(ctx.registry));
  const toolReadableMimeTypes = new Set(listToolReadableMimeTypes(ctx.registry));
  const alreadyUsed = attachedElsewhereIn(history);
  const seenThisCall = new Set<string>();
  const refs: AttachmentRef[] = [];

  for (const attachmentId of attachmentIds) {
    if (seenThisCall.has(attachmentId) || alreadyUsed.has(attachmentId)) {
      throw new UnprocessableError(AGENT_REASONS.attachmentAlreadyAttached, {
        details: { attachmentId },
      });
    }
    seenThisCall.add(attachmentId);

    const row = existingRows.find((candidate) => candidate.id === attachmentId);
    if (!row || row.authorId !== user.id) {
      throw new UnprocessableError(AGENT_REASONS.attachmentNotFound, { details: { attachmentId } });
    }

    const detail = await loadAttachmentDetail(ctx.db, ctx.registry, user, attachmentId);
    if (!detail) {
      throw new UnprocessableError(AGENT_REASONS.attachmentNotFound, { details: { attachmentId } });
    }

    // Narrowing the entity column's plain `string` back to the branded union
    // is safe by construction (set by attach's own type-validation against
    // AI_AGENT_ATTACHMENT_TYPES), never re-validated at read time.
    const mimeType = row.mimeType as AttachmentRef["mimeType"]; // @cast-boundary db-row

    // Native delivery replays unconditionally — only ingest delivery can be
    // "not ready yet"/"failed" at send time; a mounted-then-unmounted
    // document-ingest-foundation (delivery undefined) degrades to the same
    // placeholder replay already handles, never a hard reject here.
    const delivery = resolveAttachmentDelivery({
      mimeType,
      providerInputMimeTypes,
      ingestibleMimeTypes,
      toolReadableMimeTypes,
    });
    if (delivery === "ingest") {
      const readiness = await resolveIngestReadiness(ctx.db, ctx.registry, user, attachmentId);
      if (readiness.state === "reading") {
        throw new UnprocessableError(AGENT_REASONS.attachmentNotReady, {
          details: { attachmentId },
        });
      }
      if (readiness.state === "failed") {
        throw new UnprocessableError(AGENT_REASONS.attachmentIngestFailed, {
          details: { attachmentId, error: readiness.error },
        });
      }
    }

    refs.push({
      id: attachmentId,
      fileRefId: detail.file,
      fileName: detail.fileName,
      mimeType,
      size: row.size,
    });
  }
  return refs;
}

/** Resolves ContentBlocks for every history turn that carries attachments,
 *  keyed by turn id — the shape `buildTurnMessages`' `attachmentBlocksByTurnId`
 *  expects. Turns without attachments are skipped entirely (no I/O). */
export async function buildHistoryAttachmentBlocks(
  resolveCtx: AttachmentResolveCtx,
  history: readonly AgentTurn[],
): Promise<ReadonlyMap<string, readonly ContentBlock[]>> {
  const attachmentTurns = history.flatMap((turn) => {
    if (turn.payload.kind !== "text") return [];
    const attachments = turn.payload.attachments;
    return attachments && attachments.length > 0 ? [{ turnId: turn.id, attachments }] : [];
  });
  const loadedTurns = await Promise.all(
    attachmentTurns.map(async (turn) => ({
      turnId: turn.turnId,
      contents: await loadAttachmentContents(resolveCtx, turn.attachments),
    })),
  );
  const map = new Map<string, readonly ContentBlock[]>();
  let labelledSoFar = 0;
  for (const turn of loadedTurns) {
    map.set(
      turn.turnId,
      labelledAttachmentContentBlocks(
        turn.contents,
        resolveCtx.ingestedTextBudget,
        labelledSoFar + 1,
      ),
    );
    labelledSoFar += turn.contents.length;
  }
  return map;
}

function answersTurnInvalid(answersTurnId: string): UnprocessableError {
  return new UnprocessableError(AGENT_REASONS.answersTurnInvalid, {
    details: { answersTurnId },
  });
}

export function assertClarifyAnswerable(
  turns: readonly AiAgentTurnRow[],
  answersTurnId: string,
  userId: string,
): void {
  const answered = turns.find((turn) => turn.id === answersTurnId);
  const alreadyAnswered = turns.some((turn) => turn.answersTurnId === answersTurnId);
  if (!answered || answered.authorId !== userId || answered.kind !== "clarify" || alreadyAnswered) {
    throw answersTurnInvalid(answersTurnId);
  }
}

// The onceKey turns a concurrent second answer into a seq conflict; the pre-check above cannot see it.
// The same conflict code also covers an unrelated append winning the seq, so only an answer that
// really landed makes this one invalid.
export async function appendPromptTurn(
  ctx: HandlerContext,
  user: SessionUser,
  fields: AppendTurnFields,
): Promise<AgentTurn> {
  const appended = await appendTurnInOwnTransaction(ctx, user, fields);
  if (appended.isSuccess) return appendedTurn(fields, appended.data);
  if (fields.answersTurnId !== undefined && isProposalClaimSeqConflict(appended.error)) {
    const turns = await loadTurns(ctx, fields.conversationId);
    if (turns.some((turn) => turn.answersTurnId === fields.answersTurnId)) {
      throw answersTurnInvalid(fields.answersTurnId);
    }
  }
  throw reraiseAsKumikoError(appended.error);
}
