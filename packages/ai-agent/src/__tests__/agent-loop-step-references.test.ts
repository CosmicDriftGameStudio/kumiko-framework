import { describe, expect, it } from "bun:test";
import { AGENT_REASONS } from "../types.ts";
import { QUERY_TOOL, runPlan, WRITE_TOOL } from "./agent-loop-test-helpers.ts";

describe("driveAgentTurn plans with reference-like read input", () => {
  it("a read with reference-like search text runs unchanged next to a write and fails nothing", async () => {
    const { turns, proposal, queryInputs } = await runPlan([
      { id: "c1", name: QUERY_TOOL, input: { id: "$step1.id" } },
      { id: "c2", name: WRITE_TOOL, input: { id: "w1", name: "W2" } },
    ]);
    expect(queryInputs).toEqual([{ id: "$step1.id" }]);
    expect(proposal?.calls.map((call) => call.toolCallId)).toEqual(["c2"]);
    expect(turns.map((t) => t.payload)).not.toContainEqual(
      expect.objectContaining({ reason: AGENT_REASONS.stepReferenceInvalid }),
    );
  });

  it("an always rule still auto-runs a write when only a read holds reference-like text", async () => {
    const { proposal, writeCount, queryInputs } = await runPlan(
      [
        { id: "c1", name: QUERY_TOOL, input: { id: "$step1.id" } },
        { id: "c2", name: WRITE_TOOL, input: { id: "w1" } },
      ],
      { mode: "edit", decisionFor: () => "always" },
    );
    expect(proposal).toBeUndefined();
    expect(writeCount).toBe(1);
    expect(queryInputs).toEqual([{ id: "$step1.id" }]);
  });
});
