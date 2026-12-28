import {
  type ConfigKeyHandle,
  defineWriteHandler,
  type HandlerContext,
  type SessionUser,
  type WriteResult,
} from "@cosmicdrift/kumiko-framework/engine";
import { failUnprocessable } from "@cosmicdrift/kumiko-framework/errors";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { splitHeldBackCalls } from "./agent-loop.ts";
import { hasConsequence } from "./approval-requirement.ts";
import {
  type ApproveResult,
  approveProposalSchema,
  buildApproveCatalog,
  claimApprovedProposal,
  createApproveDispatcher,
  dispatchApprovedProposalCalls,
  loadResolvableProposal,
  reopenProposalSchema,
  selectProposalCalls,
  unapprovableStepFailure,
} from "./approve-pipeline.ts";
import { approvedRecordLabeler } from "./approved-record-labeler.ts";
import { type AgentCapConfigKeys, createNestedAiCallCapMeter, resolveAgentCap } from "./cap.ts";
import type { CallerAccess } from "./constants.ts";
import { foreignTurnIn, loadTurns, toAgentTurns } from "./conversation-ownership.ts";
import { needsOwnCard } from "./failed-steps.ts";
import type { ReferenceLabelFields } from "./reference-label-lookup.ts";
import {
  resolveToolCallNotesOrUndefined,
  type ToolCallNotesResolver,
  withCurrentNotes,
} from "./tool-call-notes.ts";
import {
  type AppendTurnFields,
  appendedTurn,
  appendTurn,
  isProposalClaimSeqConflict,
} from "./turn-persistence.ts";
import {
  AGENT_REASONS,
  type AgentTurn,
  type ProposalTurnPayload,
  type ProposedToolCall,
} from "./types.ts";

// Every approval runs tool writes on behalf of the tenant, so two buckets apply and a call must
// fit into both (all-or-nothing: a call rejected by one bucket counts against neither).
// The user bucket stops a single user from draining the tenant's budget alone; the tenant bucket
// caps the total tool writes per tenant, with 60/min leaving room for several users.
// "user+handler" and "tenant+handler" keep approve and approve-always in separate buckets
// (plain "user"/"tenant" would share one bucket with every other handler of that scope).
const APPROVAL_USER_RATE_LIMIT = { per: "user+handler", limit: 20, windowSeconds: 60 } as const;
const APPROVAL_RATE_LIMIT = { per: "tenant+handler", limit: 60, windowSeconds: 60 } as const;
export const APPROVAL_RATE_LIMITS = [APPROVAL_USER_RATE_LIMIT, APPROVAL_RATE_LIMIT] as const;

export function buildApproveHandler(
  modeConfigKey: ConfigKeyHandle<"select">,
  capConfigKeys: AgentCapConfigKeys,
  denyQns: readonly string[],
  callerAccess: CallerAccess,
  referenceLabelFields: ReferenceLabelFields | undefined,
) {
  return defineWriteHandler({
    name: "approve",
    schema: approveProposalSchema,
    ...callerAccess,
    // Resolves a proposal after human approval in the UI — an agent that
    // could call this on itself would defeat the approval gate.
    agent: { expose: false },
    rateLimit: APPROVAL_RATE_LIMITS,
    // Each tool write is its own command, so tools with a beforeTransaction phase stay approvable.
    transaction: "perCommand",
    handler: async (event, ctx): Promise<WriteResult<ApproveResult>> => {
      const payload = event.payload;

      const resolved = await loadResolvableProposal(ctx, {
        conversationId: payload.conversationId,
        proposalTurnId: payload.proposalTurnId,
        userId: event.user.id,
      });
      if (!resolved.isSuccess) return resolved;
      const { proposalPayload, history } = resolved.data;
      const choice = selectProposalCalls(proposalPayload.calls, payload.toolCallIds);
      if (!choice.isSuccess) return choice;
      const { selected, declined } = choice.data;
      const unviewable = unapprovableStepFailure(selected);
      if (unviewable) return unviewable;

      const catalog = await buildApproveCatalog(ctx, modeConfigKey, event.user, denyQns);
      const agentCap = await resolveAgentCap(ctx, capConfigKeys, ctx.user.id);
      const dispatcher = createApproveDispatcher(
        ctx,
        catalog,
        { conversationId: payload.conversationId, proposalTurnId: payload.proposalTurnId, history },
        createNestedAiCallCapMeter(ctx, agentCap),
      );
      const runId = generateId();

      const claimFailure = await claimApprovedProposal(ctx, event.user, {
        conversationId: payload.conversationId,
        proposalTurnId: payload.proposalTurnId,
        runId,
        declined,
      });
      if (claimFailure) return claimFailure;

      return dispatchApprovedProposalCalls(ctx, catalog, dispatcher, {
        conversationId: payload.conversationId,
        proposalTurnId: payload.proposalTurnId,
        runId,
        user: event.user,
        calls: selected,
        providerId: proposalPayload.providerId,
        model: proposalPayload.model,
        labelRecord: approvedRecordLabeler(ctx, event.user, referenceLabelFields),
      });
    },
  });
}

export type ReopenResult = { readonly turn: AgentTurn };

/** Appends the reopened call(s) as a new proposal. Once per `onceKey`; losing the race to a
 *  decision of the same proposal is `proposalAlreadyResolved`. */
async function appendReopenedProposal(
  ctx: HandlerContext,
  user: SessionUser,
  args: {
    readonly conversationId: string;
    readonly proposalTurnId: string;
    readonly proposal: ProposalTurnPayload;
    readonly calls: readonly ProposedToolCall[];
    readonly heldBack: readonly ProposedToolCall[];
    readonly onceKey: string;
    readonly answersTurnId?: string;
  },
): Promise<WriteResult<ReopenResult>> {
  const { proposal } = args;
  const fields: AppendTurnFields = {
    conversationId: args.conversationId,
    role: "assistant",
    kind: "proposal",
    payload: {
      kind: "proposal",
      calls: args.calls,
      ...(args.heldBack.length > 0 && { heldBack: args.heldBack }),
      reopens: args.proposalTurnId,
      // A re-check can find a consequence, and no "always" rule may skip that step.
      ...(proposal.alwaysApprovable === true &&
        !args.calls.some(hasConsequence) && { alwaysApprovable: true }),
      ...(proposal.providerId !== undefined && { providerId: proposal.providerId }),
      ...(proposal.model !== undefined && { model: proposal.model }),
    },
    ...(args.answersTurnId !== undefined && { answersTurnId: args.answersTurnId }),
    onceKey: args.onceKey,
  };
  const appended = await appendTurn(ctx, ctx.db, user, fields);
  if (!appended.isSuccess) {
    return isProposalClaimSeqConflict(appended.error)
      ? failUnprocessable(AGENT_REASONS.proposalAlreadyResolved, {
          proposalTurnId: args.proposalTurnId,
        })
      : appended;
  }
  return { isSuccess: true, data: { turn: appendedTurn(fields, appended.data) } };
}

/** A still-open proposal whose notes could not be read: the notes are resolved again for every call,
 *  and a consequence call found now stands alone. The new proposal takes the claim of the old one
 *  (same `onceKey`), so re-check, approve and reject of it exclude each other. */
async function recheckProposal(
  resolveToolCallNotes: ToolCallNotesResolver | undefined,
  ctx: HandlerContext,
  user: SessionUser,
  args: {
    readonly conversationId: string;
    readonly proposalTurnId: string;
    readonly proposal: ProposalTurnPayload;
  },
): Promise<WriteResult<ReopenResult>> {
  const { proposal } = args;
  const refreshed = await Promise.all(
    proposal.calls.map((call) =>
      withCurrentNotes(
        (target) => resolveToolCallNotesOrUndefined(resolveToolCallNotes, ctx, user, target),
        call,
      ),
    ),
  );
  const { kept, heldBack } = splitHeldBackCalls(refreshed);
  return appendReopenedProposal(ctx, user, {
    ...args,
    calls: kept,
    heldBack: [...heldBack, ...(proposal.heldBack ?? [])],
    onceKey: args.proposalTurnId,
    answersTurnId: args.proposalTurnId,
  });
}

/** A postponed consequence step offered again, or an open proposal whose notes were unavailable
 *  checked again: a new proposal carrying the call(s) with the notes that hold now, approved
 *  through the normal approve path. Once per proposal. */
export function buildReopenHandler(
  callerAccess: CallerAccess,
  resolveToolCallNotes: ToolCallNotesResolver | undefined,
) {
  return defineWriteHandler({
    name: "reopen",
    schema: reopenProposalSchema,
    ...callerAccess,
    // Only the user's own button offers a postponed step again, never the model.
    agent: { expose: false },
    rateLimit: { per: "user", limit: 20, windowSeconds: 60 },
    handler: async (event, ctx): Promise<WriteResult<ReopenResult>> => {
      const payload = event.payload;
      const turns = await loadTurns(ctx, payload.conversationId);
      if (foreignTurnIn(turns, event.user.id)) {
        return failUnprocessable(AGENT_REASONS.conversationForbidden, {
          conversationId: payload.conversationId,
        });
      }
      const notesUser =
        payload.locale === undefined ? event.user : { ...event.user, locale: payload.locale };
      const history = toAgentTurns(turns);
      const proposal = history.find((turn) => turn.id === payload.proposalTurnId)?.payload;
      if (proposal?.kind !== "proposal") {
        return failUnprocessable(AGENT_REASONS.proposalNotFound, {
          proposalTurnId: payload.proposalTurnId,
        });
      }
      const answers = history.filter((turn) => turn.answersTurnId === payload.proposalTurnId);
      const target = {
        conversationId: payload.conversationId,
        proposalTurnId: payload.proposalTurnId,
        proposal,
      };
      const unchecked = proposal.calls.some((call) => call.notesUnavailable === true);
      if (unchecked && answers.length === 0) {
        return recheckProposal(resolveToolCallNotes, ctx, notesUser, target);
      }
      const [call] = proposal.calls;
      const postponed =
        proposal.calls.length === 1 &&
        call !== undefined &&
        needsOwnCard(call) &&
        answers.some(
          (turn) =>
            turn.payload.kind === "text" && turn.payload.reason === AGENT_REASONS.proposalRejected,
        );
      if (!postponed || call === undefined) {
        return failUnprocessable(
          unchecked ? AGENT_REASONS.proposalAlreadyResolved : AGENT_REASONS.proposalNotPostponed,
          { proposalTurnId: payload.proposalTurnId },
        );
      }

      return appendReopenedProposal(ctx, event.user, {
        ...target,
        calls: [
          await withCurrentNotes(
            (target) =>
              resolveToolCallNotesOrUndefined(resolveToolCallNotes, ctx, notesUser, target),
            call,
          ),
        ],
        heldBack: proposal.heldBack ?? [],
        onceKey: `${payload.proposalTurnId}|reopen`,
      });
    },
  });
}
