// The tool-loop core: one call in, at most MAX_AGENT_ROUNDS provider round-
// trips, ends in exactly one of text/clarify/proposal/error — or, mid-round,
// a dispatched tool turn that feeds back into the next round. Framework-
// agnostic: persistence, streaming to the client and the ALS run-scope all
// live in feature.ts; this module only knows provider + catalog + dispatcher.

import type {
  ChatMessage,
  ChatRequest,
  ChatResponse,
  ContentBlock,
  LLMProvider,
  TokenUsage,
  ToolCall,
} from "@cosmicdrift/kumiko-ai-foundation";
import {
  type AgentManifest,
  dispatchToolCall,
  type ToolCallResult,
  type ToolCatalog,
  type ToolDispatchDescriptor,
  type ToolDispatcher,
} from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import type { AgentRisk, HandlerContext, SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { describeActionResult, type StepConfidenceMeta } from "./action-directory.ts";
import {
  callRound,
  emitProviderErrorOrRefusal,
  endTurnIfBudgetSpent,
  providerRequestParts,
  type RealActionResponse,
  reserveRoundOrStop,
  withRealActionNames,
} from "./agent-loop-round.ts";
import {
  bindImmediateStepReferences,
  emitStepReferenceInvalid,
  MISSING_RECORD_ID_MESSAGE,
  resolveRanStepReferences,
  withResolvedStepReferences,
} from "./agent-loop-step-references.ts";
import { isAlwaysApprovable, isProposalChange, requiresApproval } from "./approval-requirement.ts";
import { type ApprovedRecordLabeler, labeledToolPayload } from "./approved-record-labeler.ts";
import {
  bindStepReferences,
  hasCallReference,
  isCallResultReference,
  referencedCallIds,
} from "./call-references.ts";
import { parseClarifyOptions } from "./clarify-options.ts";
import { failedStepsOf, needsOwnCard } from "./failed-steps.ts";
import { sanitizeAgentLabel } from "./label.ts";
import { type AnswerLinkPolicy, restrictAnswerLinks } from "./lib/markdown.ts";
import {
  ALREADY_OPEN_NOTE,
  isAlreadyOpenResult,
  isCurrentPage,
  navigateTargetOf,
  withRecordIdParam,
} from "./lib/navigate-target.ts";
import { proposedFieldValues } from "./lib/turn-input-values.ts";
import { missingRequiredFields } from "./missing-required.ts";
import type { PermissionDecision, PermissionScope } from "./permissions.ts";
import { buildToolResultMessages, buildTurnRequest } from "./prompt.ts";
import { dataWithChangedRecord } from "./record.ts";
import {
  askUserOfCapturedWrite,
  clarifyPayloadOf,
  dataWithAskUser,
  latestToolResultAskUser,
  withToolTurnLog,
} from "./tool-ask-user.ts";
import { proposedCallNotes } from "./tool-call-notes.ts";
import { type CapturingToolDispatcher, createCapturingToolDispatcher } from "./tool-dispatcher.ts";
import {
  attachToolImages,
  createToolImageTracker,
  splitToolImages,
  type ToolImageTracker,
} from "./tool-images.ts";
import { toolFailureFacts, toolOutcomeExtras } from "./tool-outcome.ts";
import {
  AGENT_REASONS,
  AGENT_TOOL_APPROVALS,
  AGENT_TURN_BUDGET_MS,
  type AgentAppContext,
  type AgentContext,
  type AgentMode,
  type AgentToolApproval,
  type AgentToolCallNotes,
  type AgentTurn,
  type AgentTurnKind,
  type AgentTurnPayload,
  type AgentTurnRole,
  DESCRIBE_ACTION_TOOL_NAME,
  type FinishedToolCallOutcome,
  MAX_AGENT_ROUNDS,
  type OpenStep,
  type ProposedReferences,
  type ProposedToolCall,
  RUN_ACTION_TOOL_NAME,
  type ToolTurnPayload,
  type WrittenRecordKey,
} from "./types.ts";
import { touchCappedRecordKey } from "./written-records.ts";

export type EmittedTurn = {
  readonly role: AgentTurnRole;
  readonly kind: AgentTurnKind;
  readonly payload: AgentTurnPayload;
  readonly answersTurnId?: string;
};

export type AgentLoopDeps = {
  readonly provider: LLMProvider;
  readonly manifest: AgentManifest;
  /** Active system prompt from the prompt-store; absent = the shipped AI_AGENT_SYSTEM_PROMPT. */
  readonly systemPrompt?: string;
  /** Descriptions of denied actions the caller may run themselves; named to the model without QNs or tool names. */
  readonly reservedActions?: readonly string[];
  /** App instructions of the compose slash commands this caller has, see `slashCommandInstructions`. */
  readonly slashInstructions?: readonly string[];
  /** Links the final answer may keep; absent = no record or external links survive. */
  readonly answerLinks?: AnswerLinkPolicy;
  /** The full filtered catalog: the gate for every call; the provider only sees its directory. */
  readonly catalog: ToolCatalog;
  readonly dispatcher: ToolDispatcher;
  readonly user: SessionUser;
  readonly mode: AgentMode;
  readonly runId: string;
  readonly log?: HandlerContext["obs"]["log"];
  /** Per-handler permission decision (see permissions.ts). Absent = every
   *  write goes through the normal proposal/read-only gate below, same as
   *  before this existed. */
  readonly decisionFor?: (handlerQn: string) => PermissionDecision;
  /** Names the record a proposal-effect write changed (it has no approve step that would); absent = no label. */
  readonly labelProposalChange?: {
    readonly labelRecord: ApprovedRecordLabeler;
    readonly log: HandlerContext["obs"]["log"];
  };
  /** Scope of the rule that decided `decisionFor` (same rule set); recorded on always-rule audit rows. */
  readonly ruleScopeFor?: (handlerQn: string) => PermissionScope | undefined;
  /** App-declared consequence and cost for a proposed call; absent or undefined = no notes. */
  readonly notesFor?: (call: {
    readonly handlerQn: string;
    readonly input: unknown;
  }) => Promise<AgentToolCallNotes | undefined>;
  /** Display names for the record ids in a proposed call's input; absent or undefined = ids stay as they are. */
  readonly referenceLabelsFor?: (call: {
    readonly handlerQn: string;
    readonly input: unknown;
  }) => Promise<ProposedReferences | undefined>;
  /** True when a call hands an attachment label to a file field. Such a call only works through
   *  the approve path (which copies the file), so it is never auto-dispatched in the stream. */
  readonly carriesAttachmentLabel?: (call: ToolCall) => boolean;
  /** Persist + stream one turn. Resolves with the persisted turn's id. */
  readonly emit: (turn: EmittedTurn) => Promise<string>;
  /** Called once per tool call BEFORE it is dispatched; resolves with the callback that records the
   *  final outcome. A throw aborts the run before the call can write anything. */
  readonly startAudit: (row: {
    toolCallId: string;
    toolName: string;
    handlerQn: string;
    approval: AgentToolApproval;
    approvalRisk?: AgentRisk;
    approvalRuleScope?: PermissionScope;
    providerId?: string;
    model?: string;
  }) => Promise<(outcome: FinishedToolCallOutcome) => Promise<void>>;
  /** Before each provider round: holds the round's share of the monthly cap. Throws the cap error when
   *  nothing is left; `release` gives the hold back when the provider call fails. The round's usage is
   *  settled through `countTokens`. */
  readonly reserveRound?: (
    request: ChatRequest,
  ) => Promise<{ readonly release: () => Promise<void>; readonly maxTokensCeiling?: number }>;
  /** Called after each provider response with that call's token usage. */
  readonly countTokens: (usage: TokenUsage) => Promise<void>;
  /** Entity a write produced, from the handler's full result; absent = never recorded on the tool turn. */
  readonly writtenEntityOf?: (handlerQn: string, writeData: unknown) => string | undefined;
  readonly writtenRecordsOf?: (writeData: unknown) => readonly WrittenRecordKey[];
  /** Records a read tool turn returned; the final answer may link them. Absent = reads open no links. */
  readonly readRecordsOf?: (payload: ToolTurnPayload) => readonly WrittenRecordKey[];
  /** Write tool turns of the exchange before this run (none when the run starts with a user prompt). */
  readonly priorWritePayloads?: readonly ToolTurnPayload[];
  /** Steps the user postponed in this exchange; listed under the closing text. */
  readonly openSteps?: readonly OpenStep[];
  /** Aborted when the consumer is gone; checked before each provider round so
   *  a disconnected client does not keep paying for further rounds. */
  readonly signal?: AbortSignal;
  /** Receives the text the model writes in the running round, when the provider can stream; absent = the round runs as one chat call. */
  readonly onTextDelta?: (text: string) => void;
  /** Deadline for the whole turn across all rounds; default {@link AGENT_TURN_BUDGET_MS}. */
  readonly turnBudgetMs?: number;
  /** Deadline for one provider call; default ai-foundation's CHAT_CALL_TIMEOUT_MS. */
  readonly chatCallTimeoutMs?: number;
  /** The page the user is on; `driveAgentTurn` sets it from its context, so navigating there opens nothing. */
  readonly currentPage?: Pick<AgentContext, "screenId" | "recordId"> | undefined;
};

/** Handler-facing identifier for a dispatched call — the qn for anything
 *  that actually calls a query/write/search/findBy handler, the tool's own
 *  name for the client-only kinds (navigate/open_form/ask_user), which never
 *  reach a handler at all. Exported so feature.ts's approve handler derives
 *  the audit row's handlerQn from the same freshly-built dispatchTable it
 *  dispatches through, instead of trusting the persisted proposal payload. */
export function handlerQnFor(descriptor: ToolDispatchDescriptor, toolName: string): string {
  return "qn" in descriptor ? descriptor.qn : toolName;
}

function riskFor(descriptor: ToolDispatchDescriptor | undefined): AgentRisk {
  return descriptor?.kind === "server" ? descriptor.risk : "low";
}

/** Pulls candidate rows with an `id` out of a prior tool result, regardless
 *  of whether it was a raw array, an entityList `{ rows }` shape, or a
 *  single get_/detail record. */
function candidateRowsOf(data: unknown): readonly Record<string, unknown>[] {
  if (Array.isArray(data)) return data.filter(isPlainObject);
  if (isPlainObject(data)) {
    if (Array.isArray(data["rows"])) return data["rows"].filter(isPlainObject);
    return [data];
  }
  return [];
}

function findRowById(
  seenResults: readonly unknown[],
  id: string,
): Record<string, unknown> | undefined {
  for (const data of seenResults) {
    for (const row of candidateRowsOf(data)) {
      if (row["id"] === id) return row;
    }
  }
  return undefined;
}

/** Best-effort human label for the approve dialog. Looks up `input.id` in
 *  the run's own successful tool results so far (search hits carry rows with
 *  an `id` + a name-ish field); falls back to the entity or tool name. The
 *  fallback never carries the id: it is model text, and the label reaches the
 *  plan card and the model's system notes. */
function resolveLabel(
  input: Readonly<Record<string, unknown>>,
  descriptor: ToolDispatchDescriptor | undefined,
  toolName: string,
  seenResults: readonly unknown[],
): string {
  const id = typeof input["id"] === "string" ? input["id"] : undefined;
  if (id === undefined) return toolName;

  const entity = descriptor?.kind === "server" ? descriptor.entity : undefined;
  const fallback = entity ?? toolName;
  if (isCallResultReference(id)) return fallback;

  const match = findRowById(seenResults, id);
  if (!match) return fallback;
  const nameField = match["name"] ?? match["title"] ?? match["label"];
  if (typeof nameField !== "string" || nameField.length === 0) return fallback;
  const sanitized = sanitizeAgentLabel(nameField);
  return sanitized.length > 0 ? sanitized : fallback;
}

function findLatestRowById(
  seenResults: readonly unknown[],
  id: string,
): Record<string, unknown> | undefined {
  for (let index = seenResults.length - 1; index >= 0; index--) {
    const row = findRowById([seenResults[index]], id);
    if (row) return row;
  }
  return undefined;
}

const CURRENT_VALUE_EXCLUDED_KEYS = new Set(["id", "version"]);

function currentValuesOf(
  input: Readonly<Record<string, unknown>>,
  seenResults: readonly unknown[],
): Readonly<Record<string, string | number | boolean>> | undefined {
  const id = input["id"];
  if (typeof id !== "string") return undefined;
  const row = findLatestRowById(seenResults, id);
  if (!row) return undefined;
  const current: Record<string, string | number | boolean> = {};
  for (const key of Object.keys(proposedFieldValues(input))) {
    if (CURRENT_VALUE_EXCLUDED_KEYS.has(key)) continue;
    const value = row[key];
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      current[key] = value;
    }
  }
  return Object.keys(current).length > 0 ? current : undefined;
}

function buildProposedCall(
  call: ToolCall,
  dispatchTable: ReadonlyMap<string, ToolDispatchDescriptor>,
  seenResults: readonly unknown[],
  stepConfidence: StepConfidenceMeta | undefined,
  inputSchema: Readonly<Record<string, unknown>> | undefined,
): ProposedToolCall {
  const missingRequired = missingRequiredFields(inputSchema, call.input);
  const descriptor = dispatchTable.get(call.name);
  const toolCallId = call.id ?? generateId();
  const current = currentValuesOf(call.input, seenResults);
  const entity = descriptor?.kind === "server" ? descriptor.entity : undefined;
  return {
    toolCallId,
    toolName: call.name,
    handlerQn: descriptor ? handlerQnFor(descriptor, call.name) : call.name,
    ...(entity !== undefined && { entity }),
    risk: riskFor(descriptor),
    input: call.input,
    label: resolveLabel(call.input, descriptor, call.name, seenResults),
    ...(current !== undefined && { current }),
    ...(stepConfidence?.confidence !== undefined && { confidence: stepConfidence.confidence }),
    ...(stepConfidence?.unsure !== undefined && { unsure: stepConfidence.unsure }),
    ...(missingRequired.length > 0 && { missingRequired }),
  };
}

function isDescribeActionCall(call: ToolCall): boolean {
  return call.name === DESCRIBE_ACTION_TOOL_NAME;
}

function isAskUserCall(
  call: ToolCall,
  dispatchTable: ReadonlyMap<string, ToolDispatchDescriptor>,
): boolean {
  const descriptor = dispatchTable.get(call.name);
  return descriptor?.kind === "client" && descriptor.op === "ask_user";
}

function isServerWrite(descriptor: ToolDispatchDescriptor | undefined): boolean {
  return descriptor?.kind === "server" && descriptor.op === "write";
}

function isBlockedInReadOnly(descriptor: ToolDispatchDescriptor | undefined): boolean {
  return requiresApproval(descriptor) || isServerWrite(descriptor);
}

// buildToolCatalog drops writes in read-only mode but reads only `op`, never
// `risk`, so a risky query would stay in the catalog without this filter. The write drop here
// is a second guard: a proposal-effect write needs no approval, yet must not run read-only.
export function withoutApprovalRequiredToolsInReadOnly(
  catalog: ToolCatalog,
  mode: AgentMode,
): ToolCatalog {
  if (mode !== "read-only") return catalog;
  const dispatchTable = new Map<string, ToolDispatchDescriptor>();
  for (const [name, descriptor] of catalog.dispatchTable) {
    if (isBlockedInReadOnly(descriptor)) continue;
    dispatchTable.set(name, descriptor);
  }
  const tools = catalog.tools.filter((tool) => dispatchTable.has(tool.name));
  return { tools, dispatchTable };
}

function isApprovalRequiredCall(
  call: ToolCall,
  dispatchTable: ReadonlyMap<string, ToolDispatchDescriptor>,
): boolean {
  return requiresApproval(dispatchTable.get(call.name));
}

function isServerReadCall(
  call: ToolCall,
  dispatchTable: ReadonlyMap<string, ToolDispatchDescriptor>,
): boolean {
  return (
    dispatchTable.get(call.name)?.kind === "server" && !isApprovalRequiredCall(call, dispatchTable)
  );
}

/** True when an approval-required call's handler is pre-approved:
 *  `decisionFor` says "always" AND the FRESHLY-BUILT descriptor's risk isn't
 *  "high" — the risk check reads `riskFor(descriptor)`, never a value cached
 *  on the stored permission rule, because risk annotations can change on
 *  deploy. */
function isAutoApprovedCall(
  call: ToolCall,
  dispatchTable: ReadonlyMap<string, ToolDispatchDescriptor>,
  decisionFor: (handlerQn: string) => PermissionDecision,
  carriesAttachmentLabel: (call: ToolCall) => boolean = () => false,
): boolean {
  const descriptor = dispatchTable.get(call.name);
  if (!descriptor || carriesAttachmentLabel(call)) return false;
  if (
    descriptor.kind === "server" &&
    descriptor.op === "write" &&
    descriptor.effect === "outbound"
  ) {
    return false;
  }
  return (
    decisionFor(handlerQnFor(descriptor, call.name)) === "always" && riskFor(descriptor) !== "high"
  );
}

function isClientActionCall(
  call: ToolCall,
  dispatchTable: ReadonlyMap<string, ToolDispatchDescriptor>,
): boolean {
  const descriptor = dispatchTable.get(call.name);
  return (
    descriptor?.kind === "client" && (descriptor.op === "navigate" || descriptor.op === "open_form")
  );
}

/** A response with no tool calls is the model's final answer. */
const NO_ANSWER_LINKS: AnswerLinkPolicy = { recordKeys: new Set(), userUrls: new Set() };

async function emitFinalTextAnswer(
  deps: AgentLoopDeps,
  response: ChatResponse,
  runWrites: readonly ToolTurnPayload[],
): Promise<boolean> {
  if (response.toolCalls.length > 0) return false;
  // An empty answer ends the run without a turn: an empty bubble helps no one.
  if (response.text.trim().length === 0) return true;
  const text = restrictAnswerLinks(response.text, deps.answerLinks ?? NO_ANSWER_LINKS);
  const failedSteps = failedStepsOf([...(deps.priorWritePayloads ?? []), ...runWrites]);
  const openSteps = deps.openSteps ?? [];
  await deps.emit({
    role: "assistant",
    kind: "text",
    payload: {
      kind: "text",
      text,
      ...(failedSteps.length > 0 && { failedSteps }),
      ...(openSteps.length > 0 && { openSteps }),
    },
  });
  return true;
}

/** A hallucinated tool name must never reach dispatch. */
async function emitHallucinatedToolNameError(
  deps: AgentLoopDeps,
  response: ChatResponse,
  dispatchTable: ReadonlyMap<string, ToolDispatchDescriptor>,
): Promise<boolean> {
  const unknownCall = response.toolCalls.find((call) => {
    if (isDescribeActionCall(call)) return false;
    // Unwrapping already replaced every valid run_action; a leftover one is malformed.
    if (call.name === RUN_ACTION_TOOL_NAME) return true;
    return !dispatchTable.has(call.name);
  });
  if (!unknownCall) return false;
  await deps.emit({
    role: "assistant",
    kind: "error",
    payload: {
      kind: "error",
      reason: AGENT_REASONS.toolNotAllowed,
      message: "The requested action is not available.",
    },
  });
  return true;
}

/** ask_user pauses the loop until the human answers the clarifying question. */
async function emitAskUserClarify(
  deps: AgentLoopDeps,
  response: ChatResponse,
  dispatchTable: ReadonlyMap<string, ToolDispatchDescriptor>,
): Promise<boolean> {
  const askCall = response.toolCalls.find((call) => isAskUserCall(call, dispatchTable));
  if (!askCall) return false;
  const question = typeof askCall.input["question"] === "string" ? askCall.input["question"] : "";
  const options = parseClarifyOptions(askCall.input["options"]);
  const leadText = leadTextOf(deps, response);
  await deps.emit({
    role: "assistant",
    kind: "clarify",
    payload: {
      kind: "clarify",
      question,
      ...(options && { options }),
      ...(leadText !== undefined && { leadText }),
    },
  });
  return true;
}

/** Only an `askUser` from the last round with tool calls counts: later tool use means the model resolved it. */
async function emitToolResultAskUserClarify(
  deps: AgentLoopDeps,
  lastRoundTurns: readonly ToolTurnPayload[],
): Promise<void> {
  const latest = latestToolResultAskUser(lastRoundTurns, deps.log);
  if (latest === undefined) return;
  await deps.emit({
    role: "assistant",
    kind: "clarify",
    payload: clarifyPayloadOf(latest),
  });
}

function heldCallIds(
  calls: readonly ProposedToolCall[],
  keptConsequence: ProposedToolCall | undefined,
): ReadonlySet<string> {
  const held = new Set<string>();
  for (const call of calls) {
    const needsWaitingResult = [...referencedCallIds(call.input)].some(
      (id) => held.has(id) || id === keptConsequence?.toolCallId,
    );
    if (call !== keptConsequence && (needsOwnCard(call) || needsWaitingResult)) {
      held.add(call.toolCallId);
    }
  }
  return held;
}

/** A consequence call is confirmed on its own card: when calls come bundled with it, it is held back
 *  together with every call that needs its result. When nothing else is left, the first consequence
 *  call is proposed alone and the rest waits. */
export function splitHeldBackCalls(calls: readonly ProposedToolCall[]): {
  readonly kept: readonly ProposedToolCall[];
  readonly heldBack: readonly ProposedToolCall[];
} {
  if (calls.length < 2) return { kept: calls, heldBack: [] };
  let held = heldCallIds(calls, undefined);
  if (held.size === calls.length) {
    held = heldCallIds(calls, calls.find(needsOwnCard));
  }
  return {
    kept: calls.filter((call) => !held.has(call.toolCallId)),
    heldBack: calls.filter((call) => held.has(call.toolCallId)),
  };
}

/** True when a write since `writesBefore` asked the user: the clarify turn ends the run. */
async function emitClarifyOfNewWrites(
  deps: AgentLoopDeps,
  runWrites: readonly ToolTurnPayload[],
  writesBefore: number,
): Promise<boolean> {
  const askUser = latestToolResultAskUser(runWrites.slice(writesBefore), deps.log);
  if (askUser === undefined) return false;
  await deps.emit({ role: "assistant", kind: "clarify", payload: clarifyPayloadOf(askUser) });
  return true;
}

/** Runs the calls that need no approval in order; true when the turn ended (unresolved step reference or a question to the user). */
async function runCallsWithoutApproval(
  deps: AgentLoopDeps,
  response: ChatResponse,
  calls: readonly ToolCall[],
  boundInputs: ReadonlyMap<string, Readonly<Record<string, unknown>>>,
  seenResults: unknown[],
  messages: ChatMessage[],
  runWrites: ToolTurnPayload[],
  imageSets: ToolImageTracker,
): Promise<boolean> {
  for (const call of calls) {
    const runnable = withResolvedStepReferences(
      call,
      call.id === undefined ? undefined : boundInputs.get(call.id),
      runWrites,
    );
    if (runnable === undefined) {
      await emitStepReferenceInvalid(deps, MISSING_RECORD_ID_MESSAGE);
      return true;
    }
    const writesBefore = runWrites.length;
    await dispatchRoundCall(deps, response, runnable, seenResults, messages, runWrites, imageSets);
    if (await emitClarifyOfNewWrites(deps, runWrites, writesBefore)) return true;
  }
  return false;
}

/** Any approval-required tool (every write, plus a query whose risk is above
 *  "low" — see `requiresApproval`) turns the whole response into one
 *  proposal pending human approval — unless EVERY approval-required call in
 *  the batch is pre-approved (`isAutoApprovedCall`, requires
 *  `mode === "edit"`), declares no consequence and the response holds no step
 *  reference, in which case this returns false and lets
 *  `dispatchReadAndClientCalls` dispatch it directly. A single
 *  non-pre-approved or high-risk call in the batch still forces the
 *  proposal — fail-safe, human-in-the-loop stays the default. The read-only
 *  branch is defense-in-depth: in read-only mode the catalog carries no
 *  approval-required tools at all (`withoutApprovalRequiredToolsInReadOnly`
 *  in feature.ts), so an approval-required descriptor can only appear here
 *  via a hallucinated name — `emitHallucinatedToolNameError` already rejects
 *  those before this runs. Kept anyway so this invariant can't silently
 *  regress if the catalog's mode-filtering ever changes. */
async function emitWriteProposalOrReadOnlyError(
  deps: AgentLoopDeps,
  response: RealActionResponse,
  dispatchTable: ReadonlyMap<string, ToolDispatchDescriptor>,
  seenResults: unknown[],
  messages: ChatMessage[],
  runWrites: ToolTurnPayload[],
  imageSets: ToolImageTracker,
): Promise<boolean> {
  const readOnly = deps.mode === "read-only";
  // Only the approve path copies a labelled attachment, so such a call waits for approval too.
  const needsApproval = (call: ToolCall) =>
    isApprovalRequiredCall(call, dispatchTable) || deps.carriesAttachmentLabel?.(call) === true;
  const blocking = (call: ToolCall) =>
    readOnly ? isBlockedInReadOnly(dispatchTable.get(call.name)) : needsApproval(call);
  if (!response.toolCalls.some(blocking)) return false;

  if (readOnly) {
    await deps.emit({
      role: "assistant",
      kind: "error",
      payload: {
        kind: "error",
        reason: AGENT_REASONS.toolNotAllowed,
        message: "This tool is not available in read-only mode.",
      },
    });
    return true;
  }

  // Ids first: a step reference is bound to the toolCallId the approve resolves it by.
  const responseCalls = response.toolCalls.map((call) => ({
    ...call,
    id: call.id ?? generateId(),
  }));
  const approvalRequiredCalls = responseCalls.filter(needsApproval);
  const proposedIds = new Set(
    responseCalls
      .filter(
        (call) =>
          needsApproval(call) ||
          (!isServerReadCall(call, dispatchTable) && !isDescribeActionCall(call)),
      )
      .map((call) => call.id),
  );
  const ranFirstIds = new Set(
    responseCalls
      .filter((call) => isProposalChange(dispatchTable.get(call.name)) && !needsApproval(call))
      .map((call) => call.id),
  );
  const binding = bindStepReferences(
    responseCalls.map((call) => ({ toolCallId: call.id, input: call.input })),
    proposedIds,
    ranFirstIds,
  );
  if (!binding.ok) {
    await emitStepReferenceInvalid(
      deps,
      "A step referred to a step that is not an earlier write of the same plan.",
    );
    return true;
  }
  const boundCalls = responseCalls
    .filter((call) => proposedIds.has(call.id))
    .map((call) => ({ ...call, input: binding.inputs.get(call.id) ?? call.input }));

  // Notes before the auto-approve check: a declared consequence keeps a call out of it.
  const notesOf = (call: (typeof boundCalls)[number]) => {
    const descriptor = dispatchTable.get(call.name);
    const handlerQn = descriptor ? handlerQnFor(descriptor, call.name) : call.name;
    return deps.notesFor?.({ handlerQn, input: call.input });
  };
  const notesByCallId = new Map(
    await Promise.all(boundCalls.map(async (call) => [call.id, await notesOf(call)] as const)),
  );

  const decisionFor = deps.decisionFor;
  if (
    deps.mode === "edit" &&
    decisionFor &&
    !hasCallReference(
      responseCalls
        .filter((call) => proposedIds.has(call.id) || ranFirstIds.has(call.id))
        .map((call) => call.input),
    ) &&
    approvalRequiredCalls.every(
      (call) =>
        notesByCallId.get(call.id)?.consequence === undefined &&
        notesByCallId.get(call.id)?.previewInvalid !== true &&
        notesByCallId.get(call.id)?.notesUnavailable !== true &&
        isAutoApprovedCall(call, dispatchTable, decisionFor, deps.carriesAttachmentLabel),
    )
  ) {
    return false;
  }

  // Reads never wait for approval: run them now so the proposal holds only what needs a decision.
  const stopped = await runCallsWithoutApproval(
    deps,
    response,
    responseCalls.filter((call) => !proposedIds.has(call.id)),
    binding.inputs,
    seenResults,
    messages,
    runWrites,
    imageSets,
  );
  if (stopped) return true;
  const referencesRanStepIds = new Set(
    boundCalls
      .filter((call) => [...referencedCallIds(call.input)].some((id) => ranFirstIds.has(id)))
      .map((call) => call.id),
  );
  const proposedCalls = resolveRanStepReferences(boundCalls, runWrites, proposedIds);
  if (proposedCalls === undefined) {
    await emitStepReferenceInvalid(deps, MISSING_RECORD_ID_MESSAGE);
    return true;
  }
  // The referenced step has run, so the notes can now show what the call changes.
  await Promise.all(
    proposedCalls
      .filter((call) => referencesRanStepIds.has(call.id))
      .map(async (call) => notesByCallId.set(call.id, await notesOf(call))),
  );
  const calls = await Promise.all(
    proposedCalls.map(async (call): Promise<ProposedToolCall> => {
      const proposed = buildProposedCall(
        call,
        dispatchTable,
        seenResults,
        response.stepConfidence?.get(call.id),
        deps.catalog.tools.find((tool) => tool.name === call.name)?.inputSchema,
      );
      const references = await deps.referenceLabelsFor?.({
        handlerQn: proposed.handlerQn,
        input: proposed.input,
      });
      const notes = notesByCallId.get(call.id);
      return {
        ...proposed,
        ...(references !== undefined && Object.keys(references).length > 0 && { references }),
        ...(notes?.consequence !== undefined && { consequence: notes.consequence }),
        ...proposedCallNotes(notes),
      };
    }),
  );
  const { kept, heldBack } = splitHeldBackCalls(calls);
  const summary = response.text.trim();
  await deps.emit({
    role: "assistant",
    kind: "proposal",
    payload: {
      kind: "proposal",
      ...(summary.length > 0 && { summary }),
      calls: kept,
      ...(heldBack.length > 0 && { heldBack }),
      ...(isAlwaysApprovable(deps.mode, kept, dispatchTable, deps.carriesAttachmentLabel) && {
        alwaysApprovable: true,
      }),
      providerId: deps.provider.id,
      ...(response.respondedModel !== undefined && { model: response.respondedModel }),
    },
  });
  return true;
}

/** Answers describe_action from the catalog without a handler, so it has no audit entry. */
async function answerDescribeAction(
  deps: AgentLoopDeps,
  call: ToolCall,
  messages: ChatMessage[],
  leadText?: string,
): Promise<ToolTurnPayload> {
  const described = describeActionResult(deps.catalog, call.input);
  const describePayload: ToolTurnPayload = {
    kind: "tool",
    toolName: call.name,
    toolCallId: call.id ?? generateId(),
    input: call.input,
    ...(leadText !== undefined && { leadText }),
    ok: described.ok,
    ...(described.ok ? { data: described.data } : { error: described.error }),
  };
  await deps.emit({ role: "assistant", kind: "tool", payload: describePayload });
  messages.push(...buildToolResultMessages(describePayload));
  return describePayload;
}

/** Runs one call of the round: describe_action locally, everything else through dispatchOneCall. */
async function dispatchRoundCall(
  deps: AgentLoopDeps,
  response: ChatResponse,
  call: ToolCall,
  seenResults: unknown[],
  messages: ChatMessage[],
  runWrites: ToolTurnPayload[],
  imageSets: ToolImageTracker,
  leadText?: string,
): Promise<ToolTurnPayload | undefined> {
  if (!isDescribeActionCall(call)) {
    return dispatchOneCall(
      deps,
      response,
      call,
      seenResults,
      messages,
      runWrites,
      imageSets,
      leadText,
    );
  }
  return answerDescribeAction(deps, call, messages, leadText);
}

async function startCallAudit(
  deps: AgentLoopDeps,
  response: ChatResponse,
  call: ToolCall,
  descriptor: ToolDispatchDescriptor,
  toolCallId: string,
): Promise<(outcome: FinishedToolCallOutcome) => Promise<void>> {
  // An approval-required call only ever reaches this point pre-approved via
  // an `always` rule (emitWriteProposalOrReadOnlyError already turned every
  // other approval-required call into a proposal turn above) —
  // requiresApproval is therefore the single source for both the proposal
  // gate and this label.
  const approval: AgentToolApproval = requiresApproval(descriptor)
    ? AGENT_TOOL_APPROVALS.alwaysRule
    : AGENT_TOOL_APPROVALS.notRequired;
  const handlerQn = handlerQnFor(descriptor, call.name);
  const approvalRuleScope =
    approval === AGENT_TOOL_APPROVALS.alwaysRule ? deps.ruleScopeFor?.(handlerQn) : undefined;
  return deps.startAudit({
    toolCallId,
    toolName: call.name,
    handlerQn,
    approval,
    ...(descriptor.kind === "server" && { approvalRisk: descriptor.risk }),
    ...(approvalRuleScope !== undefined && { approvalRuleScope }),
    providerId: deps.provider.id,
    ...(response.respondedModel !== undefined && { model: response.respondedModel }),
  });
}

/** The call's tool turn; a successful proposal change also names the record it changed. */
async function toolPayloadOf(
  deps: AgentLoopDeps,
  call: ToolCall,
  descriptor: ToolDispatchDescriptor,
  toolCallId: string,
  result: ToolCallResult,
  capture: CapturingToolDispatcher,
  leadText: string | undefined,
): Promise<ToolTurnPayload> {
  const proposalChange = isProposalChange(descriptor);
  const writeAskUser =
    result.ok && descriptor.kind === "server" && descriptor.op === "write"
      ? askUserOfCapturedWrite(capture.capturedWrite(), call.name, deps.log)
      : undefined;
  const unlabeledPayload: ToolTurnPayload = {
    kind: "tool",
    toolName: call.name,
    toolCallId,
    input: call.input,
    ...(leadText !== undefined && { leadText }),
    ...("qn" in descriptor && { handlerQn: descriptor.qn }),
    ...(proposalChange && { effect: "proposal" as const }),
    ok: result.ok,
    ...(result.ok
      ? {
          data: dataWithAskUser(
            dataWithChangedRecord(result.data, capture.capturedWrite()),
            writeAskUser,
          ),
        }
      : { error: result.error }),
    ...toolFailureFacts(result),
    ...toolOutcomeExtras(
      capture.capturedWrite(),
      (writeData) =>
        "qn" in descriptor ? deps.writtenEntityOf?.(descriptor.qn, writeData) : undefined,
      deps.writtenRecordsOf,
    ),
  };
  if (!(proposalChange && result.ok && deps.labelProposalChange)) return unlabeledPayload;
  return labeledToolPayload(
    deps.labelProposalChange.log,
    deps.labelProposalChange.labelRecord,
    unlabeledPayload,
  );
}

/** Names the record as `id` for the browser. A navigate to the screen the user is on opens nothing; its result
 *  tells the model to answer in text instead. */
function resolvedNavigateResult(
  result: ToolCallResult,
  descriptor: ToolDispatchDescriptor,
  deps: Pick<AgentLoopDeps, "currentPage" | "manifest">,
  input: Readonly<Record<string, unknown>>,
): ToolCallResult {
  if (!result.ok || descriptor.kind !== "client" || descriptor.op !== "navigate") return result;
  const requested = navigateTargetOf(result.data);
  if (requested === undefined) return result;
  const target = withRecordIdParam(requested, deps.manifest.screens);
  return {
    ...result,
    data: {
      kind: "navigate",
      ...target,
      ...(isCurrentPage(target, deps.currentPage, input) && {
        alreadyOpen: true,
        note: ALREADY_OPEN_NOTE,
      }),
    },
  };
}

/** Dispatches one call, emits its tool turn, audits it and feeds the result back. Returns the
 *  emitted turn's payload, or undefined for an unknown descriptor. */
async function dispatchOneCall(
  deps: AgentLoopDeps,
  response: ChatResponse,
  call: ToolCall,
  seenResults: unknown[],
  messages: ChatMessage[],
  runWrites: ToolTurnPayload[],
  imageSets: ToolImageTracker,
  leadText?: string,
): Promise<ToolTurnPayload | undefined> {
  const toolCallId = call.id ?? generateId();
  const descriptor = deps.catalog.dispatchTable.get(call.name);
  if (!descriptor) return undefined; // unreachable — hallucinated names already excluded above

  const finishAudit = await startCallAudit(deps, response, call, descriptor, toolCallId);
  const capture = createCapturingToolDispatcher(deps.dispatcher);
  const dispatched = await dispatchToolCall({
    dispatcher: capture.dispatcher,
    user: deps.user,
    toolName: call.name,
    input: call.input,
    dispatchTable: deps.catalog.dispatchTable,
    runId: deps.runId,
    toolCallId,
  });
  const result = resolvedNavigateResult(dispatched, descriptor, deps, call.input);

  const split = result.ok ? splitToolImages(result.data) : undefined;
  const visibleResult: ToolCallResult =
    result.ok && split !== undefined ? { ...result, data: split.data } : result;
  const unnotedPayload = await toolPayloadOf(
    deps,
    call,
    descriptor,
    toolCallId,
    visibleResult,
    capture,
    leadText,
  );
  const toolPayload: ToolTurnPayload =
    split === undefined ? unnotedPayload : { ...unnotedPayload, toolImages: split.note };
  if (descriptor.kind === "server" && descriptor.op === "write") runWrites.push(toolPayload);
  await deps.emit({ role: "assistant", kind: "tool", payload: toolPayload });

  if (visibleResult.ok) seenResults.push(visibleResult.data);
  messages.push(...buildToolResultMessages(toolPayload));
  if (split !== undefined && split.images.length > 0)
    attachToolImages(messages, imageSets, call.name, split.images);
  // After the emit: a failing finish must not drop the turn of an already committed write.
  await finishAudit(result.ok ? "ok" : "error");
  return toolPayload;
}

/** What the model wrote next to its tool calls: shown before the first call's card, links restricted like a final answer. */
function leadTextOf(deps: AgentLoopDeps, response: ChatResponse): string | undefined {
  if (response.text.trim().length === 0) return undefined;
  return restrictAnswerLinks(response.text.trim(), deps.answerLinks ?? NO_ANSWER_LINKS);
}

/** Dispatches the round's remaining tool calls (read/client calls, plus any
 *  approval-required call `emitWriteProposalOrReadOnlyError` pre-approved
 *  via an `always` rule in edit mode — `dispatchToolCall` runs the full
 *  write/query pipeline for it same as a plain read), auditing each and
 *  feeding results back into `messages`. Returns true when the run ends here:
 *  a navigate/open_form call was dispatched (the client must act on it first;
 *  a navigate to the page the user is on opens nothing and does not end it),
 *  or a write asked the user (the clarify turn is emitted and the round's
 *  remaining calls do not run). */
async function dispatchReadAndClientCalls(
  deps: AgentLoopDeps,
  response: ChatResponse,
  seenResults: unknown[],
  messages: ChatMessage[],
  runWrites: ToolTurnPayload[],
  imageSets: ToolImageTracker,
): Promise<boolean> {
  let clientMustAct = false;
  // The text rides on the first call's turn only, so it is shown and replayed once.
  let leadText = leadTextOf(deps, response);
  const bindings = bindImmediateStepReferences(response, deps.catalog.dispatchTable);
  if (bindings === undefined) {
    await emitStepReferenceInvalid(
      deps,
      "A step referred to a step that is not an earlier write of the same plan.",
    );
    return true;
  }
  for (const originalCall of bindings.calls) {
    const call = withResolvedStepReferences(
      originalCall,
      bindings.inputs.get(originalCall.id),
      runWrites,
    );
    if (call === undefined) {
      await emitStepReferenceInvalid(deps, MISSING_RECORD_ID_MESSAGE);
      return true;
    }
    const writesBefore = runWrites.length;
    const emitted = await dispatchRoundCall(
      deps,
      response,
      call,
      seenResults,
      messages,
      runWrites,
      imageSets,
      leadText,
    );
    if (emitted === undefined) continue;
    leadText = undefined;
    if (await emitClarifyOfNewWrites(deps, runWrites, writesBefore)) return true;
    if (
      isClientActionCall(call, deps.catalog.dispatchTable) &&
      !isAlreadyOpenResult(emitted.data)
    ) {
      clientMustAct = true;
    }
  }
  return clientMustAct;
}

/** The text a prompt-less call sent after the history rides on the first turn it emits, so the next
 *  request rebuilds it from the stored turns instead of losing it. A run that emits no turn (empty
 *  final answer, client tool) stores nothing, so that next request misses the prompt cache. */
function withContinuationOnFirstTurn(
  deps: AgentLoopDeps,
  continuationText: string | undefined,
): AgentLoopDeps {
  if (continuationText === undefined) return deps;
  let pending: string | undefined = continuationText;
  return {
    ...deps,
    emit: async (turn) => {
      const text = pending;
      const emitted = await deps.emit(
        text === undefined
          ? turn
          : { ...turn, payload: { ...turn.payload, continuationText: text } },
      );
      pending = undefined;
      return emitted;
    },
  };
}

/** Records the run's own read tools returned may be linked in the answer: only ids that came back from
 *  tools as this caller, collected as each tool turn is emitted. */
function withReadRecordLinks(deps: AgentLoopDeps): AgentLoopDeps {
  const { readRecordsOf, answerLinks } = deps;
  if (readRecordsOf === undefined) return deps;
  const recordKeys = new Set(answerLinks?.recordKeys);
  return {
    ...deps,
    answerLinks: { userUrls: answerLinks?.userUrls ?? new Set(), recordKeys },
    emit: async (turn) => {
      if (turn.payload.kind === "tool") {
        for (const record of readRecordsOf(turn.payload)) {
          touchCappedRecordKey(recordKeys, `${record.entity}/${record.id}`);
        }
      }
      return deps.emit(turn);
    },
  };
}

/** Runs one turn of the tool loop: at most `MAX_AGENT_ROUNDS` provider
 *  round-trips, ending in one emitted terminal turn (text / clarify /
 *  proposal / error), or in none when the model's final answer is empty or a
 *  dispatched tool turn hands control to the client (navigate/open_form —
 *  nothing to feed back to the model). */
export async function driveAgentTurn(
  loopDeps: AgentLoopDeps,
  input: {
    readonly context?: AgentContext;
    readonly appContext?: AgentAppContext;
    readonly history: readonly AgentTurn[];
    readonly prompt?: string;
    /** Replaces the generic continuation message when resuming after an approved step. */
    readonly continuationNote?: string;
    /** The turn's locale; the assistant replies in it. */
    readonly replyLocale?: string;
    /** Resolved ContentBlocks for `prompt`'s attachments (the fresh send —
     *  its turn isn't persisted yet, see TurnMessagesOptions). */
    readonly promptAttachmentBlocks?: readonly ContentBlock[];
    /** Resolved ContentBlocks for already-persisted `history` turns, keyed
     *  by turn id. */
    readonly attachmentBlocksByTurnId?: ReadonlyMap<string, readonly ContentBlock[]>;
  },
): Promise<void> {
  const request = buildTurnRequest(input.history, input.context, {
    prompt: input.prompt,
    continuationNote: input.continuationNote,
    replyLocale: input.replyLocale,
    appContext: input.appContext,
    promptAttachmentBlocks: input.promptAttachmentBlocks,
    attachmentBlocksByTurnId: input.attachmentBlocksByTurnId,
  });
  const messages: ChatMessage[] = [...request.messages];
  const toolTurns: ToolTurnPayload[] = [];
  const deps: AgentLoopDeps = {
    ...withToolTurnLog(
      withReadRecordLinks(withContinuationOnFirstTurn(loopDeps, request.continuationText)),
      toolTurns,
    ),
    currentPage: input.context,
  };
  const { providerTools, cacheable, providerMessages } = providerRequestParts(deps);
  const seenResults: unknown[] = [];
  let lastToolRoundStart = 0;
  const runWrites: ToolTurnPayload[] = [];
  const imageSets = createToolImageTracker();
  const dispatchTable = deps.catalog.dispatchTable;

  const turnBudget = AbortSignal.timeout(deps.turnBudgetMs ?? AGENT_TURN_BUDGET_MS);
  let previousRequestEnd: number | undefined;
  for (let round = 1; round <= MAX_AGENT_ROUNDS; round++) {
    // skip: the client disconnected, or the budget turn already ended the run
    if (deps.signal?.aborted || (await endTurnIfBudgetSpent(deps, turnBudget))) return;
    // The whole history rides in `cacheable` so the breakpoint sits on the newest message: images and
    // earlier rounds are read from the prompt cache instead of being paid in full every round.
    const request: ChatRequest = {
      cacheable: [...cacheable, ...providerMessages(messages)],
      ...(previousRequestEnd !== undefined && { previousRequestEnd }),
      messages: [],
      tools: providerTools,
      toolChoice: { type: "auto" },
    };
    const reserved = await reserveRoundOrStop(deps, request, round);
    // skip: the helper already ended the turn (cap error turn emitted, or the consumer left and the reservation was released)
    if (reserved.stop) return;
    const reservation = reserved.reservation;
    const providerResponse = await callRound(deps, request, reservation, turnBudget);
    // skip: the budget turn is the terminal turn of this run
    if (providerResponse === undefined) return;
    // A round can append more content blocks than the provider looks back over from the newest breakpoint.
    previousRequestEnd = cacheable.length + messages.length - 1;
    await deps.countTokens(providerResponse.usage);

    // skip: the error turn already emitted is the terminal turn for a
    // provider error/refusal — no tool calls to dispatch, no next round to run.
    if (await emitProviderErrorOrRefusal(deps, providerResponse)) return;
    // From here on every call carries the real action name, so proposals, audit and step references
    // see the same calls as in catalog mode.
    const response = withRealActionNames(deps, providerResponse);
    // skip: a response with no tool calls is the model's final answer — the
    // text turn already emitted covers it, nothing left to dispatch.
    if (await emitFinalTextAnswer(deps, response, runWrites)) {
      await emitToolResultAskUserClarify(deps, toolTurns.slice(lastToolRoundStart));
      return;
    }
    // skip: (a) a hallucinated tool name must never reach dispatch — the
    // error turn already emitted ends the round instead of continuing with (b)-(e).
    if (await emitHallucinatedToolNameError(deps, response, dispatchTable)) return;
    // skip: (b) ask_user pauses the loop until the human answers — the
    // clarify turn already emitted is what the client renders while waiting.
    if (await emitAskUserClarify(deps, response, dispatchTable)) return;
    lastToolRoundStart = toolTurns.length;
    const proposalEmitted = await emitWriteProposalOrReadOnlyError(
      deps,
      response,
      dispatchTable,
      seenResults,
      messages,
      runWrites,
      imageSets,
    );
    // skip: (c) a write call always needs human approval before it can run —
    // the proposal (or read-only error) turn already emitted is terminal.
    if (proposalEmitted) return;

    // (d)/(e) Remaining calls are read (search/findBy/query) or client
    // navigate/open_form — a navigate/open_form call ends the loop: the
    // client must act on it, there's no server result to continue with.
    const clientMustAct = await dispatchReadAndClientCalls(
      deps,
      response,
      seenResults,
      messages,
      runWrites,
      imageSets,
    );
    // skip: a navigate/open_form call was dispatched this round — the client
    // must act on it before anything else can happen, and there's no server
    // tool result to feed back into the next round.
    if (clientMustAct) return;
    // else: fall through to the next round with the tool_result(s) appended.
  }

  await deps.emit({
    role: "assistant",
    kind: "clarify",
    payload: {
      kind: "clarify",
      question:
        "I've reached the maximum number of steps for this task without a clear answer. Could you clarify or narrow down what you'd like me to do?",
      reason: AGENT_REASONS.iterationLimit,
    },
  });
}
