import { describe, expect, it } from "bun:test";
import {
  createMockProvider,
  type LLMProvider,
  type TokenUsage,
} from "@cosmicdrift/kumiko-ai-foundation";
import type { ToolDispatcher } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import type { WriteResult } from "@cosmicdrift/kumiko-framework/engine";
import { type AgentLoopDeps, driveAgentTurn, type EmittedTurn } from "../agent-loop.ts";
import { AGENT_REASONS } from "../types.ts";
import {
  buildDispatchTable,
  CONTEXT,
  MANIFEST,
  QUERY_TOOL,
  USER,
} from "./agent-loop-test-helpers.ts";

function buildDispatcher(): ToolDispatcher {
  return {
    query: async () => ({ id: "w1", name: "Widget One" }),
    write: async (): Promise<WriteResult> => ({ isSuccess: true, data: { id: "w1", version: 2 } }),
  };
}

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
