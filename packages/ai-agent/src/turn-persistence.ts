import {
  createEventStoreExecutor,
  entityTableFromRegistry,
  runInOwnTransaction,
  type SchemaTable,
  selectMany,
  type TenantDb,
} from "@cosmicdrift/kumiko-framework/db";
import type {
  AgentRisk,
  ConfigKeyHandle,
  EntityId,
  HandlerContext,
  Registry,
  SessionUser,
  WriteResult,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  failUnprocessable,
  InternalError,
  type WriteErrorInfo,
  type WriteFailure,
} from "@cosmicdrift/kumiko-framework/errors";
import { AI_AGENT_FEATURE_NAME, type ConversationOrigin } from "./constants.ts";
import {
  aiAgentConversationAggregateId,
  aiAgentConversationTableFromRegistry,
  aiAgentProposalClaimAggregateId,
  aiAgentTurnAggregateId,
  aiAgentTurnTableFromRegistry,
  CONVERSATION_ENTITY_NAME,
} from "./conversation-ownership.ts";
import {
  aiAgentConversationEntity,
  aiAgentToolCallEntity,
  aiAgentTurnEntity,
  TOOL_CALL_ENTITY_NAME,
  TURN_ENTITY_NAME,
} from "./entity.ts";
import { isAgentMode } from "./mode.ts";
import type { PermissionScope } from "./permissions.ts";
import {
  AGENT_REASONS,
  type AgentMode,
  type AgentToolApproval,
  type AgentTurn,
  type AgentTurnKind,
  type AgentTurnPayload,
  type AgentTurnRole,
  type FinishedToolCallOutcome,
  type ToolCallOutcome,
} from "./types.ts";

// =============================================================================
// Identity + table helpers
// =============================================================================

export const aiAgentToolCallTableFromRegistry = (registry: Registry): SchemaTable =>
  entityTableFromRegistry(registry, TOOL_CALL_ENTITY_NAME, aiAgentToolCallEntity);

export type AppendTurnFields = {
  readonly conversationId: string;
  readonly role: AgentTurnRole;
  readonly kind: AgentTurnKind;
  readonly payload: AgentTurnPayload;
  readonly answersTurnId?: string;
  readonly runId?: string;
  /** Makes the turn once-only: its aggregate-id derives from this key, not the seq, so a second
   *  append with the same key loses as a version conflict. A proposal's resolution uses its turn id. */
  readonly onceKey?: string;
  /** Overrides the list header of a conversation's first turn: the title and where it came from. */
  readonly conversationHeader?: {
    readonly title: string;
    readonly origin: ConversationOrigin;
  };
};

class OwnTransactionRollback extends Error {
  constructor(readonly failure: WriteFailure) {
    super("write failed inside an own transaction");
  }
}

/** Runs `fn` in a transaction of its own, for handlers that have none (stream, perCommand). A
 *  returned failure rolls the whole transaction back: `runInOwnTransaction` commits whatever `fn`
 *  returns, so only a throw can undo e.g. a turn whose conversation header then failed. */
async function writeInOwnTransaction<T>(
  ctx: HandlerContext,
  fn: (db: TenantDb) => Promise<WriteResult<T>>,
): Promise<WriteResult<T>> {
  const {
    db: { outsideTransaction: dbOutsideTransaction },
  } = ctx;
  if (dbOutsideTransaction === undefined) {
    throw new InternalError({
      message: `${AI_AGENT_FEATURE_NAME}: ctx.db.outsideTransaction is unavailable, turn and audit writes outside a handler transaction need it`,
    });
  }
  try {
    return await runInOwnTransaction(dbOutsideTransaction, async (db) => {
      const result = await fn(db);
      if (!result.isSuccess) throw new OwnTransactionRollback(result);
      return result;
    });
  } catch (error) {
    if (error instanceof OwnTransactionRollback) return error.failure;
    throw error;
  }
}

/** Appends a turn to the caller's own conversation. NOT a registered write
 *  handler: a client that could POST this could mint `assistant`/`tool`/
 *  `proposal` turns the model and the audit trail then read as the agent's
 *  own. Only stream:turn / approve / reject reach it.
 *  `db` is the handler's transaction (reject, reopen) or an own one (`appendTurnInOwnTransaction`). */
export async function appendTurn(
  ctx: HandlerContext,
  db: TenantDb,
  user: SessionUser,
  fields: AppendTurnFields,
): Promise<WriteResult<{ readonly id: string; readonly seq: number }>> {
  const turnTable = aiAgentTurnTableFromRegistry(ctx.registry);
  // "<>" skips null authorIds, so anonymized turns (foreign, as in foreignTurnIn) need their own lookup.
  // Defense in depth — every entry point already ran this check before
  // reaching us, but the conversation is client-supplied at each of them.
  const foreignTurns = await selectMany<{ readonly id: string }>(
    db,
    turnTable,
    { conversationId: fields.conversationId, authorId: { ne: user.id } },
    { fields: ["id"], limit: 1 },
  );
  const anonymizedTurns = await selectMany<{ readonly id: string }>(
    db,
    turnTable,
    { conversationId: fields.conversationId, authorId: null },
    { fields: ["id"], limit: 1 },
  );
  if (foreignTurns.length > 0 || anonymizedTurns.length > 0) {
    return failUnprocessable(AGENT_REASONS.conversationForbidden, {
      conversationId: fields.conversationId,
    });
  }

  const [lastTurn] = await selectMany<{ readonly seq: number }>(
    db,
    turnTable,
    { conversationId: fields.conversationId },
    { fields: ["seq"], orderBy: { col: "seq", direction: "desc" }, limit: 1 },
  );
  const seq = (lastTurn?.seq ?? 0) + 1;
  const id =
    fields.onceKey !== undefined
      ? aiAgentProposalClaimAggregateId(user.tenantId, fields.conversationId, fields.onceKey)
      : aiAgentTurnAggregateId(user.tenantId, fields.conversationId, seq);
  const exec = createEventStoreExecutor(turnTable, aiAgentTurnEntity, {
    entityName: TURN_ENTITY_NAME,
  });
  const result = await exec.create(
    {
      id,
      conversationId: fields.conversationId,
      seq,
      role: fields.role,
      kind: fields.kind,
      payload: JSON.stringify(fields.payload),
      ...(fields.answersTurnId !== undefined && { answersTurnId: fields.answersTurnId }),
      ...(fields.runId !== undefined && { runId: fields.runId }),
      // Server-derived, never client input — the GDPR subject for this turn.
      authorId: user.id,
    },
    user,
    db,
  );
  if (!result.isSuccess) return result;
  const header = await recordConversationActivity(ctx, db, user, fields, seq);
  if (!header.isSuccess) return header;
  return { isSuccess: true, data: { id, seq } };
}

export function anyAbortSignal(own: AbortSignal, request: AbortSignal | undefined): AbortSignal {
  return request === undefined ? own : AbortSignal.any([own, request]);
}

export function appendTurnInOwnTransaction(
  ctx: HandlerContext,
  user: SessionUser,
  fields: AppendTurnFields,
): Promise<WriteResult<{ readonly id: string; readonly seq: number }>> {
  return writeInOwnTransaction(ctx, (db) => appendTurn(ctx, db, user, fields));
}

/** Writes the turns in one transaction, in order; the first failure rolls all of them back. */
export function appendTurnsInOwnTransaction(
  ctx: HandlerContext,
  user: SessionUser,
  turns: readonly AppendTurnFields[],
): Promise<WriteResult<undefined>> {
  return writeInOwnTransaction(ctx, async (db) => {
    for (const fields of turns) {
      const appended = await appendTurn(ctx, db, user, fields);
      if (!appended.isSuccess) return appended;
    }
    return { isSuccess: true, data: undefined };
  });
}

const CONVERSATION_TITLE_MAX_CHARS = 80;

function conversationTitleFrom(fields: AppendTurnFields): string | null {
  if (fields.conversationHeader !== undefined) return shortTitle(fields.conversationHeader.title);
  if (fields.payload.kind !== "text") return null;
  return shortTitle(fields.payload.text);
}

function shortTitle(text: string): string | null {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length === 0) return null;
  return flat.length > CONVERSATION_TITLE_MAX_CHARS
    ? `${flat.slice(0, CONVERSATION_TITLE_MAX_CHARS - 1)}…`
    : flat;
}

/** First turn creates the list header, later user prompts bump its last activity. A conversation that predates the header has none and simply stays out of the list. */
async function recordConversationActivity(
  ctx: HandlerContext,
  db: TenantDb,
  user: SessionUser,
  fields: AppendTurnFields,
  seq: number,
): Promise<WriteResult<undefined>> {
  const table = aiAgentConversationTableFromRegistry(ctx.registry);
  const exec = createEventStoreExecutor(table, aiAgentConversationEntity, {
    entityName: CONVERSATION_ENTITY_NAME,
  });
  const id = aiAgentConversationAggregateId(user.tenantId, fields.conversationId);
  const lastActivityAt = ctx.tz.now().toString();

  if (seq === 1) {
    const title = conversationTitleFrom(fields);
    if (title === null) return { isSuccess: true, data: undefined };
    const created = await exec.create(
      {
        id,
        conversationId: fields.conversationId,
        title,
        // Server-derived, never client input: the GDPR subject of the title.
        ownerId: user.id,
        ...(fields.conversationHeader?.origin === "background" && { origin: "background" }),
        lastActivityAt,
      },
      user,
      db,
    );
    return created.isSuccess ? { isSuccess: true, data: undefined } : created;
  }

  if (fields.role !== "user") return { isSuccess: true, data: undefined };
  const existing = await db.fetchOne<{ readonly id: string }>(table, { id });
  if (!existing) return { isSuccess: true, data: undefined };
  const updated = await exec.update({ id, changes: { lastActivityAt } }, user, db, {
    skipOptimisticLock: true,
  });
  return updated.isSuccess ? { isSuccess: true, data: undefined } : updated;
}

/** The persisted `AgentTurn`, for the callers that hand it on (stream:turn yields it). */
export function appendedTurn(
  fields: AppendTurnFields,
  appended: { readonly id: string; readonly seq: number },
): AgentTurn {
  return {
    id: appended.id,
    conversationId: fields.conversationId,
    seq: appended.seq,
    role: fields.role,
    kind: fields.kind,
    payload: fields.payload,
    ...(fields.answersTurnId !== undefined && { answersTurnId: fields.answersTurnId }),
    ...(fields.runId !== undefined && { runId: fields.runId }),
  };
}

// =============================================================================
// Mode resolution
// =============================================================================

export async function resolveConfiguredMode(
  ctx: HandlerContext,
  modeConfigKey: ConfigKeyHandle<"select">,
): Promise<AgentMode> {
  const ctxConfig = ctx.config;
  if (!ctxConfig) {
    throw new Error(
      `${AI_AGENT_FEATURE_NAME}: ctx.config is missing — feature requires the config-feature mounted in the registry`,
    );
  }
  const value = await ctxConfig(modeConfigKey);
  return isAgentMode(value) ? value : "approval";
}

type ToolCallAuditFields = {
  readonly conversationId: string;
  readonly runId: string;
  readonly toolCallId: string;
  readonly toolName: string;
  readonly handlerQn: string;
  readonly approval: AgentToolApproval;
  readonly approvalRisk?: AgentRisk;
  readonly approvalRuleScope?: PermissionScope;
  readonly providerId?: string;
  readonly model?: string;
};

function toolCallAuditExecutor(ctx: HandlerContext) {
  return createEventStoreExecutor(
    aiAgentToolCallTableFromRegistry(ctx.registry),
    aiAgentToolCallEntity,
    {
      entityName: TOOL_CALL_ENTITY_NAME,
    },
  );
}

/** Writes the tool-call audit row as "pending", before the call is dispatched, so a call that
 *  dies mid-way leaves a trace. Internal for the same reason as `appendTurn`:
 *  a client-callable version would let a user forge the record of which
 *  handler the agent actually dispatched. Resolves with the row id for `finishToolCallAudit`. */
export async function startToolCallAudit(
  ctx: HandlerContext,
  user: SessionUser,
  fields: ToolCallAuditFields,
): Promise<WriteResult<{ readonly id: EntityId }>> {
  const exec = toolCallAuditExecutor(ctx);
  const created = await writeInOwnTransaction(ctx, (db) =>
    exec.create({ ...fields, outcome: "pending" satisfies ToolCallOutcome }, user, db),
  );
  return created.isSuccess ? { isSuccess: true, data: { id: created.data.id } } : created;
}

export function finishToolCallAudit(
  ctx: HandlerContext,
  user: SessionUser,
  id: EntityId,
  outcome: FinishedToolCallOutcome,
): Promise<WriteResult> {
  const exec = toolCallAuditExecutor(ctx);
  return writeInOwnTransaction(ctx, (db) =>
    exec.update({ id, changes: { outcome } }, user, db, { skipOptimisticLock: true }),
  );
}

/** A racing approve/reject loses on the per-proposal claim aggregate-id
 *  (aiAgentProposalClaimAggregateId) as `version_conflict`, independent of
 *  the seq it computed: the event-store's own (tenant_id, aggregate_id,
 *  version) index catches it. `unique_violation` is what a foreign turn
 *  taking the same seq raises, from the (tenantId, conversationId, seq)
 *  index of the projection. */
export function isProposalClaimSeqConflict(error: WriteErrorInfo): boolean {
  return error.code === "version_conflict" || error.code === "unique_violation";
}
