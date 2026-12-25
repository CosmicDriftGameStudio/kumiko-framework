import {
  type AgentManifest,
  buildAgentManifest,
} from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import { createEventStoreExecutor } from "@cosmicdrift/kumiko-framework/db";
import {
  type ConfigKeyHandle,
  defineWriteHandler,
  type HandlerContext,
  hasAccess,
  type QueryEvent,
  type SessionUser,
  type WriteResult,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  failUnprocessable,
  type WriteErrorInfo,
  type WriteFailure,
} from "@cosmicdrift/kumiko-framework/errors";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import * as z from "zod";
import { requiresApproval } from "./approval-requirement.ts";
import { APPROVAL_RATE_LIMITS } from "./approve-handlers.ts";
import {
  type ApproveResult,
  buildApproveCatalog,
  claimApprovedProposal,
  createApproveDispatcher,
  dispatchApprovedProposalCalls,
  findProposal,
  loadResolvableProposal,
  resolveProposalSchema,
  unapprovableStepFailure,
} from "./approve-pipeline.ts";
import { approvedRecordLabeler } from "./approved-record-labeler.ts";
import { type AgentCapConfigKeys, createNestedAiCallCapMeter, resolveAgentCap } from "./cap.ts";
import { type CallerAccess, SET_PERMISSION_QN } from "./constants.ts";
import {
  aiAgentConversationAggregateId,
  aiAgentConversationTableFromRegistry,
  CONVERSATION_ENTITY_NAME,
  foreignTurnIn,
  loadTurns,
  toAgentTurns,
  toClientTurn,
} from "./conversation-ownership.ts";
import { AI_AGENT_EDIT_FEATURE_NAME } from "./edit/feature-name.ts";
import { aiAgentConversationEntity } from "./entity.ts";
import {
  AI_AGENT_PERMISSION_ENTITY_NAME,
  aiAgentPermissionEntity,
  aiAgentPermissionTableFromRegistry,
} from "./permission-entity.ts";
import {
  PERMISSION_DECISIONS,
  PERMISSION_SCOPES,
  type PermissionDecision,
  type PermissionScope,
} from "./permissions.ts";
import type { ReferenceLabelFields } from "./reference-label-lookup.ts";
import {
  appendTurn,
  appendTurnInOwnTransaction,
  isProposalClaimSeqConflict,
} from "./turn-persistence.ts";
import {
  AGENT_REASONS,
  type AgentTurn,
  type ErrorTurnPayload,
  type TextTurnPayload,
} from "./types.ts";

const setPermissionSchema = z.object({
  handlerQn: z.string().min(1),
  // Omitted by the user-facing form (no scope field there) — "tenant" stays admin-gated below.
  scope: z.enum(PERMISSION_SCOPES).optional().default("user"),
  decision: z.enum(PERMISSION_DECISIONS),
});

/** Server-enforced validation for both `set-permission` and
 *  `approve-always` (which sets a rule with a fixed scope/decision of its
 *  own): the handler must exist in the CALLER's role-filtered manifest, and
 *  `always` is refused for a `risk: "high"` handler. Risk is read from the
 *  freshly-built manifest, never from a stored rule — risk annotations can
 *  change on deploy. */
function validateHandlerForRule(
  manifest: AgentManifest,
  args: { readonly handlerQn: string; readonly decision: PermissionDecision },
): WriteFailure | undefined {
  const handler = manifest.handlers.find((entry) => entry.qn === args.handlerQn);
  if (!handler) {
    return failUnprocessable(AGENT_REASONS.toolNotAllowed, { handlerQn: args.handlerQn });
  }
  if (args.decision === "always" && handler.risk === "high") {
    return failUnprocessable(AGENT_REASONS.highRiskNoAlways, { handlerQn: args.handlerQn });
  }
  if (args.decision === "always" && handler.effect === "outbound") {
    return failUnprocessable(AGENT_REASONS.outboundNoAlways, { handlerQn: args.handlerQn });
  }
  return undefined;
}

/** A rule is identified by the same (scope, ownerUserId, handlerQn) triple
 *  the unique index enforces (tenantId is implicit via ctx.db's scoping) —
 *  set-permission and approve-always both need to change an EXISTING rule's
 *  decision (e.g. ask -> always), not just create a first one. */
type PermissionRuleIdentity = {
  readonly scope: PermissionScope;
  readonly ownerUserId: string;
  readonly handlerQn: string;
};

function isPermissionRuleRaceConflict(error: WriteErrorInfo): boolean {
  return error.code === "unique_violation" || error.code === "version_conflict";
}

/** Upserts a permission rule by identity: updates the existing row's
 *  decision, or creates one. Two concurrent callers setting the same rule
 *  (e.g. `approve-always` fired twice for the same handler) can both read
 *  "no existing row" and both attempt a create — the loser hits
 *  `unique_violation` on the projection's unique index instead of a
 *  `version_conflict` (the id is a fresh random aggregate id, not
 *  deterministic from the identity), so one retry that re-reads and updates
 *  against the now-existing row lets the loser succeed instead of
 *  surfacing a raw DB error to the caller. */
async function upsertPermissionRule(
  ctx: HandlerContext,
  identity: PermissionRuleIdentity,
  decision: PermissionDecision,
  user: SessionUser,
) {
  const table = aiAgentPermissionTableFromRegistry(ctx.registry);
  const exec = createEventStoreExecutor(table, aiAgentPermissionEntity, {
    entityName: AI_AGENT_PERMISSION_ENTITY_NAME,
  });

  const attempt = async () => {
    const existing = await ctx.db.fetchOne<{ readonly id: string; readonly version: number }>(
      table,
      identity,
    );
    if (existing) {
      return exec.update(
        { id: existing.id, version: existing.version, changes: { decision } },
        user,
        ctx.db,
      );
    }
    return exec.create({ ...identity, decision }, user, ctx.db);
  };

  const first = await attempt();
  if (first.isSuccess || !isPermissionRuleRaceConflict(first.error)) return first;
  return attempt();
}

export function buildSetPermissionHandler(
  denyQns: readonly string[],
  callerAccess: CallerAccess,
  adminRoles: readonly string[],
) {
  return defineWriteHandler({
    name: "set-permission",
    schema: setPermissionSchema,
    ...callerAccess,
    agent: { expose: false },
    rateLimit: { per: "user", limit: 30, windowSeconds: 60 },
    handler: async (event, ctx) => {
      const payload = event.payload;

      const manifest = buildAgentManifest(ctx.registry, {
        locale: event.user.locale ?? "en",
        roles: event.user.roles,
        denyQns,
      });
      const rejection = validateHandlerForRule(manifest, payload);
      if (rejection) return rejection;

      if (payload.scope === "tenant" && !hasAccess(event.user, { roles: adminRoles })) {
        return failUnprocessable(AGENT_REASONS.tenantScopeForbidden, {
          handlerQn: payload.handlerQn,
        });
      }

      return upsertPermissionRule(
        ctx,
        {
          scope: payload.scope,
          // Server-derived, never client input: a "user" rule always belongs
          // to the caller, never someone they name in the payload.
          ownerUserId: payload.scope === "user" ? event.user.id : "",
          handlerQn: payload.handlerQn,
        },
        payload.decision,
        event.user,
      );
    },
  });
}

const conversationTurnsSchema = z.object({ conversationId: z.uuid() });

// A foreign or unknown conversation answers with an empty list, so a caller
// cannot tell "not yours" from "does not exist".
export function buildConversationTurnsHandler(callerAccess: CallerAccess) {
  return {
    name: "conversation-turns",
    schema: conversationTurnsSchema,
    ...callerAccess,
    agent: { expose: false },
    handler: async (
      event: QueryEvent<z.infer<typeof conversationTurnsSchema>>,
      ctx: HandlerContext,
    ): Promise<{ readonly turns: readonly AgentTurn[] }> => {
      const rows = await loadTurns(ctx, event.payload.conversationId);
      const ownedByCaller = rows.some((row) => row.authorId === event.user.id);
      if (!ownedByCaller || foreignTurnIn(rows, event.user.id)) return { turns: [] };
      return { turns: toAgentTurns(rows).map(toClientTurn) };
    },
  };
}

const renameConversationSchema = z.object({
  conversationId: z.uuid(),
  title: z.string().trim().min(1).max(200),
});

export function buildRenameConversationHandler(callerAccess: CallerAccess) {
  return defineWriteHandler({
    name: "rename-conversation",
    schema: renameConversationSchema,
    ...callerAccess,
    agent: { expose: false },
    rateLimit: { per: "user", limit: 30, windowSeconds: 60 },
    handler: async (event, ctx) => {
      const payload = event.payload;
      const table = aiAgentConversationTableFromRegistry(ctx.registry);
      const id = aiAgentConversationAggregateId(event.user.tenantId, payload.conversationId);
      const header = await ctx.db.fetchOne<{
        readonly version: number;
        readonly ownerId: string | null;
      }>(table, { id });
      if (!header || header.ownerId !== event.user.id) {
        return failUnprocessable(AGENT_REASONS.conversationForbidden, {
          conversationId: payload.conversationId,
        });
      }
      const exec = createEventStoreExecutor(table, aiAgentConversationEntity, {
        entityName: CONVERSATION_ENTITY_NAME,
      });
      return exec.update(
        { id, version: header.version, changes: { title: payload.title } },
        event.user,
        ctx.db,
      );
    },
  });
}

export function buildApproveAlwaysHandler(
  modeConfigKey: ConfigKeyHandle<"select">,
  capConfigKeys: AgentCapConfigKeys,
  denyQns: readonly string[],
  callerAccess: CallerAccess,
  referenceLabelFields: ReferenceLabelFields | undefined,
) {
  return defineWriteHandler({
    name: "approve-always",
    schema: resolveProposalSchema,
    ...callerAccess,
    agent: { expose: false },
    rateLimit: APPROVAL_RATE_LIMITS,
    transaction: "perCommand",
    handler: async (event, ctx): Promise<WriteResult<ApproveResult>> => {
      // The handler is always registered — an unregistered handler would
      // 404 instead of returning the reason code callers need to render.
      if (!ctx.registry.features.has(AI_AGENT_EDIT_FEATURE_NAME)) {
        return failUnprocessable(AGENT_REASONS.toolNotAllowed, {
          feature: AI_AGENT_EDIT_FEATURE_NAME,
        });
      }

      const payload = event.payload;

      const resolved = await loadResolvableProposal(ctx, {
        conversationId: payload.conversationId,
        proposalTurnId: payload.proposalTurnId,
        userId: event.user.id,
      });
      if (!resolved.isSuccess) return resolved;
      const { proposalPayload, history } = resolved.data;
      const unviewable = unapprovableStepFailure(proposalPayload.calls);
      if (unviewable) return unviewable;

      const manifest = buildAgentManifest(ctx.registry, {
        locale: event.user.locale ?? "en",
        roles: event.user.roles,
        denyQns,
      });
      const catalog = await buildApproveCatalog(ctx, modeConfigKey, event.user, denyQns);
      // Only approval-required calls get a rule: client tools (navigate,
      // ask_user) have no handler qn and low-risk queries need no permission.
      // A call missing from the catalog (e.g. a denied handler) stays in so the
      // rule validation below rejects it instead of letting it slip through.
      const handlerQns = [
        ...new Set(
          proposalPayload.calls
            .filter((call) => {
              const descriptor = catalog.dispatchTable.get(call.toolName);
              return descriptor === undefined || requiresApproval(descriptor);
            })
            .map((call) => call.handlerQn),
        ),
      ];
      for (const handlerQn of handlerQns) {
        const rejection = validateHandlerForRule(manifest, { handlerQn, decision: "always" });
        if (rejection) return rejection;
      }
      // A consequence is declared per input, so a rule for its handler could later skip a public or paid step.
      const consequenceCall = proposalPayload.calls.find((call) => call.consequence !== undefined);
      if (consequenceCall !== undefined) {
        return failUnprocessable(AGENT_REASONS.consequenceNoAlways, {
          handlerQn: consequenceCall.handlerQn,
        });
      }

      // Read before the claim: once the proposal is claimed and the rules are written, a failing
      // config read would leave a standing rule for a call that never ran.
      const agentCap = await resolveAgentCap(ctx, capConfigKeys, ctx.user.id);
      const dispatcher = createApproveDispatcher(
        ctx,
        catalog,
        { conversationId: payload.conversationId, proposalTurnId: payload.proposalTurnId, history },
        createNestedAiCallCapMeter(ctx, agentCap),
      );
      const runId = generateId();

      // Claim BEFORE writing any rule: a second concurrent approve-always for
      // an already-resolved proposal (double-click, second tab) must fail
      // here and write no rule at all, instead of granting a permanent
      // "always" permission for a call that never actually dispatches.
      const claimFailure = await claimApprovedProposal(ctx, event.user, {
        conversationId: payload.conversationId,
        proposalTurnId: payload.proposalTurnId,
        runId,
        declined: [],
      });
      if (claimFailure) return claimFailure;

      for (const handlerQn of handlerQns) {
        const ruleWrite = await ctx.dispatch.write(SET_PERMISSION_QN, {
          handlerQn,
          scope: "user",
          decision: "always",
        });
        if (!ruleWrite.isSuccess) {
          // The claim is committed, so the proposal counts as resolved: answer it instead of leaving it dangling.
          const errorPayload: ErrorTurnPayload = {
            kind: "error",
            reason: AGENT_REASONS.toolFailed,
            message: "The permission rule could not be saved.",
          };
          const errorWrite = await appendTurnInOwnTransaction(ctx, event.user, {
            conversationId: payload.conversationId,
            role: "assistant",
            kind: "error",
            payload: errorPayload,
            answersTurnId: payload.proposalTurnId,
            runId,
          });
          if (!errorWrite.isSuccess) {
            ctx.obs.log.warn("[ai-agent] error turn for a failed permission rule was not saved", {
              proposalTurnId: payload.proposalTurnId,
              error: errorWrite.error,
            });
          }
          return ruleWrite;
        }
      }

      return dispatchApprovedProposalCalls(ctx, catalog, dispatcher, {
        conversationId: payload.conversationId,
        proposalTurnId: payload.proposalTurnId,
        runId,
        user: event.user,
        calls: proposalPayload.calls,
        providerId: proposalPayload.providerId,
        model: proposalPayload.model,
        labelRecord: approvedRecordLabeler(ctx, event.user, referenceLabelFields),
      });
    },
  });
}

export function buildRejectHandler(callerAccess: CallerAccess) {
  return defineWriteHandler({
    name: "reject",
    schema: resolveProposalSchema,
    ...callerAccess,
    agent: { expose: false },
    rateLimit: { per: "user", limit: 20, windowSeconds: 60 },
    handler: async (event, ctx): Promise<WriteResult<{ turnId: string }>> => {
      const payload = event.payload;
      const turns = await loadTurns(ctx, payload.conversationId);

      const foreign = foreignTurnIn(turns, event.user.id);
      if (foreign) {
        return failUnprocessable(AGENT_REASONS.conversationForbidden, {
          conversationId: payload.conversationId,
        });
      }

      const proposal = findProposal(turns, payload.proposalTurnId);
      if (!proposal) {
        return failUnprocessable(AGENT_REASONS.proposalNotFound, {
          proposalTurnId: payload.proposalTurnId,
        });
      }

      const alreadyResolved = turns.some((turn) => turn.answersTurnId === payload.proposalTurnId);
      if (alreadyResolved) {
        return failUnprocessable(AGENT_REASONS.proposalAlreadyResolved, {
          proposalTurnId: payload.proposalTurnId,
        });
      }

      const rejectedPayload: TextTurnPayload = {
        kind: "text",
        text: "The proposed changes were rejected.",
        reason: AGENT_REASONS.proposalRejected,
      };
      const result = await appendTurn(ctx, ctx.db, event.user, {
        conversationId: payload.conversationId,
        role: "assistant",
        kind: "text",
        payload: rejectedPayload,
        answersTurnId: payload.proposalTurnId,
        onceKey: payload.proposalTurnId,
      });
      if (!result.isSuccess) {
        if (isProposalClaimSeqConflict(result.error)) {
          return failUnprocessable(AGENT_REASONS.proposalAlreadyResolved, {
            proposalTurnId: payload.proposalTurnId,
          });
        }
        return result;
      }
      return { isSuccess: true, data: { turnId: result.data.id } };
    },
  });
}
