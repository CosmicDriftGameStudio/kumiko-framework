// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// A tool result may carry `askUser: { question, options }`. When the model answers in plain text,
// the loop still shows the question with its buttons, so the user clicks instead of typing.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { type AgentTurn, createAiAgentFeature } from "@cosmicdrift/kumiko-ai-agent";
import {
  aiFoundationFeature,
  createMockProvider,
  type LLMProviderPlugin,
  type MockProvider,
  singleModelPlugin,
} from "@cosmicdrift/kumiko-ai-foundation";
import { toolNameForQn } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { setupAiAgentTestStack } from "./ai-agent-test-stack.ts";
import {
  selectMockProviderOn,
  streamTurnsOn,
  type TestUser,
  tenantUser,
} from "./attachment-stack-helpers.ts";

const FEATURE = "askusertest";
const OPTIONS_QN = `${FEATURE}:query:with-options`;
const INVALID_QN = `${FEATURE}:query:with-invalid-options`;
const PLAIN_QN = `${FEATURE}:query:plain`;
const QUESTION = "Which meeting do you mean?";
const OPTIONS = ["Standup", "Retro", "Planning"];
const MODEL_QUESTION = "Which one, really?";
const FINAL_TEXT = "I found several meetings.";
const usage = { inputTokens: 5, outputTokens: 5 } as const;

const askUserTestFeature = defineFeature(FEATURE, (r) => {
  r.queryHandler({
    name: "with-options",
    schema: z.object({}),
    handler: async () => ({ found: 3, askUser: { question: QUESTION, options: OPTIONS } }),
    access: { roles: ["User", "TenantAdmin"] },
    description: "Lists meetings and asks which one is meant.",
  });
  r.queryHandler({
    name: "plain",
    schema: z.object({}),
    handler: async () => ({ found: 1 }),
    access: { roles: ["User", "TenantAdmin"] },
    description: "Lists one meeting.",
  });
  r.queryHandler({
    name: "with-invalid-options",
    schema: z.object({}),
    handler: async () => ({ found: 3, askUser: { question: QUESTION, options: [] } }),
    access: { roles: ["User", "TenantAdmin"] },
    description: "Lists meetings with a malformed question.",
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
    askUserTestFeature,
    mockProviderFeature,
  ]);
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(() => {
  mockProvider.reset();
});

const tenantAdmin = (tenantNumber: number) => tenantUser(tenantNumber, 1, ["User", "TenantAdmin"]);

async function streamTurns(user: TestUser): Promise<readonly AgentTurn[]> {
  await selectMockProviderOn(stack, user);
  return streamTurnsOn(stack, user, {
    conversationId: randomUUID(),
    prompt: "Which meetings do I have?",
    context: { workspaceId: "ws-1", locale: "en" },
  });
}

function scriptFinalText(): void {
  mockProvider.script({ text: FINAL_TEXT, toolCalls: [], usage, stopReason: "end_turn" });
}

function clarifyTurns(turns: readonly AgentTurn[]): readonly AgentTurn["payload"][] {
  return turns.map((turn) => turn.payload).filter((payload) => payload.kind === "clarify");
}

describe("ai-agent askUser in a tool result", () => {
  test("a tool result with askUser ends a plain text answer in a clarify turn with exactly those options", async () => {
    const user = tenantAdmin(48901);
    mockProvider.scriptToolCall(toolNameForQn(OPTIONS_QN), {});
    scriptFinalText();

    const turns = await streamTurns(user);

    expect(turns.at(-2)?.payload).toMatchObject({ kind: "text", text: FINAL_TEXT });
    expect(clarifyTurns(turns)).toEqual([
      { kind: "clarify", question: QUESTION, options: OPTIONS },
    ]);
    expect(turns.at(-1)?.payload.kind).toBe("clarify");
  });

  test("when the model calls ask_user itself, only its question is shown", async () => {
    const user = tenantAdmin(48902);
    mockProvider.scriptToolCall(toolNameForQn(OPTIONS_QN), {});
    mockProvider.scriptToolCall("ask_user", { question: MODEL_QUESTION, options: ["A", "B"] });

    const turns = await streamTurns(user);

    expect(clarifyTurns(turns)).toEqual([
      { kind: "clarify", question: MODEL_QUESTION, options: ["A", "B"] },
    ]);
  });

  test("an invalid askUser is ignored and the turn ends normally", async () => {
    const user = tenantAdmin(48903);
    mockProvider.scriptToolCall(toolNameForQn(INVALID_QN), {});
    scriptFinalText();

    const turns = await streamTurns(user);

    expect(clarifyTurns(turns)).toEqual([]);
    expect(turns.at(-1)?.payload).toMatchObject({ kind: "text", text: FINAL_TEXT });
  });

  test("an askUser from an earlier round is dropped when the model used another tool afterwards", async () => {
    const user = tenantAdmin(48904);
    mockProvider.scriptToolCall(toolNameForQn(OPTIONS_QN), {});
    mockProvider.scriptToolCall(toolNameForQn(PLAIN_QN), {});
    scriptFinalText();

    const turns = await streamTurns(user);

    expect(clarifyTurns(turns)).toEqual([]);
    expect(turns.at(-1)?.payload).toMatchObject({ kind: "text", text: FINAL_TEXT });
  });

  test("an empty model answer after a tool with askUser leaves the clarify turn alone", async () => {
    const user = tenantAdmin(48905);
    mockProvider.scriptToolCall(toolNameForQn(OPTIONS_QN), {});
    mockProvider.script({ text: "", toolCalls: [], usage, stopReason: "end_turn" });

    const turns = await streamTurns(user);

    expect(
      turns.filter((turn) => turn.payload.kind === "text" && turn.role === "assistant"),
    ).toEqual([]);
    expect(turns.at(-1)?.payload).toEqual({
      kind: "clarify",
      question: QUESTION,
      options: OPTIONS,
    });
  });
});
