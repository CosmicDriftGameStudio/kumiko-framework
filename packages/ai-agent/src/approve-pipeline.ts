import type { AiCallSpendMeter } from "@cosmicdrift/kumiko-ai-foundation/ai-calls";
import {
  buildAgentManifest,
  buildToolCatalog,
  dispatchToolCall,
  type ToolCatalog,
  type ToolDispatcher,
} from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import type {
  ConfigKeyHandle,
  EntityId,
  HandlerContext,
  SessionUser,
  WriteResult,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  failUnprocessable,
  InternalError,
  isKumikoError,
  type WriteFailure,
  writeFailure,
} from "@cosmicdrift/kumiko-framework/errors";
import { parseJsonOrThrow } from "@cosmicdrift/kumiko-framework/utils";
import * as z from "zod";
import { handlerQnFor, withoutApprovalRequiredToolsInReadOnly } from "./agent-loop.ts";
import { type ApprovedRecordLabeler, labeledToolPayload } from "./approved-record-labeler.ts";
import { createAttachmentCopyingDispatcher } from "./attachment-copy-dispatcher.ts";
import { withAttachmentIdLabels } from "./attachment-id-label-dispatcher.ts";
import { attachmentIdByLabel } from "./attachments.ts";
import { referencedCallIds, resolveCallReferences } from "./call-references.ts";
import { AI_AGENT_FEATURE_NAME, MAX_APPROVE_SELECTION } from "./constants.ts";
import {
  type AiAgentTurnRow,
  foreignTurnIn,
  isErasedTurn,
  loadTurns,
  toAgentTurns,
} from "./conversation-ownership.ts";
import { blocksPlanSelection } from "./lib/plan-selection.ts";
import { localeSchema } from "./locale-schema.ts";
import { clampAgentMode } from "./mode.ts";
import {
  filterCatalogByPermissions,
  loadPermissionRules,
  resolvePermission,
} from "./permissions.ts";
import { dataWithChangedRecord, isRecordWithId } from "./record.ts";
import { attachmentsAvailable } from "./stream-turn-attachments.ts";
import { TEMPLATE_IMPORT_ATTACHMENT_QNS } from "./template-import/constants.ts";
import {
  askUserOfCapturedWrite,
  clarifyPayloadOf,
  dataWithAskUser,
  type ToolAskUser,
} from "./tool-ask-user.ts";
import {
  createCapturingToolDispatcher,
  createContextToolDispatcher,
  withAgentCapOnNestedAiCalls,
  withToolCallLocale,
} from "./tool-dispatcher.ts";
import { toolFileFieldsByQn } from "./tool-file-fields.ts";
import { splitToolImages } from "./tool-images.ts";
import { toolFailureFacts, toolOutcomeExtras } from "./tool-outcome.ts";
import {
  type AppendTurnFields,
  appendTurnInOwnTransaction,
  appendTurnsInOwnTransaction,
  finishToolCallAudit,
  isProposalClaimSeqConflict,
  resolveConfiguredMode,
  startToolCallAudit,
} from "./turn-persistence.ts";
import {
  AGENT_REASONS,
  AGENT_TOOL_APPROVALS,
  type AgentTurn,
  type ErrorTurnPayload,
  type ProposalTurnPayload,
  type ProposedToolCall,
  type TextTurnPayload,
  type ToolTurnPayload,
  type WrittenRecordKey,
} from "./types.ts";
import { writtenEntityFromResult, writtenRecordsFromResult } from "./written-records.ts";

// =============================================================================
// write:approve / write:reject
// =============================================================================

// Strict: approve-always must refuse a partial selection instead of dropping it and running the deselected steps.
export const resolveProposalSchema = z.strictObject({
  conversationId: z.uuid(),
  proposalTurnId: z.string().min(1),
});
// Only approve takes a partial selection; reject, approve-always and reopen keep the plain schema.
export const approveProposalSchema = resolveProposalSchema.extend({
  toolCallIds: z.array(z.string().min(1)).max(MAX_APPROVE_SELECTION).optional(),
});
export type ApproveProposalPayload = z.infer<typeof approveProposalSchema>;
export type ResolveProposalPayload = z.infer<typeof resolveProposalSchema>;

// The reopen path re-reads the notes, which speak the app language of the turn, not the profile locale.
export const reopenProposalSchema = resolveProposalSchema.extend({
  locale: localeSchema.optional(),
});
export type ReopenProposalPayload = z.infer<typeof reopenProposalSchema>;

export type ApproveResult = {
  readonly results: readonly {
    readonly toolCallId: string;
    readonly ok: boolean;
    readonly recordId?: string;
    readonly recordLabel?: string;
    readonly records?: readonly WrittenRecordKey[];
  }[];
};

const UNRESOLVED_STEP_REFERENCE_ERROR = "The step this one builds on did not produce a record.";

export function findProposal(
  turns: readonly AiAgentTurnRow[],
  proposalTurnId: string,
): AiAgentTurnRow | undefined {
  return turns.find(
    (turn) => turn.id === proposalTurnId && turn.kind === "proposal" && !isErasedTurn(turn),
  );
}

/** Claims the proposal via a text turn BEFORE dispatching anything: two
 *  concurrent approves for the same proposal both pass the caller's
 *  `alreadyResolved` read, but the claim turn's aggregate-id derives from the
 *  proposal, so only one insert can land (see isProposalClaimSeqConflict).
 *  The left-out steps are stored as declined tool turns in the same transaction, so a failed
 *  write leaves no claim behind and the proposal stays approvable. Returns undefined to let the caller proceed with dispatch, or a
 *  WriteResult failure for the caller to return immediately. */
export async function claimApprovedProposal(
  ctx: HandlerContext,
  user: SessionUser,
  args: {
    readonly conversationId: string;
    readonly proposalTurnId: string;
    readonly runId: string;
    readonly declined: readonly ProposedToolCall[];
  },
): Promise<WriteResult<ApproveResult> | undefined> {
  const claimPayload: TextTurnPayload = {
    kind: "text",
    text: "The proposed changes were approved.",
    reason: AGENT_REASONS.proposalApproved,
  };
  const claimWrite = await appendTurnsInOwnTransaction(ctx, user, [
    {
      conversationId: args.conversationId,
      role: "assistant",
      kind: "text",
      payload: claimPayload,
      answersTurnId: args.proposalTurnId,
      onceKey: args.proposalTurnId,
      runId: args.runId,
    },
    ...args.declined.map((call) =>
      declinedCallTurnFields({
        conversationId: args.conversationId,
        proposalTurnId: args.proposalTurnId,
        runId: args.runId,
        call,
      }),
    ),
  ]);
  if (claimWrite.isSuccess) return undefined;
  if (isProposalClaimSeqConflict(claimWrite.error)) {
    return failUnprocessable(AGENT_REASONS.proposalAlreadyResolved, {
      proposalTurnId: args.proposalTurnId,
    });
  }
  return claimWrite;
}

function approvedStepResult(payload: ToolTurnPayload): ApproveResult["results"][number] {
  const recordId = payload.ok && isRecordWithId(payload.data) ? payload.data.id : undefined;
  return {
    toolCallId: payload.toolCallId,
    ok: payload.ok,
    ...(recordId !== undefined && { recordId }),
    ...(payload.recordLabel !== undefined && { recordLabel: payload.recordLabel }),
    ...(payload.writtenRecords !== undefined && { records: payload.writtenRecords }),
  };
}

/** Dispatches one approved call after swapping its step references for the records earlier steps of the
 *  same batch wrote; a reference without a record fails the step without dispatching it. */
async function dispatchWithStepReferences(args: {
  readonly dispatcher: ToolDispatcher;
  readonly user: SessionUser;
  readonly call: ProposedToolCall;
  readonly dispatchTable: ToolCatalog["dispatchTable"];
  readonly runId: string;
  readonly recordIdByCallId: ReadonlyMap<string, string>;
}): Promise<{
  readonly input: Readonly<Record<string, unknown>>;
  readonly result: Awaited<ReturnType<typeof dispatchToolCall>>;
}> {
  const resolved = resolveCallReferences(args.call.input, args.recordIdByCallId);
  if (!resolved.ok) {
    return {
      input: args.call.input,
      result: { ok: false, error: UNRESOLVED_STEP_REFERENCE_ERROR },
    };
  }
  const result = await dispatchToolCall({
    dispatcher: args.dispatcher,
    user: args.user,
    toolName: args.call.toolName,
    input: resolved.input,
    dispatchTable: args.dispatchTable,
    runId: args.runId,
    toolCallId: args.call.toolCallId,
  });
  return { input: resolved.input, result };
}

/** Steps after a committed write must not abort the approve with a throw (e.g. a KMS outage while
 *  reading the turn history); a throw becomes a failure the callers already handle. */
async function failureInsteadOfThrow<T>(
  step: () => Promise<WriteResult<T>>,
): Promise<WriteResult<T>> {
  try {
    return await step();
  } catch (error) {
    return writeFailure(
      isKumikoError(error)
        ? error
        : new InternalError({ cause: error instanceof Error ? error : undefined }),
    );
  }
}

async function appendStepResultNotSavedTurn(
  ctx: HandlerContext,
  args: {
    readonly conversationId: string;
    readonly proposalTurnId: string;
    readonly runId: string;
    readonly user: SessionUser;
  },
  toolCallId: string,
): Promise<void> {
  const written = await failureInsteadOfThrow(() =>
    appendTurnInOwnTransaction(ctx, args.user, {
      conversationId: args.conversationId,
      role: "assistant",
      kind: "error",
      payload: {
        kind: "error",
        reason: AGENT_REASONS.stepResultNotSaved,
        message: "The step was carried out, but its result could not be saved.",
      },
      answersTurnId: args.proposalTurnId,
      runId: args.runId,
    }),
  );
  if (!written.isSuccess) {
    ctx.obs.log.error("[ai-agent] error turn for an unsaved tool turn was not saved", {
      toolCallId,
      error: written.error,
    });
  }
}

/** The question and the tool turn commit together, so a reload never shows a paused run without its question. */
function appendToolTurnWithQuestion(
  ctx: HandlerContext,
  args: {
    readonly conversationId: string;
    readonly proposalTurnId: string;
    readonly runId: string;
    readonly user: SessionUser;
  },
  toolPayload: ToolTurnPayload,
  askUser: ToolAskUser | undefined,
): Promise<WriteResult<unknown>> {
  const toolTurnFields: AppendTurnFields = {
    conversationId: args.conversationId,
    role: "assistant",
    kind: "tool",
    payload: toolPayload,
    answersTurnId: args.proposalTurnId,
    runId: args.runId,
  };
  if (askUser === undefined) return appendTurnInOwnTransaction(ctx, args.user, toolTurnFields);
  return appendTurnsInOwnTransaction(ctx, args.user, [
    toolTurnFields,
    { ...toolTurnFields, kind: "clarify", payload: clarifyPayloadOf(askUser) },
  ]);
}

type ApprovedBatchArgs = {
  readonly conversationId: string;
  readonly proposalTurnId: string;
  readonly runId: string;
  readonly user: SessionUser;
  readonly calls: readonly ProposedToolCall[];
  readonly providerId?: string;
  readonly model?: string;
  readonly labelRecord: ApprovedRecordLabeler;
};

/** What happens after an approved step ran: the batch goes on, ends here, or ends with a failed write. */
type ApprovedStepOutcome = "continue" | "stop";

/** Closes the audit row, saves the step's tool turn (plus a question or error turn) and decides whether the batch goes on. */
async function finishApprovedStep(
  ctx: HandlerContext,
  args: ApprovedBatchArgs,
  step: {
    readonly call: ProposedToolCall;
    readonly auditId: EntityId;
    readonly handlerQn: string;
    readonly input: Readonly<Record<string, unknown>>;
    readonly result: Awaited<ReturnType<typeof dispatchToolCall>>;
    readonly capture: ReturnType<typeof createCapturingToolDispatcher>;
  },
  results: ApproveResult["results"][number][],
  recordIdByCallId: Map<string, string>,
): Promise<ApprovedStepOutcome> {
  const { call, auditId, handlerQn, input, result, capture } = step;
  const finished = await failureInsteadOfThrow(() =>
    finishToolCallAudit(ctx, args.user, auditId, result.ok ? "ok" : "error"),
  );
  if (!finished.isSuccess) {
    // The write is committed: the audit row stays `pending` (the documented "did not report back"
    // state) instead of failing a step that went through and inviting a second approval.
    ctx.obs.log.warn("[ai-agent] tool call audit was not finished", {
      toolCallId: call.toolCallId,
      error: finished.error,
    });
  }
  const outcomeExtras = toolOutcomeExtras(
    capture.capturedWrite(),
    (writeData) => writtenEntityFromResult(ctx.registry, handlerQn, writeData),
    (writeData) => writtenRecordsFromResult(ctx.registry, writeData),
  );

  const askUser = result.ok
    ? askUserOfCapturedWrite(capture.capturedWrite(), call.toolName, ctx.obs.log)
    : undefined;
  const split = result.ok ? splitToolImages(result.data) : undefined;
  const toolPayload = await labeledToolPayload(ctx.obs.log, args.labelRecord, {
    kind: "tool",
    toolName: call.toolName,
    toolCallId: call.toolCallId,
    input,
    handlerQn,
    ...callTitleField(call),
    ok: result.ok,
    ...(result.ok
      ? {
          data: dataWithAskUser(
            dataWithChangedRecord(split ? split.data : result.data, capture.capturedWrite()),
            askUser,
          ),
        }
      : { error: result.error }),
    ...(split !== undefined && { toolImages: split.note }),
    ...toolFailureFacts(result),
    ...outcomeExtras,
  });
  const toolWrite = await failureInsteadOfThrow(() =>
    appendToolTurnWithQuestion(ctx, args, toolPayload, askUser),
  );
  const stepResult = approvedStepResult(toolPayload);
  if (stepResult.recordId !== undefined) {
    recordIdByCallId.set(call.toolCallId, stepResult.recordId);
  }
  results.push(stepResult);
  if (!toolWrite.isSuccess) {
    // The write is committed, so the proposal is answered with what is known instead of a bare failure.
    ctx.obs.log.warn("[ai-agent] tool turn was not saved after a committed write", {
      toolCallId: call.toolCallId,
      error: toolWrite.error,
    });
    await appendStepResultNotSavedTurn(ctx, args, call.toolCallId);
    return "stop";
  }
  if (askUser !== undefined) return "stop";

  if (!result.ok) {
    // No auto-retry — surface the failure and stop the batch.
    const errorPayload: ErrorTurnPayload = {
      kind: "error",
      reason: AGENT_REASONS.toolFailed,
      message: result.error,
    };
    const errorWrite = await failureInsteadOfThrow(() =>
      appendTurnInOwnTransaction(ctx, args.user, {
        conversationId: args.conversationId,
        role: "assistant",
        kind: "error",
        payload: errorPayload,
        answersTurnId: args.proposalTurnId,
        runId: args.runId,
      }),
    );
    if (!errorWrite.isSuccess) {
      // Earlier steps are committed: failing here would hide them from the caller.
      ctx.obs.log.warn("[ai-agent] error turn for a failed step was not saved", {
        toolCallId: call.toolCallId,
        error: errorWrite.error,
      });
    }
    return "stop";
  }
  return "continue";
}

/** Dispatches every call of an approved proposal against the freshly-built
 *  catalog, in order, logging + persisting a tool turn for each. Stops at
 *  the first failure (no auto-retry) — surfaces it as an error turn and
 *  ends the batch. The loop does NOT continue into another LLM call here —
 *  no provider call happens inside a write-handler. The next `stream:turn`
 *  call (without a `prompt`) picks the conversation back up: buildTurnMessages
 *  replays these tool turns as tool_result blocks so the model sees the
 *  outcome. */
export async function dispatchApprovedProposalCalls(
  ctx: HandlerContext,
  catalog: ToolCatalog,
  dispatcher: ToolDispatcher,
  args: ApprovedBatchArgs,
): Promise<WriteResult<ApproveResult>> {
  const results: ApproveResult["results"][number][] = [];
  // Only results of this batch resolve a step reference, so a step can never act on a record the user did not just approve.
  const recordIdByCallId = new Map<string, string>();
  for (const call of args.calls) {
    // Derived from the freshly-built dispatchTable (not the persisted
    // proposal payload's handlerQn) — a role/mode change between propose
    // and approve could otherwise make the audit row claim a qn that was
    // never actually dispatched. Falls back to the tool name when the
    // tool has since disappeared from the catalog entirely; dispatchToolCall
    // then returns ok:false for it below, so the audit row still lands
    // with outcome "error".
    const descriptor = catalog.dispatchTable.get(call.toolName);
    const handlerQn = descriptor ? handlerQnFor(descriptor, call.toolName) : call.toolName;

    const started = await failureInsteadOfThrow(() =>
      startToolCallAudit(ctx, args.user, {
        conversationId: args.conversationId,
        runId: args.runId,
        toolCallId: call.toolCallId,
        toolName: call.toolName,
        handlerQn,
        // The user explicitly approved this exact call — via `approve` or
        // `approve-always` (which auto-approves future calls, but this one was
        // still confirmed here and now).
        approval: AGENT_TOOL_APPROVALS.userApproved,
        ...(descriptor?.kind === "server" && { approvalRisk: descriptor.risk }),
        ...(args.providerId !== undefined && { providerId: args.providerId }),
        ...(args.model !== undefined && { model: args.model }),
      }),
    );
    if (!started.isSuccess) {
      // The proposal is claimed already, so it is answered instead of left dangling.
      ctx.obs.log.warn("[ai-agent] approved step was not started", {
        toolCallId: call.toolCallId,
        error: started.error,
      });
      const errorWrite = await failureInsteadOfThrow(() =>
        appendTurnInOwnTransaction(ctx, args.user, {
          conversationId: args.conversationId,
          role: "assistant",
          kind: "error",
          payload: {
            kind: "error",
            reason: AGENT_REASONS.toolFailed,
            message: "A step of the plan could not be started.",
          },
          answersTurnId: args.proposalTurnId,
          runId: args.runId,
        }),
      );
      if (!errorWrite.isSuccess) {
        ctx.obs.log.warn("[ai-agent] error turn for a step that did not start was not saved", {
          proposalTurnId: args.proposalTurnId,
          error: errorWrite.error,
        });
      }
      // Earlier steps are committed: their results are returned instead of failing the whole batch.
      if (results.length === 0) return started;
      break;
    }

    // The real caller — never createSystemUser/systemQuery — so the full
    // access/validation/hook pipeline runs exactly as it would for a
    // direct HTTP write.
    const capture = createCapturingToolDispatcher(dispatcher);
    const { input, result } = await dispatchWithStepReferences({
      dispatcher: capture.dispatcher,
      user: args.user,
      call,
      dispatchTable: catalog.dispatchTable,
      runId: args.runId,
      recordIdByCallId,
    });
    const outcome = await finishApprovedStep(
      ctx,
      args,
      { call, auditId: started.data.id, handlerQn, input, result, capture },
      results,
      recordIdByCallId,
    );
    if (outcome === "stop") break;
  }

  return { isSuccess: true, data: { results } };
}

/** Shared by `approve` and `approve-always`: ownership check, proposal
 *  lookup, idempotency guard, and payload parse. Returns a WriteResult so
 *  both callers can `if (!resolved.isSuccess) return resolved;` and share
 *  the exact same rejection shape. */
export async function loadResolvableProposal(
  ctx: HandlerContext,
  args: {
    readonly conversationId: string;
    readonly proposalTurnId: string;
    readonly userId: string;
  },
): Promise<
  WriteResult<{
    readonly proposalPayload: ProposalTurnPayload;
    readonly history: readonly AgentTurn[];
  }>
> {
  const turns = await loadTurns(ctx, args.conversationId);

  const foreign = foreignTurnIn(turns, args.userId);
  if (foreign) {
    return failUnprocessable(AGENT_REASONS.conversationForbidden, {
      conversationId: args.conversationId,
    });
  }

  const proposal = findProposal(turns, args.proposalTurnId);
  if (!proposal) {
    return failUnprocessable(AGENT_REASONS.proposalNotFound, {
      proposalTurnId: args.proposalTurnId,
    });
  }

  // Idempotency guard — replaces the requestId channel the dispatcher
  // can't forward through HandlerContext.writeAs (see tool-dispatcher.ts).
  const alreadyResolved = turns.some((turn) => turn.answersTurnId === args.proposalTurnId);
  if (alreadyResolved) {
    return failUnprocessable(AGENT_REASONS.proposalAlreadyResolved, {
      proposalTurnId: args.proposalTurnId,
    });
  }

  // @cast-boundary parse-boundary — our own JSON
  const proposalPayload = parseJsonOrThrow<ProposalTurnPayload>(
    proposal.payload,
    "ai-agent-turn.proposal-payload",
  );
  return { isSuccess: true, data: { proposalPayload, history: toAgentTurns(turns) } };
}

/** The app language of the user turn that led to the proposal. Turns stored before `locale` existed
 *  carry it only inside their shared context; a value that fails the locale schema is not trusted. */
function proposalTurnLocale(
  history: readonly AgentTurn[],
  proposalTurnId: string,
): string | undefined {
  const proposalIndex = history.findIndex((turn) => turn.id === proposalTurnId);
  for (let index = proposalIndex - 1; index >= 0; index--) {
    const turn = history[index];
    if (turn?.role !== "user" || turn.payload.kind !== "text") continue;
    const stored = turn.payload.locale ?? turn.payload.context?.locale;
    if (stored === undefined) continue;
    const parsed = localeSchema.safeParse(stored);
    return parsed.success ? parsed.data : undefined;
  }
  return undefined;
}

/** The dispatcher an approve runs the proposed calls through. When attachments are available it
 *  copies the attachments a call names by label into fresh fileRefs; the label map comes from the
 *  ownership-checked turns of the proposal's own conversation. Labels of the template-import tools
 *  become ids, and model calls a tool makes book into the agent cap. */
export function createApproveDispatcher(
  ctx: HandlerContext,
  catalog: ToolCatalog,
  conversation: {
    readonly conversationId: string;
    readonly proposalTurnId: string;
    readonly history: readonly AgentTurn[];
  },
  nestedAiCallMeter: AiCallSpendMeter,
): ToolDispatcher {
  const dispatcher = withAttachmentIdLabels(
    withAgentCapOnNestedAiCalls(
      withToolCallLocale(
        createContextToolDispatcher(ctx),
        proposalTurnLocale(conversation.history, conversation.proposalTurnId) ?? ctx.locale,
      ),
      nestedAiCallMeter,
    ),
    attachmentIdByLabel(conversation.history),
    TEMPLATE_IMPORT_ATTACHMENT_QNS,
  );
  if (!attachmentsAvailable(ctx) || ctx.services.files === undefined) return dispatcher;
  // The copy must be committed before the tool command, which runs in its own transaction, can bind it.
  const copyDb = ctx.db.outsideTransaction;
  if (copyDb === undefined) {
    throw new InternalError({
      message: `${AI_AGENT_FEATURE_NAME}: ctx.db.outsideTransaction is unavailable, attachment copies need it`,
    });
  }
  return createAttachmentCopyingDispatcher(dispatcher, {
    scope: { db: copyDb, registry: ctx.registry, files: ctx.services.files },
    conversationId: conversation.conversationId,
    attachmentIdByLabel: attachmentIdByLabel(conversation.history),
    fieldsByQn: toolFileFieldsByQn(ctx.registry, catalog),
    log: ctx.obs.log,
  });
}

/** Builds the manifest + permission-filtered catalog an approve (or
 *  approve-always) dispatches through — always rebuilt fresh from the
 *  tenant's CURRENT mode/roles/rules, never reused from the stream call that
 *  created the proposal: neither a mode downgrade nor a permission rule set
 *  between propose and approve may be bypassed. */
export async function buildApproveCatalog(
  ctx: HandlerContext,
  modeConfigKey: ConfigKeyHandle<"select">,
  user: SessionUser,
  denyQns: readonly string[],
): Promise<ToolCatalog> {
  const configured = await resolveConfiguredMode(ctx, modeConfigKey);
  const effectiveMode = clampAgentMode(configured);
  const manifest = buildAgentManifest(ctx.registry, {
    locale: user.locale ?? "en",
    roles: user.roles,
    denyQns,
  });
  const catalog = buildToolCatalog(ctx.registry, manifest, { mode: effectiveMode, denyQns });
  const permissionRules = await loadPermissionRules(ctx, user.id);
  const filtered = filterCatalogByPermissions(catalog, (handlerQn) =>
    resolvePermission(permissionRules, handlerQn),
  );
  return withoutApprovalRequiredToolsInReadOnly(filtered, effectiveMode);
}

/** A step whose app-declared notes could not be read, or whose preview was invalid, must not start
 *  unseen; rejecting stays possible, and so does re-checking the first kind. */
export function unapprovableStepFailure(
  calls: readonly ProposedToolCall[],
): WriteFailure | undefined {
  const unchecked = calls.find((call) => call.notesUnavailable === true);
  if (unchecked !== undefined) {
    return failUnprocessable(AGENT_REASONS.notesUnavailable, { handlerQn: unchecked.handlerQn });
  }
  const unviewable = calls.find((call) => call.previewInvalid === true);
  return unviewable === undefined
    ? undefined
    : failUnprocessable(AGENT_REASONS.previewInvalid, { handlerQn: unviewable.handlerQn });
}

export type SelectedCalls = {
  readonly selected: readonly ProposedToolCall[];
  readonly declined: readonly ProposedToolCall[];
};

/** Splits a proposal into the steps the user ticked and the ones left out. Without a selection every
 *  step runs (the plain approve). A step that builds on a left-out step, a selection that names a
 *  foreign step, an empty selection and any selection on a plan with a high-risk step all refuse. */
export function selectProposalCalls(
  calls: readonly ProposedToolCall[],
  toolCallIds: readonly string[] | undefined,
): WriteResult<SelectedCalls> {
  if (toolCallIds === undefined)
    return { isSuccess: true, data: { selected: calls, declined: [] } };
  if (toolCallIds.length === 0) return failUnprocessable(AGENT_REASONS.selectionEmpty, {});
  const known = new Set(calls.map((call) => call.toolCallId));
  const foreign = toolCallIds.find((id) => !known.has(id));
  if (foreign !== undefined) {
    return failUnprocessable(AGENT_REASONS.selectionUnknownStep, { toolCallId: foreign });
  }
  const chosen = new Set(toolCallIds);
  const selected = calls.filter((call) => chosen.has(call.toolCallId));
  const declined = calls.filter((call) => !chosen.has(call.toolCallId));
  const declinedIds = new Set(declined.map((call) => call.toolCallId));
  const dependent = selected.find((call) =>
    [...referencedCallIds(call.input)].some((id) => declinedIds.has(id)),
  );
  if (dependent !== undefined) {
    return failUnprocessable(AGENT_REASONS.selectionDependency, { handlerQn: dependent.handlerQn });
  }
  const risky = calls.length > 1 ? calls.find(blocksPlanSelection) : undefined;
  if (risky !== undefined) {
    return failUnprocessable(AGENT_REASONS.selectionHighRisk, { handlerQn: risky.handlerQn });
  }
  return { isSuccess: true, data: { selected, declined } };
}

/** A left-out step as a declined tool turn, so the next model run sees it was not approved. */
function declinedCallTurnFields(args: {
  readonly conversationId: string;
  readonly proposalTurnId: string;
  readonly runId: string;
  readonly call: ProposedToolCall;
}): AppendTurnFields {
  const { call } = args;
  return {
    conversationId: args.conversationId,
    role: "assistant",
    kind: "tool",
    payload: {
      kind: "tool",
      toolName: call.toolName,
      toolCallId: call.toolCallId,
      input: call.input,
      handlerQn: call.handlerQn,
      ...callTitleField(call),
      ok: false,
      declined: true,
      error: "The user did not approve this step.",
    },
    answersTurnId: args.proposalTurnId,
    runId: args.runId,
  };
}

function callTitleField(call: ProposedToolCall): Pick<ToolTurnPayload, "title"> {
  return call.title === undefined ? {} : { title: call.title };
}
