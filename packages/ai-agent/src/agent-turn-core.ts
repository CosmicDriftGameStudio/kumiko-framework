// The part of an agent turn both entry points share: stream:turn (a user waiting on a stream) and the
// background run (no session). Cap check, permission rules, tool catalog, the loop, turn persistence
// and cap booking live here once, so the two cannot drift.

import {
  type ContentBlock,
  enforceMonthlyCap,
  type LLMProvider,
} from "@cosmicdrift/kumiko-ai-foundation";
import { currentAiRunId, withAiRun } from "@cosmicdrift/kumiko-ai-foundation/ai-calls";
import {
  type AgentManifest,
  buildAgentManifest,
  buildToolCatalog,
  type ToolCatalog,
  type ToolDispatchDescriptor,
} from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import { requestContext } from "@cosmicdrift/kumiko-framework/api";
import type {
  ConfigKeyHandle,
  HandlerContext,
  SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import { reraiseAsKumikoError } from "@cosmicdrift/kumiko-framework/errors";
import {
  type AgentLoopDeps,
  driveAgentTurn,
  withoutApprovalRequiredToolsInReadOnly,
} from "./agent-loop.ts";
import { approvedRecordLabeler } from "./approved-record-labeler.ts";
import {
  type AgentCapConfigKeys,
  bookTokenMeterUsage,
  createNestedAiCallCapMeter,
  createRoundCapMeter,
  enforceUserShare,
  resolveAgentCap,
} from "./cap.ts";
import { AI_AGENT_FEATURE_NAME } from "./constants.ts";
import { toClientTurn } from "./conversation-ownership.ts";
import {
  pausedWriteQuestion,
  postponedStepsSinceLastUserMessage,
  writeToolPayloadsSinceLastUserMessage,
} from "./failed-steps.ts";
import { userWrittenUrls } from "./lib/markdown.ts";
import {
  filterCatalogByPermissions,
  loadPermissionRules,
  resolveDecidingRule,
  resolvePermission,
} from "./permissions.ts";
import { resolveAgentPromptAndProvider } from "./prompt-and-provider.ts";
import type { ReferenceLabelFields } from "./reference-label-lookup.ts";
import { resolveReferenceLabels } from "./reference-labels.ts";
import { attachmentsAvailable } from "./stream-turn-attachments.ts";
import { resolveToolCallNotesOrUndefined, type ToolCallNotesResolver } from "./tool-call-notes.ts";
import {
  createContextToolDispatcher,
  withAgentCapOnNestedAiCalls,
  withToolCallLocale,
} from "./tool-dispatcher.ts";
import {
  callCarriesAttachmentLabel,
  type ToolFileFieldsByQn,
  toolFileFieldsByQn,
  withAttachmentLabelFileFields,
  withStepReferenceFields,
} from "./tool-file-fields.ts";
import {
  type AppendTurnFields,
  anyAbortSignal,
  appendedTurn,
  appendTurnInOwnTransaction,
  finishToolCallAudit,
  isProposalClaimSeqConflict,
  resolveConfiguredMode,
  startToolCallAudit,
} from "./turn-persistence.ts";
import type {
  AgentAppContext,
  AgentContext,
  AgentMode,
  AgentTurn,
  AgentTurnKind,
  AgentTurnRole,
} from "./types.ts";
import {
  linkedRecordKeys,
  resolveWrittenRecords,
  type WrittenRecordsSummary,
} from "./written-record-labels.ts";
import {
  readRecordKeys,
  readRecordsOf,
  reservedActionDescriptions,
  writtenEntityFromResult,
  writtenRecordRefs,
  writtenRecordsFromResult,
} from "./written-records.ts";

export type AgentTurnCoreOptions = {
  readonly modeConfigKey: ConfigKeyHandle<"select">;
  readonly capConfigKeys: AgentCapConfigKeys;
  readonly denyQns: readonly string[];
  readonly tokenMeterCapName: string | undefined;
  readonly resolveToolCallNotes: ToolCallNotesResolver | undefined;
  readonly referenceLabelFields: ReferenceLabelFields | undefined;
};

export type PreparedAgentTurn = {
  readonly mode: AgentMode;
  readonly manifest: AgentManifest;
  /** Role-, mode- and rule-filtered catalog before attachment and step-reference fields are added. */
  readonly permittedCatalog: ToolCatalog;
  readonly catalog: ToolCatalog;
  readonly fileFieldsByQn: ToolFileFieldsByQn;
  readonly decisionFor: NonNullable<AgentLoopDeps["decisionFor"]>;
  readonly ruleScopeFor: NonNullable<AgentLoopDeps["ruleScopeFor"]>;
  readonly systemPrompt: string;
  readonly provider: LLMProvider;
  readonly contextDispatcher: AgentLoopDeps["dispatcher"];
  readonly roundCap: ReturnType<typeof createRoundCapMeter>;
};

export type PrepareAgentTurnRequest = {
  readonly locale: string;
  readonly capability: "text" | "image";
  readonly handlerName: string;
  /** Narrows the tenant's configured mode; it can never widen it. */
  readonly modeFor: (configured: AgentMode) => AgentMode;
  /** A run nobody watches has no client to act on a navigate/open_form/ask_user call. */
  readonly withoutClientTools?: boolean;
  /** Replaces the dispatcher that reads and writes through the handler's own context. */
  readonly baseDispatcher?: AgentLoopDeps["dispatcher"];
};

function withoutClientTools(catalog: ToolCatalog): ToolCatalog {
  const dispatchTable = new Map<string, ToolDispatchDescriptor>();
  for (const [name, descriptor] of catalog.dispatchTable) {
    if (descriptor.kind === "client") continue;
    dispatchTable.set(name, descriptor);
  }
  return { tools: catalog.tools.filter((tool) => dispatchTable.has(tool.name)), dispatchTable };
}

/** Mode, cap check, permission rules, catalog and provider. A cap error is thrown here, before
 *  anything is persisted or a provider is called. */
export async function prepareAgentTurn(
  ctx: HandlerContext,
  user: SessionUser,
  options: AgentTurnCoreOptions,
  request: PrepareAgentTurnRequest,
): Promise<PreparedAgentTurn> {
  const configured = await resolveConfiguredMode(ctx, options.modeConfigKey);
  const mode = request.modeFor(configured);

  const agentCap = await resolveAgentCap(ctx, options.capConfigKeys, user.id);
  // Before a stream opens, so the refusal is a real 429 and not a frame on a 200 stream.
  await enforceUserShare(ctx, agentCap);
  await enforceMonthlyCap(ctx, agentCap);

  // Roles come from the SERVER-side session user, never the payload.
  const manifest = buildAgentManifest(ctx.registry, {
    locale: request.locale,
    roles: user.roles,
    denyQns: options.denyQns,
  });
  const rawCatalog = buildToolCatalog(ctx.registry, manifest, {
    mode,
    denyQns: options.denyQns,
  });
  const permissionRules = await loadPermissionRules(ctx, user.id);
  const decisionFor = (handlerQn: string) => resolvePermission(permissionRules, handlerQn);
  const ruleScopeFor = (handlerQn: string) =>
    resolveDecidingRule(permissionRules, handlerQn)?.scope;
  const modeFilteredCatalog = withoutApprovalRequiredToolsInReadOnly(
    filterCatalogByPermissions(rawCatalog, decisionFor),
    mode,
  );
  const permittedCatalog =
    request.withoutClientTools === true
      ? withoutClientTools(modeFilteredCatalog)
      : modeFilteredCatalog;
  const fileFieldsByQn: ToolFileFieldsByQn = attachmentsAvailable(ctx)
    ? toolFileFieldsByQn(ctx.registry, permittedCatalog)
    : new Map();
  const catalog = withStepReferenceFields(
    withAttachmentLabelFileFields(permittedCatalog, fileFieldsByQn),
    ctx.registry,
  );
  const { content: systemPrompt, provider } = await resolveAgentPromptAndProvider(
    ctx,
    user.tenantId,
    request.handlerName,
    request.capability,
  );
  const contextDispatcher = withToolCallLocale(
    withAgentCapOnNestedAiCalls(
      request.baseDispatcher ?? createContextToolDispatcher(ctx),
      createNestedAiCallCapMeter(ctx, agentCap),
    ),
    request.locale,
  );
  return {
    mode,
    manifest,
    permittedCatalog,
    catalog,
    fileFieldsByQn,
    decisionFor,
    ruleScopeFor,
    systemPrompt,
    provider,
    contextDispatcher,
    roundCap: createRoundCapMeter(ctx, agentCap),
  };
}

const ANSWER_TURN_KINDS: readonly AgentTurnKind[] = ["proposal", "text", "clarify"];

export function isAnswerOrProposalTurn(turn: {
  readonly role: AgentTurnRole;
  readonly kind: AgentTurnKind;
}): boolean {
  return turn.role === "assistant" && ANSWER_TURN_KINDS.includes(turn.kind);
}

export class AnswerAlreadySavedError extends Error {}

export type AgentLoopRun = {
  readonly conversationId: string;
  readonly history: readonly AgentTurn[];
  readonly prompt: string | undefined;
  /** Saves the run's first answer turn once per conversation; a second run gets `AnswerAlreadySavedError`. */
  readonly answerOnceKey?: string;
  readonly context?: AgentContext;
  readonly appContext?: AgentAppContext;
  readonly locale: string;
  readonly dispatcher: AgentLoopDeps["dispatcher"];
  readonly slashInstructions?: readonly string[];
  readonly promptAttachmentBlocks?: readonly ContentBlock[];
  readonly attachmentBlocksByTurnId?: ReadonlyMap<string, readonly ContentBlock[]>;
  /** Receives every turn the loop persisted, in the shape a client sees. */
  readonly onTurn: (turn: AgentTurn) => void;
  readonly onTextDelta?: (text: string) => void;
  /** Aborted when the consumer is gone; the request signal is joined in. */
  readonly signal: AbortSignal;
  /** Runs before the loop; true ends the run without a model round. */
  readonly beforeLoop?: (deps: AgentLoopDeps) => Promise<boolean>;
  readonly continuationNoteFor?: (records: WrittenRecordsSummary) => string | undefined;
};

/** Runs the loop inside an ai-run scope and persists its turns. Not a generator: AsyncLocalStorage
 *  does not survive a `yield` inside an async generator (empirically verified under Bun 1.4.0), so a
 *  streaming caller hands the turns across via `onTurn` instead of yielding from here. */
export function runAgentLoopTurn(
  ctx: HandlerContext,
  user: SessionUser,
  options: AgentTurnCoreOptions,
  prepared: PreparedAgentTurn,
  run: AgentLoopRun,
): Promise<void> {
  return withAiRun(async () => {
    const runId = currentAiRunId();
    if (runId === undefined) {
      throw new Error(`${AI_AGENT_FEATURE_NAME}: an agent turn ran outside an ai-run scope`);
    }
    const { catalog, fileFieldsByQn, roundCap } = prepared;
    const { dispatcher, history, prompt } = run;
    if (prompt === undefined) {
      const pausedQuestion = pausedWriteQuestion(history);
      // skip: a write step already asked the user; showing the stored question again needs no model round or label lookups
      if (pausedQuestion !== undefined) {
        run.onTurn(toClientTurn(pausedQuestion));
        return;
      }
    }
    const referenceLabelContext = {
      registry: ctx.registry,
      dispatcher,
      user,
      log: ctx.obs.log,
      ...(options.referenceLabelFields !== undefined && {
        labelFields: options.referenceLabelFields,
      }),
    };
    const writtenRecords = await resolveWrittenRecords(
      referenceLabelContext,
      writtenRecordRefs(history, ctx.registry),
    );
    let answerOnceKey = run.answerOnceKey;
    const deps: AgentLoopDeps = {
      provider: prepared.provider,
      systemPrompt: prepared.systemPrompt,
      reservedActions: reservedActionDescriptions(ctx.registry, options.denyQns, user),
      slashInstructions: run.slashInstructions ?? [],
      manifest: prepared.manifest,
      catalog,
      dispatcher,
      user,
      mode: prepared.mode,
      decisionFor: prepared.decisionFor,
      ruleScopeFor: prepared.ruleScopeFor,
      log: ctx.obs.log,
      labelProposalChange: {
        labelRecord: approvedRecordLabeler(ctx, user, options.referenceLabelFields),
        log: ctx.obs.log,
      },
      // The plan card speaks the language the user chose in the app, not the profile locale of the session.
      notesFor: (call) =>
        resolveToolCallNotesOrUndefined(
          options.resolveToolCallNotes,
          ctx,
          { ...user, locale: run.locale },
          call,
        ),
      referenceLabelsFor: (call) => resolveReferenceLabels(referenceLabelContext, call),
      carriesAttachmentLabel: (call) => callCarriesAttachmentLabel(catalog, fileFieldsByQn, call),
      runId,
      emit: async (turn) => {
        const onceKey = isAnswerOrProposalTurn(turn) ? answerOnceKey : undefined;
        const fields: AppendTurnFields = {
          conversationId: run.conversationId,
          role: turn.role,
          kind: turn.kind,
          payload: turn.payload,
          ...(turn.answersTurnId !== undefined && { answersTurnId: turn.answersTurnId }),
          ...(onceKey !== undefined && { onceKey }),
          runId,
        };
        const appended = await appendTurnInOwnTransaction(ctx, user, fields);
        if (!appended.isSuccess) {
          if (onceKey !== undefined && isProposalClaimSeqConflict(appended.error)) {
            throw new AnswerAlreadySavedError();
          }
          throw reraiseAsKumikoError(appended.error);
        }
        if (onceKey !== undefined) answerOnceKey = undefined;
        const created = appendedTurn(fields, appended.data);
        run.onTurn(toClientTurn(created));
        return created.id;
      },
      startAudit: async (row) => {
        const started = await startToolCallAudit(ctx, user, {
          conversationId: run.conversationId,
          runId,
          ...row,
        });
        if (!started.isSuccess) throw reraiseAsKumikoError(started.error);
        return async (outcome) => {
          const finished = await finishToolCallAudit(ctx, user, started.data.id, outcome);
          if (!finished.isSuccess) throw reraiseAsKumikoError(finished.error);
        };
      },
      reserveRound: roundCap.reserveRound,
      countTokens: async (usage) => {
        // Meter first: it never throws, so a failing cap settle below cannot drop a paid call from it.
        if (options.tokenMeterCapName) {
          await bookTokenMeterUsage(ctx, options.tokenMeterCapName, usage);
        }
        await roundCap.settleRound(usage);
      },
      // The handler generator is parked in queue.drain() while the provider is silent, so the
      // route's generator.return() queues behind it; the request signal is the disconnect path.
      signal: anyAbortSignal(run.signal, requestContext.get()?.signal),
      ...(run.onTextDelta !== undefined && { onTextDelta: run.onTextDelta }),
      writtenEntityOf: (handlerQn, writeData) =>
        writtenEntityFromResult(ctx.registry, handlerQn, writeData),
      writtenRecordsOf: (writeData) => writtenRecordsFromResult(ctx.registry, writeData),
      readRecordsOf: (turnPayload) => readRecordsOf(turnPayload, ctx.registry),
      ...(prompt === undefined && {
        priorWritePayloads: writeToolPayloadsSinceLastUserMessage(history, (qn) =>
          ctx.registry.getAllWriteHandlers().has(qn),
        ),
        openSteps: postponedStepsSinceLastUserMessage(history),
      }),
      answerLinks: {
        recordKeys: new Set([
          ...linkedRecordKeys(writtenRecords),
          ...readRecordKeys(history, ctx.registry),
        ]),
        userUrls: userWrittenUrls([
          ...(prompt !== undefined ? [prompt] : []),
          ...history.flatMap((turn) =>
            turn.role === "user" && turn.payload.kind === "text" ? [turn.payload.text] : [],
          ),
        ]),
      },
    };
    // skip: the caller handled the turn itself, there is nothing for the model to do
    if (run.beforeLoop !== undefined && (await run.beforeLoop(deps))) return;
    const continuationNote = run.continuationNoteFor?.(writtenRecords);
    await driveAgentTurn(deps, {
      context: run.context,
      ...(run.appContext !== undefined && { appContext: run.appContext }),
      history,
      prompt,
      ...(continuationNote !== undefined && { continuationNote }),
      replyLocale: run.locale,
      promptAttachmentBlocks: run.promptAttachmentBlocks,
      attachmentBlocksByTurnId: run.attachmentBlocksByTurnId,
    });
  });
}
