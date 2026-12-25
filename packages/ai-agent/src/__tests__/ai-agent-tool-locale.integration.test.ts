// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// ctx.locale of an App tool handler is the language of the agent turn, not the session profile locale.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { createAiAgentFeature } from "@cosmicdrift/kumiko-ai-agent";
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
import { APPROVE_QN } from "../constants.ts";
import { setupAiAgentTestStack } from "./ai-agent-test-stack.ts";
import {
  selectMockProviderOn,
  streamTurnsOn,
  type TestUser,
  tenantUser,
} from "./attachment-stack-helpers.ts";
import { sentTurns } from "./sent-turns.ts";

const FEATURE = "localetest";
const WHOAMI_QN = `${FEATURE}:query:whoami-locale`;
const NOTE_LOCALE_QN = `${FEATURE}:write:note-locale`;

let localeSeenByWrite: string | undefined;

const localeTestFeature = defineFeature(FEATURE, (r) => {
  r.queryHandler({
    name: "whoami-locale",
    schema: z.object({}),
    handler: async (_event, ctx) => ({ locale: ctx.locale }),
    access: { roles: ["User", "TenantAdmin"] },
    description: "Returns the locale the handler runs in.",
  });
  r.writeHandler({
    name: "note-locale",
    schema: z.object({}),
    handler: async (_event, ctx) => {
      localeSeenByWrite = ctx.locale;
      return { isSuccess: true as const, data: {} };
    },
    access: { roles: ["User", "TenantAdmin"] },
    description: "Remembers the locale the write handler runs in.",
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
    localeTestFeature,
    mockProviderFeature,
  ]);
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(() => {
  mockProvider.reset();
  localeSeenByWrite = undefined;
});

const tenantAdmin = (tenantNumber: number) => tenantUser(tenantNumber, 1, ["User", "TenantAdmin"]);

async function runToolThenAnswer(user: TestUser, toolName: string, locale: string): Promise<void> {
  await selectMockProviderOn(stack, user);
  mockProvider.scriptToolCall(toolName, {});
  mockProvider.script({
    text: "Done.",
    toolCalls: [],
    usage: { inputTokens: 5, outputTokens: 5 },
    stopReason: "end_turn",
  });
  const turns = await streamTurnsOn(stack, user, {
    conversationId: randomUUID(),
    prompt: "Where am I?",
    context: { workspaceId: "ws-1", locale },
  });
  expect(turns.at(-1)?.payload).toMatchObject({ kind: "text", text: "Done." });
}

function toolResultSentToModel(): unknown {
  const results = sentTurns(mockProvider.requests.at(-1)).flatMap((message) =>
    typeof message.content === "string"
      ? []
      : message.content.flatMap((block) => (block.type === "tool_result" ? [block.content] : [])),
  );
  expect(results).toHaveLength(1);
  return JSON.parse(results[0] ?? "null");
}

describe("ai-agent tool dispatch locale", () => {
  test("a query tool sees the locale of the turn", async () => {
    await runToolThenAnswer(tenantAdmin(48811), toolNameForQn(WHOAMI_QN), "de");
    expect(toolResultSentToModel()).toEqual({ locale: "de" });
  });

  test("an approved write tool sees the locale of the turn it was proposed in", async () => {
    const user = tenantAdmin(48812);
    await selectMockProviderOn(stack, user);
    mockProvider.scriptToolCall(toolNameForQn(NOTE_LOCALE_QN), {});
    const conversationId = randomUUID();
    const turns = await streamTurnsOn(stack, user, {
      conversationId,
      prompt: "Note it",
      context: { workspaceId: "ws-1", locale: "de" },
    });
    const proposal = turns.find((turn) => turn.payload.kind === "proposal");
    expect(proposal).toBeDefined();

    await stack.http.writeOk(
      APPROVE_QN,
      { conversationId, proposalTurnId: proposal?.id ?? "" },
      user,
    );

    expect(localeSeenByWrite).toBe("de");
  });

  test("an approved write sees the locale of a turn sent without a context", async () => {
    const user = tenantAdmin(48813);
    await selectMockProviderOn(stack, user);
    mockProvider.scriptToolCall(toolNameForQn(NOTE_LOCALE_QN), {});
    const conversationId = randomUUID();
    const turns = await streamTurnsOn(stack, user, {
      conversationId,
      prompt: "Note it",
      locale: "fr",
    });
    const proposal = turns.find((turn) => turn.payload.kind === "proposal");
    expect(proposal).toBeDefined();

    await stack.http.writeOk(
      APPROVE_QN,
      { conversationId, proposalTurnId: proposal?.id ?? "" },
      user,
    );

    expect(localeSeenByWrite).toBe("fr");
  });

  test("a proposal approved after a later turn in another language keeps its own locale", async () => {
    const user = tenantAdmin(48814);
    await selectMockProviderOn(stack, user);
    mockProvider.scriptToolCall(toolNameForQn(NOTE_LOCALE_QN), {});
    const conversationId = randomUUID();
    const first = await streamTurnsOn(stack, user, {
      conversationId,
      prompt: "Note it",
      context: { workspaceId: "ws-1", locale: "de" },
    });
    const proposal = first.find((turn) => turn.payload.kind === "proposal");
    expect(proposal).toBeDefined();
    mockProvider.script({
      text: "Anything else?",
      toolCalls: [],
      usage: { inputTokens: 5, outputTokens: 5 },
      stopReason: "end_turn",
    });
    await streamTurnsOn(stack, user, {
      conversationId,
      prompt: "Ça va?",
      context: { workspaceId: "ws-1", locale: "fr" },
    });

    await stack.http.writeOk(
      APPROVE_QN,
      { conversationId, proposalTurnId: proposal?.id ?? "" },
      user,
    );

    expect(localeSeenByWrite).toBe("de");
  });
});
