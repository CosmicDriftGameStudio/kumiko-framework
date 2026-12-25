// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
import { beforeEach, describe, expect, it } from "bun:test";
import { createMockProvider, type MockProvider } from "@cosmicdrift/kumiko-ai-foundation";
import type {
  AgentManifest,
  ToolDispatchDescriptor,
  ToolDispatcher,
} from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import type { SessionUser, WriteResult } from "@cosmicdrift/kumiko-framework/engine";
import { type AgentLoopDeps, driveAgentTurn, type EmittedTurn } from "../agent-loop.ts";
import type { AgentContext, ToolTurnPayload } from "../types.ts";
import { MAX_LINKABLE_RECORDS } from "../written-records.ts";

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
const READ_TOOL = "list_tickets";
const ANNOUNCEMENT = "I changed the reply in the plan.";
const READ_TICKET_ID = "11111111-1111-4111-8111-111111111111";
const INVENTED_TICKET_ID = "22222222-2222-4222-8222-222222222222";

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
    READ_TOOL,
    {
      kind: "server",
      op: "query",
      qn: "ticket:query:ticket:list",
      risk: "low",
    } satisfies ToolDispatchDescriptor,
  ],
]);

const dispatcher: ToolDispatcher = {
  query: async () => ({ rows: [{ id: READ_TICKET_ID }] }),
  write: async (): Promise<WriteResult> => ({ isSuccess: true, data: { id: "reply-1" } }),
};

describe("driveAgentTurn with text next to a tool call", () => {
  let provider: MockProvider;
  let turns: EmittedTurn[];

  beforeEach(() => {
    provider = createMockProvider();
    turns = [];
  });

  function depsWith(overrides: Partial<AgentLoopDeps> = {}): AgentLoopDeps {
    return {
      provider,
      manifest: MANIFEST,
      catalog: { tools: [], dispatchTable: DISPATCH_TABLE },
      dispatcher,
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

  const toolPayloads = (): ToolTurnPayload[] =>
    turns.flatMap((turn) => (turn.payload.kind === "tool" ? [turn.payload] : []));

  function scriptToolCallWithText(text: string, tool: string): void {
    provider.script({
      text,
      toolCalls: [{ id: `call-${tool}`, name: tool, input: {} }],
      usage: { inputTokens: 0, outputTokens: 0 },
      stopReason: "tool_use",
    });
  }

  it("keeps the text on the tool turn and replays it before the tool_use block", async () => {
    scriptToolCallWithText(ANNOUNCEMENT, PROPOSAL_TOOL);
    provider.script({
      text: "Done.",
      toolCalls: [],
      usage: { inputTokens: 0, outputTokens: 0 },
      stopReason: "end_turn",
    });

    await driveAgentTurn(depsWith(), { context: CONTEXT, history: [], prompt: "adjust" });

    expect(toolPayloads()).toMatchObject([{ ok: true, leadText: ANNOUNCEMENT }]);
    expect(turns.map((turn) => turn.kind)).toEqual(["tool", "text"]);
    const replayed = provider.requests[1]?.cacheable.find(
      (message) =>
        message.role === "assistant" &&
        Array.isArray(message.content) &&
        message.content.some((block) => block.type === "tool_use"),
    );
    expect(replayed?.content).toEqual([
      { type: "text", text: ANNOUNCEMENT },
      expect.objectContaining({ type: "tool_use", id: "call-adjust_plan" }),
    ]);
  });

  it("puts a read tool's text on its turn as well", async () => {
    scriptToolCallWithText("Let me look that up.", READ_TOOL);
    provider.script({
      text: "Found it.",
      toolCalls: [],
      usage: { inputTokens: 0, outputTokens: 0 },
      stopReason: "end_turn",
    });

    await driveAgentTurn(depsWith(), { context: CONTEXT, history: [], prompt: "which tickets" });

    expect(toolPayloads()).toMatchObject([{ leadText: "Let me look that up." }]);
  });

  it("links a record the run's own read returned, and strips an invented one", async () => {
    provider.scriptToolCall(READ_TOOL, {});
    provider.script({
      text: `See [Ticket 02/2026](record:ticket/${READ_TICKET_ID}) and [Other](record:ticket/${INVENTED_TICKET_ID}).`,
      toolCalls: [],
      usage: { inputTokens: 0, outputTokens: 0 },
      stopReason: "end_turn",
    });

    await driveAgentTurn(
      depsWith({
        readRecordsOf: (payload) =>
          payload.handlerQn === "ticket:query:ticket:list" &&
          typeof payload.data === "object" &&
          payload.data !== null &&
          "rows" in payload.data &&
          Array.isArray(payload.data.rows)
            ? [{ entity: "ticket", id: READ_TICKET_ID }]
            : [],
      }),
      { context: CONTEXT, history: [], prompt: "which tickets" },
    );

    const answer = turns.at(-1)?.payload;
    expect(answer).toMatchObject({ kind: "text" });
    expect(answer && "text" in answer ? answer.text : "").toBe(
      `See [Ticket 02/2026](record:ticket/${READ_TICKET_ID}) and Other.`,
    );
  });

  it("keeps the run's own read linkable when the history already filled the link budget", async () => {
    provider.scriptToolCall(READ_TOOL, {});
    provider.script({
      text: `See [Ticket 02/2026](record:ticket/${READ_TICKET_ID}).`,
      toolCalls: [],
      usage: { inputTokens: 0, outputTokens: 0 },
      stopReason: "end_turn",
    });
    const fullFromHistory = new Set(
      Array.from({ length: MAX_LINKABLE_RECORDS }, (_, index) => `ticket/old-${index}`),
    );

    await driveAgentTurn(
      depsWith({
        answerLinks: { userUrls: new Set(), recordKeys: fullFromHistory },
        readRecordsOf: () => [{ entity: "ticket", id: READ_TICKET_ID }],
      }),
      { context: CONTEXT, history: [], prompt: "which tickets" },
    );

    const answer = turns.at(-1)?.payload;
    expect(answer && "text" in answer ? answer.text : "").toBe(
      `See [Ticket 02/2026](record:ticket/${READ_TICKET_ID}).`,
    );
  });

  it("keeps a record the run reads again when newer reads overflow the link budget", async () => {
    provider.scriptToolCall(READ_TOOL, {});
    provider.script({
      text: `See [Ticket 02/2026](record:ticket/${READ_TICKET_ID}).`,
      toolCalls: [],
      usage: { inputTokens: 0, outputTokens: 0 },
      stopReason: "end_turn",
    });
    const fullFromHistory = new Set([
      `ticket/${READ_TICKET_ID}`,
      ...Array.from({ length: MAX_LINKABLE_RECORDS - 1 }, (_, index) => `ticket/old-${index}`),
    ]);

    await driveAgentTurn(
      depsWith({
        answerLinks: { userUrls: new Set(), recordKeys: fullFromHistory },
        readRecordsOf: () => [
          { entity: "ticket", id: READ_TICKET_ID },
          { entity: "ticket", id: "newer-read" },
        ],
      }),
      { context: CONTEXT, history: [], prompt: "which tickets" },
    );

    const answer = turns.at(-1)?.payload;
    expect(answer && "text" in answer ? answer.text : "").toBe(
      `See [Ticket 02/2026](record:ticket/${READ_TICKET_ID}).`,
    );
  });
});
