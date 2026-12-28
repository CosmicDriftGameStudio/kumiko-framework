// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
import { beforeEach, describe, expect, it } from "bun:test";
import {
  type ChatRequest,
  type ChatStreamDelta,
  createMockProvider,
  type LLMProvider,
  type MockProvider,
  type TokenUsage,
} from "@cosmicdrift/kumiko-ai-foundation";
import type { ToolDispatcher } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import type { WriteResult } from "@cosmicdrift/kumiko-framework/engine";
import { type AgentLoopDeps, driveAgentTurn, type EmittedTurn } from "../agent-loop.ts";
import { AGENT_REASONS, MAX_AGENT_ROUNDS } from "../types.ts";
import {
  ASK_USER_TOOL,
  buildDispatchTable,
  CONTEXT,
  CREATE_TOOL,
  HIGH_RISK_QUERY_TOOL,
  MANIFEST,
  MID_RISK_QUERY_TOOL,
  NAVIGATE_TOOL,
  planDispatchTable,
  QUERY_TOOL,
  runPlan,
  START_CONSEQUENCE,
  START_QN,
  START_TOOL,
  UNKNOWN_TOOL,
  USER,
  WRITE_TOOL,
} from "./agent-loop-test-helpers.ts";

function buildDispatcher(): ToolDispatcher {
  return {
    query: async () => ({ id: "w1", name: "Widget One" }),
    write: async (): Promise<WriteResult> => ({ isSuccess: true, data: { id: "w1", version: 2 } }),
  };
}
describe("driveAgentTurn", () => {
  let provider: MockProvider;

  beforeEach(() => {
    provider = createMockProvider();
  });

  it("no tool call -> exactly one text turn", async () => {
    provider.script({
      text: "Hello there",
      toolCalls: [],
      usage: { inputTokens: 5, outputTokens: 3 },
      stopReason: "end_turn",
    });
    const turns: EmittedTurn[] = [];
    let tokenCalls = 0;
    const deps: AgentLoopDeps = {
      provider,
      manifest: MANIFEST,
      catalog: { tools: [], dispatchTable: buildDispatchTable() },
      dispatcher: buildDispatcher(),
      user: USER,
      mode: "approval",
      runId: "run-1",
      emit: async (t) => {
        turns.push(t);
        return `t${turns.length}`;
      },
      startAudit: async () => async () => {},
      countTokens: async () => {
        tokenCalls += 1;
      },
    };

    await driveAgentTurn(deps, { context: CONTEXT, history: [], prompt: "hi" });

    expect(turns).toHaveLength(1);
    expect(turns[0]?.kind).toBe("text");
    expect(turns[0]?.payload).toEqual({ kind: "text", text: "Hello there" });
    expect(tokenCalls).toBe(1);
  });

  it.each([
    [
      "keeps {label, preview} options next to plain strings",
      ["Maybe", { label: "Yes", preview: "It has one." }],
      ["Maybe", { label: "Yes", preview: "It has one." }],
    ],
    ["drops a malformed option list", ["Maybe", { preview: "no label" }], undefined],
  ])("ask_user %s", async (_name, input, expected) => {
    provider.scriptToolCall(ASK_USER_TOOL, { question: "Hitch?", options: input });
    const turns: EmittedTurn[] = [];
    const deps: AgentLoopDeps = {
      provider,
      manifest: MANIFEST,
      catalog: { tools: [], dispatchTable: buildDispatchTable() },
      dispatcher: buildDispatcher(),
      user: USER,
      mode: "approval",
      runId: "run-1",
      emit: async (t) => {
        turns.push(t);
        return `t${turns.length}`;
      },
      startAudit: async () => async () => {},
      countTokens: async () => {},
    };

    await driveAgentTurn(deps, { context: CONTEXT, history: [], prompt: "pick one" });

    expect((turns[0]?.payload as { options?: unknown } | undefined)?.options).toEqual(expected);
  });

  it("ask_user -> exactly one clarify turn with question+options, loop ends", async () => {
    provider.scriptToolCall(ASK_USER_TOOL, { question: "Which widget?", options: ["w1", "w2"] });
    const turns: EmittedTurn[] = [];
    const deps: AgentLoopDeps = {
      provider,
      manifest: MANIFEST,
      catalog: { tools: [], dispatchTable: buildDispatchTable() },
      dispatcher: buildDispatcher(),
      user: USER,
      mode: "approval",
      runId: "run-1",
      emit: async (t) => {
        turns.push(t);
        return `t${turns.length}`;
      },
      startAudit: async () => async () => {},
      countTokens: async () => {},
    };

    await driveAgentTurn(deps, { context: CONTEXT, history: [], prompt: "pick one" });

    expect(turns).toHaveLength(1);
    expect(turns[0]?.kind).toBe("clarify");
    expect(turns[0]?.payload).toMatchObject({
      kind: "clarify",
      question: "Which widget?",
      options: ["w1", "w2"],
    });
    expect(provider.requests).toHaveLength(1);
  });

  it("ask_user keeps the text the model wrote before asking as the clarify leadText", async () => {
    provider.script({
      text: "Nice car.",
      toolCalls: [{ id: "toolu_lead", name: ASK_USER_TOOL, input: { question: "Which widget?" } }],
      usage: { inputTokens: 0, outputTokens: 0 },
      stopReason: "tool_use",
    });
    const turns: EmittedTurn[] = [];
    const deps: AgentLoopDeps = {
      provider,
      manifest: MANIFEST,
      catalog: { tools: [], dispatchTable: buildDispatchTable() },
      dispatcher: buildDispatcher(),
      user: USER,
      mode: "approval",
      runId: "run-1",
      emit: async (t) => {
        turns.push(t);
        return `t${turns.length}`;
      },
      startAudit: async () => async () => {},
      countTokens: async () => {},
    };

    await driveAgentTurn(deps, { context: CONTEXT, history: [], prompt: "pick one" });

    expect(turns).toHaveLength(1);
    expect(turns[0]?.payload).toMatchObject({
      kind: "clarify",
      question: "Which widget?",
      leadText: "Nice car.",
    });
  });

  it("a client tool's audit row carries no approvalRisk", async () => {
    provider.scriptToolCall(NAVIGATE_TOOL, { screenId: "widget-list" });
    const audits: { approvalRisk?: string; approvalRuleScope?: string }[] = [];
    const turns: EmittedTurn[] = [];
    const deps: AgentLoopDeps = {
      provider,
      manifest: MANIFEST,
      catalog: { tools: [], dispatchTable: buildDispatchTable() },
      dispatcher: buildDispatcher(),
      user: USER,
      mode: "approval",
      runId: "run-1",
      emit: async (t) => {
        turns.push(t);
        return `t${turns.length}`;
      },
      startAudit: async (row) => {
        audits.push({
          approvalRisk: row.approvalRisk,
          approvalRuleScope: row.approvalRuleScope,
        });
        return async () => {};
      },
      countTokens: async () => {},
    };

    await driveAgentTurn(deps, { context: CONTEXT, history: [], prompt: "open the list" });

    expect(audits).toEqual([{ approvalRisk: undefined, approvalRuleScope: undefined }]);
  });

  it("write plus read in approval mode -> the read runs first, the proposal holds only the write", async () => {
    provider.script({
      text: "",
      toolCalls: [
        { id: "call-1", name: WRITE_TOOL, input: { id: "w1", name: "New name" } },
        { id: "call-2", name: QUERY_TOOL, input: { id: "w1" } },
      ],
      usage: { inputTokens: 1, outputTokens: 1 },
      stopReason: "tool_use",
    });
    let queryCount = 0;
    let writeCount = 0;
    const turns: EmittedTurn[] = [];
    const deps: AgentLoopDeps = {
      provider,
      manifest: MANIFEST,
      catalog: { tools: [], dispatchTable: buildDispatchTable() },
      dispatcher: {
        query: async () => {
          queryCount += 1;
          return {};
        },
        write: async (): Promise<WriteResult> => {
          writeCount += 1;
          return { isSuccess: true, data: {} };
        },
      },
      user: USER,
      mode: "approval",
      runId: "run-1",
      emit: async (t) => {
        turns.push(t);
        return `t${turns.length}`;
      },
      startAudit: async () => async () => {},
      countTokens: async () => {},
    };

    await driveAgentTurn(deps, { context: CONTEXT, history: [], prompt: "rename it" });

    expect(turns.map((t) => t.kind)).toEqual(["tool", "proposal"]);
    expect(turns[0]?.payload).toMatchObject({ kind: "tool", toolName: QUERY_TOOL, ok: true });
    const payload = turns[1]?.payload;
    if (payload?.kind !== "proposal") throw new Error("expected proposal payload");
    expect(payload.calls.map((c) => c.toolName)).toEqual([WRITE_TOOL]);
    expect(queryCount).toBe(1);
    expect(writeCount).toBe(0);
  });

  it("an empty final answer ends the run without emitting a turn", async () => {
    provider.script({
      text: "  \n ",
      toolCalls: [],
      usage: { inputTokens: 1, outputTokens: 1 },
      stopReason: "end_turn",
    });
    const turns: EmittedTurn[] = [];
    const deps: AgentLoopDeps = {
      provider,
      manifest: MANIFEST,
      catalog: { tools: [], dispatchTable: buildDispatchTable() },
      dispatcher: { query: async () => ({}), write: async () => ({ isSuccess: true, data: {} }) },
      user: USER,
      mode: "approval",
      runId: "run-1",
      emit: async (t) => {
        turns.push(t);
        return `t${turns.length}`;
      },
      startAudit: async () => async () => {},
      countTokens: async () => {},
    };

    await driveAgentTurn(deps, { context: CONTEXT, history: [], prompt: "hi" });

    expect(turns).toEqual([]);
    expect(provider.requests).toHaveLength(1);
  });

  describe("proposal summary", () => {
    async function proposalPayloadForWriteWithText(text: string) {
      provider.script({
        text,
        toolCalls: [{ id: "call-1", name: WRITE_TOOL, input: { id: "w1", name: "New name" } }],
        usage: { inputTokens: 1, outputTokens: 1 },
        stopReason: "tool_use",
      });
      const turns: EmittedTurn[] = [];
      const deps: AgentLoopDeps = {
        provider,
        manifest: MANIFEST,
        catalog: { tools: [], dispatchTable: buildDispatchTable() },
        dispatcher: {
          query: async () => ({}),
          write: async (): Promise<WriteResult> => ({ isSuccess: true, data: {} }),
        },
        user: USER,
        mode: "approval",
        runId: "run-1",
        emit: async (t) => {
          turns.push(t);
          return `t${turns.length}`;
        },
        startAudit: async () => async () => {},
        countTokens: async () => {},
      };
      await driveAgentTurn(deps, { context: CONTEXT, history: [], prompt: "rename it" });
      const payload = turns.find((t) => t.kind === "proposal")?.payload;
      if (payload?.kind !== "proposal") throw new Error("expected proposal payload");
      return payload;
    }

    it("text sent with a write call becomes the proposal summary", async () => {
      const payload = await proposalPayloadForWriteWithText("1. Rename\n2. Notify");
      expect(payload.summary).toBe("1. Rename\n2. Notify");
    });

    it("empty or whitespace-only text leaves the summary unset", async () => {
      expect((await proposalPayloadForWriteWithText("")).summary).toBeUndefined();
      expect((await proposalPayloadForWriteWithText("  \n ")).summary).toBeUndefined();
    });
  });

  it("write-tool in read-only mode -> error turn, no dispatch", async () => {
    provider.scriptToolCall(WRITE_TOOL, { id: "w1", name: "New name" });
    let dispatched = false;
    const turns: EmittedTurn[] = [];
    const deps: AgentLoopDeps = {
      provider,
      manifest: MANIFEST,
      catalog: { tools: [], dispatchTable: buildDispatchTable() },
      dispatcher: {
        query: async () => ({}),
        write: async (): Promise<WriteResult> => {
          dispatched = true;
          return { isSuccess: true, data: {} };
        },
      },
      user: USER,
      mode: "read-only",
      runId: "run-1",
      emit: async (t) => {
        turns.push(t);
        return `t${turns.length}`;
      },
      startAudit: async () => async () => {},
      countTokens: async () => {},
    };

    await driveAgentTurn(deps, { context: CONTEXT, history: [], prompt: "rename it" });

    expect(turns).toHaveLength(1);
    expect(turns[0]?.kind).toBe("error");
    expect(turns[0]?.payload).toMatchObject({
      kind: "error",
      reason: AGENT_REASONS.toolNotAllowed,
    });
    expect(dispatched).toBe(false);
  });

  it("mid-risk query tool in approval mode -> one proposal turn, no dispatch", async () => {
    provider.scriptToolCall(MID_RISK_QUERY_TOOL, { id: "w1" });
    let dispatchedCount = 0;
    const turns: EmittedTurn[] = [];
    const deps: AgentLoopDeps = {
      provider,
      manifest: MANIFEST,
      catalog: { tools: [], dispatchTable: buildDispatchTable() },
      dispatcher: {
        query: async () => {
          dispatchedCount += 1;
          return {};
        },
        write: async (): Promise<WriteResult> => ({ isSuccess: true, data: {} }),
      },
      user: USER,
      mode: "approval",
      runId: "run-1",
      emit: async (t) => {
        turns.push(t);
        return `t${turns.length}`;
      },
      startAudit: async () => async () => {},
      countTokens: async () => {},
    };

    await driveAgentTurn(deps, { context: CONTEXT, history: [], prompt: "dry-run it" });

    expect(turns).toHaveLength(1);
    expect(turns[0]?.kind).toBe("proposal");
    const payload = turns[0]?.payload;
    if (payload?.kind !== "proposal") throw new Error("expected proposal payload");
    expect(payload.calls.map((c) => c.toolName)).toEqual([MID_RISK_QUERY_TOOL]);
    expect(dispatchedCount).toBe(0);
  });

  it("mid-risk query tool in read-only mode (unfiltered dispatchTable) -> error turn, defense-in-depth", async () => {
    provider.scriptToolCall(MID_RISK_QUERY_TOOL, { id: "w1" });
    let dispatched = false;
    const turns: EmittedTurn[] = [];
    const deps: AgentLoopDeps = {
      provider,
      manifest: MANIFEST,
      catalog: { tools: [], dispatchTable: buildDispatchTable() },
      dispatcher: {
        query: async () => {
          dispatched = true;
          return {};
        },
        write: async (): Promise<WriteResult> => ({ isSuccess: true, data: {} }),
      },
      user: USER,
      mode: "read-only",
      runId: "run-1",
      emit: async (t) => {
        turns.push(t);
        return `t${turns.length}`;
      },
      startAudit: async () => async () => {},
      countTokens: async () => {},
    };

    await driveAgentTurn(deps, { context: CONTEXT, history: [], prompt: "dry-run it" });

    expect(turns).toHaveLength(1);
    expect(turns[0]?.kind).toBe("error");
    expect(turns[0]?.payload).toMatchObject({
      kind: "error",
      reason: AGENT_REASONS.toolNotAllowed,
    });
    expect(dispatched).toBe(false);
  });

  it("high-risk query tool in edit mode with an `always` rule -> still a proposal, never auto-approved", async () => {
    provider.scriptToolCall(HIGH_RISK_QUERY_TOOL, { id: "w1" });
    let dispatched = false;
    const turns: EmittedTurn[] = [];
    const deps: AgentLoopDeps = {
      provider,
      manifest: MANIFEST,
      catalog: { tools: [], dispatchTable: buildDispatchTable() },
      dispatcher: {
        query: async () => {
          dispatched = true;
          return {};
        },
        write: async (): Promise<WriteResult> => ({ isSuccess: true, data: {} }),
      },
      user: USER,
      mode: "edit",
      decisionFor: () => "always",
      runId: "run-1",
      emit: async (t) => {
        turns.push(t);
        return `t${turns.length}`;
      },
      startAudit: async () => async () => {},
      countTokens: async () => {},
    };

    await driveAgentTurn(deps, { context: CONTEXT, history: [], prompt: "purge it" });

    expect(turns).toHaveLength(1);
    expect(turns[0]?.kind).toBe("proposal");
    expect(dispatched).toBe(false);
  });

  it("mid-risk query tool in edit mode with an `always` rule -> dispatched directly, audited as always-rule", async () => {
    provider.scriptToolCall(MID_RISK_QUERY_TOOL, { id: "w1" });
    provider.script({
      text: "done",
      toolCalls: [],
      usage: { inputTokens: 1, outputTokens: 1 },
      stopReason: "end_turn",
    });
    let dispatchedCount = 0;
    const audits: {
      toolName: string;
      approval: string;
      approvalRisk?: string;
      approvalRuleScope?: string;
    }[] = [];
    const turns: EmittedTurn[] = [];
    const deps: AgentLoopDeps = {
      provider,
      manifest: MANIFEST,
      catalog: { tools: [], dispatchTable: buildDispatchTable() },
      dispatcher: {
        query: async () => {
          dispatchedCount += 1;
          return {};
        },
        write: async (): Promise<WriteResult> => ({ isSuccess: true, data: {} }),
      },
      user: USER,
      mode: "edit",
      decisionFor: () => "always",
      ruleScopeFor: () => "tenant",
      runId: "run-1",
      emit: async (t) => {
        turns.push(t);
        return `t${turns.length}`;
      },
      startAudit: async (row) => {
        audits.push({
          toolName: row.toolName,
          approval: row.approval,
          approvalRisk: row.approvalRisk,
          approvalRuleScope: row.approvalRuleScope,
        });
        return async () => {};
      },
      countTokens: async () => {},
    };

    await driveAgentTurn(deps, { context: CONTEXT, history: [], prompt: "dry-run it" });

    expect(dispatchedCount).toBe(1);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toEqual({
      toolName: MID_RISK_QUERY_TOOL,
      approval: "always-rule",
      approvalRisk: "mid",
      approvalRuleScope: "tenant",
    });
    expect(turns.some((t) => t.kind === "proposal")).toBe(false);
  });

  it("a failing dispatch finishes the audit with outcome error", async () => {
    provider.scriptToolCall(QUERY_TOOL, { id: "w1" });
    provider.script({
      text: "could not read it",
      toolCalls: [],
      usage: { inputTokens: 1, outputTokens: 1 },
      stopReason: "end_turn",
    });
    const finished: string[] = [];
    const deps: AgentLoopDeps = {
      provider,
      manifest: MANIFEST,
      catalog: { tools: [], dispatchTable: buildDispatchTable() },
      dispatcher: {
        ...buildDispatcher(),
        query: async () => {
          throw new Error("boom");
        },
      },
      user: USER,
      mode: "approval",
      runId: "run-1",
      emit: async () => "t",
      startAudit: async () => async (outcome) => {
        finished.push(outcome);
      },
      countTokens: async () => {},
    };

    await driveAgentTurn(deps, { context: CONTEXT, history: [], prompt: "what's it called?" });

    expect(finished).toEqual(["error"]);
  });

  it("a failing audit finish cannot drop the tool turn of a call that already ran", async () => {
    provider.scriptToolCall(QUERY_TOOL, { id: "w1" });
    const turns: EmittedTurn[] = [];
    const deps: AgentLoopDeps = {
      provider,
      manifest: MANIFEST,
      catalog: { tools: [], dispatchTable: buildDispatchTable() },
      dispatcher: buildDispatcher(),
      user: USER,
      mode: "approval",
      runId: "run-1",
      emit: async (t) => {
        turns.push(t);
        return `t${turns.length}`;
      },
      startAudit: async () => async () => {
        throw new Error("audit finish failed");
      },
      countTokens: async () => {},
    };

    await expect(
      driveAgentTurn(deps, { context: CONTEXT, history: [], prompt: "what's it called?" }),
    ).rejects.toThrow("audit finish failed");

    expect(turns.map((turn) => turn.kind)).toEqual(["tool"]);
  });

  it("hallucinated tool name -> error turn with tool_not_allowed", async () => {
    provider.scriptToolCall(UNKNOWN_TOOL, {});
    const turns: EmittedTurn[] = [];
    const deps: AgentLoopDeps = {
      provider,
      manifest: MANIFEST,
      catalog: { tools: [], dispatchTable: buildDispatchTable() },
      dispatcher: buildDispatcher(),
      user: USER,
      mode: "approval",
      runId: "run-1",
      emit: async (t) => {
        turns.push(t);
        return `t${turns.length}`;
      },
      startAudit: async () => async () => {},
      countTokens: async () => {},
    };

    await driveAgentTurn(deps, { context: CONTEXT, history: [], prompt: "do the impossible" });

    expect(turns).toHaveLength(1);
    expect(turns[0]?.kind).toBe("error");
    expect(turns[0]?.payload).toMatchObject({
      kind: "error",
      reason: AGENT_REASONS.toolNotAllowed,
    });
  });

  it("query-tool -> tool turn + audit, then next round carries tool_result", async () => {
    provider.scriptToolCall(QUERY_TOOL, { id: "w1" });
    provider.script({
      text: "It's called Widget One",
      toolCalls: [],
      usage: { inputTokens: 1, outputTokens: 1 },
      stopReason: "end_turn",
    });

    const turns: EmittedTurn[] = [];
    const events: string[] = [];
    const audits: {
      toolCallId: string;
      outcome?: string;
      approval: string;
      approvalRisk?: string;
      approvalRuleScope?: string;
    }[] = [];
    const deps: AgentLoopDeps = {
      provider,
      manifest: MANIFEST,
      catalog: { tools: [], dispatchTable: buildDispatchTable() },
      dispatcher: {
        ...buildDispatcher(),
        query: async () => {
          events.push("dispatch");
          return { id: "w1", name: "Widget One" };
        },
      },
      user: USER,
      mode: "approval",
      runId: "run-1",
      emit: async (t) => {
        events.push(`emit:${t.kind}`);
        turns.push(t);
        return `t${turns.length}`;
      },
      startAudit: async (row) => {
        events.push("start");
        const audit: (typeof audits)[number] = {
          toolCallId: row.toolCallId,
          approval: row.approval,
          approvalRisk: row.approvalRisk,
          approvalRuleScope: row.approvalRuleScope,
        };
        audits.push(audit);
        return async (outcome) => {
          events.push(`finish:${outcome}`);
          audit.outcome = outcome;
        };
      },
      countTokens: async () => {},
    };

    await driveAgentTurn(deps, { context: CONTEXT, history: [], prompt: "what's it called?" });

    expect(turns).toHaveLength(2);
    expect(turns[0]?.kind).toBe("tool");
    expect(turns[1]?.kind).toBe("text");
    expect(audits).toHaveLength(1);
    expect(audits[0]?.outcome).toBe("ok");
    expect(events.slice(0, 4)).toEqual(["start", "dispatch", "emit:tool", "finish:ok"]);
    // A low-risk query is never approval-gated.
    expect(audits[0]?.approval).toBe("not-required");
    expect(audits[0]?.approvalRisk).toBe("low");
    expect(audits[0]?.approvalRuleScope).toBeUndefined();

    expect(provider.requests).toHaveLength(2);
    const secondRequest = provider.requests[1];
    const lastCacheable = secondRequest?.cacheable.at(-1);
    const hasToolResult =
      lastCacheable !== undefined &&
      typeof lastCacheable.content !== "string" &&
      lastCacheable.content.some((block) => block.type === "tool_result");
    expect(hasToolResult).toBe(true);
    expect(secondRequest?.messages).toEqual([]);
  });

  it("sends the history incl. image attachments as cacheable turns, messages stay empty", async () => {
    provider.scriptToolCall(QUERY_TOOL, { id: "w1" });
    provider.script({
      text: "done",
      toolCalls: [],
      usage: { inputTokens: 1, outputTokens: 1 },
      stopReason: "end_turn",
    });
    const deps: AgentLoopDeps = {
      provider,
      manifest: MANIFEST,
      catalog: { tools: [], dispatchTable: buildDispatchTable() },
      dispatcher: buildDispatcher(),
      user: USER,
      mode: "approval",
      runId: "run-1",
      emit: async () => "t1",
      startAudit: async () => async () => {},
      countTokens: async () => {},
    };

    await driveAgentTurn(deps, {
      context: CONTEXT,
      history: [],
      prompt: "what is on the photo?",
      promptAttachmentBlocks: [{ type: "image", data: "abc", mimeType: "image/png" }],
    });

    expect(provider.requests).toHaveLength(2);
    for (const request of provider.requests) {
      expect(request.messages).toEqual([]);
      const hasImage = request.cacheable.some(
        (m) => typeof m.content !== "string" && m.content.some((block) => block.type === "image"),
      );
      expect(hasImage).toBe(true);
    }
    expect(provider.requests[1]?.cacheable.length).toBeGreaterThan(
      provider.requests[0]?.cacheable.length ?? 0,
    );
  });

  describe("proposal current values", () => {
    async function proposalAfter(
      readRow: Record<string, unknown>,
      writeInput: Record<string, unknown>,
      readInput: Record<string, unknown> = { id: "w1" },
      laterReadRow?: Record<string, unknown>,
    ) {
      provider.scriptToolCall(QUERY_TOOL, readInput);
      if (laterReadRow) provider.scriptToolCall(QUERY_TOOL, readInput);
      provider.scriptToolCall(WRITE_TOOL, writeInput);
      const turns: EmittedTurn[] = [];
      let queryCount = 0;
      const deps: AgentLoopDeps = {
        provider,
        manifest: MANIFEST,
        catalog: { tools: [], dispatchTable: buildDispatchTable() },
        dispatcher: {
          ...buildDispatcher(),
          query: async () => (laterReadRow && queryCount++ > 0 ? laterReadRow : readRow),
        },
        user: USER,
        mode: "approval",
        runId: "run-1",
        emit: async (t) => {
          turns.push(t);
          return `t${turns.length}`;
        },
        startAudit: async () => async () => {},
        countTokens: async () => {},
      };
      await driveAgentTurn(deps, { context: CONTEXT, history: [], prompt: "change it" });
      const payload = turns.find((t) => t.kind === "proposal")?.payload;
      if (payload?.kind !== "proposal") throw new Error("expected proposal payload");
      return payload.calls[0];
    }

    it("carries the read row's primitive values for the changed fields", async () => {
      const call = await proposalAfter(
        { id: "w1", name: "Widget One", status: "open", nested: { a: 1 }, version: 3 },
        { id: "w1", version: 3, status: "closed", nested: "x", missing: "y" },
      );
      expect(call?.current).toEqual({ status: "open" });
    });

    it("reads the changed fields of an update from its changes object", async () => {
      const call = await proposalAfter(
        { id: "w1", name: "Widget One", status: "open", version: 3 },
        { id: "w1", version: 3, name: "ignored", changes: { status: "closed" } },
      );
      expect(call?.current).toEqual({ status: "open" });
    });

    it("shows the most recent read of the same row as current", async () => {
      const call = await proposalAfter(
        { id: "w1", status: "open" },
        { id: "w1", status: "closed" },
        { id: "w1" },
        { id: "w1", status: "pending" },
      );
      expect(call?.current).toEqual({ status: "pending" });
    });

    it("omits current when the row was never read", async () => {
      const call = await proposalAfter(
        { id: "other", status: "open" },
        { id: "w1", status: "closed" },
        { id: "other" },
      );
      expect(call).toMatchObject({ toolName: WRITE_TOOL });
      expect(call && "current" in call).toBe(false);
    });
  });

  it("exhausts MAX_AGENT_ROUNDS -> final clarify turn with iteration_limit", async () => {
    for (let i = 0; i < MAX_AGENT_ROUNDS + 1; i++) {
      provider.scriptToolCall(QUERY_TOOL, { id: "w1" });
    }
    const turns: EmittedTurn[] = [];
    const deps: AgentLoopDeps = {
      provider,
      manifest: MANIFEST,
      catalog: { tools: [], dispatchTable: buildDispatchTable() },
      dispatcher: buildDispatcher(),
      user: USER,
      mode: "approval",
      runId: "run-1",
      emit: async (t) => {
        turns.push(t);
        return `t${turns.length}`;
      },
      startAudit: async () => async () => {},
      countTokens: async () => {},
    };

    await driveAgentTurn(deps, { context: CONTEXT, history: [], prompt: "keep looking" });

    const last = turns.at(-1);
    expect(last?.kind).toBe("clarify");
    expect(last?.payload).toMatchObject({ kind: "clarify", reason: AGENT_REASONS.iterationLimit });
    expect(provider.requests).toHaveLength(MAX_AGENT_ROUNDS);
  });

  it("countTokens is called exactly once per provider response", async () => {
    provider.scriptToolCall(QUERY_TOOL, { id: "w1" });
    provider.script({
      text: "done",
      toolCalls: [],
      usage: { inputTokens: 1, outputTokens: 1 },
      stopReason: "end_turn",
    });

    let tokenCalls = 0;
    const deps: AgentLoopDeps = {
      provider,
      manifest: MANIFEST,
      catalog: { tools: [], dispatchTable: buildDispatchTable() },
      dispatcher: buildDispatcher(),
      user: USER,
      mode: "approval",
      runId: "run-1",
      emit: async () => "t",
      startAudit: async () => async () => {},
      countTokens: async () => {
        tokenCalls += 1;
      },
    };

    await driveAgentTurn(deps, { context: CONTEXT, history: [], prompt: "count me" });

    expect(tokenCalls).toBe(provider.requests.length);
    expect(tokenCalls).toBe(2);
  });
});

describe("driveAgentTurn write outcomes under an always rule", () => {
  const FINAL = {
    text: "Wrap up",
    toolCalls: [],
    usage: { inputTokens: 1, outputTokens: 1 },
    stopReason: "end_turn",
  } as const;

  async function runWrite(write: ToolDispatcher["write"]): Promise<EmittedTurn[]> {
    const provider = createMockProvider();
    provider.scriptToolCall(WRITE_TOOL, { id: "w1" });
    provider.script(FINAL);
    const turns: EmittedTurn[] = [];
    await driveAgentTurn(
      {
        provider,
        manifest: MANIFEST,
        catalog: { tools: [], dispatchTable: buildDispatchTable() },
        dispatcher: { query: async () => ({}), write },
        user: USER,
        mode: "edit",
        decisionFor: () => "always",
        writtenEntityOf: (_handlerQn, data) =>
          typeof data === "object" && data !== null && "widget" in data ? "widget" : undefined,
        runId: "run-1",
        emit: async (t) => {
          turns.push(t);
          return `t${turns.length}`;
        },
        startAudit: async () => async () => {},
        countTokens: async () => {},
      },
      { context: CONTEXT, history: [], prompt: "update it" },
    );
    return turns;
  }

  it("a failed write is never reported as done: not ok, error key kept, final answer lists it as failed", async () => {
    const turns = await runWrite(async () => ({
      isSuccess: false,
      error: {
        code: "locked",
        httpStatus: 409,
        i18nKey: "widget:errors.locked",
        i18nParams: { name: "W1" },
        message: "widget:errors.locked: locked",
      },
    }));
    const tool = turns.find((t) => t.payload.kind === "tool")?.payload;
    expect(tool).toMatchObject({
      kind: "tool",
      ok: false,
      errorI18nKey: "widget:errors.locked",
      errorParams: { name: "W1" },
    });
    expect(tool && "data" in tool ? tool.data : undefined).toBeUndefined();
    const final = turns.at(-1)?.payload;
    expect(final).toMatchObject({
      kind: "text",
      failedSteps: [{ handlerQn: "widget:write:update", errorI18nKey: "widget:errors.locked" }],
    });
  });

  it("a successful write records the entity found in the full result and lists no failed step", async () => {
    const turns = await runWrite(async () => ({
      isSuccess: true,
      data: { id: "w1", version: 1, widget: { id: "w1", name: "One" } },
    }));
    const tool = turns.find((t) => t.payload.kind === "tool")?.payload;
    expect(tool).toMatchObject({ kind: "tool", ok: true, writtenEntity: "widget" });
    expect(turns.at(-1)?.payload).not.toHaveProperty("failedSteps");
  });
});

describe("driveAgentTurn plans with step references and consequences", () => {
  it("all writes of a response become one proposal, a $stepN.id bound to the earlier call's id", async () => {
    const { proposal, writeCount } = await runPlan([
      { id: "c1", name: CREATE_TOOL, input: { name: "W" } },
      { id: "c2", name: WRITE_TOOL, input: { id: "$step1.id", name: "W2" } },
    ]);
    expect(proposal?.summary).toBe("Add the widget");
    expect(proposal?.calls.map((call) => [call.toolCallId, call.input])).toEqual([
      ["c1", { name: "W" }],
      ["c2", { id: "$result:c1", name: "W2" }],
    ]);
    expect(proposal?.heldBack).toBeUndefined();
    expect(writeCount).toBe(0);
  });

  it("a reference to a later step fails the response with an error turn and proposes nothing", async () => {
    const { turns, writeCount } = await runPlan([
      { id: "c1", name: WRITE_TOOL, input: { id: "$step2.id" } },
      { id: "c2", name: CREATE_TOOL, input: { name: "W" } },
    ]);
    expect(turns.map((t) => t.payload)).toEqual([
      expect.objectContaining({ kind: "error", reason: AGENT_REASONS.stepReferenceInvalid }),
    ]);
    expect(writeCount).toBe(0);
  });

  it("an always rule does not auto-run a response that holds a step reference", async () => {
    const { proposal, writeCount } = await runPlan(
      [
        { id: "c1", name: CREATE_TOOL, input: { name: "W" } },
        { id: "c2", name: WRITE_TOOL, input: { id: "$step1.id" } },
      ],
      { mode: "edit", decisionFor: () => "always" },
    );
    expect(proposal?.calls).toHaveLength(2);
    expect(writeCount).toBe(0);
  });

  it("an always rule does not auto-run a call with a consequence; without one the same rule runs it", async () => {
    const withConsequence = await runPlan([{ id: "c1", name: START_TOOL, input: { id: "w1" } }], {
      mode: "edit",
      decisionFor: () => "always",
    });
    expect(withConsequence.proposal?.calls[0]?.consequence).toEqual(START_CONSEQUENCE);
    expect(withConsequence.writeCount).toBe(0);

    const without = await runPlan([{ id: "c1", name: WRITE_TOOL, input: { id: "w1" } }], {
      mode: "edit",
      decisionFor: () => "always",
    });
    expect(without.proposal).toBeUndefined();
    expect(without.writeCount).toBe(1);
  });

  it("a consequence step bundled with others is held back, and so is every step built on it", async () => {
    const { proposal, notedInputs } = await runPlan([
      { id: "c1", name: CREATE_TOOL, input: { name: "W" } },
      { id: "c2", name: START_TOOL, input: { id: "$step1.id" } },
      { id: "c3", name: WRITE_TOOL, input: { id: "$step2.id" } },
      { id: "c4", name: WRITE_TOOL, input: { id: "$step1.id" } },
    ]);
    expect(proposal?.calls.map((call) => call.toolCallId)).toEqual(["c1", "c4"]);
    expect(proposal?.heldBack?.map((call) => call.toolName)).toEqual([START_TOOL, WRITE_TOOL]);
    // The resolver sees the bound reference, so it can tell an unknown id from a real one.
    expect(notedInputs).toContainEqual({ id: "$result:c1" });
  });

  it("when every step has a consequence, the first one is proposed alone", async () => {
    const { proposal } = await runPlan([
      { id: "c1", name: START_TOOL, input: { id: "w1" } },
      { id: "c2", name: START_TOOL, input: { id: "w2" } },
    ]);
    expect(proposal?.calls.map((call) => call.toolCallId)).toEqual(["c1"]);
    expect(proposal?.heldBack?.map((call) => [call.toolCallId, call.input])).toEqual([
      ["c2", { id: "w2" }],
    ]);
  });

  it("a consequence step left alone with its dependants is proposed first, its dependants wait", async () => {
    const { proposal } = await runPlan([
      { id: "c1", name: START_TOOL, input: { id: "w1" } },
      { id: "c2", name: WRITE_TOOL, input: { id: "$step1.id" } },
    ]);
    expect(proposal?.calls.map((call) => call.toolCallId)).toEqual(["c1"]);
    expect(proposal?.heldBack?.map((call) => [call.toolCallId, call.input])).toEqual([
      ["c2", { id: "$result:c1" }],
    ]);
  });

  it("postponed steps are listed under the closing text", async () => {
    const openSteps = [
      {
        proposalTurnId: "p9",
        toolCallId: "c9",
        handlerQn: START_QN,
        label: "Widget W",
        confirmLabel: "Start widget",
      },
    ];
    const provider = createMockProvider();
    provider.script({
      text: "Widget W is set up.",
      toolCalls: [],
      usage: { inputTokens: 1, outputTokens: 1 },
      stopReason: "end_turn",
    });
    const turns: EmittedTurn[] = [];
    await driveAgentTurn(
      {
        provider,
        manifest: MANIFEST,
        catalog: { tools: [], dispatchTable: planDispatchTable() },
        dispatcher: buildDispatcher(),
        user: USER,
        mode: "approval",
        openSteps,
        runId: "run-1",
        emit: async (t) => {
          turns.push(t);
          return `t${turns.length}`;
        },
        startAudit: async () => async () => {},
        countTokens: async () => {},
      },
      { context: CONTEXT, history: [] },
    );
    expect(turns.at(-1)?.payload).toEqual({
      kind: "text",
      text: "Widget W is set up.",
      openSteps,
    });
  });
});

describe("driveAgentTurn round accounting when the provider call fails", () => {
  type Outcome = {
    readonly counted: TokenUsage[];
    readonly released: number;
    readonly ceiling: number[];
  };

  async function runFailing(error: Error): Promise<Outcome> {
    const counted: TokenUsage[] = [];
    const ceiling: number[] = [];
    let released = 0;
    const provider: LLMProvider = {
      ...createMockProvider(),
      chat: async (request) => {
        if (request.maxTokensCeiling !== undefined) ceiling.push(request.maxTokensCeiling);
        throw error;
      },
    };
    const deps: AgentLoopDeps = {
      provider,
      manifest: MANIFEST,
      catalog: { tools: [], dispatchTable: buildDispatchTable() },
      dispatcher: buildDispatcher(),
      user: USER,
      mode: "approval",
      runId: "run-1",
      emit: async () => "t1",
      startAudit: async () => async () => {},
      countTokens: async (usage) => {
        counted.push(usage);
      },
      reserveRound: async () => ({
        maxTokensCeiling: 77,
        release: async () => {
          released += 1;
        },
      }),
    };
    await driveAgentTurn(deps, { context: CONTEXT, history: [], prompt: "hi" }).catch(() => {});
    return { counted, released, ceiling };
  }

  it("books the estimated input when the call was cut after the request left", async () => {
    const outcome = await runFailing(Object.assign(new Error("gone"), { name: "AbortError" }));
    expect(outcome.counted).toHaveLength(1);
    expect(outcome.counted[0]?.inputTokens).toBeGreaterThan(0);
    expect(outcome.released).toBe(0);
  });

  it("books the usage a failed call reports", async () => {
    const outcome = await runFailing(
      Object.assign(new Error("bad tool json"), { usage: { inputTokens: 40, outputTokens: 9 } }),
    );
    expect(outcome.counted).toEqual([{ inputTokens: 40, outputTokens: 9 }]);
    expect(outcome.released).toBe(0);
  });

  it("releases the reservation when nothing was sent", async () => {
    const outcome = await runFailing(new Error("connect refused"));
    expect(outcome.counted).toHaveLength(0);
    expect(outcome.released).toBe(1);
  });

  it("caps the round's output at what the reservation holds", async () => {
    const outcome = await runFailing(new Error("any"));
    expect(outcome.ceiling).toEqual([77]);
  });

  it("sends nothing and books nothing when the consumer already left", async () => {
    const counted: TokenUsage[] = [];
    let released = 0;
    let providerCalls = 0;
    const abort = new AbortController();
    const provider: LLMProvider = {
      ...createMockProvider(),
      chat: async () => {
        providerCalls += 1;
        throw new Error("must not be called");
      },
    };
    const deps: AgentLoopDeps = {
      provider,
      manifest: MANIFEST,
      catalog: { tools: [], dispatchTable: buildDispatchTable() },
      dispatcher: buildDispatcher(),
      user: USER,
      mode: "approval",
      runId: "run-1",
      emit: async () => "t1",
      startAudit: async () => async () => {},
      countTokens: async (usage) => {
        counted.push(usage);
      },
      signal: abort.signal,
      reserveRound: async () => {
        // The disconnect lands while the round is being reserved.
        abort.abort();
        return {
          release: async () => {
            released += 1;
          },
        };
      },
    };
    await driveAgentTurn(deps, { context: CONTEXT, history: [], prompt: "hi" });
    expect(providerCalls).toBe(0);
    expect(counted).toHaveLength(0);
    expect(released).toBe(1);
  });
});

describe("driveAgentTurn streaming", () => {
  function depsFor(
    provider: LLMProvider,
    turns: EmittedTurn[],
    extra: Partial<AgentLoopDeps> = {},
  ): AgentLoopDeps {
    return {
      provider,
      manifest: MANIFEST,
      catalog: { tools: [], dispatchTable: buildDispatchTable() },
      dispatcher: buildDispatcher(),
      user: USER,
      mode: "approval",
      runId: "run-1",
      emit: async (t) => {
        turns.push(t);
        return `t${turns.length}`;
      },
      startAudit: async () => async () => {},
      countTokens: async () => {},
      ...extra,
    };
  }

  const ANSWER = "The quick brown fox jumps over the lazy dog, twice over.";

  function scriptAnswer(provider: MockProvider) {
    provider.script({
      text: ANSWER,
      toolCalls: [],
      usage: { inputTokens: 5, outputTokens: 3 },
      stopReason: "end_turn",
    });
  }

  it("hands the text deltas over in order and ends in the same turn as without streaming", async () => {
    const streamingProvider = createMockProvider();
    scriptAnswer(streamingProvider);
    const streamedTurns: EmittedTurn[] = [];
    const deltas: string[] = [];
    await driveAgentTurn(
      depsFor(streamingProvider, streamedTurns, { onTextDelta: (text) => deltas.push(text) }),
      { context: CONTEXT, history: [], prompt: "hi" },
    );

    const plainProvider = createMockProvider();
    scriptAnswer(plainProvider);
    const plainTurns: EmittedTurn[] = [];
    await driveAgentTurn(depsFor(plainProvider, plainTurns), {
      context: CONTEXT,
      history: [],
      prompt: "hi",
    });

    expect(deltas.length).toBeGreaterThan(1);
    expect(deltas.join("")).toBe(ANSWER);
    expect(streamedTurns).toEqual(plainTurns);
  });

  it("without a callback the round stays one chat call", async () => {
    const provider = createMockProvider();
    scriptAnswer(provider);
    let streamCalls = 0;
    const spy: LLMProvider = {
      ...provider,
      chatStream: (request) => {
        streamCalls += 1;
        return provider.chatStream?.(request) ?? (async function* () {})();
      },
    };
    await driveAgentTurn(depsFor(spy, []), { context: CONTEXT, history: [], prompt: "hi" });
    expect(streamCalls).toBe(0);
  });

  it("a provider that declares no streaming gets chat() even with a callback", async () => {
    const provider = createMockProvider();
    scriptAnswer(provider);
    let streamCalls = 0;
    let chatCalls = 0;
    const nonStreaming: LLMProvider = {
      ...provider,
      capabilities: { ...provider.capabilities, streaming: false },
      chat: (request) => {
        chatCalls += 1;
        return provider.chat(request);
      },
      chatStream: (request) => {
        streamCalls += 1;
        return provider.chatStream?.(request) ?? (async function* () {})();
      },
    };
    const deltas: string[] = [];
    await driveAgentTurn(depsFor(nonStreaming, [], { onTextDelta: (text) => deltas.push(text) }), {
      context: CONTEXT,
      history: [],
      prompt: "hi",
    });
    expect(streamCalls).toBe(0);
    expect(chatCalls).toBe(1);
    expect(deltas).toEqual([]);
  });

  function settleSpies() {
    const counted: TokenUsage[] = [];
    let released = 0;
    return {
      counted,
      released: () => released,
      deps: {
        onTextDelta: () => {},
        countTokens: async (usage: TokenUsage) => {
          counted.push(usage);
        },
        reserveRound: async () => ({
          release: async () => {
            released += 1;
          },
        }),
      } satisfies Partial<AgentLoopDeps>,
    };
  }

  const hangingStream = (request: ChatRequest): AsyncIterable<ChatStreamDelta> =>
    (async function* () {
      yield { kind: "text", text: "partial" };
      await new Promise<never>((_resolve, reject) => {
        request.signal?.addEventListener("abort", () => reject(request.signal?.reason), {
          once: true,
        });
      });
    })();

  it("a stream that reports usage and then fails books that usage instead of releasing", async () => {
    const failing: LLMProvider = {
      ...createMockProvider(),
      chatStream: async function* () {
        yield { kind: "text", text: "partial" };
        yield { kind: "usage", usage: { inputTokens: 40, outputTokens: 7 } };
        throw new Error("connect reset");
      },
    };
    const turns: EmittedTurn[] = [];
    const spies = settleSpies();
    await driveAgentTurn(depsFor(failing, turns, spies.deps), {
      context: CONTEXT,
      history: [],
      prompt: "hi",
    }).catch(() => {});

    expect(turns.at(-1)?.payload).toMatchObject({
      kind: "error",
      reason: AGENT_REASONS.providerError,
    });
    expect(spies.counted).toEqual([{ inputTokens: 40, outputTokens: 7 }]);
    expect(spies.released()).toBe(0);
  });

  it("a stream that fails before anything arrived releases the reservation", async () => {
    const failing: LLMProvider = {
      ...createMockProvider(),
      chatStream: () => ({
        [Symbol.asyncIterator]: () => ({
          next: async () => {
            throw new Error("connect refused");
          },
        }),
      }),
    };
    const spies = settleSpies();
    await driveAgentTurn(depsFor(failing, [], spies.deps), {
      context: CONTEXT,
      history: [],
      prompt: "hi",
    }).catch(() => {});

    expect(spies.counted).toHaveLength(0);
    expect(spies.released()).toBe(1);
  });

  it("a hanging stream ends at the per-call deadline with the timeout turn and books what arrived", async () => {
    const hanging: LLMProvider = { ...createMockProvider(), chatStream: hangingStream };
    const turns: EmittedTurn[] = [];
    const spies = settleSpies();
    await driveAgentTurn(depsFor(hanging, turns, { ...spies.deps, chatCallTimeoutMs: 20 }), {
      context: CONTEXT,
      history: [],
      prompt: "hi",
    }).catch(() => {});

    expect(turns.at(-1)?.payload).toMatchObject({
      kind: "error",
      reason: AGENT_REASONS.providerTimeout,
    });
    expect(spies.counted).toHaveLength(1);
    expect(spies.released()).toBe(0);
  });

  it("a hanging stream ends at the turn budget with the budget turn", async () => {
    const hanging: LLMProvider = { ...createMockProvider(), chatStream: hangingStream };
    const turns: EmittedTurn[] = [];
    const spies = settleSpies();
    await driveAgentTurn(depsFor(hanging, turns, { ...spies.deps, turnBudgetMs: 20 }), {
      context: CONTEXT,
      history: [],
      prompt: "hi",
    });

    expect(turns).toHaveLength(1);
    expect(turns[0]?.payload).toMatchObject({
      kind: "error",
      reason: AGENT_REASONS.turnBudgetExceeded,
    });
    expect(spies.counted).toHaveLength(1);
  });

  it("a gone consumer keeps its silent exit on a hanging stream and the spent usage is booked", async () => {
    const abort = new AbortController();
    const hanging: LLMProvider = { ...createMockProvider(), chatStream: hangingStream };
    const turns: EmittedTurn[] = [];
    const spies = settleSpies();
    setTimeout(() => abort.abort(), 10);
    await driveAgentTurn(depsFor(hanging, turns, { ...spies.deps, signal: abort.signal }), {
      context: CONTEXT,
      history: [],
      prompt: "hi",
    }).catch(() => {});

    expect(turns).toHaveLength(0);
    expect(spies.counted).toHaveLength(1);
    expect(spies.released()).toBe(0);
  });
});

describe("driveAgentTurn turn budget", () => {
  function hangingProvider(): LLMProvider {
    return {
      ...createMockProvider(),
      chat: (request) =>
        new Promise((_resolve, reject) => {
          request.signal?.addEventListener("abort", () => reject(request.signal?.reason), {
            once: true,
          });
        }),
    };
  }

  function budgetDeps(provider: LLMProvider, extra: Partial<AgentLoopDeps>) {
    const turns: EmittedTurn[] = [];
    const counted: TokenUsage[] = [];
    const deps: AgentLoopDeps = {
      provider,
      manifest: MANIFEST,
      catalog: { tools: [], dispatchTable: buildDispatchTable() },
      dispatcher: buildDispatcher(),
      user: USER,
      mode: "approval",
      runId: "run-1",
      emit: async (t) => {
        turns.push(t);
        return `t${turns.length}`;
      },
      startAudit: async () => async () => {},
      countTokens: async (usage) => {
        counted.push(usage);
      },
      ...extra,
    };
    return { deps, turns, counted };
  }

  it("ends a hanging round with its own error turn and settles the round", async () => {
    const { deps, turns, counted } = budgetDeps(hangingProvider(), { turnBudgetMs: 20 });

    await driveAgentTurn(deps, { context: CONTEXT, history: [], prompt: "hi" });

    expect(turns).toHaveLength(1);
    expect(turns[0]?.payload).toMatchObject({
      kind: "error",
      reason: AGENT_REASONS.turnBudgetExceeded,
    });
    // The request had left, so the round is booked like any other cut call.
    expect(counted).toHaveLength(1);
  });

  it("a gone consumer keeps its silent exit while the budget is also spent", async () => {
    const abort = new AbortController();
    // Rejects only once the budget is spent as well, so both reasons to stop are true.
    const slowToCancel: LLMProvider = {
      ...createMockProvider(),
      chat: (request) =>
        new Promise((_resolve, reject) => {
          request.signal?.addEventListener(
            "abort",
            () => setTimeout(() => reject(request.signal?.reason), 40),
            { once: true },
          );
        }),
    };
    const { deps, turns } = budgetDeps(slowToCancel, {
      turnBudgetMs: 20,
      signal: abort.signal,
    });
    setTimeout(() => abort.abort(), 5);

    await driveAgentTurn(deps, { context: CONTEXT, history: [], prompt: "hi" }).catch(() => {});

    expect(turns).toHaveLength(0);
  });

  it("checks the budget before a new round", async () => {
    const provider = createMockProvider();
    provider.scriptToolCall(QUERY_TOOL, { id: "w1" });
    const { deps, turns } = budgetDeps(provider, {
      turnBudgetMs: 200,
      catalog: { tools: [], dispatchTable: buildDispatchTable() },
      dispatcher: {
        query: async () => {
          await new Promise((resolve) => setTimeout(resolve, 300));
          return { id: "w1" };
        },
        write: async (): Promise<WriteResult> => ({ isSuccess: true, data: { id: "w1" } }),
      },
    });
    // The tool call outlasts the budget, so the second round must not start.
    await driveAgentTurn(deps, { context: CONTEXT, history: [], prompt: "hi" });

    expect(provider.requests).toHaveLength(1);
    expect(turns.at(-1)?.payload).toMatchObject({
      kind: "error",
      reason: AGENT_REASONS.turnBudgetExceeded,
    });
  });
});
