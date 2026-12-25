// @runtime client
import type { DispatcherError } from "@cosmicdrift/kumiko-renderer/headless";
import type { ApproveResult } from "../feature.ts";
import { isRecordWithUsableId } from "../record.ts";
import { TemplateImportQueries } from "../template-import/constants.ts";
import {
  AGENT_REASONS,
  type AgentTurn,
  DESCRIBE_ACTION_TOOL_NAME,
  type WrittenRecordKey,
} from "../types.ts";
import { isAlreadyOpenResult, openedScreenOf } from "./navigate-target.ts";
import { entityFromHandlerQn } from "./screen-for-proposal.ts";

export type ProposalOutcome = "approved" | "always" | "rejected" | "failed" | "skipped";

export type ApprovedOutcome = Extract<ProposalOutcome, "approved" | "always">;

export function isApprovedOutcome(outcome: ProposalOutcome): outcome is ApprovedOutcome {
  return outcome === "approved" || outcome === "always";
}

// The `break` in dispatchApprovedProposalCalls (feature.ts) stops the batch
// at the first failing call, so a later call's toolCallId never lands in
// `results` at all — that's "skipped", not "failed".
export function outcomeForCall(
  results: ApproveResult["results"],
  toolCallId: string,
  approved: ApprovedOutcome,
): ProposalOutcome {
  const entry = results.find((candidate) => candidate.toolCallId === toolCallId);
  if (entry === undefined) {
    return "skipped";
  }
  return entry.ok ? approved : "failed";
}

function isProposalDecisionTurn(turn: AgentTurn): boolean {
  return (
    turn.payload.kind === "text" &&
    (turn.payload.reason === AGENT_REASONS.proposalApproved ||
      turn.payload.reason === AGENT_REASONS.proposalRejected)
  );
}

export type DecidedProposal = {
  readonly outcomes: Readonly<Record<string, ProposalOutcome>>;
  readonly recordIds: Readonly<Record<string, string>>;
  readonly recordLabels: Readonly<Record<string, string>>;
  readonly records: Readonly<Record<string, readonly WrittenRecordKey[]>>;
};

/** A proposal decision as this client tracks it, from the click until the server answered. */
export type ProposalDecision =
  | { readonly status: "approving" }
  | { readonly status: "rejecting" }
  | { readonly status: "failed"; readonly error: DispatcherError }
  | { readonly status: "decided"; readonly decided: DecidedProposal };

/** Records the checklist step links to: the one its QN names plus every other record its result carried. */
export function openTargetsOf(
  handlerQn: string,
  recordId: string | undefined,
  records: readonly WrittenRecordKey[] | undefined,
): readonly WrittenRecordKey[] {
  const entity = entityFromHandlerQn(handlerQn);
  const own: readonly WrittenRecordKey[] =
    entity === undefined || recordId === undefined ? [] : [{ entity, id: recordId }];
  const byKey = new Map<string, WrittenRecordKey>();
  for (const target of [...own, ...(records ?? [])]) {
    const key = `${target.entity}/${target.id}`;
    if (!byKey.has(key)) byKey.set(key, target);
  }
  return [...byKey.values()];
}

export function rejectedProposal(toolCallIds: readonly string[]): DecidedProposal {
  return {
    outcomes: Object.fromEntries(toolCallIds.map((id) => [id, "rejected"])),
    recordIds: {},
    recordLabels: {},
    records: {},
  };
}

export function decidedProposalFromResults(
  results: ApproveResult["results"],
  approved: ApprovedOutcome,
  toolCallIds: readonly string[],
  declinedIds: ReadonlySet<string> = new Set(),
): DecidedProposal {
  return {
    outcomes: Object.fromEntries(
      toolCallIds.map((id) => [
        id,
        declinedIds.has(id) ? "rejected" : outcomeForCall(results, id, approved),
      ]),
    ),
    recordIds: Object.fromEntries(
      results.flatMap((result) =>
        result.recordId === undefined ? [] : [[result.toolCallId, result.recordId]],
      ),
    ),
    recordLabels: Object.fromEntries(
      results.flatMap((result) =>
        result.recordLabel === undefined ? [] : [[result.toolCallId, result.recordLabel]],
      ),
    ),
    records: Object.fromEntries(
      results.flatMap((result) =>
        result.records === undefined ? [] : [[result.toolCallId, result.records]],
      ),
    ),
  };
}

// Live, the card keeps its decision in state; a reloaded transcript only has
// the turns approve/reject wrote. History cannot tell approve-always apart.
export function decidedProposalFromHistory(
  proposalTurnId: string,
  toolCallIds: readonly string[],
  turns: readonly AgentTurn[],
): DecidedProposal | undefined {
  const answers = turns.filter((turn) => turn.answersTurnId === proposalTurnId);
  const decision = answers.find(isProposalDecisionTurn);
  if (decision?.payload.kind !== "text") return undefined;
  if (decision.payload.reason === AGENT_REASONS.proposalRejected) {
    return rejectedProposal(toolCallIds);
  }
  const results = answers.flatMap((turn) =>
    turn.payload.kind === "tool"
      ? [
          {
            toolCallId: turn.payload.toolCallId,
            ok: turn.payload.ok,
            ...(turn.payload.ok &&
              isRecordWithUsableId(turn.payload.data) && { recordId: turn.payload.data.id }),
            ...(turn.payload.recordLabel !== undefined && {
              recordLabel: turn.payload.recordLabel,
            }),
            ...(turn.payload.writtenRecords !== undefined && {
              records: turn.payload.writtenRecords,
            }),
          },
        ]
      : [],
  );
  const declinedIds = new Set(
    answers.flatMap((turn) =>
      turn.payload.kind === "tool" && turn.payload.declined === true
        ? [turn.payload.toolCallId]
        : [],
    ),
  );
  return decidedProposalFromResults(
    results.filter((result) => !declinedIds.has(result.toolCallId)),
    "approved",
    toolCallIds,
    declinedIds,
  );
}

// QNs read <feature>:<verb>:...; a client tool has no QN at all.
function isWriteHandlerQn(handlerQn: string | undefined): boolean {
  return handlerQn?.split(":")[1] === "write";
}

function isQueryHandlerQn(handlerQn: string | undefined): boolean {
  return handlerQn?.split(":")[1] === "query";
}

// Reads are invisible to the user, even a failed one (the model handles that error itself);
// a successful client action is the assistant's own legwork, not something the user decided.
function isQuietToolTurn(turn: AgentTurn): boolean {
  if (turn.payload.kind !== "tool") return false;
  // A catalog action may derive the reserved name; only the locally answered turn has no handlerQn.
  if (turn.payload.toolName === DESCRIBE_ACTION_TOOL_NAME && turn.payload.handlerQn === undefined) {
    return true;
  }
  // The row tells the user the assistant opened a page for them; the page change alone would leave them guessing.
  if (openedScreenOf(turn.payload) !== undefined) return false;
  // Text next to a navigate that opened nothing can be the whole answer.
  if (turn.payload.handlerQn === undefined && isAlreadyOpenResult(turn.payload.data))
    return turn.payload.leadText === undefined;
  // The import result is a read too, but its turn is the result card the user is meant to see.
  if (turn.payload.ok && turn.payload.handlerQn === TemplateImportQueries.importResult)
    return false;
  if (isQueryHandlerQn(turn.payload.handlerQn)) return true;
  return turn.payload.ok && !isWriteHandlerQn(turn.payload.handlerQn);
}

// The decided card's checklist already carries these turns, and the live
// approve/reject never streams them, so showing them would duplicate it.
export function visibleTranscriptTurns(turns: readonly AgentTurn[]): readonly AgentTurn[] {
  const proposalTurnIds = new Set(
    turns.filter((turn) => turn.payload.kind === "proposal").map((turn) => turn.id),
  );
  return turns.filter(
    (turn) =>
      !isQuietToolTurn(turn) &&
      !(turn.role === "user" && turn.payload.kind === "text" && turn.payload.hidden === true) &&
      (turn.answersTurnId === undefined ||
        !proposalTurnIds.has(turn.answersTurnId) ||
        !(isProposalDecisionTurn(turn) || turn.payload.kind === "tool")),
  );
}

/** True once a postponed proposal was offered again; its "still to do" entry then has nothing left to start. */
export function isReopened(proposalTurnId: string, turns: readonly AgentTurn[]): boolean {
  return turns.some(
    (turn) => turn.payload.kind === "proposal" && turn.payload.reopens === proposalTurnId,
  );
}
