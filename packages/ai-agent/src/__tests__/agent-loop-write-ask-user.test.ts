// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
import { describe, expect, it } from "bun:test";
import { createMockProvider } from "@cosmicdrift/kumiko-ai-foundation";
import type { WriteResult } from "@cosmicdrift/kumiko-framework/engine";
import { type AgentLoopDeps, driveAgentTurn, type EmittedTurn } from "../agent-loop.ts";
import type { AgentTurn } from "../types.ts";
import {
  CONTEXT,
  CREATE_TOOL,
  MANIFEST,
  planDispatchTable,
  USER,
  WRITE_TOOL,
} from "./agent-loop-test-helpers.ts";

const USAGE = { inputTokens: 1, outputTokens: 1 } as const;
const ASK_USER = { question: "Which widget?", options: ["Blue", "Red"] };

async function runTwoWrites(firstWriteResult: WriteResult) {
  const provider = createMockProvider();
  provider.script({
    text: "",
    toolCalls: [
      { id: "c1", name: WRITE_TOOL, input: { id: "w1" } },
      { id: "c2", name: CREATE_TOOL, input: { name: "second" } },
    ],
    usage: USAGE,
    stopReason: "tool_use",
  });
  provider.script({ text: "Done.", toolCalls: [], usage: USAGE, stopReason: "end_turn" });
  const turns: EmittedTurn[] = [];
  const dispatchedTypes: string[] = [];
  const deps: AgentLoopDeps = {
    provider,
    manifest: MANIFEST,
    catalog: { tools: [], dispatchTable: planDispatchTable() },
    dispatcher: {
      query: async () => ({}),
      write: async (type): Promise<WriteResult> => {
        dispatchedTypes.push(type);
        return dispatchedTypes.length === 1
          ? firstWriteResult
          : { isSuccess: true, data: { id: "w2", version: 1 } };
      },
    },
    user: USER,
    mode: "edit",
    decisionFor: () => "always",
    runId: "run-1",
    emit: async (turn) => {
      turns.push(turn);
      return `t${turns.length}`;
    },
    startAudit: async () => async () => {},
    countTokens: async () => {},
  };
  await driveAgentTurn(deps, { context: CONTEXT, history: [], prompt: "go" });
  return { provider, turns, dispatchedTypes, deps };
}

describe("a write handler's askUser in the immediate path", () => {
  it("pauses with a clarify turn and skips the round's remaining calls", async () => {
    const { provider, turns, dispatchedTypes } = await runTwoWrites({
      isSuccess: true,
      data: { askUser: ASK_USER, secret: "not for the model" },
    });

    expect(dispatchedTypes).toEqual(["widget:write:update"]);
    expect(provider.requests).toHaveLength(1);
    const last = turns.at(-1);
    expect(last?.kind).toBe("clarify");
    expect(last?.payload).toEqual({
      kind: "clarify",
      question: ASK_USER.question,
      options: ASK_USER.options,
    });
    const toolTurn = turns.find((turn) => turn.payload.kind === "tool");
    expect(toolTurn?.payload.kind === "tool" && toolTurn.payload.data).toEqual({
      askUser: ASK_USER,
    });
  });

  it("the follow-up request pairs every tool_use with a tool_result and never shows the skipped call", async () => {
    const { provider, turns, deps } = await runTwoWrites({
      isSuccess: true,
      data: { askUser: ASK_USER },
    });
    const emitted: AgentTurn[] = turns.map((turn, index) => ({
      id: `t${index + 1}`,
      conversationId: "conv-1",
      seq: index + 2,
      ...turn,
    }));
    const clarify = emitted.find((turn) => turn.kind === "clarify");
    const history: AgentTurn[] = [
      {
        id: "t0",
        conversationId: "conv-1",
        seq: 1,
        role: "user",
        kind: "text",
        payload: { kind: "text", text: "go" },
      },
      ...emitted,
      {
        id: "t-answer",
        conversationId: "conv-1",
        seq: emitted.length + 2,
        role: "user",
        kind: "text",
        payload: { kind: "text", text: "Blue" },
        ...(clarify !== undefined && { answersTurnId: clarify.id }),
      },
    ];

    await driveAgentTurn(deps, { context: CONTEXT, history });

    expect(provider.requests).toHaveLength(2);
    const followUp = provider.requests[1];
    const blocks = [...(followUp?.cacheable ?? []), ...(followUp?.messages ?? [])].flatMap(
      (message) => (typeof message.content === "string" ? [] : message.content),
    );
    const toolUseIds = blocks.flatMap((block) => (block.type === "tool_use" ? [block.id] : []));
    const toolResultIds = blocks.flatMap((block) =>
      block.type === "tool_result" ? [block.toolUseId] : [],
    );
    expect(toolUseIds).toEqual(["c1"]);
    expect(toolResultIds).toEqual(toolUseIds);
  });

  it("keeps running when the askUser is invalid", async () => {
    const { provider, turns, dispatchedTypes } = await runTwoWrites({
      isSuccess: true,
      data: { askUser: { question: "Broken?", options: [] } },
    });

    expect(dispatchedTypes).toHaveLength(2);
    expect(provider.requests).toHaveLength(2);
    expect(turns.some((turn) => turn.kind === "clarify")).toBe(false);
    expect(turns.at(-1)?.kind).toBe("text");
  });
});
