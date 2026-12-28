import type {
  ConfigKeyHandle,
  HandlerContext,
  QueryEvent,
  SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import { reraiseAsKumikoError, UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import { createI18n } from "@cosmicdrift/kumiko-framework/i18n";
import { type AgentLoopDeps, splitHeldBackCalls } from "./agent-loop.ts";
import {
  type AgentTurnCoreOptions,
  prepareAgentTurn,
  runAgentLoopTurn,
} from "./agent-turn-core.ts";
import { type AppContextResolver, resolveAppContextOrUndefined } from "./app-context.ts";
import { isAlwaysApprovable } from "./approval-requirement.ts";
import { withAttachmentIdLabels } from "./attachment-id-label-dispatcher.ts";
import { newIngestedTextBudget, resolveAttachmentContentBlocks } from "./attachment-store.ts";
import { attachmentIdByLabel, attachmentIdsInLabelOrder } from "./attachments.ts";
import type { AgentCapConfigKeys } from "./cap.ts";
import { type CallerAccess, TURN_STREAM_QN } from "./constants.ts";
import {
  aiAgentProposalClaimAggregateId,
  foreignTurnIn,
  loadTurns,
  toAgentTurns,
  toClientTurn,
} from "./conversation-ownership.ts";
import { dueHeldBackCalls } from "./failed-steps.ts";
import { clampAgentMode } from "./mode.ts";
import {
  buildApprovedStepNote,
  buildFailedStepNote,
  buildPostponedStepNote,
  renderContextBlock,
} from "./prompt.ts";
import type { ReferenceLabelFields } from "./reference-label-lookup.ts";
import type { AgentSlashCommand } from "./slash-command-types.ts";
import { availableSlashCommands, slashCommandInstructions } from "./slash-commands.ts";
import {
  appendPromptTurn,
  assertClarifyAnswerable,
  buildHistoryAttachmentBlocks,
  resolveNewAttachments,
  type StreamTurnPayload,
  streamTurnSchema,
  turnCapabilityOf,
  turnLocaleOf,
} from "./stream-turn-attachments.ts";
import { TEMPLATE_IMPORT_ATTACHMENT_QNS } from "./template-import/constants.ts";
import { type ToolCallNotesResolver, withCurrentNotes } from "./tool-call-notes.ts";
import {
  type AppendTurnFields,
  appendedTurn,
  appendTurnInOwnTransaction,
  isProposalClaimSeqConflict,
} from "./turn-persistence.ts";
import { createTurnQueue } from "./turn-queue.ts";
import {
  AGENT_REASONS,
  type AgentStreamFrame,
  type AgentTurn,
  type ProposedToolCall,
} from "./types.ts";
import type { WrittenRecordsSummary } from "./written-record-labels.ts";

export type StreamTurnHandlerOptions = {
  readonly modeConfigKey: ConfigKeyHandle<"select">;
  readonly capConfigKeys: AgentCapConfigKeys;
  readonly denyQns: readonly string[];
  readonly tokenMeterCapName: string | undefined;
  readonly callerAccess: CallerAccess;
  readonly resolveAppContext: AppContextResolver | undefined;
  readonly resolveToolCallNotes: ToolCallNotesResolver | undefined;
  readonly referenceLabelFields: ReferenceLabelFields | undefined;
  readonly slashCommands: readonly AgentSlashCommand[];
};

function slashInstructionsFor(
  slashCommands: readonly AgentSlashCommand[],
  registry: HandlerContext["registry"],
  dispatchTable: Parameters<typeof availableSlashCommands>[1],
  locale: ReturnType<typeof turnLocaleOf>,
): ReturnType<typeof slashCommandInstructions> {
  if (!slashCommands.some((command) => command.action.kind === "compose")) return [];
  const slashI18n = createI18n(registry, { defaultLocale: "en" });
  return slashCommandInstructions(
    slashCommands,
    availableSlashCommands(slashCommands, dispatchTable),
    (label) => slashI18n.t(label, locale),
  );
}

export function buildStreamTurnHandler({
  modeConfigKey,
  capConfigKeys,
  denyQns,
  tokenMeterCapName,
  callerAccess,
  resolveAppContext,
  resolveToolCallNotes,
  referenceLabelFields,
  slashCommands,
}: StreamTurnHandlerOptions) {
  const coreOptions: AgentTurnCoreOptions = {
    modeConfigKey,
    capConfigKeys,
    denyQns,
    tokenMeterCapName,
    resolveToolCallNotes,
    referenceLabelFields,
  };
  return {
    name: "turn",
    schema: streamTurnSchema,
    ...callerAccess,
    rateLimit: { per: "user+handler", limit: 30, windowSeconds: 60 } as const,
    handler: async function* (
      event: QueryEvent<StreamTurnPayload>,
      ctx: HandlerContext,
    ): AsyncGenerator<AgentStreamFrame> {
      const payload = event.payload;

      // SECURITY: ownership check BEFORE anything else — a client supplies
      // conversationId freely; without this a user could ride another
      // user's conversation in the same tenant. Tenant-scoping alone (every
      // read here is already tenant-scoped via ctx.db) is not enough.
      const turns = await loadTurns(ctx, payload.conversationId);
      const foreign = foreignTurnIn(turns, event.user.id);
      if (foreign) {
        throw new UnprocessableError(AGENT_REASONS.conversationForbidden, {
          details: { conversationId: payload.conversationId },
        });
      }

      if (payload.answersTurnId !== undefined) {
        assertClarifyAnswerable(turns, payload.answersTurnId, event.user.id);
      }

      const prepared = await prepareAgentTurn(ctx, event.user, coreOptions, {
        locale: turnLocaleOf(payload),
        capability: turnCapabilityOf(payload),
        handlerName: TURN_STREAM_QN,
        // Server clamp: the client can only narrow its own mode, never widen it.
        modeFor: (configured) => clampAgentMode(configured, payload.modeOverride),
      });
      const { provider, permittedCatalog } = prepared;
      const slashInstructions = slashInstructionsFor(
        slashCommands,
        ctx.registry,
        permittedCatalog.dispatchTable,
        turnLocaleOf(payload),
      );

      // Validated once here (never re-validated on replay — an attachment
      // deleted after being sent degrades to a placeholder, see
      // resolveAttachmentContentBlocks) so an invalid attachmentId fails the
      // whole call before any turn is persisted.
      const history = toAgentTurns(turns);
      const newAttachments = await resolveNewAttachments(
        ctx,
        event.user,
        payload.conversationId,
        payload.attachmentIds,
        history,
        provider.capabilities.inputMimeTypes,
      );
      const dispatcher = withAttachmentIdLabels(
        prepared.contextDispatcher,
        attachmentIdByLabel([
          ...history,
          { payload: { kind: "text", attachments: newAttachments } },
        ]),
        TEMPLATE_IMPORT_ATTACHMENT_QNS,
      );
      const attachmentResolveCtx = {
        db: ctx.db,
        registry: ctx.registry,
        files: ctx.services.files,
        user: event.user,
        providerInputMimeTypes: provider.capabilities.inputMimeTypes,
        ingestedTextBudget: newIngestedTextBudget(),
      };
      // History first: older turns keep their text across turns, so the replayed prefix stays
      // stable for prompt caching and only the newest attachments hit the shared text budget.
      const attachmentBlocksByTurnId = await buildHistoryAttachmentBlocks(
        attachmentResolveCtx,
        history,
      );
      const promptAttachmentBlocks =
        newAttachments.length > 0
          ? await resolveAttachmentContentBlocks(
              attachmentResolveCtx,
              newAttachments,
              attachmentIdsInLabelOrder(history).length + 1,
            )
          : undefined;

      // Resolved before the prompt turn is stored: the block the model sees rides on that turn.
      const appContext =
        payload.prompt !== undefined
          ? await resolveAppContextOrUndefined(resolveAppContext, ctx, event.user)
          : undefined;
      const replyLocale = turnLocaleOf(payload);
      if (payload.prompt !== undefined) {
        const sentContext = renderContextBlock(payload.context, appContext, replyLocale);
        const promptFields: AppendTurnFields = {
          conversationId: payload.conversationId,
          role: "user",
          kind: "text",
          payload: {
            kind: "text",
            text: payload.prompt,
            ...(payload.hidePrompt === true && { hidden: true }),
            // Snapshot: the label under the bubble keeps showing where the user asked from.
            ...(payload.context !== undefined && { context: payload.context }),
            locale: replyLocale,
            ...(sentContext !== undefined && { sentContext }),
            ...(newAttachments.length > 0 && { attachments: newAttachments }),
          },
          ...(payload.answersTurnId !== undefined && {
            answersTurnId: payload.answersTurnId,
            onceKey: payload.answersTurnId,
          }),
        };
        yield toClientTurn(await appendPromptTurn(ctx, event.user, promptFields));
      }

      // The loop must NOT be a generator frame (see runAgentLoopTurn); it hands turns across to
      // this generator via a queue instead of yielding them directly.
      const queue = createTurnQueue<AgentStreamFrame>();
      void runAgentLoopTurn(ctx, event.user, coreOptions, prepared, {
        conversationId: payload.conversationId,
        history,
        prompt: payload.prompt,
        context: payload.context,
        ...(appContext !== undefined && { appContext }),
        locale: replyLocale,
        dispatcher,
        slashInstructions,
        promptAttachmentBlocks,
        attachmentBlocksByTurnId,
        onTurn: (turn) => queue.push(turn),
        onTextDelta: (text) => queue.push({ frameType: "text-delta", text }),
        signal: queue.signal,
        ...(payload.prompt === undefined && {
          beforeLoop: (deps: AgentLoopDeps) =>
            offerDueHeldBackCalls(ctx, event.user, {
              conversationId: payload.conversationId,
              history,
              deps,
              push: (turn) => queue.push(turn),
            }),
          continuationNoteFor: (records: WrittenRecordsSummary) =>
            approvedStepContinuationNote(history, records),
        }),
      }).then(
        () => queue.close(),
        (err) => queue.fail(err),
      );

      yield* queue.drain();
    },
  };
}

/** Offers the calls a plan held back as the next proposal once the plan ran, without a model round:
 *  the app already knows them, and a model asking about them would leave the user typing. Notes and
 *  reference names are read again, now on the record ids. The turn id derives from the plan, so a
 *  resume racing this one loses the append and emits nothing. False hands the turn to the model, e.g. when a held call left the catalog. */
async function offerDueHeldBackCalls(
  ctx: HandlerContext,
  user: SessionUser,
  args: {
    readonly conversationId: string;
    readonly history: readonly AgentTurn[];
    readonly deps: AgentLoopDeps;
    readonly push: (turn: AgentTurn) => void;
  },
): Promise<boolean> {
  const due = dueHeldBackCalls(args.history);
  if (due === undefined) return false;
  const { deps } = args;
  if (!due.calls.every((call) => deps.catalog.dispatchTable.has(call.toolName))) return false;
  const calls = await Promise.all(
    due.calls.map(async ({ references: _references, ...call }): Promise<ProposedToolCall> => {
      const target = { handlerQn: call.handlerQn, input: call.input };
      const references = await deps.referenceLabelsFor?.(target);
      const withReferences =
        references !== undefined && Object.keys(references).length > 0
          ? { ...call, references }
          : call;
      return withCurrentNotes((current) => deps.notesFor?.(current), withReferences);
    }),
  );
  const { kept, heldBack } = splitHeldBackCalls(calls);
  const onceKey = `${due.proposalTurnId}|held-back`;
  const fields: AppendTurnFields = {
    conversationId: args.conversationId,
    role: "assistant",
    kind: "proposal",
    payload: {
      kind: "proposal",
      calls: kept,
      ...(heldBack.length > 0 && { heldBack }),
      ...(isAlwaysApprovable(
        deps.mode,
        kept,
        deps.catalog.dispatchTable,
        deps.carriesAttachmentLabel,
      ) && { alwaysApprovable: true }),
      ...(due.proposal.providerId !== undefined && { providerId: due.proposal.providerId }),
      ...(due.proposal.model !== undefined && { model: due.proposal.model }),
    },
    onceKey,
    runId: deps.runId,
  };
  const offerTurnId = aiAgentProposalClaimAggregateId(user.tenantId, args.conversationId, onceKey);
  for (let attempt = 1; ; attempt += 1) {
    const appended = await appendTurnInOwnTransaction(ctx, user, fields);
    if (appended.isSuccess) {
      args.push(appendedTurn(fields, appended.data));
      return true;
    }
    if (!isProposalClaimSeqConflict(appended.error)) throw reraiseAsKumikoError(appended.error);
    const turns = await loadTurns(ctx, args.conversationId);
    if (turns.some((turn) => turn.id === offerTurnId)) return true;
    // Another turn took the seq: one more try computes the next one.
    if (attempt === 2) throw reraiseAsKumikoError(appended.error);
  }
}

/** Note for the run that resumes after the user resolved a step; a failed step ends the history with its error turn. */
function approvedStepContinuationNote(
  history: readonly AgentTurn[],
  records: WrittenRecordsSummary,
): string | undefined {
  const lastTurn = history.at(-1);
  if (lastTurn?.answersTurnId === undefined) return undefined;
  const payload = lastTurn.payload;
  if (payload.kind === "tool") {
    if (!payload.ok) return buildFailedStepNote(records);
    const proposal = history.find((turn) => turn.id === lastTurn.answersTurnId)?.payload;
    return buildApprovedStepNote(
      records,
      proposal?.kind === "proposal" ? (proposal.heldBack ?? []) : [],
    );
  }
  if (payload.kind === "text" && payload.reason === AGENT_REASONS.proposalRejected) {
    const proposal = history.find((turn) => turn.id === lastTurn.answersTurnId)?.payload;
    return buildPostponedStepNote(
      records,
      proposal?.kind === "proposal" ? (proposal.heldBack ?? []) : [],
    );
  }
  return payload.kind === "error" && payload.reason === AGENT_REASONS.toolFailed
    ? buildFailedStepNote(records)
    : undefined;
}
