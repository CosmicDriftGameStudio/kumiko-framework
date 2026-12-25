// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// The agent sends its whole history as cacheable turns. The provider prompt cache only hits when a
// request starts byte-for-byte with the previous one, so what the loop builds in memory during a
// turn must equal what it rebuilds from the stored history on the next request. Real HTTP + SSE
// stack, mock provider.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  type AgentTurn,
  APPROVE_QN,
  ATTACH_QN,
  aiAgentAttachmentEntity,
  aiAgentConversationEntity,
  aiAgentPermissionEntity,
  aiAgentToolCallEntity,
  aiAgentTurnEntity,
  CONVERSATION_TURNS_QN,
  createAiAgentAttachmentsFeature,
  createAiAgentFeature,
  TURN_STREAM_QN,
} from "@cosmicdrift/kumiko-ai-agent";
import {
  aiFoundationFeature,
  type ChatMessage,
  createMockProvider,
  type MockProvider,
  singleModelPlugin,
} from "@cosmicdrift/kumiko-ai-foundation";
import { toolNameForQn } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import { createCapCounterFeature } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import {
  ConfigHandlers,
  createConfigAccessorFactory,
  createConfigFeature,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import { createTenantFeature, tenantEntity } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import type { DbConnection } from "@cosmicdrift/kumiko-framework/db";
import {
  createEventStoreExecutor,
  entityTableFromRegistry,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createTextField,
  defineFeature,
  type Registry,
} from "@cosmicdrift/kumiko-framework/engine";
import { createInMemoryFileProvider } from "@cosmicdrift/kumiko-framework/files";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { promptStoreFeature, promptTemplateVersionEntity } from "@cosmicdrift/kumiko-prompt-store";
import { createLiveDispatcher } from "@cosmicdrift/kumiko-renderer/live";
import { type TestStack, unsafeCreateEntityTable } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { type AgentStreamFrame, isAgentTurnFrame } from "../types.ts";

const mockProvider: MockProvider = createMockProvider();

const mockProviderFeature = defineFeature("test-llm-mock", (r) => {
  r.requires({ features: ["ai-foundation"] });
  r.applyExtension({ name: "llmProvider", entity: "mock", ...singleModelPlugin(mockProvider) });
});

const CACHE_TEST_FEATURE = "cachetest";
const CONTRACT_CANCEL_QN = `${CACHE_TEST_FEATURE}:write:contract:cancel`;
const CONTRACT_CANCEL_TOOL_NAME = toolNameForQn(CONTRACT_CANCEL_QN);

const contractEntity = createEntity({
  name: "contract",
  table: "ai_agent_cache_test_contracts",
  fields: {
    name: createTextField({
      required: true,
      searchable: true,
      filterable: true,
      personal: false,
      reason: "test_fixture",
    }),
  },
});

const cacheTestFeature = defineFeature(CACHE_TEST_FEATURE, (r) => {
  r.crud(contractEntity, {
    write: { access: { roles: ["TenantAdmin"] } },
    read: { access: { roles: ["User", "TenantAdmin"] } },
    verbs: { create: true, update: false, delete: false, restore: false, list: true, detail: true },
    descriptions: { create: "Create a new contract." },
  });
  r.writeHandler({
    name: "contract:cancel",
    schema: z.object({ id: z.uuid() }),
    handler: async (event, ctx) => {
      const table = entityTableFromRegistry(ctx.registry, "contract", contractEntity);
      const exec = createEventStoreExecutor(table, contractEntity, { entityName: "contract" });
      return exec.update(
        { id: event.payload.id, version: 1, changes: { name: "Cancelled" } },
        event.user,
        ctx.db,
      );
    },
    access: { roles: ["TenantAdmin"] },
    description: "Cancel a contract by id.",
  });
});

function configExtraContext({ registry }: { readonly registry: Registry }) {
  const resolver = createConfigResolver();
  return {
    configResolver: resolver,
    configAccessorFactory: createConfigAccessorFactory(registry, resolver),
  };
}

let stack: TestStack;
let db: DbConnection;

beforeAll(async () => {
  stack = await setupAppTestStack(
    [
      createConfigFeature(),
      createTenantFeature(),
      createCapCounterFeature(),
      aiFoundationFeature,
      promptStoreFeature,
      createAiAgentFeature(),
      createAiAgentAttachmentsFeature(),
      cacheTestFeature,
      mockProviderFeature,
    ],
    {
      includeBundled: false,
      files: { storageProvider: createInMemoryFileProvider() },
      extraContext: configExtraContext,
    },
  );
  db = stack.db;

  await unsafeCreateEntityTable(db, tenantEntity);
  await unsafeCreateEntityTable(db, aiAgentTurnEntity);
  await unsafeCreateEntityTable(db, aiAgentConversationEntity);
  await unsafeCreateEntityTable(db, aiAgentToolCallEntity);
  await unsafeCreateEntityTable(db, aiAgentPermissionEntity);
  await unsafeCreateEntityTable(db, promptTemplateVersionEntity, "prompt-template-version");
  await unsafeCreateEntityTable(db, aiAgentAttachmentEntity);
  await unsafeCreateEntityTable(db, contractEntity);
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(() => {
  mockProvider.reset();
});

function admin(tenantNumber: number) {
  return createTestUser({
    id: 1,
    tenantId: testTenantId(tenantNumber),
    roles: ["User", "TenantAdmin"],
  });
}

async function selectMockProvider(forUser: ReturnType<typeof admin>) {
  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: "ai-foundation:config:text-connection", value: "mock" },
    forUser,
  );
}

async function streamTurns(
  user: ReturnType<typeof admin>,
  payload: Readonly<Record<string, unknown>>,
): Promise<readonly AgentTurn[]> {
  const authJwt = await stack.jwt.sign(user);
  const csrfToken = "test-csrf-token";
  const fetchImpl = (async (url: unknown, init?: RequestInit) =>
    stack.app.request(String(url), {
      ...(init ?? {}),
      headers: {
        ...(init?.headers ?? {}),
        Cookie: `kumiko_auth=${authJwt}; kumiko_csrf=${csrfToken}`,
      },
    })) as unknown as typeof fetch;
  const dispatcher = createLiveDispatcher({ fetch: fetchImpl, readCsrf: () => csrfToken });
  const turns: AgentTurn[] = [];
  for await (const turn of dispatcher.stream<AgentStreamFrame>(TURN_STREAM_QN, payload)) {
    if (isAgentTurnFrame(turn)) turns.push(turn);
  }
  return turns;
}

async function attachPng(user: ReturnType<typeof admin>, conversationId: string) {
  const attachmentId = randomUUID();
  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const token = await stack.jwt.sign(user);
  const formData = new FormData();
  formData.append("file", new File([new Uint8Array(pngBytes)], "chart.png", { type: "image/png" }));
  formData.append("entityType", "ai-agent-attachment");
  formData.append("fieldName", "file");
  const upload = await stack.app.request("/api/files", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: formData,
  });
  expect(upload.status).toBe(201);
  const { id: fileRefId } = (await upload.json()) as { id: string };
  await stack.http.writeOk(ATTACH_QN, { attachmentId, fileRefId, conversationId }, user);
  return attachmentId;
}

function sentMessages(index: number): readonly ChatMessage[] {
  const request = mockProvider.requests.at(index);
  if (!request) throw new Error(`no provider request at index ${index}`);
  return request.cacheable;
}

function expectIsPrefix(prefix: readonly ChatMessage[], full: readonly ChatMessage[]) {
  expect(prefix.length).toBeGreaterThan(0);
  expect(full.length).toBeGreaterThanOrEqual(prefix.length);
  prefix.forEach((message, index) => {
    expect(full[index]).toEqual(message);
  });
}

// The stored fields that only the replay needs stay on the server.
function expectNoReplayOnlyFields(turns: readonly AgentTurn[]) {
  expect(turns.length).toBeGreaterThan(0);
  for (const turn of turns) {
    expect(turn.payload).not.toHaveProperty("sentContext");
    expect(turn.payload).not.toHaveProperty("continuationText");
  }
}

const END_TURN_USAGE = { inputTokens: 0, outputTokens: 0 } as const;

describe("ai-agent prompt cache: stored history rebuilds byte-equal to the in-memory prefix", () => {
  test("a user turn with an image and a read tool call is a prefix of the next user turn's first request", async () => {
    const user = admin(91001);
    await selectMockProvider(user);
    const conversationId = randomUUID();
    const attachmentId = await attachPng(user, conversationId);
    const context = { workspaceId: "ws-1", locale: "en" };

    mockProvider.scriptToolCall("search_contract", { query: "ACME" });
    mockProvider.script({
      text: "Found nothing.",
      toolCalls: [],
      usage: END_TURN_USAGE,
      stopReason: "end_turn",
    });
    await streamTurns(user, {
      conversationId,
      prompt: "Look at this chart and find ACME",
      context,
      attachmentIds: [attachmentId],
    });
    expect(mockProvider.requests).toHaveLength(2);
    const lastRequestOfFirstTurn = sentMessages(-1);
    expect(JSON.stringify(lastRequestOfFirstTurn)).toContain('"type":"image"');
    expect(JSON.stringify(lastRequestOfFirstTurn)).toContain("tool_result");

    mockProvider.script({
      text: "Anything else?",
      toolCalls: [],
      usage: END_TURN_USAGE,
      stopReason: "end_turn",
    });
    await streamTurns(user, { conversationId, prompt: "No, thanks", context });
    expect(mockProvider.requests).toHaveLength(3);

    expectIsPrefix(lastRequestOfFirstTurn, sentMessages(-1));
    expect(JSON.stringify(sentMessages(-1))).toContain("Found nothing.");
  });

  test("a proposal request is a prefix of the continuation request after approve", async () => {
    const user = admin(91002);
    await selectMockProvider(user);
    const conversationId = randomUUID();
    const context = { workspaceId: "ws-1", locale: "en" };
    const created = await stack.http.writeOk<{ id: string }>(
      `${CACHE_TEST_FEATURE}:write:contract:create`,
      { name: "ACME Corp" },
      user,
    );

    mockProvider.scriptToolCall("search_contract", { query: "ACME" });
    mockProvider.scriptToolCall(CONTRACT_CANCEL_TOOL_NAME, { id: created.id });
    const turns = await streamTurns(user, { conversationId, prompt: "Cancel ACME", context });
    const proposalTurn = turns.find((turn) => turn.payload.kind === "proposal");
    if (!proposalTurn) throw new Error("expected a proposal turn");
    expect(mockProvider.requests).toHaveLength(2);
    const proposalRequest = sentMessages(-1);

    await stack.http.writeOk(APPROVE_QN, { conversationId, proposalTurnId: proposalTurn.id }, user);
    mockProvider.script({
      text: "Done.",
      toolCalls: [],
      usage: END_TURN_USAGE,
      stopReason: "end_turn",
    });
    await streamTurns(user, { conversationId, context });
    expect(mockProvider.requests).toHaveLength(3);

    expectIsPrefix(proposalRequest, sentMessages(-1));
    expect(JSON.stringify(sentMessages(-1))).toContain(CONTRACT_CANCEL_TOOL_NAME);
  });

  test("a changed record in the panel context between two prompts keeps the earlier request a prefix", async () => {
    const user = admin(91003);
    await selectMockProvider(user);
    const conversationId = randomUUID();
    const recordA = randomUUID();
    const recordB = randomUUID();
    const contextFor = (recordId: string) => ({ workspaceId: "ws-1", locale: "en", recordId });

    mockProvider.script({
      text: "Looked at it.",
      toolCalls: [],
      usage: END_TURN_USAGE,
      stopReason: "end_turn",
    });
    const firstTurnTurns = await streamTurns(user, {
      conversationId,
      prompt: "What is this?",
      context: contextFor(recordA),
    });
    expect(firstTurnTurns.some((turn) => turn.role === "user")).toBe(true);
    expectNoReplayOnlyFields(firstTurnTurns);
    expect(mockProvider.requests).toHaveLength(1);
    const lastRequestOfFirstTurn = sentMessages(-1);
    expect(JSON.stringify(lastRequestOfFirstTurn)).toContain(recordA);

    mockProvider.script({
      text: "And that one?",
      toolCalls: [],
      usage: END_TURN_USAGE,
      stopReason: "end_turn",
    });
    await streamTurns(user, {
      conversationId,
      prompt: "And now this one?",
      context: contextFor(recordB),
    });
    expect(mockProvider.requests).toHaveLength(2);

    expectIsPrefix(lastRequestOfFirstTurn, sentMessages(-1));
    const secondTurnSent = JSON.stringify(sentMessages(-1));
    expect(secondTurnSent).toContain(recordB);
    expect(secondTurnSent.indexOf(recordA)).toBeLessThan(secondTurnSent.indexOf(recordB));

    const listed = await stack.http.queryOk<{ turns: readonly AgentTurn[] }>(
      CONVERSATION_TURNS_QN,
      { conversationId },
      user,
    );
    expectNoReplayOnlyFields(listed.turns);
  });

  test("the continuation request with its resolved-step note is a prefix of the next prompt's request", async () => {
    const user = admin(91004);
    await selectMockProvider(user);
    const conversationId = randomUUID();
    const context = { workspaceId: "ws-1", locale: "en" };
    const created = await stack.http.writeOk<{ id: string }>(
      `${CACHE_TEST_FEATURE}:write:contract:create`,
      { name: "ACME Corp" },
      user,
    );

    mockProvider.scriptToolCall(CONTRACT_CANCEL_TOOL_NAME, { id: created.id });
    const turns = await streamTurns(user, { conversationId, prompt: "Cancel ACME", context });
    const proposalTurn = turns.find((turn) => turn.payload.kind === "proposal");
    if (!proposalTurn) throw new Error("expected a proposal turn");

    await stack.http.writeOk(APPROVE_QN, { conversationId, proposalTurnId: proposalTurn.id }, user);
    mockProvider.script({
      text: "Done.",
      toolCalls: [],
      usage: END_TURN_USAGE,
      stopReason: "end_turn",
    });
    const continuationTurns = await streamTurns(user, { conversationId, context });
    expectNoReplayOnlyFields(continuationTurns);
    const continuationRequest = sentMessages(-1);
    expect(JSON.stringify(continuationRequest)).toContain("The user approved the proposal");

    mockProvider.script({
      text: "You're welcome.",
      toolCalls: [],
      usage: END_TURN_USAGE,
      stopReason: "end_turn",
    });
    await streamTurns(user, { conversationId, prompt: "Thanks", context });

    expectIsPrefix(continuationRequest, sentMessages(-1));
    expect(JSON.stringify(sentMessages(-1))).toContain("Done.");
  });
});
