import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { resolveCallReferences } from "./call-references.ts";
import { stepSubject } from "./lib/plan-steps.ts";
import { isRecordWithId } from "./record.ts";
import {
  AGENT_REASONS,
  type AgentTurn,
  type FailedStep,
  type OpenStep,
  type ProposalTurnPayload,
  type ProposedToolCall,
  type ToolTurnPayload,
} from "./types.ts";

/** A call whose notes could not be read may hide a consequence, so it is held back and confirmed on
 *  its own like one, and looked up again once the steps it waits for ran. A call with an invalid
 *  preview is held back the same way, so it cannot block the approval of its neighbours. */
export function needsOwnCard(call: ProposedToolCall): boolean {
  return (
    call.consequence !== undefined || call.notesUnavailable === true || call.previewInvalid === true
  );
}

function turnsSinceLastUserMessage(history: readonly AgentTurn[]): readonly AgentTurn[] {
  const lastUserIndex = history.findLastIndex(
    (turn) => turn.role === "user" && turn.payload.kind === "text",
  );
  return history.slice(lastUserIndex + 1);
}

/** Steps with a consequence whose proposal the user turned down since their last message, unless
 *  the user already had it offered again. */
export function postponedStepsSinceLastUserMessage(
  history: readonly AgentTurn[],
): readonly OpenStep[] {
  const recent = turnsSinceLastUserMessage(history);
  const reopenedProposalIds = new Set(
    history.flatMap((turn) =>
      turn.payload.kind === "proposal" && turn.payload.reopens !== undefined
        ? [turn.payload.reopens]
        : [],
    ),
  );
  const rejectedProposalIds = new Set(
    recent.flatMap((turn) =>
      turn.payload.kind === "text" &&
      turn.payload.reason === AGENT_REASONS.proposalRejected &&
      turn.answersTurnId !== undefined &&
      !reopenedProposalIds.has(turn.answersTurnId)
        ? [turn.answersTurnId]
        : [],
    ),
  );
  return recent.flatMap((turn) => {
    if (turn.payload.kind !== "proposal" || !rejectedProposalIds.has(turn.id)) return [];
    const own = turn.payload.calls.flatMap((call) => {
      if (!needsOwnCard(call)) return [];
      const subject = stepSubject(call);
      return [
        {
          proposalTurnId: turn.id,
          toolCallId: call.toolCallId,
          handlerQn: call.handlerQn,
          ...(call.title !== undefined && { title: call.title }),
          ...(subject !== undefined && { label: subject }),
          ...(call.consequence?.confirmLabel !== undefined && {
            confirmLabel: call.consequence?.confirmLabel,
          }),
        },
      ];
    });
    // Reopening the postponed call offers these next, so they are listed without a button of their own.
    const held = (turn.payload.heldBack ?? []).map((call): OpenStep => {
      const subject = stepSubject(call);
      return {
        proposalTurnId: turn.id,
        toolCallId: call.toolCallId,
        handlerQn: call.handlerQn,
        ...(call.title !== undefined && { title: call.title }),
        ...(subject !== undefined && { label: subject }),
        heldBack: true,
      };
    });
    return [...own, ...held];
  });
}

export type DueHeldBackCalls = {
  readonly proposalTurnId: string;
  readonly proposal: ProposalTurnPayload;
  /** Held-back calls with each reference to a step of the proposal replaced by the record it wrote;
   *  a reference to another held-back call stays bound. */
  readonly calls: readonly ProposedToolCall[];
};

// Record id per call of a proposal whose every call ran without error; undefined otherwise.
function recordIdsOfCleanRun(
  history: readonly AgentTurn[],
  proposalTurnId: string,
  proposal: ProposalTurnPayload,
): ReadonlyMap<string, string> | undefined {
  const recordIdByCallId = new Map<string, string>();
  const ranCallIds = new Set<string>();
  for (const answer of history.filter((turn) => turn.answersTurnId === proposalTurnId)) {
    const payload = answer.payload;
    if (payload.kind === "error" || (payload.kind === "tool" && !payload.ok)) return undefined;
    if (payload.kind !== "tool") continue;
    ranCallIds.add(payload.toolCallId);
    if (isRecordWithId(payload.data)) recordIdByCallId.set(payload.toolCallId, payload.data.id);
  }
  return proposal.calls.every((call) => ranCallIds.has(call.toolCallId))
    ? recordIdByCallId
    : undefined;
}

/** The held-back calls of the proposal the last turn answered, once every one of its calls ran
 *  without error. Only that proposal's own results fill a reference, and a reference without a
 *  record makes the whole set undue. */
export function dueHeldBackCalls(history: readonly AgentTurn[]): DueHeldBackCalls | undefined {
  const last = history.at(-1);
  const proposalTurnId = last?.answersTurnId;
  if (last?.payload.kind !== "tool" || proposalTurnId === undefined) return undefined;
  const proposal = history.find((turn) => turn.id === proposalTurnId)?.payload;
  const heldBack = proposal?.kind === "proposal" ? (proposal.heldBack ?? []) : [];
  if (proposal?.kind !== "proposal" || heldBack.length === 0) return undefined;
  const recordIdByCallId = recordIdsOfCleanRun(history, proposalTurnId, proposal);
  if (recordIdByCallId === undefined) return undefined;

  const waiting = new Set(heldBack.map((call) => call.toolCallId));
  const calls: ProposedToolCall[] = [];
  for (const call of heldBack) {
    const resolved = resolveCallReferences(call.input, recordIdByCallId, waiting);
    if (!resolved.ok) return undefined;
    calls.push({ ...call, input: resolved.input });
  }
  return { proposalTurnId, proposal, calls };
}

/** The stored question a write step asked while an approved plan ran: a clarify turn answering a proposal
 *  of the same history. A prompt-less continuation only shows it again; the model has nothing to add. */
export function pausedWriteQuestion(history: readonly AgentTurn[]): AgentTurn | undefined {
  const last = history.at(-1);
  if (last?.payload.kind !== "clarify" || last.answersTurnId === undefined) return undefined;
  const answered = history.find((turn) => turn.id === last.answersTurnId);
  return answered?.payload.kind === "proposal" ? last : undefined;
}

/** Write tool turns of the exchange since the user's last message, oldest first; the next run's own calls follow them. */
export function writeToolPayloadsSinceLastUserMessage(
  history: readonly AgentTurn[],
  isWriteHandlerQn: (handlerQn: string) => boolean,
): readonly ToolTurnPayload[] {
  const payloads: ToolTurnPayload[] = [];
  for (const turn of turnsSinceLastUserMessage(history)) {
    const payload = turn.payload;
    if (payload.kind === "tool" && payload.handlerQn !== undefined) {
      if (isWriteHandlerQn(payload.handlerQn)) payloads.push(payload);
    }
  }
  return payloads;
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** A retry fixes the input, so a later success counts when it hits the same target: the same `id`
 *  for update and delete, and for an update every field the failed call set (a sibling update of
 *  other fields on the same record is no retry). A create has no `id` and no turn payload says which proposal it came from,
 *  so only a later success with the same input counts; a sibling create of the same plan does not. */
function isRetryOf(failed: ToolTurnPayload, later: ToolTurnPayload): boolean {
  if (!later.ok || later.handlerQn !== failed.handlerQn) return false;
  const failedId = failed.input["id"];
  if (failedId === undefined) return stableJson(later.input) === stableJson(failed.input);
  if (later.input["id"] !== failedId) return false;
  const laterKeys = new Set(setFieldKeys(later.input));
  return setFieldKeys(failed.input).every((key) => laterKeys.has(key));
}

/** Update inputs are `{ id, version, changes }`; the fields an update sets are the keys of `changes`. */
function setFieldKeys(input: Readonly<Record<string, unknown>>): string[] {
  const changes = input["changes"];
  const fields = isPlainObject(changes) ? changes : input;
  return Object.keys(fields).filter((key) => key !== "id" && key !== "version");
}

/** Failed writes with no later successful run of the same handler on the same target: a retry that worked clears the failure.
 *  A different `id` does not count, since one generic update handler serves many unrelated steps. */
export function failedStepsOf(payloads: readonly ToolTurnPayload[]): readonly FailedStep[] {
  const failed: FailedStep[] = [];
  for (const [index, payload] of payloads.entries()) {
    const { handlerQn } = payload;
    if (payload.ok || payload.declined === true || handlerQn === undefined) continue;
    if (payloads.slice(index + 1).some((later) => isRetryOf(payload, later))) continue;
    failed.push({
      handlerQn,
      ...(payload.title !== undefined && { title: payload.title }),
      toolCallId: payload.toolCallId,
      error: payload.error ?? "",
      ...(payload.errorI18nKey !== undefined && { errorI18nKey: payload.errorI18nKey }),
      ...(payload.errorParams !== undefined && { errorParams: payload.errorParams }),
    });
  }
  return failed;
}
