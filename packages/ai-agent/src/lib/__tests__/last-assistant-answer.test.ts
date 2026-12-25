import { describe, expect, test } from "bun:test";
import type { AgentTurn } from "../../types.ts";
import { lastAssistantAnswer } from "../last-assistant-answer.ts";

function textTurn(id: string, role: AgentTurn["role"], text: string): AgentTurn {
  return {
    id,
    conversationId: "conv-1",
    seq: Number(id.slice(-1)),
    role,
    kind: "text",
    payload: { kind: "text", text },
  };
}

describe("lastAssistantAnswer", () => {
  test("null without an assistant text turn", () => {
    expect(lastAssistantAnswer([])).toBeNull();
    expect(lastAssistantAnswer([textTurn("t1", "user", "hi")])).toBeNull();
  });

  test("returns id and text of the newest assistant text turn", () => {
    const turns = [
      textTurn("t1", "assistant", "first"),
      textTurn("t2", "assistant", "second"),
      textTurn("t3", "user", "thanks"),
    ];
    expect(lastAssistantAnswer(turns)).toEqual({ turnId: "t2", text: "second" });
  });
});
