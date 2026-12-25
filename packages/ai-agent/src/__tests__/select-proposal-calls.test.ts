import { describe, expect, test } from "bun:test";
import { selectProposalCalls } from "../approve-pipeline.ts";
import { AGENT_REASONS, type ProposedToolCall } from "../types.ts";

function call(toolCallId: string, risk: ProposedToolCall["risk"]): ProposedToolCall {
  return {
    toolCallId,
    toolName: "note",
    handlerQn: "notes:write:note",
    risk,
    input: {},
    label: toolCallId,
  };
}

describe("selectProposalCalls", () => {
  test("a plan with a high-risk step refuses a selection, whichever step is left out", () => {
    const plan = [call("safe", "low"), call("risky", "high")];

    for (const ticked of [["safe"], ["risky"], ["safe", "risky"]]) {
      expect(selectProposalCalls(plan, ticked)).toMatchObject({
        isSuccess: false,
        error: { details: { reason: AGENT_REASONS.selectionHighRisk } },
      });
    }
  });

  test("a plan with a consequence step refuses a selection like a high-risk one", () => {
    const plan = [
      call("safe", "low"),
      { ...call("held", "mid"), consequence: { kinds: [], text: "Deletes the tenant" } },
    ];

    expect(selectProposalCalls(plan, ["safe"])).toMatchObject({
      isSuccess: false,
      error: { details: { reason: AGENT_REASONS.selectionHighRisk } },
    });
  });

  test("the plain approve of such a plan still runs every step", () => {
    const plan = [call("safe", "low"), call("risky", "high")];

    expect(selectProposalCalls(plan, undefined)).toEqual({
      isSuccess: true,
      data: { selected: plan, declined: [] },
    });
  });

  test("a single high-risk step stays approvable by its id", () => {
    const plan = [call("risky", "high")];

    expect(selectProposalCalls(plan, ["risky"])).toEqual({
      isSuccess: true,
      data: { selected: plan, declined: [] },
    });
  });
});
