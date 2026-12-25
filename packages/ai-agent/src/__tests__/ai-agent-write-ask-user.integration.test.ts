// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// A write handler can ask the user before it writes: the approved plan pauses at that step with a stored
// clarify turn. Real HTTP + SSE over setupAppTestStack; only the LLM provider is mocked.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  AGENT_REASONS,
  type AgentTurn,
  AI_AGENT_MODE_CONFIG_KEY,
  APPROVE_QN,
  CONVERSATION_TURNS_QN,
  createAiAgentFeature,
} from "@cosmicdrift/kumiko-ai-agent";
import {
  aiFoundationFeature,
  createMockProvider,
  type LLMProviderPlugin,
  type MockProvider,
  singleModelPlugin,
} from "@cosmicdrift/kumiko-ai-foundation";
import { toolNameForQn } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import { ConfigHandlers } from "@cosmicdrift/kumiko-bundled-features/config";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { decidedProposalFromHistory } from "../lib/proposal-outcome.ts";
import { setupAiAgentTestStack } from "./ai-agent-test-stack.ts";
import { streamTurnsOn } from "./attachment-stack-helpers.ts";

const FEATURE = "writeaskusertest";
const TENANT = 74401;
const ASK_TOOL = toolNameForQn(`${FEATURE}:write:pick-size`);
const AFTER_TOOL = toolNameForQn(`${FEATURE}:write:after-pick`);
const QUESTION = "Which size?";
const OPTIONS = ["Small", "Large"];
const usage = { inputTokens: 1, outputTokens: 1 } as const;

let askHandlerCalls = 0;
let afterHandlerCalls = 0;

const access = { roles: ["TenantAdmin"] };
const featureUnderTest = defineFeature(FEATURE, (r) => {
  r.writeHandler({
    name: "pick-size",
    schema: z.object({ size: z.string().optional() }),
    handler: async () => {
      askHandlerCalls += 1;
      return { isSuccess: true, data: { askUser: { question: QUESTION, options: OPTIONS } } };
    },
    access,
    description: "Asks which size is meant before it writes.",
  });
  r.writeHandler({
    name: "after-pick",
    schema: z.object({}),
    handler: async () => {
      afterHandlerCalls += 1;
      return { isSuccess: true, data: { id: "after-1" } };
    },
    access,
    description: "Runs after the size is known.",
  });
});

const mockProvider: MockProvider = createMockProvider();
const mockProviderFeature = defineFeature("test-llm-mock", (r) => {
  r.requires({ features: ["ai-foundation"] });
  const plugin: LLMProviderPlugin = singleModelPlugin(mockProvider);
  r.applyExtension({ name: "llmProvider", entity: "mock", ...plugin });
});

let stack: TestStack;

beforeAll(async () => {
  stack = await setupAiAgentTestStack([
    aiFoundationFeature,
    createAiAgentFeature(),
    featureUnderTest,
    mockProviderFeature,
  ]);
});

afterAll(async () => {
  await stack?.cleanup();
});

beforeEach(() => {
  mockProvider.reset();
  askHandlerCalls = 0;
  afterHandlerCalls = 0;
});

const user = createTestUser({
  id: 1,
  tenantId: testTenantId(TENANT),
  roles: ["User", "TenantAdmin"],
});

const CONTEXT = { workspaceId: "ws-1", locale: "en" };

async function proposeTwoSteps() {
  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: "ai-foundation:config:text-connection", value: "mock" },
    user,
  );
  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: AI_AGENT_MODE_CONFIG_KEY, value: "approval" },
    user,
  );
  const callIds = { ask: "toolu_ask", after: "toolu_after" };
  mockProvider.script({
    text: "",
    toolCalls: [
      { id: callIds.ask, name: ASK_TOOL, input: {} },
      { id: callIds.after, name: AFTER_TOOL, input: {} },
    ],
    usage,
    stopReason: "tool_use",
  });
  const conversationId = randomUUID();
  const turns = await streamTurnsOn(stack, user, {
    conversationId,
    prompt: "Order it",
    context: CONTEXT,
  });
  const proposal = turns.find((turn) => turn.payload.kind === "proposal");
  if (proposal === undefined) throw new Error("the agent did not propose the plan");
  return { conversationId, proposalTurnId: proposal.id, callIds };
}

const reload = async (conversationId: string) =>
  (
    await stack.http.queryOk<{ readonly turns: readonly AgentTurn[] }>(
      CONVERSATION_TURNS_QN,
      { conversationId },
      user,
    )
  ).turns;

describe("a write handler that asks the user", () => {
  test("pauses the approved plan with a stored question and never re-runs the write", async () => {
    const plan = await proposeTwoSteps();
    const requestsAtPause = mockProvider.requests.length;
    const approved = await stack.http.writeOk<{
      results: readonly { toolCallId: string; ok: boolean }[];
    }>(
      APPROVE_QN,
      { conversationId: plan.conversationId, proposalTurnId: plan.proposalTurnId },
      user,
    );
    expect(approved.results.map((result) => [result.toolCallId, result.ok])).toEqual([
      [plan.callIds.ask, true],
    ]);
    expect(askHandlerCalls).toBe(1);
    expect(afterHandlerCalls).toBe(0);

    const turns = await reload(plan.conversationId);
    const answers = turns.filter((turn) => turn.answersTurnId === plan.proposalTurnId);
    const toolTurn = answers.find((turn) => turn.payload.kind === "tool");
    expect(toolTurn?.payload).toMatchObject({
      toolCallId: plan.callIds.ask,
      ok: true,
      data: { askUser: { question: QUESTION, options: OPTIONS } },
    });
    const clarify = answers.find((turn) => turn.payload.kind === "clarify");
    if (clarify === undefined) throw new Error("the question was not stored");
    expect(clarify.payload).toEqual({ kind: "clarify", question: QUESTION, options: OPTIONS });
    expect(turns.at(-1)?.id).toBe(clarify.id);
    expect(
      decidedProposalFromHistory(plan.proposalTurnId, [plan.callIds.ask, plan.callIds.after], turns)
        ?.outcomes,
    ).toEqual({ [plan.callIds.ask]: "approved", [plan.callIds.after]: "skipped" });

    for (let attempt = 0; attempt < 2; attempt++) {
      const shown = await streamTurnsOn(stack, user, {
        conversationId: plan.conversationId,
        context: CONTEXT,
      });
      expect(shown.map((turn) => turn.id)).toEqual([clarify.id]);
    }
    expect(mockProvider.requests).toHaveLength(requestsAtPause);
    const afterContinuations = await reload(plan.conversationId);
    expect(afterContinuations.filter((turn) => turn.payload.kind === "clarify")).toHaveLength(1);

    const again = await stack.http.writeErr(
      APPROVE_QN,
      { conversationId: plan.conversationId, proposalTurnId: plan.proposalTurnId },
      user,
    );
    expect(again.details).toMatchObject({ reason: AGENT_REASONS.proposalAlreadyResolved });
    expect(askHandlerCalls).toBe(1);
  });

  test("the answer reaches the model together with the question stored in the tool result", async () => {
    const plan = await proposeTwoSteps();
    await stack.http.writeOk(
      APPROVE_QN,
      { conversationId: plan.conversationId, proposalTurnId: plan.proposalTurnId },
      user,
    );
    const clarify = (await reload(plan.conversationId)).find(
      (turn) => turn.payload.kind === "clarify",
    );
    if (clarify === undefined) throw new Error("the question was not stored");
    const requestsAtPause = mockProvider.requests.length;
    mockProvider.script({ text: "Noted.", toolCalls: [], usage, stopReason: "end_turn" });

    await streamTurnsOn(stack, user, {
      conversationId: plan.conversationId,
      prompt: "Large please",
      answersTurnId: clarify.id,
      context: CONTEXT,
    });

    expect(mockProvider.requests).toHaveLength(requestsAtPause + 1);
    const sent = JSON.stringify(mockProvider.requests[requestsAtPause]);
    expect(sent).toContain(QUESTION);
    expect(sent).toContain("Large please");
    expect(afterHandlerCalls).toBe(0);
  });
});
