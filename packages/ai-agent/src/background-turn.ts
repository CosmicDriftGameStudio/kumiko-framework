// A run without a session: an app job lets the assistant prepare a draft for one member, e.g. at
// night. The result is a saved conversation of that member holding an open proposal; nothing is
// executed, the member approves in the normal assistant through the approve pipeline.

import type { ToolDispatcher } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import { CapExceededError } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import {
  buildSessionRoles,
  type HandlerContext,
  hasAccess,
  type QueryEvent,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  AccessDeniedError,
  isKumikoError,
  type KumikoError,
  writeFailure,
} from "@cosmicdrift/kumiko-framework/errors";
import { errorCodeOf, isPlainObject, propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import * as z from "zod";
import {
  type AgentTurnCoreOptions,
  AnswerAlreadySavedError,
  isAnswerOrProposalTurn,
  prepareAgentTurn,
  runAgentLoopTurn,
} from "./agent-turn-core.ts";
import { type AppContextResolver, resolveAppContextOrUndefined } from "./app-context.ts";
import { AI_AGENT_FEATURE_NAME, BACKGROUND_TURN_QN, type CallerAccess } from "./constants.ts";
import {
  conversationIdsWithOpenProposal,
  foreignTurnIn,
  loadBackgroundConversations,
  loadTurns,
} from "./conversation-ownership.ts";
import { LANGUAGE_SCRIPT_REGION } from "./locale-schema.ts";
import { clampAgentMode } from "./mode.ts";
import { renderContextBlock } from "./prompt.ts";
import { createContextToolDispatcher } from "./tool-dispatcher.ts";
import { appendTurnInOwnTransaction, isProposalClaimSeqConflict } from "./turn-persistence.ts";
import {
  AGENT_REASONS,
  type AgentAppContext,
  type AgentContext,
  type AgentReason,
} from "./types.ts";

export const BACKGROUND_TURN_FAILURES = {
  memberNotActive: "member_not_active",
  memberNotAllowed: "member_not_allowed",
  conversationForbidden: AGENT_REASONS.conversationForbidden,
  titleMissing: "title_missing",
  localeMissing: "locale_missing",
  localeInvalid: "locale_invalid",
  agentNotMounted: "agent_not_mounted",
  unexpected: "unexpected",
} as const;

export type BackgroundTurnFailure =
  (typeof BACKGROUND_TURN_FAILURES)[keyof typeof BACKGROUND_TURN_FAILURES];

export type BackgroundAgentTurnInput = {
  /** The member the draft is for. Their roles and claims are resolved here, never taken from the caller. */
  readonly memberId: string;
  /** The member's language cannot be resolved here, so the job names it: it sets the session locale and the reply language. */
  readonly locale: string;
  /** Chosen by the caller, deterministic per piece of work: a second call with it prepares nothing.
   *  Start runs of one conversation one after another: a parallel run saves no second answer, but
   *  its model calls are still paid for. */
  readonly conversationId: string;
  readonly title: string;
  readonly prompt: string;
  /** Record or screen the draft is about; the model reads it like the panel context of a chat. */
  readonly appContextFocus?: Omit<AgentContext, "locale" | "label">;
};

export type BackgroundAgentTurnResult =
  | {
      readonly status: "prepared";
      readonly conversationId: string;
      /** False when the model only answered in text and proposed nothing. */
      readonly proposalOpen: boolean;
    }
  | { readonly status: "already_prepared"; readonly conversationId: string }
  | { readonly status: "cap_exhausted" }
  | {
      readonly status: "failed";
      readonly reason: BackgroundTurnFailure | AgentReason | KumikoError["code"];
    };

export type BackgroundTurnRunner = (
  ctx: HandlerContext,
  input: BackgroundAgentTurnInput,
) => Promise<BackgroundAgentTurnResult>;

export type BackgroundTurnRuntimeOptions = AgentTurnCoreOptions & {
  readonly callerAccess: CallerAccess;
  readonly resolveAppContext: AppContextResolver | undefined;
};

function failed(
  reason: BackgroundTurnFailure | AgentReason | KumikoError["code"],
): BackgroundAgentTurnResult {
  return { status: "failed", reason };
}

// The run only proposes: a tool write is refused here as a second guard next to the "approval" clamp.
// ctx.dispatch.queryAsMember cannot serve tool calls: it resolves the member through system-scope
// handlers, which the framework refuses inside an agent tool call. The claims are resolved up front.
function createMemberReadOnlyToolDispatcher(ctx: HandlerContext): ToolDispatcher {
  const reads = createContextToolDispatcher(ctx);
  return {
    query: reads.query,
    write: async () =>
      writeFailure(new AccessDeniedError({ message: "A background run never writes." })),
  };
}

type MemberSession = { readonly user: SessionUser } | { readonly failure: BackgroundTurnFailure };

// The caller of a job is not the member: roles come from the member's own membership.
async function resolveMemberSession(
  callerCtx: HandlerContext,
  input: BackgroundAgentTurnInput,
  callerAccess: CallerAccess,
): Promise<MemberSession> {
  const tenantId = callerCtx.user.tenantId;
  const membership = await callerCtx.auth.resolveActiveMembership(input.memberId, tenantId);
  if (membership.kind !== "active") return { failure: BACKGROUND_TURN_FAILURES.memberNotActive };
  const memberWithoutClaims: SessionUser = {
    id: input.memberId,
    tenantId,
    roles: buildSessionRoles([], membership.membership.roles),
    locale: input.locale,
  };
  const user: SessionUser = {
    ...memberWithoutClaims,
    claims: await callerCtx.auth.resolveClaims(memberWithoutClaims),
  };
  if (!hasAccess(user, callerAccess.access)) {
    return { failure: BACKGROUND_TURN_FAILURES.memberNotAllowed };
  }
  return { user };
}

async function prepareDraft(
  options: BackgroundTurnRuntimeOptions,
  callerCtx: HandlerContext,
  user: SessionUser,
  input: BackgroundAgentTurnInput,
): Promise<BackgroundAgentTurnResult> {
  const { conversationId } = input;
  const { locale } = input;
  // Everything the run attributes to a user (AI-call provenance, logs) must name the member,
  // not the caller.
  const ctx: HandlerContext = { ...callerCtx, user };

  const existing = await loadTurns(ctx, conversationId);
  if (foreignTurnIn(existing, user.id)) {
    return failed(BACKGROUND_TURN_FAILURES.conversationForbidden);
  }
  // A run that died after saving the prompt, an error or only read-tool turns has prepared nothing yet.
  if (existing.some(isAnswerOrProposalTurn)) {
    return { status: "already_prepared", conversationId };
  }

  const prepared = await prepareAgentTurn(ctx, user, options, {
    locale,
    capability: "text",
    handlerName: BACKGROUND_TURN_QN,
    // Proposals only: an "edit" tenant must not let a standing rule run a step nobody watches.
    modeFor: (configured) => clampAgentMode(configured, "approval"),
    withoutClientTools: true,
    baseDispatcher: createMemberReadOnlyToolDispatcher(ctx),
  });

  const context: AgentContext | undefined =
    input.appContextFocus === undefined ? undefined : { ...input.appContextFocus, locale };
  const appContext: AgentAppContext | undefined = await resolveAppContextOrUndefined(
    options.resolveAppContext,
    ctx,
    user,
  );
  const sentContext = renderContextBlock(context, appContext, locale);
  if (existing.length === 0) {
    const appended = await appendTurnInOwnTransaction(ctx, user, {
      conversationId,
      role: "user",
      kind: "text",
      payload: {
        kind: "text",
        text: input.prompt,
        hidden: true,
        ...(context !== undefined && { context }),
        ...(sentContext !== undefined && { sentContext }),
      },
      conversationHeader: { title: input.title, origin: "background" },
    });
    if (!appended.isSuccess) {
      // A second run of the same conversation lost the race for the first turn.
      if (isProposalClaimSeqConflict(appended.error)) {
        return { status: "already_prepared", conversationId };
      }
      return failed(appended.error.code);
    }
  }
  let proposalOpen = false;
  let errorReason: AgentReason | undefined;
  try {
    await runAgentLoopTurn(ctx, user, options, prepared, {
      conversationId,
      history: [],
      prompt: input.prompt,
      answerOnceKey: "background-answer",
      ...(context !== undefined && { context }),
      ...(appContext !== undefined && { appContext }),
      locale,
      dispatcher: prepared.contextDispatcher,
      onTurn: (turn) => {
        if (turn.kind === "proposal") proposalOpen = true;
        if (turn.payload.kind === "error") errorReason = turn.payload.reason;
      },
      signal: new AbortController().signal,
    });
  } catch (error) {
    if (error instanceof AnswerAlreadySavedError) {
      return { status: "already_prepared", conversationId };
    }
    throw error;
  }
  // The loop ends a run it could not finish with an error turn instead of throwing.
  if (errorReason === AGENT_REASONS.capExceeded) return { status: "cap_exhausted" };
  if (errorReason !== undefined) return failed(errorReason);
  return { status: "prepared", conversationId, proposalOpen };
}

export function createBackgroundTurnRunner(
  options: BackgroundTurnRuntimeOptions,
): BackgroundTurnRunner {
  return async (callerCtx, input) => {
    if (input.title.trim() === "") return failed(BACKGROUND_TURN_FAILURES.titleMissing);
    if (input.locale.trim() === "") return failed(BACKGROUND_TURN_FAILURES.localeMissing);
    if (!LANGUAGE_SCRIPT_REGION.test(input.locale)) {
      return failed(BACKGROUND_TURN_FAILURES.localeInvalid);
    }
    try {
      const session = await resolveMemberSession(callerCtx, input, options.callerAccess);
      if ("failure" in session) return failed(session.failure);
      return await prepareDraft(options, callerCtx, session.user, input);
    } catch (error) {
      if (error instanceof CapExceededError) return { status: "cap_exhausted" };
      callerCtx.obs.log.error(`[${AI_AGENT_FEATURE_NAME}] background turn failed`, {
        conversationId: input.conversationId,
        errorName: error instanceof Error ? error.name : typeof error,
        errorCode: errorCodeOf(error),
        httpStatus: numberProperty(error, "httpStatus"),
      });
      return failed(isKumikoError(error) ? error.code : BACKGROUND_TURN_FAILURES.unexpected);
    }
  };
}

// The provider's message and body can echo prompt content, so only the status number reaches the log.
function numberProperty(value: unknown, key: string): number | undefined {
  const found = propertyOf(value, key);
  return typeof found === "number" ? found : undefined;
}

const backgroundPreparedSchema = z.object({});

export type BackgroundPreparedConversation = {
  readonly conversationId: string;
  readonly title: string;
  readonly preparedAt: string;
};

/** The caller's own conversations prepared without a session that still wait for a decision. */
export function buildBackgroundPreparedHandler(callerAccess: CallerAccess) {
  return {
    name: "background-prepared",
    schema: backgroundPreparedSchema,
    ...callerAccess,
    agent: { expose: false },
    handler: async (
      event: QueryEvent<z.infer<typeof backgroundPreparedSchema>>,
      ctx: HandlerContext,
    ): Promise<{ readonly conversations: readonly BackgroundPreparedConversation[] }> => {
      const rows = await loadBackgroundConversations(ctx, event.user.id);
      const open = await conversationIdsWithOpenProposal(
        ctx,
        rows.map((row) => row.conversationId),
      );
      return {
        conversations: rows
          .filter((row) => open.has(row.conversationId))
          .map((row) => ({
            conversationId: row.conversationId,
            title: row.title,
            preparedAt: row.lastActivityAt,
          })),
      };
    },
  };
}

export const BACKGROUND_TURN_RUNNER_EXPORT = "backgroundTurnRunner";

function isBackgroundTurnRunner(value: unknown): value is BackgroundTurnRunner {
  return typeof value === "function";
}

/** Prepares a draft for `input.memberId` without a session; see {@link BackgroundAgentTurnInput}.
 *  Needs the ai-agent feature mounted, with the same options the panel runs on. */
export function runBackgroundAgentTurn(
  ctx: HandlerContext,
  input: BackgroundAgentTurnInput,
): Promise<BackgroundAgentTurnResult> {
  const exported = ctx.registry.features.get(AI_AGENT_FEATURE_NAME)?.exports;
  const runner = isPlainObject(exported) ? exported[BACKGROUND_TURN_RUNNER_EXPORT] : undefined;
  if (!isBackgroundTurnRunner(runner)) {
    return Promise.resolve(failed(BACKGROUND_TURN_FAILURES.agentNotMounted));
  }
  return runner(ctx, input);
}
