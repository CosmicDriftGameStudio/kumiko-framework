// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
import { beforeEach, describe, expect, it } from "bun:test";
import { createMockProvider, type MockProvider } from "@cosmicdrift/kumiko-ai-foundation";
import type { ToolDispatchDescriptor } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import { type AgentLoopDeps, driveAgentTurn, type EmittedTurn } from "../agent-loop.ts";
import type { AgentContext } from "../types.ts";
import { MANIFEST, USER } from "./agent-loop-test-helpers.ts";

const NAVIGATE = "navigate";
const USAGE = { inputTokens: 1, outputTokens: 1 };
const ON_LIST: AgentContext = { locale: "en", screenId: "widget-list" };
const ON_DETAIL: AgentContext = { locale: "en", screenId: "widget-detail", recordId: "w1" };

const dispatchTable = new Map<string, ToolDispatchDescriptor>([
  [
    NAVIGATE,
    {
      kind: "client",
      op: "navigate",
      entityScreens: new Map([["widget", "widget-detail"]]),
      screenIds: new Set([
        "widget-list",
        "widget-detail",
        "widgets:screen:widget-list",
        "offer-detail",
        "offers:screen:offer-detail",
      ]),
    },
  ],
]);

describe("navigate on the page the user is already on", () => {
  let provider: MockProvider;
  let turns: EmittedTurn[];

  beforeEach(() => {
    provider = createMockProvider();
    turns = [];
  });

  function scriptNavigate(input: Record<string, unknown>) {
    provider.script({
      text: "",
      toolCalls: [{ id: "call-1", name: NAVIGATE, input }],
      usage: USAGE,
      stopReason: "tool_use",
    });
  }

  function scriptText(text: string) {
    provider.script({ text, toolCalls: [], usage: USAGE, stopReason: "end_turn" });
  }

  async function run(options: { readonly context?: AgentContext; readonly prompt?: string }) {
    const deps: AgentLoopDeps = {
      provider,
      manifest: {
        ...MANIFEST,
        screens: [
          ...MANIFEST.screens,
          { id: "offer-detail", type: "projectionDetail", detailFor: "offer", params: ["offerId"] },
        ],
      },
      catalog: { tools: [], dispatchTable },
      dispatcher: { query: async () => ({}), write: async () => ({ isSuccess: true, data: {} }) },
      user: USER,
      mode: "approval",
      runId: "run-1",
      emit: async (turn) => {
        turns.push(turn);
        return `t${turns.length}`;
      },
      startAudit: async () => async () => {},
      countTokens: async () => {},
    };
    await driveAgentTurn(deps, {
      ...(options.context !== undefined && { context: options.context }),
      history: [],
      ...(options.prompt !== undefined && { prompt: options.prompt }),
    });
  }

  function navigateData(): Record<string, unknown> {
    const payload = turns.find((turn) => turn.payload.kind === "tool")?.payload;
    if (payload?.kind !== "tool" || typeof payload.data !== "object" || payload.data === null) {
      throw new Error("expected a navigate tool turn");
    }
    return { ...payload.data };
  }

  it("another screen ends the run so the client opens it", async () => {
    scriptNavigate({ screenId: "widget-detail" });
    await run({ context: ON_LIST, prompt: "open the detail" });
    expect(provider.requests).toHaveLength(1);
    expect(navigateData()["alreadyOpen"]).toBeUndefined();
  });

  it("the current screen keeps the run going: the result says nothing was opened and the model answers", async () => {
    scriptNavigate({ screenId: "widgets:screen:widget-list" });
    scriptText("This list shows your widgets.");
    await run({ context: ON_LIST, prompt: "what does this view show?" });
    expect(provider.requests).toHaveLength(2);
    const data = navigateData();
    expect(data["alreadyOpen"]).toBe(true);
    expect(data["note"]).toEqual(expect.stringContaining("already on this screen"));
    expect(turns.at(-1)?.payload).toMatchObject({
      kind: "text",
      text: "This list shows your widgets.",
    });
  });

  it("the same screen with a filter is another view", async () => {
    scriptNavigate({ screenId: "widget-list", params: { status: "open" } });
    await run({ context: ON_LIST, prompt: "show the open ones" });
    expect(provider.requests).toHaveLength(1);
    expect(navigateData()["alreadyOpen"]).toBeUndefined();
  });

  it("a record on screen is already open, another record of the same screen is not", async () => {
    scriptNavigate({ entity: "widget", id: "w1" });
    scriptText("This is widget one.");
    await run({ context: ON_DETAIL, prompt: "open widget one" });
    expect(navigateData()["alreadyOpen"]).toBe(true);
    expect(provider.requests).toHaveLength(2);

    turns = [];
    const other = createMockProvider();
    provider = other;
    scriptNavigate({ entity: "widget", id: "w2" });
    await run({ context: ON_DETAIL, prompt: "open widget two" });
    expect(other.requests).toHaveLength(1);
    expect(navigateData()["alreadyOpen"]).toBeUndefined();
  });

  it("an explicit empty params clears the filter: the list is opened again", async () => {
    scriptNavigate({ screenId: "widget-list", params: {} });
    await run({ context: ON_LIST, prompt: "show all again" });
    expect(provider.requests).toHaveLength(1);
    expect(navigateData()["alreadyOpen"]).toBeUndefined();
  });

  it("an explicit empty params on a record screen opens it without a record", async () => {
    scriptNavigate({ screenId: "widget-detail", params: {} });
    await run({ context: ON_DETAIL, prompt: "new widget" });
    expect(provider.requests).toHaveLength(1);
    expect(navigateData()["alreadyOpen"]).toBeUndefined();
  });

  it("a detail screen with its own id parameter opens that record and knows when it is open", async () => {
    scriptNavigate({ screenId: "offer-detail", params: { offerId: "o1", tab: "files" } });
    await run({ context: ON_LIST, prompt: "open the files of the offer" });
    expect(navigateData()["params"]).toEqual({ id: "o1", tab: "files" });

    turns = [];
    provider = createMockProvider();
    scriptNavigate({ screenId: "offer-detail", params: { offerId: "o1" } });
    scriptText("This is the offer.");
    await run({
      context: { locale: "en", screenId: "offer-detail", recordId: "o1" },
      prompt: "what is this?",
    });
    expect(navigateData()["alreadyOpen"]).toBe(true);
  });

  it("a qualified screen id still gets its record param renamed to id", async () => {
    scriptNavigate({ screenId: "offers:screen:offer-detail", params: { offerId: "o1" } });
    await run({ context: ON_LIST, prompt: "open the offer" });
    expect(navigateData()["params"]).toEqual({ id: "o1" });
  });

  it("without a page context every navigation is opened", async () => {
    scriptNavigate({ screenId: "widget-list" });
    await run({ prompt: "open the list" });
    expect(provider.requests).toHaveLength(1);
    expect(navigateData()["alreadyOpen"]).toBeUndefined();
  });

  it("a round that also opens another screen still ends the run", async () => {
    provider.script({
      text: "",
      toolCalls: [
        { id: "call-1", name: NAVIGATE, input: { screenId: "widget-list" } },
        { id: "call-2", name: NAVIGATE, input: { screenId: "widget-detail" } },
      ],
      usage: USAGE,
      stopReason: "tool_use",
    });
    await run({ context: ON_LIST, prompt: "open both" });
    expect(provider.requests).toHaveLength(1);
    expect(turns).toHaveLength(2);
  });
});
