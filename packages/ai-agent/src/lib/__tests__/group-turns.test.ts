import { describe, expect, test } from "bun:test";
import type { AgentTurn } from "../../types.ts";
import { groupTurnsByRole } from "../group-turns.ts";

function textTurn(id: string, role: AgentTurn["role"]): AgentTurn {
  return {
    id,
    conversationId: "conv-1",
    seq: Number(id.slice(-1)),
    role,
    kind: "text",
    payload: { kind: "text", text: id },
  };
}

describe("groupTurnsByRole", () => {
  test("empty input produces no groups", () => {
    expect(groupTurnsByRole([])).toEqual([]);
  });

  test("consecutive same-role turns collapse into one group", () => {
    const turns = [textTurn("t1", "assistant"), textTurn("t2", "assistant")];
    const groups = groupTurnsByRole(turns);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.role).toBe("assistant");
    expect(groups[0]?.turns).toEqual(turns);
  });

  test("a role change starts a new group, preserving order", () => {
    const turns = [
      textTurn("t1", "user"),
      textTurn("t2", "assistant"),
      textTurn("t3", "assistant"),
      textTurn("t4", "user"),
    ];
    const groups = groupTurnsByRole(turns);
    expect(groups.map((g) => g.role)).toEqual(["user", "assistant", "user"]);
    expect(groups.map((g) => g.turns.map((turn) => turn.id))).toEqual([
      ["t1"],
      ["t2", "t3"],
      ["t4"],
    ]);
  });
});
