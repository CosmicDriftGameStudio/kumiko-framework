import { describe, expect, test } from "bun:test";
import type { AgentTurn } from "../../types.ts";
import { latestAssistantPreview } from "../bubble-preview.ts";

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

describe("latestAssistantPreview", () => {
  test("null without an assistant text turn", () => {
    expect(latestAssistantPreview([])).toBeNull();
    expect(latestAssistantPreview([textTurn("t1", "user", "hi")])).toBeNull();
  });

  test("takes the newest assistant turn with whitespace collapsed", () => {
    const turns = [
      textTurn("t1", "assistant", "old"),
      textTurn("t2", "assistant", "  new\n\nanswer "),
    ];
    expect(latestAssistantPreview(turns)).toBe("new answer");
  });

  test("cuts long text to 80 chars with an ellipsis", () => {
    const preview = latestAssistantPreview([textTurn("t1", "assistant", "x".repeat(100))]);
    expect(preview).toBe(`${"x".repeat(80)}…`);
  });

  test("blank newest text yields null", () => {
    expect(latestAssistantPreview([textTurn("t1", "assistant", "   ")])).toBeNull();
  });
});
