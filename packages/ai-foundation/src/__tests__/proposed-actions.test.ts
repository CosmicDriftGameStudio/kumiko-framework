import { describe, expect, test } from "bun:test";
import { parseProposedActions } from "../proposed-actions.ts";

const allowed = new Set(["create-ticket"]);

describe("parseProposedActions", () => {
  test("keeps valid entries and counts every dropped one", () => {
    const { actions, dropped } = parseProposedActions(
      [
        { actionType: "create-ticket", confidence: 0.8, rationale: "ok" },
        { actionType: "invented", confidence: 0.9, rationale: "x" },
        { actionType: "create-ticket", confidence: Number.NaN, rationale: "x" },
        { actionType: "create-ticket", confidence: 0.5 },
        "not-a-record",
        null,
      ],
      allowed,
    );
    expect(actions).toEqual([{ actionType: "create-ticket", confidence: 0.8, rationale: "ok" }]);
    expect(dropped).toBe(5);
  });

  test("a non-array input yields no actions and no drops", () => {
    expect(parseProposedActions(undefined, allowed)).toEqual({ actions: [], dropped: 0 });
  });
});
