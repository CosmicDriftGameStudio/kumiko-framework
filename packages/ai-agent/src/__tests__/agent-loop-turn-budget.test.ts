import { describe, expect, it } from "bun:test";
import {
  createMockProvider,
  type LLMProvider,
  type TokenUsage,
} from "@cosmicdrift/kumiko-ai-foundation";
import { type AgentLoopDeps, driveAgentTurn, type EmittedTurn } from "../agent-loop.ts";
import { AGENT_REASONS } from "../types.ts";
import {
  buildDispatchTable,
  CONTEXT,
  MANIFEST,
  QUERY_TOOL,
  USER,
} from "./agent-loop-test-helpers.ts";

const BUDGET_ERROR = { kind: "error", reason: AGENT_REASONS.turnBudgetExceeded };

/** Never answers; an abort rejects the call after `rejectDelayMs`. */
const hangingProvider = (rejectDelayMs = 0): LLMProvider => ({
  ...createMockProvider(),
  chat: ({ signal }) =>
    new Promise((_resolve, reject) => {
      const rejectLater = () => setTimeout(() => reject(signal?.reason), rejectDelayMs);
      signal?.addEventListener("abort", rejectLater, { once: true });
    }),
});

function run(provider: LLMProvider, extra: Partial<AgentLoopDeps>) {
  const turns: EmittedTurn[] = [];
  const counted: TokenUsage[] = [];
  const deps: AgentLoopDeps = {
    provider,
    manifest: MANIFEST,
    catalog: { tools: [], dispatchTable: buildDispatchTable() },
    dispatcher: {
      query: async () => {
        await Bun.sleep(300);
        return { id: "w1" };
      },
      write: async () => ({ isSuccess: true, data: {} }),
    },
    user: USER,
    mode: "approval",
    runId: "run-1",
    emit: async (turn) => `t${turns.push(turn)}`,
    startAudit: async () => async () => {},
    countTokens: async (usage) => void counted.push(usage),
    ...extra,
  };
  const finished = driveAgentTurn(deps, { context: CONTEXT, history: [], prompt: "hi" });
  return { turns, counted, finished };
}

describe("driveAgentTurn turn budget", () => {
  it("ends a hanging round with its own error turn and settles the round", async () => {
    const { turns, counted, finished } = run(hangingProvider(), { turnBudgetMs: 20 });
    await finished;
    expect(turns).toMatchObject([{ payload: BUDGET_ERROR }]);
    // The request had left, so the round is booked like any other cut call.
    expect(counted).toHaveLength(1);
  });

  it("a gone consumer keeps its silent exit while the budget is also spent", async () => {
    const abort = new AbortController();
    setTimeout(() => abort.abort(), 5);
    // Rejects only once the budget is spent as well, so both reasons to stop are true.
    const budget = { turnBudgetMs: 20, signal: abort.signal };
    const { turns, finished } = run(hangingProvider(40), budget);
    await finished.catch(() => {});
    expect(turns).toHaveLength(0);
  });

  it("checks the budget before a new round", async () => {
    const provider = createMockProvider();
    provider.scriptToolCall(QUERY_TOOL, { id: "w1" });
    // The tool call outlasts the budget, so the second round must not start.
    const { turns, finished } = run(provider, { turnBudgetMs: 200 });
    await finished;
    expect(provider.requests).toHaveLength(1);
    expect(turns.at(-1)?.payload).toMatchObject(BUDGET_ERROR);
  });
});
