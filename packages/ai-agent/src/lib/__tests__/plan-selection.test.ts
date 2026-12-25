import { describe, expect, test } from "bun:test";
import type { ProposedToolCall } from "../../types.ts";
import { blocksPlanSelection, isPlanSelectable } from "../plan-selection.ts";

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

const held: ProposedToolCall = {
  ...call("held", "mid"),
  consequence: { kinds: [], text: "Deletes the tenant" },
};

describe("blocksPlanSelection", () => {
  test("low and mid steps do not block", () => {
    expect(blocksPlanSelection(call("a", "low"))).toBe(false);
    expect(blocksPlanSelection(call("b", "mid"))).toBe(false);
  });

  test("a high-risk step blocks", () => {
    expect(blocksPlanSelection(call("a", "high"))).toBe(true);
  });

  test("a step with a consequence blocks", () => {
    expect(blocksPlanSelection(held)).toBe(true);
  });
});

describe("isPlanSelectable", () => {
  test("a single step is not selectable", () => {
    expect(isPlanSelectable([call("a", "low")])).toBe(false);
  });

  test("a plan with a high-risk step is not selectable", () => {
    expect(isPlanSelectable([call("a", "low"), call("b", "high")])).toBe(false);
  });

  test("a plan with a consequence step is not selectable", () => {
    expect(isPlanSelectable([call("a", "low"), held])).toBe(false);
  });

  test("several uncritical steps are selectable", () => {
    expect(isPlanSelectable([call("a", "low"), call("b", "mid")])).toBe(true);
  });
});
