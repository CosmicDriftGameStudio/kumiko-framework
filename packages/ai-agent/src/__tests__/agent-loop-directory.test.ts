// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
import { beforeEach, describe, expect, it } from "bun:test";
import {
  createMockProvider,
  type MockProvider,
  type ToolCall,
} from "@cosmicdrift/kumiko-ai-foundation";
import type {
  AgentManifest,
  ToolCatalog,
  ToolDispatchDescriptor,
} from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import type { SessionUser, WriteResult } from "@cosmicdrift/kumiko-framework/engine";
import { type AgentLoopDeps, driveAgentTurn, type EmittedTurn } from "../agent-loop.ts";
import { visibleTranscriptTurns } from "../lib/proposal-outcome.ts";
import { AGENT_REASONS, type AgentTurn } from "../types.ts";

const USER: SessionUser = { id: "user-1", tenantId: "tenant-1", roles: ["User"] };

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

const CATALOG: ToolCatalog = {
  tools: [
    { name: "navigate", description: "Open a screen.", inputSchema: { type: "object" } },
    { name: "ask_user", description: "Ask the user.", inputSchema: { type: "object" } },
    {
      name: "get_widget",
      description: "Reads a widget.",
      inputSchema: { type: "object", properties: { id: { type: "string" } } },
    },
    {
      name: "update_widget",
      description: "Updates a widget.",
      inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
    },
  ],
  dispatchTable: new Map<string, ToolDispatchDescriptor>([
    [
      "navigate",
      { kind: "client", op: "navigate", entityScreens: new Map(), screenIds: new Set() },
    ],
    ["ask_user", { kind: "client", op: "ask_user" }],
    [
      "get_widget",
      {
        kind: "server",
        op: "query",
        qn: "widget:query:detail",
        risk: "low",
        entity: "widget",
        detail: true,
      },
    ],
    [
      "update_widget",
      { kind: "server", op: "write", qn: "widget:write:update", risk: "mid", entity: "widget" },
    ],
  ]),
};

type Harness = {
  readonly turns: EmittedTurn[];
  readonly audited: string[];
  readonly writes: unknown[];
  readonly deps: AgentLoopDeps;
};

function harness(provider: MockProvider): Harness {
  const turns: EmittedTurn[] = [];
  const audited: string[] = [];
  const writes: unknown[] = [];
  const deps: AgentLoopDeps = {
    provider,
    manifest: MANIFEST,
    catalog: CATALOG,
    dispatcher: {
      query: async () => ({ id: "w1", name: "Widget One" }),
      write: async (): Promise<WriteResult> => {
        writes.push(true);
        return { isSuccess: true, data: { id: "w1", version: 2 } };
      },
    },
    user: USER,
    mode: "approval",
    runId: "run-1",
    emit: async (turn) => {
      turns.push(turn);
      return `t${turns.length}`;
    },
    startAudit: async (row) => {
      audited.push(row.toolName);
      return async () => {};
    },
    countTokens: async () => {},
  };
  return { turns, audited, writes, deps };
}

const USAGE = { inputTokens: 1, outputTokens: 1 };

function runAction(id: string, name: string, input: Record<string, unknown>): ToolCall {
  return { id, name: "run_action", input: { name, input } };
}

describe("driveAgentTurn in directory mode", () => {
  let provider: MockProvider;

  beforeEach(() => {
    provider = createMockProvider();
  });

  it("an answer cut off at the token limit runs and proposes none of its calls", async () => {
    provider.script({
      text: "",
      toolCalls: [
        runAction("c1", "demo__query__widget__detail", { id: "w1" }),
        runAction("c2", "demo__write__widget__update", { id: "w1", name: "New" }),
      ],
      usage: USAGE,
      stopReason: "max_tokens",
    });
    const { turns, audited, writes, deps } = harness(provider);

    await driveAgentTurn(deps, { history: [], prompt: "rename" });

    expect(turns).toMatchObject([
      { kind: "error", payload: { reason: AGENT_REASONS.providerError } },
    ]);
    expect(audited).toEqual([]);
    expect(writes).toEqual([]);
  });

  it("an answer cut off before any text or call ends as an error, a cut-off text stays an answer", async () => {
    provider.script({ text: "", toolCalls: [], usage: USAGE, stopReason: "max_tokens" });
    const empty = harness(provider);
    await driveAgentTurn(empty.deps, { history: [], prompt: "rename" });
    expect(empty.turns).toMatchObject([
      { kind: "error", payload: { reason: AGENT_REASONS.providerError } },
    ]);

    provider.script({ text: "Half an ans", toolCalls: [], usage: USAGE, stopReason: "max_tokens" });
    const partial = harness(provider);
    await driveAgentTurn(partial.deps, { history: [], prompt: "explain" });
    expect(partial.turns.map((turn) => turn.kind)).not.toContain("error");
  });

  it("run_action on a read runs as the real tool, and the next round replays it as run_action with unchanged tools", async () => {
    provider.script({
      text: "",
      toolCalls: [runAction("c1", "get_widget", { id: "w1" })],
      usage: USAGE,
      stopReason: "tool_use",
    });
    provider.script({ text: "Widget One", toolCalls: [], usage: USAGE, stopReason: "end_turn" });
    const { turns, audited, deps } = harness(provider);

    await driveAgentTurn(deps, { history: [], prompt: "what is w1?" });

    expect(turns[0]?.payload).toMatchObject({
      kind: "tool",
      toolName: "get_widget",
      handlerQn: "widget:query:detail",
      input: { id: "w1" },
      ok: true,
    });
    expect(audited).toEqual(["get_widget"]);
    const [first, second] = provider.requests;
    expect(second?.tools).toEqual(first?.tools);
    expect(first?.tools?.map((tool) => tool.name)).toEqual([
      "navigate",
      "ask_user",
      "describe_action",
      "run_action",
    ]);
    const replayedToolUse = second?.cacheable
      .flatMap((message) => (typeof message.content === "string" ? [] : message.content))
      .find((block) => block.type === "tool_use");
    expect(replayedToolUse).toEqual({
      type: "tool_use",
      id: "c1",
      name: "run_action",
      input: { name: "get_widget", input: { id: "w1" } },
    });
  });

  it("the prompt carries one directory line per action", async () => {
    provider.script({ text: "ok", toolCalls: [], usage: USAGE, stopReason: "end_turn" });
    const { deps } = harness(provider);

    await driveAgentTurn(deps, { history: [], prompt: "hi" });

    const directory = provider.requests[0]?.cacheable
      .map((message) => String(message.content))
      .find((content) => content.startsWith("ACTION DIRECTORY"));
    expect(directory?.split("\n").slice(1)).toEqual([
      "- get_widget (read): Reads a widget.",
      "- update_widget (write): Updates a widget.",
    ]);
  });

  it("describe_action is answered locally; the real writes become one proposal with a bound step reference", async () => {
    provider.script({
      text: "",
      toolCalls: [
        { id: "d1", name: "describe_action", input: { name: "update_widget" } },
        runAction("a", "update_widget", { id: "w1", name: "A" }),
        runAction("b", "update_widget", { id: "$step2.id", name: "B" }),
      ],
      usage: USAGE,
      stopReason: "tool_use",
    });
    const { turns, audited, writes, deps } = harness(provider);

    await driveAgentTurn(deps, { history: [], prompt: "rename twice" });

    expect(turns.map((turn) => turn.kind)).toEqual(["tool", "proposal"]);
    expect(turns[0]?.payload).toMatchObject({
      kind: "tool",
      toolName: "describe_action",
      toolCallId: "d1",
      ok: true,
      data: { name: "update_widget", inputSchema: CATALOG.tools[3]?.inputSchema },
    });
    expect(turns[0]?.payload).not.toHaveProperty("handlerQn");
    const proposal = turns[1]?.payload;
    if (proposal?.kind !== "proposal") throw new Error("expected proposal");
    expect(proposal.calls.map((call) => [call.toolCallId, call.toolName, call.input])).toEqual([
      ["a", "update_widget", { id: "w1", name: "A" }],
      ["b", "update_widget", { id: "$result:a", name: "B" }],
    ]);
    expect(audited).toEqual([]);
    expect(writes).toEqual([]);
  });

  it("confidence and unsure of run_action reach the proposal call, validated; a step without them carries none", async () => {
    provider.script({
      text: "",
      toolCalls: [
        {
          id: "a",
          name: "run_action",
          input: {
            name: "update_widget",
            input: { id: "w1", name: "A" },
            confidence: 4,
            unsure: `  ${"x".repeat(200)}  `,
          },
        },
        {
          id: "b",
          name: "run_action",
          input: {
            name: "update_widget",
            input: { id: "w2", name: "B" },
            confidence: Number.NaN,
            unsure: "   ",
          },
        },
        runAction("c", "update_widget", { id: "w3", name: "C" }),
      ],
      usage: USAGE,
      stopReason: "tool_use",
    });
    const { turns, deps } = harness(provider);

    await driveAgentTurn(deps, { history: [], prompt: "rename" });

    const proposal = turns[0]?.payload;
    if (proposal?.kind !== "proposal") throw new Error("expected proposal");
    const [first, second, third] = proposal.calls;
    expect(first).toMatchObject({ confidence: 1, unsure: `${"x".repeat(120)}…` });
    expect(second).not.toHaveProperty("confidence");
    expect(second).not.toHaveProperty("unsure");
    expect(third).not.toHaveProperty("confidence");
  });

  it("a required field the call leaves out is listed on the proposal call", async () => {
    provider.script({
      text: "",
      toolCalls: [runAction("a", "update_widget", { name: "A" })],
      usage: USAGE,
      stopReason: "tool_use",
    });
    const { turns, deps } = harness(provider);

    await driveAgentTurn(deps, { history: [], prompt: "rename" });

    const proposal = turns[0]?.payload;
    if (proposal?.kind !== "proposal") throw new Error("expected proposal");
    expect(proposal.calls[0]?.missingRequired).toEqual(["id"]);
  });

  it("a describe-only response continues with another round, and its turns stay out of the transcript", async () => {
    provider.script({
      text: "",
      toolCalls: [{ id: "d1", name: "describe_action", input: { name: "nope" } }],
      usage: USAGE,
      stopReason: "tool_use",
    });
    provider.script({ text: "Done", toolCalls: [], usage: USAGE, stopReason: "end_turn" });
    const { turns, deps } = harness(provider);

    await driveAgentTurn(deps, { history: [], prompt: "hi" });

    expect(turns.map((turn) => turn.kind)).toEqual(["tool", "text"]);
    expect(turns[0]?.payload).toMatchObject({
      toolName: "describe_action",
      ok: false,
      error: "No action with this name is available.",
    });
    const stored: AgentTurn[] = turns.map((turn, index) => ({
      id: `t${index}`,
      conversationId: "conv",
      seq: index + 1,
      role: turn.role,
      kind: turn.kind,
      payload: turn.payload,
    }));
    expect(visibleTranscriptTurns(stored).map((turn) => turn.kind)).toEqual(["text"]);
    expect(provider.requests).toHaveLength(2);
  });

  it("an unknown action name ends the run with a name-independent error turn and runs nothing", async () => {
    provider.script({
      text: "",
      toolCalls: [runAction("c1", "delete_universe", {})],
      usage: USAGE,
      stopReason: "tool_use",
    });
    const { turns, audited, deps } = harness(provider);

    await driveAgentTurn(deps, { history: [], prompt: "hi" });

    expect(turns.map((turn) => turn.payload)).toEqual([
      {
        kind: "error",
        reason: AGENT_REASONS.toolNotAllowed,
        message: "The requested action is not available.",
      },
    ]);
    expect(audited).toEqual([]);
  });

  it.each([
    ["malformed input", {}],
    ["a nested run_action", { name: "run_action", input: {} }],
  ])(
    "a leftover run_action (%s) is unknown even when the catalog has a tool of that name, and nothing is dispatched",
    async (_label, input) => {
      provider.script({
        text: "",
        toolCalls: [{ id: "c1", name: "run_action", input }],
        usage: USAGE,
        stopReason: "tool_use",
      });
      const { turns, audited, writes, deps } = harness(provider);
      const collidingCatalog: ToolCatalog = {
        ...CATALOG,
        dispatchTable: new Map<string, ToolDispatchDescriptor>([
          ...CATALOG.dispatchTable,
          [
            "run_action",
            { kind: "server", op: "write", qn: "run:write:action", risk: "mid", entity: "run" },
          ],
        ]),
      };

      await driveAgentTurn({ ...deps, catalog: collidingCatalog }, { history: [], prompt: "hi" });

      expect(turns.map((turn) => turn.payload)).toEqual([
        {
          kind: "error",
          reason: AGENT_REASONS.toolNotAllowed,
          message: "The requested action is not available.",
        },
      ]);
      expect(audited).toEqual([]);
      expect(writes).toEqual([]);
    },
  );
});
