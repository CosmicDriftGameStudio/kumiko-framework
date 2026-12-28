// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
import { beforeEach, describe, expect, it } from "bun:test";
import { createMockProvider, type MockProvider } from "@cosmicdrift/kumiko-ai-foundation";
import type {
  AgentManifest,
  ToolCatalog,
  ToolDispatchDescriptor,
  ToolDispatcher,
} from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import type { SessionUser, WriteResult } from "@cosmicdrift/kumiko-framework/engine";
import type { Logger } from "@cosmicdrift/kumiko-framework/logging";
import {
  type AgentLoopDeps,
  driveAgentTurn,
  type EmittedTurn,
  withoutApprovalRequiredToolsInReadOnly,
} from "../agent-loop.ts";
import { AGENT_REASONS, type AgentContext, type ToolTurnPayload } from "../types.ts";

const USER: SessionUser = { id: "user-1", tenantId: "tenant-1", roles: ["User"] };
const CONTEXT: AgentContext = { workspaceId: "ws-1", locale: "en" };
const MANIFEST: AgentManifest = {
  builtForRoles: ["User"],
  features: [],
  entities: [],
  handlers: [],
  screens: [],
  navs: [],
  workspaces: [],
  tenantSettings: { locale: "en" },
};
const PROPOSAL_TOOL = "adjust_plan";
const PLAIN_WRITE_TOOL = "update_widget";

const DISPATCH_TABLE: ReadonlyMap<string, ToolDispatchDescriptor> = new Map([
  [
    PROPOSAL_TOOL,
    {
      kind: "server",
      op: "write",
      qn: "plan:write:adjust",
      risk: "low",
      effect: "proposal",
    } satisfies ToolDispatchDescriptor,
  ],
  [
    PLAIN_WRITE_TOOL,
    {
      kind: "server",
      op: "write",
      qn: "widget:write:update",
      risk: "low",
    } satisfies ToolDispatchDescriptor,
  ],
]);

const log: Logger = {
  debug: () => {},
  info: () => {},
  error: () => {},
  warn: () => {},
  child: () => log,
};

function buildDispatcher(onWrite: () => void): ToolDispatcher {
  return {
    query: async () => ({}),
    write: async (): Promise<WriteResult> => {
      onWrite();
      return { isSuccess: true, data: { id: "reply-1", version: 2 } };
    },
  };
}

function toolPayloadsOf(turns: readonly EmittedTurn[]): ToolTurnPayload[] {
  return turns.flatMap((turn) => (turn.payload.kind === "tool" ? [turn.payload] : []));
}

describe("driveAgentTurn with a proposal-effect write", () => {
  let provider: MockProvider;
  let turns: EmittedTurn[];
  let writes: number;

  beforeEach(() => {
    provider = createMockProvider();
    turns = [];
    writes = 0;
  });

  function depsWith(overrides: Partial<AgentLoopDeps>): AgentLoopDeps {
    return {
      provider,
      manifest: MANIFEST,
      catalog: { tools: [], dispatchTable: DISPATCH_TABLE },
      dispatcher: buildDispatcher(() => {
        writes += 1;
      }),
      user: USER,
      mode: "approval",
      runId: "run-1",
      emit: async (turn) => {
        turns.push(turn);
        return `t${turns.length}`;
      },
      startAudit: async () => async () => {},
      countTokens: async () => {},
      ...overrides,
    };
  }

  it("dispatches at once, marks the tool turn with the effect and labels the record", async () => {
    provider.scriptToolCall(PROPOSAL_TOOL, { id: "reply-1", text: "Hello" });

    await driveAgentTurn(
      depsWith({
        labelProposalChange: { labelRecord: async () => "Reply to Anna Schneider", log },
      }),
      { context: CONTEXT, history: [], prompt: "adjust the plan" },
    );

    expect(writes).toBe(1);
    expect(turns.some((turn) => turn.kind === "proposal")).toBe(false);
    expect(toolPayloadsOf(turns)).toMatchObject([
      { ok: true, effect: "proposal", recordLabel: "Reply to Anna Schneider" },
    ]);
  });

  it("emits the turn without a label when the label lookup fails", async () => {
    provider.scriptToolCall(PROPOSAL_TOOL, { id: "reply-1", text: "Hello" });

    await driveAgentTurn(
      depsWith({
        labelProposalChange: {
          labelRecord: async () => {
            throw new Error("lookup down");
          },
          log,
        },
      }),
      { context: CONTEXT, history: [], prompt: "adjust the plan" },
    );

    const [payload] = toolPayloadsOf(turns);
    expect(payload).toMatchObject({ ok: true, effect: "proposal" });
    expect(payload?.recordLabel).toBeUndefined();
  });

  it("a write without the effect still becomes a proposal and is never labeled", async () => {
    provider.scriptToolCall(PLAIN_WRITE_TOOL, { id: "w1", name: "New name" });
    let labelCalls = 0;

    await driveAgentTurn(
      depsWith({
        labelProposalChange: {
          labelRecord: async () => {
            labelCalls += 1;
            return "x";
          },
          log,
        },
      }),
      { context: CONTEXT, history: [], prompt: "rename it" },
    );

    expect(writes).toBe(0);
    expect(turns.map((turn) => turn.kind)).toEqual(["proposal"]);
    expect(labelCalls).toBe(0);
  });

  it("in read-only mode a proposal write is not dispatched and answers toolNotAllowed", async () => {
    provider.scriptToolCall(PROPOSAL_TOOL, { id: "reply-1", text: "Hello" });

    await driveAgentTurn(depsWith({ mode: "read-only" }), {
      context: CONTEXT,
      history: [],
      prompt: "adjust the plan",
    });

    expect(writes).toBe(0);
    expect(turns).toHaveLength(1);
    expect(turns[0]?.payload).toMatchObject({
      kind: "error",
      reason: AGENT_REASONS.toolNotAllowed,
    });
  });

  it("a question from a write that runs before the proposal ends the run without a proposal", async () => {
    const askUser = { question: "Which plan?", options: ["A", "B"] };
    provider.script({
      text: "",
      toolCalls: [
        { id: "c1", name: PROPOSAL_TOOL, input: { id: "reply-1" } },
        { id: "c2", name: PLAIN_WRITE_TOOL, input: { id: "w1" } },
      ],
      usage: { inputTokens: 0, outputTokens: 0 },
      stopReason: "tool_use",
    });

    await driveAgentTurn(
      depsWith({
        dispatcher: {
          query: async () => ({}),
          write: async (): Promise<WriteResult> => ({ isSuccess: true, data: { askUser } }),
        },
      }),
      { context: CONTEXT, history: [], prompt: "adjust and rename" },
    );

    expect(turns.map((turn) => turn.kind)).toEqual(["tool", "clarify"]);
  });

  it.each(["approval", "edit"] as const)(
    "a proposal write carrying an attachment label waits for approval in %s mode",
    async (mode) => {
      provider.scriptToolCall(PROPOSAL_TOOL, { id: "reply-1", file: "attachment:1" });

      await driveAgentTurn(
        depsWith({ mode, decisionFor: () => "always", carriesAttachmentLabel: () => true }),
        { context: CONTEXT, history: [], prompt: "use the file" },
      );

      expect(writes).toBe(0);
      expect(turns.map((turn) => turn.kind)).toEqual(["proposal"]);
      // An "always" rule never skips such a call, so none is offered.
      expect(turns[0]?.payload).not.toHaveProperty("alwaysApprovable");
    },
  );
});

describe("withoutApprovalRequiredToolsInReadOnly with a proposal-effect write", () => {
  const catalog: ToolCatalog = {
    tools: [PROPOSAL_TOOL, PLAIN_WRITE_TOOL].map((name) => ({
      name,
      description: name,
      inputSchema: {},
    })),
    dispatchTable: DISPATCH_TABLE,
  };

  it("drops every server write in read-only mode", () => {
    const filtered = withoutApprovalRequiredToolsInReadOnly(catalog, "read-only");

    expect(filtered.tools).toEqual([]);
    expect([...filtered.dispatchTable.keys()]).toEqual([]);
  });

  it.each(["approval", "edit"] as const)("keeps the writes in %s mode", (mode) => {
    const filtered = withoutApprovalRequiredToolsInReadOnly(catalog, mode);

    expect(filtered.tools.map((tool) => tool.name)).toEqual([PROPOSAL_TOOL, PLAIN_WRITE_TOOL]);
    expect(filtered.dispatchTable.has(PROPOSAL_TOOL)).toBe(true);
  });
});

describe("driveAgentTurn with a write that declares the changed record", () => {
  it("keeps the declared record on the tool turn although the result is reduced to the detail", async () => {
    const provider = createMockProvider();
    const turns: EmittedTurn[] = [];
    provider.scriptToolCall(PROPOSAL_TOOL, { id: "reply-1", text: "Hello" });
    const changedRecord = { entity: "plan-step", id: "step-1", label: "Reply to Anna Schneider" };

    await driveAgentTurn(
      {
        provider,
        manifest: MANIFEST,
        catalog: { tools: [], dispatchTable: DISPATCH_TABLE },
        dispatcher: {
          query: async () => ({}),
          write: async (): Promise<WriteResult> => ({
            isSuccess: true,
            data: { id: "reply-1", changedRecord },
          }),
        },
        user: USER,
        mode: "approval",
        runId: "run-1",
        emit: async (turn) => {
          turns.push(turn);
          return `t${turns.length}`;
        },
        startAudit: async () => async () => {},
        countTokens: async () => {},
      },
      { context: CONTEXT, history: [], prompt: "adjust the plan" },
    );

    expect(toolPayloadsOf(turns)[0]?.data).toMatchObject({ changedRecord });
  });
});
