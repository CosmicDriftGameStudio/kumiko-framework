import {
  AiFoundationReasons,
  attachSettledUsage,
  CHAT_CALL_TIMEOUT_MS,
  type ChatMessage,
  type ChatRequest,
  type ChatResponse,
  classifyProviderFailure,
  createUsageTracker,
  type ProviderFailureClass,
} from "@cosmicdrift/kumiko-ai-foundation";
import type { ToolCatalog } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import { CapExceededError } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import { UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import {
  actionDirectoryBlock,
  providerToolsFor,
  type StepConfidenceMeta,
  unwrapRunActionCalls,
  wrapActionToolUses,
} from "./action-directory.ts";
import type { AgentLoopDeps } from "./agent-loop.ts";
import { buildCacheablePrefix } from "./prompt.ts";
import { AgentProviderError } from "./provider-error.ts";
import { AGENT_REASONS, type AgentReason } from "./types.ts";

/** Provider error, safety refusal or tool calls cut off by the token limit:
 *  nothing to dispatch, this is the terminal turn for the round. Returns whether
 *  it emitted (and the caller should therefore stop). */
export async function emitProviderErrorOrRefusal(
  deps: AgentLoopDeps,
  response: ChatResponse,
): Promise<boolean> {
  // Some of the calls may be missing or incomplete, so running the rest would do half the job.
  // No text and no call is the same cut: a provider drops calls it could not finish.
  const cutOff =
    response.stopReason === "max_tokens" &&
    (response.toolCalls.length > 0 || response.text.trim() === "");
  if (!cutOff && response.stopReason !== "error" && response.stopReason !== "refusal") return false;
  const failureText = response.text.length > 0 ? response.text : response.stopReason;
  await deps.emit({
    role: "assistant",
    kind: "error",
    payload: {
      kind: "error",
      reason: AGENT_REASONS.providerError,
      message: cutOff
        ? "The answer was cut off at the token limit, so none of its actions ran."
        : failureText,
    },
  });
  return true;
}

const PROVIDER_FAILURE_TURNS = {
  rate_limited: {
    reason: AGENT_REASONS.providerRateLimited,
    message: "The AI provider is rate limiting requests.",
  },
  unavailable: {
    reason: AGENT_REASONS.providerUnavailable,
    message: "The AI provider is not available.",
  },
  timeout: {
    reason: AGENT_REASONS.providerTimeout,
    message: "The AI provider did not answer in time.",
  },
  failed: { reason: AGENT_REASONS.providerError, message: "The AI request failed." },
} as const satisfies Record<ProviderFailureClass, { reason: AgentReason; message: string }>;

type MissingModelCapability = { readonly reason: AgentReason; readonly message: string };

/** A model that lacks tool use or image input is a setup problem the user can act on, so it is named instead of reading "request failed". */
function missingModelCapabilityOf(error: unknown): MissingModelCapability | undefined {
  if (!(error instanceof UnprocessableError)) return undefined;
  const { details } = error;
  if (typeof details !== "object" || details === null || !("reason" in details)) return undefined;
  const model = "model" in details && typeof details.model === "string" ? details.model : undefined;
  const subject = model === undefined ? "The model" : `The model "${model}"`;
  if (details.reason === AiFoundationReasons.toolUseNotSupported) {
    return { reason: AGENT_REASONS.modelCannotUseTools, message: `${subject} cannot use tools.` };
  }
  if (details.reason === AiFoundationReasons.inputMimeTypeNotSupported) {
    const mimeType =
      "mimeType" in details && typeof details.mimeType === "string" ? details.mimeType : "images";
    if (mimeType !== "images" && !mimeType.startsWith("image/")) return undefined;
    return {
      reason: AGENT_REASONS.modelCannotReadImages,
      message: `${subject} cannot read ${mimeType}.`,
    };
  }
  return undefined;
}

/** The turn must not end on an unanswered prompt, and the client gets the class, never the provider's text. */
async function emitProviderFailureTurn(deps: AgentLoopDeps, error: unknown): Promise<unknown> {
  // skip: nobody is left to read it, and the abort is the consumer's own doing
  if (deps.signal?.aborted) return error;
  const capability = missingModelCapabilityOf(error);
  if (capability !== undefined) {
    const { reason, message } = capability;
    await deps.emit({
      role: "assistant",
      kind: "error",
      payload: { kind: "error", reason, message },
    });
    return new AgentProviderError("failed", { message, i18nKey: reason }, error);
  }
  const failure = classifyProviderFailure(error);
  const { reason, message } = PROVIDER_FAILURE_TURNS[failure.failureClass];
  await deps.emit({
    role: "assistant",
    kind: "error",
    payload: {
      kind: "error",
      reason,
      message,
      ...(failure.retryAfterSeconds !== undefined && {
        retryAfterSeconds: failure.retryAfterSeconds,
      }),
    },
  });
  return new AgentProviderError(
    failure.failureClass,
    {
      message,
      i18nKey: reason,
      ...(failure.retryAfterSeconds !== undefined && {
        retryAfterSeconds: failure.retryAfterSeconds,
      }),
    },
    error,
  );
}

async function emitCapExceededTurn(deps: AgentLoopDeps): Promise<void> {
  await deps.emit({
    role: "assistant",
    kind: "error",
    payload: {
      kind: "error",
      reason: AGENT_REASONS.capExceeded,
      message: "The monthly AI allowance is used up.",
    },
  });
}

/** A failure that carries usage, or a call cut after the request left (client gone, deadline), was
 *  spent: it is booked, so disconnecting is no way around the cap. Only a failure before anything was
 *  sent gives the reservation back. */
async function settleFailedRound(
  deps: AgentLoopDeps,
  request: ChatRequest,
  error: unknown,
  reservation: { readonly release: () => Promise<void> } | undefined,
): Promise<void> {
  const spent = createUsageTracker(request).settle({ kind: "error", error });
  if (spent) await deps.countTokens(spent.usage);
  else await reservation?.release();
}

function providerCallSignal(
  consumerGone: AbortSignal | undefined,
  turnBudget: AbortSignal,
  callTimeoutMs: number,
): AbortSignal {
  const signals = [AbortSignal.timeout(callTimeoutMs), turnBudget];
  return AbortSignal.any(consumerGone ? [consumerGone, ...signals] : signals);
}

/** The budget ran out while the consumer is still there; a gone consumer keeps its silent exit. */
function isTurnBudgetSpent(deps: AgentLoopDeps, turnBudget: AbortSignal): boolean {
  return turnBudget.aborted && deps.signal?.aborted !== true;
}

async function emitTurnBudgetTurn(deps: AgentLoopDeps): Promise<void> {
  await deps.emit({
    role: "assistant",
    kind: "error",
    payload: {
      kind: "error",
      reason: AGENT_REASONS.turnBudgetExceeded,
      message: "The answer took too long.",
    },
  });
}

async function chatRound(deps: AgentLoopDeps, request: ChatRequest): Promise<ChatResponse> {
  const { provider, onTextDelta } = deps;
  if (
    onTextDelta === undefined ||
    provider.chatStream === undefined ||
    !provider.capabilities.streaming
  ) {
    return provider.chat(request);
  }
  let final: ChatResponse | undefined;
  const tracker = createUsageTracker(request);
  try {
    for await (const delta of provider.chatStream(request)) {
      tracker.observe(delta);
      if (delta.kind === "text") onTextDelta(delta.text);
      else if (delta.kind === "done") final = delta.response;
    }
  } catch (error) {
    // The usage deltas die with the stream: hand them to settleFailedRound on the error.
    attachSettledUsage(error, tracker.settle({ kind: "error", error }));
    throw error;
  }
  if (final === undefined) {
    throw new Error(`${provider.id}: stream ended without a final response`);
  }
  return final;
}

type RoundReservation = Awaited<ReturnType<NonNullable<AgentLoopDeps["reserveRound"]>>>;

/** Reserves the round on the cap. `stop` ends the turn before any provider call: the hard stop
 *  was hit (error turn emitted) or the consumer left while reserving (reservation released). */
export async function reserveRoundOrStop(
  deps: AgentLoopDeps,
  request: ChatRequest,
  round: number,
): Promise<
  | { readonly stop: true }
  | { readonly stop: false; readonly reservation: RoundReservation | undefined }
> {
  let reservation: RoundReservation | undefined;
  try {
    reservation = await deps.reserveRound?.(request);
  } catch (error) {
    if (!(error instanceof CapExceededError)) throw error;
    await emitCapExceededTurn(deps);
    // The first round of a run has produced nothing yet: the caller gets the cap error itself.
    if (round === 1) throw error;
    return { stop: true };
  }
  if (deps.signal?.aborted) {
    // Nothing was sent, so nothing is owed.
    await reservation?.release();
    return { stop: true };
  }
  return { stop: false, reservation };
}

export async function endTurnIfBudgetSpent(
  deps: AgentLoopDeps,
  turnBudget: AbortSignal,
): Promise<boolean> {
  if (!isTurnBudgetSpent(deps, turnBudget)) return false;
  await emitTurnBudgetTurn(deps);
  return true;
}

/** Runs one provider round. Resolves to undefined when the turn budget ended the run (its turn is
 *  emitted); any other failure is settled, shown as a failure turn and rethrown. */
export async function callRound(
  deps: AgentLoopDeps,
  request: ChatRequest,
  reservation: RoundReservation | undefined,
  turnBudget: AbortSignal,
): Promise<ChatResponse | undefined> {
  try {
    return await chatRound(deps, {
      ...request,
      ...(reservation?.maxTokensCeiling !== undefined && {
        maxTokensCeiling: reservation.maxTokensCeiling,
      }),
      signal: providerCallSignal(
        deps.signal,
        turnBudget,
        deps.chatCallTimeoutMs ?? CHAT_CALL_TIMEOUT_MS,
      ),
    });
  } catch (error) {
    await settleFailedRound(deps, request, error, reservation);
    if (await endTurnIfBudgetSpent(deps, turnBudget)) return undefined;
    throw await emitProviderFailureTurn(deps, error);
  }
}

/** The provider sees fixed tools and the action directory, never the catalog tools themselves. */
export function providerRequestParts(deps: AgentLoopDeps): {
  readonly providerTools: ToolCatalog["tools"];
  readonly cacheable: readonly ChatMessage[];
  readonly providerMessages: (messages: readonly ChatMessage[]) => readonly ChatMessage[];
} {
  const providerTools = providerToolsFor(deps.catalog);
  const providerToolNames: ReadonlySet<string> = new Set(providerTools.map((tool) => tool.name));
  return {
    providerTools,
    cacheable: buildCacheablePrefix(
      deps.manifest,
      actionDirectoryBlock(deps.catalog),
      deps.systemPrompt,
      deps.reservedActions,
      deps.slashInstructions,
    ),
    providerMessages: (messages) => wrapActionToolUses(messages, providerToolNames),
  };
}

export type RealActionResponse = ChatResponse & {
  readonly stepConfidence?: ReadonlyMap<string, StepConfidenceMeta>;
};

export function withRealActionNames(
  deps: AgentLoopDeps,
  response: ChatResponse,
): RealActionResponse {
  const { calls, meta } = unwrapRunActionCalls(response.toolCalls, deps.catalog);
  return { ...response, toolCalls: calls, stepConfidence: meta };
}
