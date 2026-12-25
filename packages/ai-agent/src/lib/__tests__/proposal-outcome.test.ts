// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
import { describe, expect, test } from "bun:test";
import { AGENT_REASONS, type AgentTurn } from "../../types.ts";
import {
  decidedProposalFromHistory,
  decidedProposalFromResults,
  isApprovedOutcome,
  isReopened,
  openTargetsOf,
  outcomeForCall,
  rejectedProposal,
  visibleTranscriptTurns,
} from "../proposal-outcome.ts";

describe("outcomeForCall", () => {
  test("a call reported ok:true resolves to the given approved outcome", () => {
    const results = [{ toolCallId: "call-1", ok: true }];
    expect(outcomeForCall(results, "call-1", "approved")).toBe("approved");
    expect(outcomeForCall(results, "call-1", "always")).toBe("always");
  });

  test("a call reported ok:false resolves to failed, regardless of the approved outcome", () => {
    const results = [{ toolCallId: "call-1", ok: false }];
    expect(outcomeForCall(results, "call-1", "approved")).toBe("failed");
  });

  test("a call missing from results (batch stopped before it ran) resolves to skipped", () => {
    const results = [{ toolCallId: "call-1", ok: true }];
    expect(outcomeForCall(results, "call-2", "approved")).toBe("skipped");
  });

  test("picks the matching call out of several by toolCallId", () => {
    const results = [
      { toolCallId: "call-1", ok: true },
      { toolCallId: "call-2", ok: false },
    ];
    expect(outcomeForCall(results, "call-1", "approved")).toBe("approved");
    expect(outcomeForCall(results, "call-2", "approved")).toBe("failed");
  });
});

describe("isApprovedOutcome", () => {
  test("is true only for approved and always", () => {
    expect(isApprovedOutcome("approved")).toBe(true);
    expect(isApprovedOutcome("always")).toBe(true);
    expect(isApprovedOutcome("rejected")).toBe(false);
    expect(isApprovedOutcome("failed")).toBe(false);
    expect(isApprovedOutcome("skipped")).toBe(false);
  });
});

const PROPOSAL: AgentTurn = {
  id: "turn-p",
  conversationId: "conv",
  seq: 2,
  role: "assistant",
  kind: "proposal",
  payload: { kind: "proposal", calls: [] },
};

function answer(seq: number, payload: AgentTurn["payload"]): AgentTurn {
  return {
    id: `turn-${seq}`,
    conversationId: "conv",
    seq,
    role: "assistant",
    kind: payload.kind,
    payload,
    answersTurnId: PROPOSAL.id,
  };
}

const APPROVED_CLAIM = answer(3, {
  kind: "text",
  text: "The proposed changes were approved.",
  reason: AGENT_REASONS.proposalApproved,
});

function toolAnswer(
  seq: number,
  toolCallId: string,
  ok: boolean,
  data?: unknown,
  recordLabel?: string,
): AgentTurn {
  return answer(seq, {
    kind: "tool",
    toolCallId,
    toolName: "createContract",
    handlerQn: "app:write:contract:create",
    input: {},
    ok,
    ...(data !== undefined && { data }),
    ...(recordLabel !== undefined && { recordLabel }),
  });
}

describe("decidedProposalFromHistory", () => {
  test("an open proposal has no decision", () => {
    expect(decidedProposalFromHistory(PROPOSAL.id, ["call-1"], [PROPOSAL])).toBeUndefined();
  });

  test("an approved batch yields each call's outcome, the created record id and its label", () => {
    const turns = [
      PROPOSAL,
      APPROVED_CLAIM,
      toolAnswer(4, "call-1", true, { id: "rec-1", version: 1 }, "Škoda Karoq 2026"),
      toolAnswer(5, "call-2", false),
    ];
    expect(decidedProposalFromHistory(PROPOSAL.id, ["call-1", "call-2", "call-3"], turns)).toEqual({
      outcomes: { "call-1": "approved", "call-2": "failed", "call-3": "skipped" },
      recordIds: { "call-1": "rec-1" },
      recordLabels: { "call-1": "Škoda Karoq 2026" },
      records: {},
    });
  });

  test("a result with an empty id yields no record link", () => {
    const turns = [PROPOSAL, APPROVED_CLAIM, toolAnswer(4, "call-1", true, { id: "" })];
    expect(decidedProposalFromHistory(PROPOSAL.id, ["call-1"], turns)).toEqual({
      outcomes: { "call-1": "approved" },
      recordIds: {},
      recordLabels: {},
      records: {},
    });
  });

  test("a rejected proposal marks every call rejected", () => {
    const rejected = answer(3, {
      kind: "text",
      text: "The proposed changes were rejected.",
      reason: AGENT_REASONS.proposalRejected,
    });
    expect(decidedProposalFromHistory(PROPOSAL.id, ["call-1"], [PROPOSAL, rejected])).toEqual({
      outcomes: { "call-1": "rejected" },
      recordIds: {},
      recordLabels: {},
      records: {},
    });
  });
});

describe("visibleTranscriptTurns", () => {
  test("drops the decision text and tool turns answering a proposal, keeps the rest", () => {
    const failure = answer(5, { kind: "error", reason: AGENT_REASONS.toolFailed, message: "boom" });
    const clarifyAnswer: AgentTurn = {
      id: "turn-u",
      conversationId: "conv",
      seq: 6,
      role: "user",
      kind: "text",
      payload: { kind: "text", text: "the red one" },
      answersTurnId: "turn-clarify",
    };
    const closing: AgentTurn = { ...clarifyAnswer, id: "turn-7", seq: 7, role: "assistant" };
    const turns = [
      PROPOSAL,
      APPROVED_CLAIM,
      toolAnswer(4, "call-1", true),
      failure,
      clarifyAnswer,
      closing,
    ];
    expect(visibleTranscriptTurns(turns).map((turn) => turn.id)).toEqual([
      "turn-p",
      "turn-5",
      "turn-u",
      "turn-7",
    ]);
  });

  test("hides every lookup (even a failed one) and a successful client action, keeps a write result and a failed write", () => {
    const standalone = (seq: number, handlerQn: string | undefined, ok: boolean): AgentTurn => ({
      id: `turn-s${seq}`,
      conversationId: "conv",
      seq,
      role: "assistant",
      kind: "tool",
      payload: {
        kind: "tool",
        toolCallId: `call-s${seq}`,
        toolName: "tool",
        ...(handlerQn !== undefined && { handlerQn }),
        input: {},
        ok,
      },
    });
    const turns = [
      standalone(1, "app:query:contract:list", true),
      standalone(2, undefined, true),
      standalone(3, "app:query:contract:list", false),
      standalone(4, "app:write:contract:create", true),
      standalone(5, "app:write:contract:create", false),
    ];
    expect(visibleTranscriptTurns(turns).map((turn) => turn.id)).toEqual(["turn-s4", "turn-s5"]);
  });

  test("shows a navigate turn that opened a screen, hides one for the screen already open", () => {
    const navigateTurn = (seq: number, data: unknown): AgentTurn => ({
      id: `turn-n${seq}`,
      conversationId: "conv",
      seq,
      role: "assistant",
      kind: "tool",
      payload: {
        kind: "tool",
        toolCallId: `call-n${seq}`,
        toolName: "navigate",
        input: {},
        ok: true,
        data,
      },
    });
    const turns = [
      navigateTurn(1, { kind: "navigate", screenId: "tenant-list", params: {} }),
      navigateTurn(2, { kind: "navigate", screenId: "tenant-list", params: {}, alreadyOpen: true }),
      navigateTurn(3, { kind: "open_form", screenId: "tenant-edit", prefill: {} }),
    ];
    expect(visibleTranscriptTurns(turns).map((turn) => turn.id)).toEqual(["turn-n1"]);
  });

  test("hides describe_action turns, successful or not", () => {
    const describeTurn = (seq: number, ok: boolean): AgentTurn => ({
      id: `turn-d${seq}`,
      conversationId: "conv",
      seq,
      role: "assistant",
      kind: "tool",
      payload: {
        kind: "tool",
        toolCallId: `call-d${seq}`,
        toolName: "describe_action",
        input: { name: "x" },
        ok,
      },
    });
    expect(visibleTranscriptTurns([describeTurn(1, true), describeTurn(2, false)])).toEqual([]);
  });

  test("keeps a real write action whose handler derived the reserved name describe_action", () => {
    const realAction: AgentTurn = {
      id: "turn-real",
      conversationId: "conv",
      seq: 1,
      role: "assistant",
      kind: "tool",
      payload: {
        kind: "tool",
        toolCallId: "call-real",
        toolName: "describe_action",
        input: {},
        handlerQn: "describe:write:action",
        ok: false,
      },
    };
    expect(visibleTranscriptTurns([realAction]).map((turn) => turn.id)).toEqual(["turn-real"]);
  });

  test("hides a user text turn sent with hidePrompt but keeps a plain one and the reply", () => {
    const userText = (seq: number, hidden?: true): AgentTurn => ({
      id: `turn-t${seq}`,
      conversationId: "conv",
      seq,
      role: "user",
      kind: "text",
      payload: { kind: "text", text: "go", ...(hidden && { hidden }) },
    });
    const reply: AgentTurn = { ...userText(3), id: "turn-reply", role: "assistant" };
    expect(
      visibleTranscriptTurns([userText(1, true), userText(2), reply]).map((turn) => turn.id),
    ).toEqual(["turn-t2", "turn-reply"]);
  });
});

describe("decidedProposalFromResults", () => {
  test("maps each call to its outcome and keeps record ids and labels of the steps that wrote one", () => {
    const results = [
      { toolCallId: "call-1", ok: true, recordId: "REC-1", recordLabel: "Škoda Karoq" },
      { toolCallId: "call-2", ok: false },
    ];
    expect(decidedProposalFromResults(results, "always", ["call-1", "call-2", "call-3"])).toEqual({
      outcomes: { "call-1": "always", "call-2": "failed", "call-3": "skipped" },
      recordIds: { "call-1": "REC-1" },
      recordLabels: { "call-1": "Škoda Karoq" },
      records: {},
    });
  });
});

describe("rejectedProposal", () => {
  test("marks every call rejected and carries no records", () => {
    expect(rejectedProposal(["call-1", "call-2"])).toEqual({
      outcomes: { "call-1": "rejected", "call-2": "rejected" },
      recordIds: {},
      recordLabels: {},
      records: {},
    });
  });
});

describe("isReopened", () => {
  test("is true only once a later proposal offers that proposal again", () => {
    const reopening: AgentTurn = {
      ...PROPOSAL,
      id: "turn-r",
      seq: 9,
      payload: { kind: "proposal", calls: [], reopens: PROPOSAL.id },
    };
    expect(isReopened(PROPOSAL.id, [PROPOSAL])).toBe(false);
    expect(isReopened(PROPOSAL.id, [PROPOSAL, reopening])).toBe(true);
    expect(isReopened("turn-other", [PROPOSAL, reopening])).toBe(false);
  });
});

describe("openTargetsOf", () => {
  const records = [
    { entity: "vehicle", id: "v1" },
    { entity: "campaign", id: "c1" },
  ];

  test("a QN that names its entity links its own record first, or only the carried ones without an id", () => {
    expect(openTargetsOf("app:write:invoice:create", "i1", undefined)).toEqual([
      { entity: "invoice", id: "i1" },
    ]);
    expect(openTargetsOf("app:write:invoice:create", undefined, undefined)).toEqual([]);
    expect(openTargetsOf("app:write:invoice:create", undefined, records)).toEqual(records);
  });

  test("a QN with an entity still links the extra records its result carried, without duplicates", () => {
    expect(openTargetsOf("fleet:write:vehicle:create", "v1", records)).toEqual(records);
    expect(openTargetsOf("fleet:write:vehicle:create", "v2", records)).toEqual([
      { entity: "vehicle", id: "v2" },
      ...records,
    ]);
  });

  test("a composite QN links every record its result carried", () => {
    expect(openTargetsOf("app:write:onboard-with-campaign", undefined, records)).toEqual(records);
    expect(openTargetsOf("app:write:onboard-with-campaign", undefined, undefined)).toEqual([]);
  });
});
