// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// Conversation header (`ai-agent-conversation`): created by appendTurn, listed
// per owner via row access, rename and the reload-restore query, plus its GDPR
// hooks. Real HTTP (setupAppTestStack), only the LLM provider is mocked.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  AGENT_REASONS,
  type AgentTurn,
  aiAgentConversationAggregateId,
  aiAgentConversationEntity,
  aiAgentConversationTableFromRegistry,
  CONVERSATION_LIST_QN,
  CONVERSATION_TURNS_QN,
  createAiAgentFeature,
  RENAME_CONVERSATION_QN,
} from "@cosmicdrift/kumiko-ai-agent";
import {
  aiFoundationFeature,
  createMockProvider,
  type LLMProviderPlugin,
  type MockProvider,
  singleModelPlugin,
} from "@cosmicdrift/kumiko-ai-foundation";
import { capCounterEntity } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import { ConfigHandlers } from "@cosmicdrift/kumiko-bundled-features/config";
import type { DbConnection } from "@cosmicdrift/kumiko-framework/db";
import {
  asRawClient,
  createEventStoreExecutor,
  createTenantDb,
  toPostgresArrayLiteral,
} from "@cosmicdrift/kumiko-framework/db";
import type { TenantId, UserDataHookCtx } from "@cosmicdrift/kumiko-framework/engine";
import { createSystemUser, defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import {
  aiAgentConversationDeleteHook,
  aiAgentConversationExportHook,
} from "../hooks/ai-agent-conversation.userdata-hook.ts";
import { visibleTranscriptTurns } from "../lib/proposal-outcome.ts";
import { setupAiAgentTestStack } from "./ai-agent-test-stack.ts";
import { streamTurnsOn } from "./attachment-stack-helpers.ts";

// =============================================================================
// Mock LLM provider — mounted as the `llmProvider` extension, as in
// ai-foundation's own tests.
// =============================================================================

const mockProvider: MockProvider = createMockProvider();

const mockProviderFeature = defineFeature("test-llm-mock", (r) => {
  r.requires({ features: ["ai-foundation"] });
  const plugin: LLMProviderPlugin = singleModelPlugin(mockProvider);
  r.applyExtension({ name: "llmProvider", entity: "mock", ...plugin });
});

// =============================================================================
// Stack setup
// =============================================================================

let stack: TestStack;
let db: DbConnection;

beforeAll(async () => {
  stack = await setupAiAgentTestStack(
    [aiFoundationFeature, createAiAgentFeature(), mockProviderFeature],
    { now: Temporal.Now.instant(), entities: [capCounterEntity] },
  );
  db = stack.db;
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(() => {
  mockProvider.reset();
});

const TENANT = 72001;
const userA = createTestUser({ id: 1, tenantId: testTenantId(TENANT), roles: ["User"] });
const userB = createTestUser({ id: 2, tenantId: testTenantId(TENANT), roles: ["User"] });
const tenantAdmin = createTestUser({
  id: 3,
  tenantId: testTenantId(TENANT),
  roles: ["User", "TenantAdmin"],
});

type ConversationRow = {
  readonly id: string;
  readonly conversationId: string;
  readonly title: string;
  readonly ownerId: string | null;
  readonly lastActivityAt: string;
};

beforeAll(async () => {
  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: "ai-foundation:config:text-connection", value: "mock" },
    tenantAdmin,
  );
});

function scriptAnswer(text: string): void {
  mockProvider.script({
    text,
    toolCalls: [],
    usage: { inputTokens: 1, outputTokens: 1 },
    stopReason: "end_turn",
  });
}

async function startConversation(
  user: ReturnType<typeof createTestUser>,
  prompt: string,
  conversationId: string = randomUUID(),
): Promise<string> {
  scriptAnswer("ok");
  await streamTurnsOn(stack, user, {
    conversationId,
    prompt,
    locale: "en",
  });
  return conversationId;
}

async function listConversations(
  user: ReturnType<typeof createTestUser>,
): Promise<readonly ConversationRow[]> {
  const result = await stack.http.queryOk<{ rows: readonly ConversationRow[] }>(
    CONVERSATION_LIST_QN,
    {},
    user,
  );
  return result.rows;
}

async function turnsOf(
  user: ReturnType<typeof createTestUser>,
  conversationId: string,
): Promise<readonly AgentTurn[]> {
  const result = await stack.http.queryOk<{ turns: readonly AgentTurn[] }>(
    CONVERSATION_TURNS_QN,
    { conversationId },
    user,
  );
  return result.turns;
}

function conversationExecutor() {
  return createEventStoreExecutor(
    aiAgentConversationTableFromRegistry(stack.registry),
    aiAgentConversationEntity,
    { entityName: "ai-agent-conversation" },
  );
}

describe("ai-agent-conversation header", () => {
  test("the first turn creates the header with a trimmed, collapsed, cut title", async () => {
    const longPrompt = `  Please   summarise\n the ${"very ".repeat(30)}long contract  `;
    const conversationId = await startConversation(userA, longPrompt);

    const rows = await listConversations(userA);
    const header = rows.find((row) => row.conversationId === conversationId);
    expect(header?.ownerId).toBe(userA.id);
    expect(header?.title.length).toBe(80);
    expect(header?.title.endsWith("…")).toBe(true);
    expect(header?.title.startsWith("Please summarise the very")).toBe(true);
  });

  test("a short prompt becomes the title unchanged", async () => {
    const conversationId = await startConversation(userA, "Cancel the ACME contract");
    const rows = await listConversations(userA);
    expect(rows.find((row) => row.conversationId === conversationId)?.title).toBe(
      "Cancel the ACME contract",
    );
  });

  test("each user (TenantAdmin included) lists only their own conversations", async () => {
    const convA = await startConversation(userA, "A's private question");
    const convB = await startConversation(userB, "B's private question");

    const idsOf = async (user: ReturnType<typeof createTestUser>) =>
      (await listConversations(user)).map((row) => row.conversationId);

    const forA = await idsOf(userA);
    expect(forA).toContain(convA);
    expect(forA).not.toContain(convB);

    const forB = await idsOf(userB);
    expect(forB).toContain(convB);
    expect(forB).not.toContain(convA);

    const forAdmin = await idsOf(tenantAdmin);
    expect(forAdmin).not.toContain(convA);
    expect(forAdmin).not.toContain(convB);
  });

  test("conversation-turns returns own turns, [] for a foreign or unknown conversation", async () => {
    const convA = await startConversation(userA, "Hello there");

    const own = await turnsOf(userA, convA);
    expect(own.length).toBeGreaterThanOrEqual(2);
    expect(own[0]?.payload).toMatchObject({ kind: "text", text: "Hello there" });

    expect(await turnsOf(userB, convA)).toEqual([]);
    expect(await turnsOf(tenantAdmin, convA)).toEqual([]);
    expect(await turnsOf(userA, randomUUID())).toEqual([]);
  });

  test("rename: forbidden for a non-owner, works for the owner", async () => {
    const convA = await startConversation(userA, "Old title");

    const forbidden = await stack.http.writeErr(
      RENAME_CONVERSATION_QN,
      { conversationId: convA, title: "Hijacked" },
      userB,
    );
    expect(forbidden.details).toMatchObject({ reason: AGENT_REASONS.conversationForbidden });

    const unknown = await stack.http.writeErr(
      RENAME_CONVERSATION_QN,
      { conversationId: randomUUID(), title: "Nothing" },
      userA,
    );
    expect(unknown.details).toMatchObject({ reason: AGENT_REASONS.conversationForbidden });

    await stack.http.writeOk(
      RENAME_CONVERSATION_QN,
      { conversationId: convA, title: "  New title  " },
      userA,
    );
    const rows = await listConversations(userA);
    expect(rows.find((row) => row.conversationId === convA)?.title).toBe("New title");
  });

  test("a second prompt raises lastActivityAt", async () => {
    const convA = await startConversation(userA, "First");
    const before = (await listConversations(userA)).find((row) => row.conversationId === convA);
    expect(before?.title).toBe("First");

    const clock = stack.clock;
    if (clock === undefined) throw new Error("setupAppTestStack({ now }) returns a manual clock");
    clock.advance({ milliseconds: 5 });
    await startConversation(userA, "Second", convA);

    const after = (await listConversations(userA)).find((row) => row.conversationId === convA);
    expect(Date.parse(after?.lastActivityAt ?? "")).toBeGreaterThan(
      Date.parse(before?.lastActivityAt ?? ""),
    );
    expect(after?.title).toBe("First");
  });

  test("a conversation without a header (created before this version) is not listed but stays readable", async () => {
    const convId = randomUUID();
    const tenantId = testTenantId(TENANT);
    const headerId = aiAgentConversationAggregateId(tenantId, convId);
    await startConversation(userA, "Legacy", convId);
    const forgotten = await conversationExecutor().forget(
      { id: headerId },
      createSystemUser(tenantId),
      createTenantDb({ db, tenantId, mode: "tenant" }),
    );
    expect(forgotten.isSuccess).toBe(true);

    expect((await listConversations(userA)).map((row) => row.conversationId)).not.toContain(convId);
    expect((await turnsOf(userA, convId)).length).toBeGreaterThan(0);

    // A later prompt neither fails nor backfills.
    await startConversation(userA, "Legacy again", convId);
    expect((await listConversations(userA)).map((row) => row.conversationId)).not.toContain(convId);
  });
});

describe("ai-agent-conversation GDPR hooks", () => {
  const GDPR_TENANT = "00000000-0000-4000-8000-0000000000c1" as TenantId;

  const hookCtx = (userId: string): UserDataHookCtx => ({
    db: createTenantDb({ db, tenantId: GDPR_TENANT, mode: "tenant" }),
    registry: stack.registry,
    tenantId: GDPR_TENANT,
    userId,
  });

  // Each test owns fresh user ids, so no table cleanup is needed.
  async function seedHeader(ownerId: string): Promise<string> {
    const conversationId = randomUUID();
    const id = aiAgentConversationAggregateId(GDPR_TENANT, conversationId);
    const created = await conversationExecutor().create(
      {
        id,
        conversationId,
        title: "Seeded title",
        ownerId,
        lastActivityAt: new Date().toISOString(),
      },
      createSystemUser(GDPR_TENANT),
      createTenantDb({ db, tenantId: GDPR_TENANT, mode: "tenant" }),
    );
    expect(created.isSuccess).toBe(true);
    return id;
  }

  async function existingIds(ids: readonly string[]): Promise<readonly string[]> {
    const rows = await asRawClient(db).unsafe(
      `SELECT id FROM ai_agent_conversations WHERE id = ANY($1::uuid[])`,
      [toPostgresArrayLiteral(ids)],
    );
    return (rows as ReadonlyArray<{ id: string }>).map((row) => row.id);
  }

  async function ownerIdOf(id: string): Promise<string | null> {
    const rows = await asRawClient(db).unsafe(
      `SELECT owner_id FROM ai_agent_conversations WHERE id = $1`,
      [id],
    );
    return (rows as ReadonlyArray<{ owner_id: string | null }>)[0]?.owner_id ?? null;
  }

  test("export returns only the owner's headers, null when there are none", async () => {
    const owner = randomUUID();
    expect(await aiAgentConversationExportHook(hookCtx(owner))).toBeNull();

    await seedHeader(owner);
    await seedHeader(randomUUID());

    const result = await aiAgentConversationExportHook(hookCtx(owner));
    expect(result?.entity).toBe("ai-agent-conversation");
    expect(result?.rows.length).toBe(1);
  });

  test("delete purges only the owner's headers", async () => {
    const owner = randomUUID();
    const mine = await seedHeader(owner);
    const theirs = await seedHeader(randomUUID());

    await aiAgentConversationDeleteHook(hookCtx(owner), "delete");

    expect(await existingIds([mine, theirs])).toEqual([theirs]);
  });

  test("anonymize severs the owner link but keeps the row", async () => {
    const owner = randomUUID();
    const id = await seedHeader(owner);

    await aiAgentConversationDeleteHook(hookCtx(owner), "anonymize");

    expect(await existingIds([id])).toEqual([id]);
    expect(await ownerIdOf(id)).toBeNull();
  });
});

describe("hidePrompt", () => {
  async function turnsAfterSend(hidePrompt: boolean): Promise<readonly AgentTurn[]> {
    const conversationId = randomUUID();
    scriptAnswer("Here is the draft.");
    await streamTurnsOn(stack, userA, {
      conversationId,
      prompt: "Instruction the user never typed",
      locale: "en",
      ...(hidePrompt && { hidePrompt: true }),
    });
    return turnsOf(userA, conversationId);
  }

  test("the stored user turn carries hidden and the loaded transcript omits it", async () => {
    const turns = await turnsAfterSend(true);
    const userTurn = turns.find((turn) => turn.role === "user");
    expect(userTurn?.payload).toMatchObject({ kind: "text", hidden: true });

    const shown = visibleTranscriptTurns(turns);
    expect(shown.some((turn) => turn.role === "user")).toBe(false);
    expect(shown.some((turn) => turn.role === "assistant")).toBe(true);
  });

  test("without the flag the user turn is stored plain and stays in the transcript", async () => {
    const turns = await turnsAfterSend(false);
    const userTurn = turns.find((turn) => turn.role === "user");
    expect(userTurn?.payload).not.toHaveProperty("hidden");
    expect(visibleTranscriptTurns(turns).some((turn) => turn.role === "user")).toBe(true);
  });
});
