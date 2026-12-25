// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// An outbound write never gets a standing approval: the rule is refused, and in edit mode the call
// is proposed even when other handlers run on an `always` rule.
// Real HTTP + SSE over setupAppTestStack, never createTestDispatcher.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  AGENT_REASONS,
  AI_AGENT_MODE_CONFIG_KEY,
  aiAgentPermissionEntity,
  aiAgentPermissionTableFromRegistry,
  createAiAgentFeature,
  SET_PERMISSION_QN,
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
import { createEventStoreExecutor } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { createAiAgentEditFeature } from "../edit/index.ts";
import { AI_AGENT_PERMISSION_ENTITY_NAME } from "../permission-entity.ts";
import { setupAiAgentTestStack } from "./ai-agent-test-stack.ts";
import { streamTurnsOn } from "./attachment-stack-helpers.ts";

const FEATURE = "outboundtest";
const SEND_QN = `${FEATURE}:write:send-mail`;
const SEND_TOOL_NAME = toolNameForQn(SEND_QN);
const NOTE_QN = `${FEATURE}:write:note-down`;
const NOTE_TOOL_NAME = toolNameForQn(NOTE_QN);
const TENANT = 74301;

const outboundFeature = defineFeature(FEATURE, (r) => {
  r.writeHandler({
    name: "send-mail",
    schema: z.object({ text: z.string() }),
    handler: async () => ({ isSuccess: true as const, data: { ok: true } }),
    access: { roles: ["TenantAdmin"] },
    description: "Send a mail to the customer.",
    agent: { risk: "low", effect: "outbound" },
  });
  r.writeHandler({
    name: "note-down",
    schema: z.object({ text: z.string() }),
    handler: async () => ({ isSuccess: true as const, data: { ok: true } }),
    access: { roles: ["TenantAdmin"] },
    description: "Note something down.",
    agent: { risk: "low" },
  });
  // A rule stored before outbound rules were refused; set-permission no longer writes one.
  r.writeHandler({
    name: "seed-legacy-always-rule",
    schema: z.object({}),
    handler: async (event, ctx) =>
      createEventStoreExecutor(
        aiAgentPermissionTableFromRegistry(ctx.registry),
        aiAgentPermissionEntity,
        { entityName: AI_AGENT_PERMISSION_ENTITY_NAME },
      ).create(
        { handlerQn: SEND_QN, scope: "user", ownerUserId: event.user.id, decision: "always" },
        event.user,
        ctx.db,
      ),
    access: { roles: ["TenantAdmin"] },
    agent: { expose: false },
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
    createAiAgentFeature({ editEnabled: true }),
    createAiAgentEditFeature(),
    outboundFeature,
    mockProviderFeature,
  ]);
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(() => {
  mockProvider.reset();
});

const user = createTestUser({
  id: 1,
  tenantId: testTenantId(TENANT),
  roles: ["User", "TenantAdmin"],
});

async function prepareEditMode() {
  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: "ai-foundation:config:text-connection", value: "mock" },
    user,
  );
  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: AI_AGENT_MODE_CONFIG_KEY, value: "edit" },
    user,
  );
}

async function runTurn() {
  return streamTurnsOn(stack, user, {
    conversationId: randomUUID(),
    prompt: "Do it",
    context: { workspaceId: "ws-1", locale: "en" },
  });
}

describe("outbound writes and standing approvals", () => {
  test("an always rule for an outbound handler is refused", async () => {
    const failure = await stack.http.writeErr(
      SET_PERMISSION_QN,
      { handlerQn: SEND_QN, scope: "user", decision: "always" },
      user,
    );
    expect(failure.httpStatus).toBe(422);
    expect(JSON.stringify(failure)).toContain(AGENT_REASONS.outboundNoAlways);
  });

  test("in edit mode an outbound call is proposed while a normal low handler with an always rule runs", async () => {
    await prepareEditMode();
    await stack.http.writeOk(
      SET_PERMISSION_QN,
      { handlerQn: NOTE_QN, scope: "user", decision: "always" },
      user,
    );

    mockProvider.scriptToolCall(NOTE_TOOL_NAME, { text: "remember the milk" });
    mockProvider.script({
      text: "Noted.",
      toolCalls: [],
      usage: { inputTokens: 5, outputTokens: 5 },
      stopReason: "end_turn",
    });
    const noteTurns = await runTurn();
    expect(noteTurns.find((turn) => turn.payload.kind === "proposal")).toBeUndefined();
    expect(noteTurns.find((turn) => turn.payload.kind === "tool")).toBeDefined();

    mockProvider.scriptToolCall(SEND_TOOL_NAME, { text: "Hello customer" });
    const sendTurns = await runTurn();
    expect(sendTurns.find((turn) => turn.payload.kind === "proposal")).toBeDefined();
    expect(sendTurns.find((turn) => turn.payload.kind === "tool")).toBeUndefined();
  });
});

describe("an always rule stored for an outbound handler before the refusal", () => {
  test("does not auto-run the outbound call in edit mode; the call is proposed", async () => {
    await prepareEditMode();
    await stack.http.writeOk(`${FEATURE}:write:seed-legacy-always-rule`, {}, user);

    mockProvider.scriptToolCall(SEND_TOOL_NAME, { text: "Hello customer" });
    const sendTurns = await runTurn();
    expect(sendTurns.find((turn) => turn.payload.kind === "proposal")).toBeDefined();
    expect(sendTurns.find((turn) => turn.payload.kind === "tool")).toBeUndefined();
  });
});
