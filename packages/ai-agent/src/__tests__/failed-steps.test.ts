// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
import { describe, expect, test } from "bun:test";
import {
  dueHeldBackCalls,
  failedStepsOf,
  needsOwnCard,
  postponedStepsSinceLastUserMessage,
} from "../failed-steps.ts";
import {
  AGENT_REASONS,
  type AgentTurn,
  type ProposedToolCall,
  type ToolTurnPayload,
} from "../types.ts";

function write(
  toolCallId: string,
  ok: boolean,
  input: Record<string, unknown>,
  handlerQn = "campaign:write:campaign:update",
): ToolTurnPayload {
  return {
    kind: "tool",
    toolCallId,
    toolName: "update_campaign",
    handlerQn,
    input,
    ok,
    ...(ok ? { data: { id: "c1" } } : { error: "boom" }),
  };
}

describe("failedStepsOf", () => {
  test("a failed step keeps the app's title of its call", () => {
    const failed = { ...write("a", false, { id: "c1" }), title: "Create the vehicle only" };
    expect(failedStepsOf([failed])[0]?.title).toBe("Create the vehicle only");
  });

  test("a step the user left out of the approval is not a failed step", () => {
    const declined: ToolTurnPayload = { ...write("a", false, { id: "c1" }), declined: true };
    expect(failedStepsOf([declined])).toEqual([]);
  });

  test("a later success with the same handler and the same input clears the failure, key order aside", () => {
    expect(
      failedStepsOf([
        write("a", false, { id: "c1", status: "active" }),
        write("b", true, { status: "active", id: "c1" }),
      ]),
    ).toEqual([]);
  });

  test("a corrected update of the same id clears the failure", () => {
    expect(
      failedStepsOf([
        write("a", false, { id: "c1", status: "bogus" }),
        write("b", true, { id: "c1", status: "active" }),
      ]),
    ).toEqual([]);
  });

  test("an update of other fields on the same id does not clear a failed update", () => {
    const failed = failedStepsOf([
      write("a", false, { id: "c1", version: 1, changes: { status: "bogus" } }),
      write("b", true, { id: "c1", version: 1, changes: { dueDate: "2026-11-01" } }),
    ]);
    expect(failed.map((step) => step.toolCallId)).toEqual(["a"]);
  });

  test("an update that sets the failed fields again clears the failure", () => {
    expect(
      failedStepsOf([
        write("a", false, { id: "c1", version: 1, changes: { status: "bogus" } }),
        write("b", true, { id: "c1", version: 2, changes: { status: "active", dueDate: "x" } }),
      ]),
    ).toEqual([]);
  });

  test("a success of the same handler on another id does not clear it", () => {
    const failed = failedStepsOf([
      write("a", false, { id: "c1", status: "active" }),
      write("b", true, { id: "c2", status: "active" }),
    ]);
    expect(failed.map((step) => step.toolCallId)).toEqual(["a"]);
  });

  test("a sibling create of the same plan does not hide an earlier failed create", () => {
    const create = "campaign:write:campaign:create";
    const failed = failedStepsOf([
      write("a", false, { name: "" }, create),
      write("b", true, { name: "Spring" }, create),
    ]);
    expect(failed.map((step) => step.toolCallId)).toEqual(["a"]);
  });

  test("a create retried with the same input clears the failure", () => {
    const create = "campaign:write:campaign:create";
    expect(
      failedStepsOf([
        write("a", false, { name: "Spring" }, create),
        write("b", true, { name: "Spring" }, create),
      ]),
    ).toEqual([]);
  });

  test("a failure after the success stays", () => {
    const failed = failedStepsOf([write("a", true, { id: "c1" }), write("b", false, { id: "c1" })]);
    expect(failed.map((step) => step.toolCallId)).toEqual(["b"]);
  });

  test("a success of another handler does not clear it", () => {
    expect(
      failedStepsOf([
        write("a", false, { id: "c1" }),
        write("b", true, { id: "c1" }, "campaign:write:campaign:delete"),
      ]),
    ).toHaveLength(1);
  });
});

describe("postponedStepsSinceLastUserMessage", () => {
  const START: ProposedToolCall = {
    toolCallId: "call-start",
    toolName: "update_campaign",
    handlerQn: "campaign:write:campaign:update",
    risk: "mid",
    input: { id: "c1", changes: { status: "active" } },
    label: "Spring sale",
    consequence: { kinds: ["public"], text: "Goes live.", confirmLabel: "Start campaign" },
  };
  const { consequence: _startConsequence, ...startWithoutConsequence } = START;
  const RENAME: ProposedToolCall = {
    ...startWithoutConsequence,
    toolCallId: "call-rename",
    input: { id: "c1", changes: { name: "Spring" } },
  };
  let seq = 0;
  function turn(role: AgentTurn["role"], payload: AgentTurn["payload"], answersTurnId?: string) {
    seq += 1;
    return {
      id: `turn-${seq}`,
      conversationId: "conv",
      seq,
      role,
      kind: payload.kind,
      payload,
      ...(answersTurnId !== undefined && { answersTurnId }),
    } satisfies AgentTurn;
  }
  const rejection = (proposalId: string) =>
    turn(
      "assistant",
      { kind: "text", text: "rejected", reason: AGENT_REASONS.proposalRejected },
      proposalId,
    );

  test("lists the consequence steps of a proposal the user turned down since their last message", () => {
    const proposal = turn("assistant", { kind: "proposal", calls: [START] });
    const plain = turn("assistant", { kind: "proposal", calls: [RENAME] });
    const history = [
      turn("user", { kind: "text", text: "set it up" }),
      proposal,
      rejection(proposal.id),
      plain,
      rejection(plain.id),
    ];
    expect(postponedStepsSinceLastUserMessage(history)).toEqual([
      {
        proposalTurnId: proposal.id,
        toolCallId: "call-start",
        handlerQn: START.handlerQn,
        label: "Spring sale",
        confirmLabel: "Start campaign",
      },
    ]);
  });

  test("the call's title is carried to its open step, own and held back", () => {
    const titled = { ...START, title: "Start the spring campaign" };
    const held = { ...RENAME, title: "Rename it" };
    const proposal = turn("assistant", { kind: "proposal", calls: [titled], heldBack: [held] });
    const steps = postponedStepsSinceLastUserMessage([proposal, rejection(proposal.id)]);
    expect(steps.map((step) => step.title)).toEqual(["Start the spring campaign", "Rename it"]);
  });

  test("a postponed step without a record label or reference carries no label, never the tool name", () => {
    const nameless: ProposedToolCall = {
      ...START,
      toolName: "channel_texts_start_campaign",
      label: "channel_texts_start_campaign",
    };
    const proposal = turn("assistant", { kind: "proposal", calls: [nameless] });
    const [step] = postponedStepsSinceLastUserMessage([proposal, rejection(proposal.id)]);
    expect(step).toMatchObject({ toolCallId: START.toolCallId, handlerQn: START.handlerQn });
    expect(step?.label).toBeUndefined();
  });

  test("a postponed step takes its label from the referenced records when it has no record of its own", () => {
    const referencing: ProposedToolCall = {
      ...START,
      toolName: "channel_texts_start_campaign",
      label: "channel_texts_start_campaign",
      references: { campaignId: "Spring sale" },
    };
    const proposal = turn("assistant", { kind: "proposal", calls: [referencing] });
    const [step] = postponedStepsSinceLastUserMessage([proposal, rejection(proposal.id)]);
    expect(step?.label).toBe("Spring sale");
  });

  test("held-back calls of a postponed proposal are listed without a button of their own", () => {
    const proposal = turn("assistant", {
      kind: "proposal",
      calls: [START],
      heldBack: [{ ...RENAME, toolCallId: "call-held" }],
    });
    const steps = postponedStepsSinceLastUserMessage([proposal, rejection(proposal.id)]);
    expect(steps.map((step) => [step.toolCallId, step.heldBack])).toEqual([
      ["call-start", undefined],
      ["call-held", true],
    ]);
  });

  test("a call with an invalid preview needs its own card", () => {
    expect(needsOwnCard({ ...RENAME, previewInvalid: true })).toBe(true);
    expect(needsOwnCard(RENAME)).toBe(false);
  });

  test("a postponement before the user's last message and an open proposal are not listed", () => {
    const earlier = turn("assistant", { kind: "proposal", calls: [START] });
    const open = turn("assistant", { kind: "proposal", calls: [START] });
    const history = [
      earlier,
      rejection(earlier.id),
      turn("user", { kind: "text", text: "something else" }),
      open,
    ];
    expect(postponedStepsSinceLastUserMessage(history)).toEqual([]);
  });

  test("a postponed step offered again is no longer open; the offer postponed again is", () => {
    const proposal = turn("assistant", { kind: "proposal", calls: [START] });
    const offer = turn("assistant", { kind: "proposal", calls: [START], reopens: proposal.id });
    const history = [
      turn("user", { kind: "text", text: "set it up" }),
      proposal,
      rejection(proposal.id),
      offer,
    ];
    expect(postponedStepsSinceLastUserMessage(history)).toEqual([]);
    expect(
      postponedStepsSinceLastUserMessage([...history, rejection(offer.id)]).map(
        (step) => step.proposalTurnId,
      ),
    ).toEqual([offer.id]);
  });

  describe("dueHeldBackCalls", () => {
    const CREATE: ProposedToolCall = {
      ...startWithoutConsequence,
      toolCallId: "call-create",
      toolName: "create_campaign",
      handlerQn: "campaign:write:campaign:create",
      input: { name: "Spring" },
    };
    const HELD_START: ProposedToolCall = { ...START, input: { id: "$result:call-create" } };
    const HELD_FOLLOW: ProposedToolCall = {
      ...RENAME,
      input: { id: "$result:call-create", after: "$result:call-start" },
    };
    const ran = (proposalId: string, ok: boolean, data?: unknown) =>
      turn(
        "assistant",
        {
          kind: "tool",
          toolCallId: CREATE.toolCallId,
          toolName: CREATE.toolName,
          handlerQn: CREATE.handlerQn,
          input: CREATE.input,
          ok,
          ...(data !== undefined && { data }),
        },
        proposalId,
      );
    const plan = () =>
      turn("assistant", {
        kind: "proposal",
        calls: [CREATE],
        heldBack: [HELD_START, HELD_FOLLOW],
      });

    test("once the plan ran, its held calls come with the written record id; references between held calls stay", () => {
      const proposal = plan();
      const due = dueHeldBackCalls([proposal, ran(proposal.id, true, { id: "camp-1" })]);
      expect(due?.proposalTurnId).toBe(proposal.id);
      expect(due?.calls.map((call) => [call.toolCallId, call.input])).toEqual([
        ["call-start", { id: "camp-1" }],
        ["call-rename", { id: "camp-1", after: "$result:call-start" }],
      ]);
    });

    test("nothing is due after a failed step, without a record id, or while the last turn is no result", () => {
      const failed = plan();
      expect(dueHeldBackCalls([failed, ran(failed.id, false)])).toBeUndefined();
      const noRecord = plan();
      expect(dueHeldBackCalls([noRecord, ran(noRecord.id, true, { ok: true })])).toBeUndefined();
      const answered = plan();
      expect(
        dueHeldBackCalls([
          answered,
          ran(answered.id, true, { id: "camp-1" }),
          turn("assistant", { kind: "text", text: "Done." }),
        ]),
      ).toBeUndefined();
    });

    test("a plan without held calls has nothing due", () => {
      const proposal = turn("assistant", { kind: "proposal", calls: [CREATE] });
      expect(
        dueHeldBackCalls([proposal, ran(proposal.id, true, { id: "camp-1" })]),
      ).toBeUndefined();
    });
  });
});
