import { createMockProvider } from "@cosmicdrift/kumiko-ai-foundation";
import type {
  AgentManifest,
  ToolDispatchDescriptor,
} from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import type { SessionUser, WriteResult } from "@cosmicdrift/kumiko-framework/engine";
import { type AgentLoopDeps, driveAgentTurn, type EmittedTurn } from "../agent-loop.ts";
import type { AgentConsequence, AgentContext } from "../types.ts";

export const USER: SessionUser = { id: "user-1", tenantId: "tenant-1", roles: ["User"] };

export const MANIFEST: AgentManifest = {
  builtForRoles: ["User"],
  features: [],
  entities: [],
  handlers: [],
  screens: [],
  navs: [],
  workspaces: [],
  tenantSettings: { locale: "en" },
};

export const CONTEXT: AgentContext = { workspaceId: "ws-1", locale: "en" };

export const QUERY_TOOL = "get_widget";
export const WRITE_TOOL = "update_widget";
export const ASK_USER_TOOL = "ask_user";
export const NAVIGATE_TOOL = "navigate";
export const UNKNOWN_TOOL = "delete_universe";
export const MID_RISK_QUERY_TOOL = "dry_run_widget";
export const HIGH_RISK_QUERY_TOOL = "purge_widget_history";

export function buildDispatchTable(): ReadonlyMap<string, ToolDispatchDescriptor> {
  return new Map<string, ToolDispatchDescriptor>([
    [
      QUERY_TOOL,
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
      WRITE_TOOL,
      { kind: "server", op: "write", qn: "widget:write:update", risk: "mid", entity: "widget" },
    ],
    [MID_RISK_QUERY_TOOL, { kind: "server", op: "query", qn: "widget:query:dry-run", risk: "mid" }],
    [
      HIGH_RISK_QUERY_TOOL,
      { kind: "server", op: "query", qn: "widget:query:purge-history", risk: "high" },
    ],
    [ASK_USER_TOOL, { kind: "client", op: "ask_user" }],
    [
      NAVIGATE_TOOL,
      {
        kind: "client",
        op: "navigate",
        entityScreens: new Map(),
        screenIds: new Set(["widget-list"]),
      },
    ],
  ]);
}

export const CREATE_TOOL = "create_widget";
export const START_TOOL = "start_widget";
export const START_QN = "widget:write:start";
export const START_CONSEQUENCE = {
  kinds: ["public"],
  text: "The widget goes live.",
  confirmLabel: "Start widget",
} as const satisfies AgentConsequence;

export function planDispatchTable(): ReadonlyMap<string, ToolDispatchDescriptor> {
  return new Map<string, ToolDispatchDescriptor>([
    ...buildDispatchTable(),
    [
      CREATE_TOOL,
      { kind: "server", op: "write", qn: "widget:write:create", risk: "low", entity: "widget" },
    ],
    [START_TOOL, { kind: "server", op: "write", qn: START_QN, risk: "mid", entity: "widget" }],
  ]);
}

export async function runPlan(
  toolCalls: readonly { readonly id: string; readonly name: string; readonly input: object }[],
  options: {
    readonly mode?: AgentLoopDeps["mode"];
    readonly decisionFor?: AgentLoopDeps["decisionFor"];
    readonly openSteps?: AgentLoopDeps["openSteps"];
  } = {},
) {
  const provider = createMockProvider();
  provider.script({
    text: "Add the widget",
    toolCalls: toolCalls.map((call) => ({ ...call, input: { ...call.input } })),
    usage: { inputTokens: 1, outputTokens: 1 },
    stopReason: "tool_use",
  });
  provider.script({
    text: "Done.",
    toolCalls: [],
    usage: { inputTokens: 1, outputTokens: 1 },
    stopReason: "end_turn",
  });
  const turns: EmittedTurn[] = [];
  const notedInputs: unknown[] = [];
  const queryInputs: unknown[] = [];
  let writeCount = 0;
  await driveAgentTurn(
    {
      provider,
      manifest: MANIFEST,
      catalog: { tools: [], dispatchTable: planDispatchTable() },
      dispatcher: {
        query: async (_type, payload) => {
          queryInputs.push(payload);
          return {};
        },
        write: async (): Promise<WriteResult> => {
          writeCount += 1;
          return { isSuccess: true, data: { id: "w1", version: 1 } };
        },
      },
      user: USER,
      mode: options.mode ?? "approval",
      ...(options.decisionFor !== undefined && { decisionFor: options.decisionFor }),
      ...(options.openSteps !== undefined && { openSteps: options.openSteps }),
      notesFor: async (call) => {
        notedInputs.push(call.input);
        return call.handlerQn === START_QN ? { consequence: START_CONSEQUENCE } : undefined;
      },
      runId: "run-1",
      emit: async (t) => {
        turns.push(t);
        return `t${turns.length}`;
      },
      startAudit: async () => async () => {},
      countTokens: async () => {},
    },
    { context: CONTEXT, history: [], prompt: "add a widget" },
  );
  const proposal = turns.find((t) => t.payload.kind === "proposal")?.payload;
  return {
    turns,
    notedInputs,
    queryInputs,
    writeCount,
    proposal: proposal?.kind === "proposal" ? proposal : undefined,
  };
}
