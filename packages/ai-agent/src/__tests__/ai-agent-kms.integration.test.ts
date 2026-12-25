// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// Turn history under a configured subject KMS: `ai-agent-turn.payload` is stored as
// `kumiko-pii:` ciphertext, so every raw history read (second stream, approve,
// approve-always, conversation-turns) has to decrypt it. Real HTTP + SSE, only the
// LLM provider is mocked.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import {
  AGENT_REASONS,
  type AgentTurn,
  AI_AGENT_MODE_CONFIG_KEY,
  APPROVE_ALWAYS_QN,
  APPROVE_QN,
  aiAgentConversationEntity,
  aiAgentPermissionEntity,
  aiAgentToolCallEntity,
  aiAgentTurnEntity,
  aiAgentTurnTableFromRegistry,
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
import { createCapCounterFeature } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import {
  ConfigHandlers,
  configValuesTable,
  createConfigAccessorFactory,
  createConfigFeature,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createSecretsContext,
  createSecretsFeature,
  tenantSecretsTable,
} from "@cosmicdrift/kumiko-bundled-features/secrets";
import { createTenantFeature, tenantEntity } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import { configurePiiSubjectKms, InMemoryKmsAdapter } from "@cosmicdrift/kumiko-framework/crypto";
import {
  createEventStoreExecutor,
  createTenantDb,
  entityTableFromRegistry,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createSelectField,
  createTextField,
  defineFeature,
  type TenantId,
  type UserDataHookCtx,
} from "@cosmicdrift/kumiko-framework/engine";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { promptStoreFeature, promptTemplateVersionEntity } from "@cosmicdrift/kumiko-prompt-store";
import {
  createMutableMasterKeyProvider,
  createTestEnvelopeCipher,
  resetPiiSubjectKmsForTests,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { createAiAgentEditFeature } from "../edit/index.ts";
import { aiAgentTurnDeleteHook } from "../hooks/ai-agent-turn.userdata-hook.ts";
import { streamTurnsOn } from "./attachment-stack-helpers.ts";
import { sentTurns } from "./sent-turns.ts";

const KMS_FEATURE = "kmstest";

const widgetEntity = createEntity({
  name: "widget",
  table: "ai_agent_kms_test_widgets",
  fields: {
    name: createTextField({
      required: true,
      searchable: true,
      filterable: true,
      personal: false,
      reason: "test_fixture",
    }),
    status: createSelectField({ options: ["idle", "activated"] as const, filterable: true }),
  },
});

const WIDGET_CREATE_QN = `${KMS_FEATURE}:write:widget:create`;
const WIDGET_DETAIL_QN = `${KMS_FEATURE}:query:widget:detail`;
const WIDGET_ACTIVATE_QN = `${KMS_FEATURE}:write:widget:activate`;
const WIDGET_ACTIVATE_TOOL_NAME = toolNameForQn(WIDGET_ACTIVATE_QN);

const activateSchema = z.object({ id: z.uuid(), version: z.number() });

const kmsTestFeature = defineFeature(KMS_FEATURE, (r) => {
  r.crud(widgetEntity, {
    write: { access: { roles: ["TenantAdmin"] } },
    read: { access: { roles: ["User", "TenantAdmin"] } },
    verbs: { create: true, update: false, delete: false, restore: false, list: true, detail: true },
  });
  r.writeHandler({
    name: "widget:activate",
    schema: activateSchema,
    handler: async (event, ctx) => {
      const table = entityTableFromRegistry(ctx.registry, "widget", widgetEntity);
      const exec = createEventStoreExecutor(table, widgetEntity, { entityName: "widget" });
      return exec.update(
        { id: event.payload.id, version: event.payload.version, changes: { status: "activated" } },
        event.user,
        ctx.db,
      );
    },
    access: { roles: ["TenantAdmin"] },
    description: "Activate a widget by id.",
  });
});

const mockProvider: MockProvider = createMockProvider();

const mockProviderFeature = defineFeature("test-llm-mock", (r) => {
  r.requires({ features: ["ai-foundation"] });
  const plugin: LLMProviderPlugin = singleModelPlugin(mockProvider);
  r.applyExtension({ name: "llmProvider", entity: "mock", ...plugin });
});

class KeyLookupCountingKms extends InMemoryKmsAdapter {
  keyLookups = 0;
  override async getKey(subject: Parameters<InMemoryKmsAdapter["getKey"]>[0]) {
    this.keyLookups++;
    return super.getKey(subject);
  }
}

const PII_KMS = new KeyLookupCountingKms();
let stack: TestStack;

beforeAll(async () => {
  configurePiiSubjectKms(PII_KMS);
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  const resolver = createConfigResolver({ cipher: encryption });
  const providerRef = createMutableMasterKeyProvider(
    createEnvMasterKeyProvider({
      env: {
        KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
        KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
      },
    }),
  );

  stack = await setupAppTestStack(
    [
      createConfigFeature(),
      createTenantFeature(),
      createSecretsFeature(),
      createCapCounterFeature(),
      aiFoundationFeature,
      createAiAgentFeature({ editEnabled: true }),
      createAiAgentEditFeature(),
      kmsTestFeature,
      mockProviderFeature,
      promptStoreFeature,
    ],
    {
      includeBundled: false,
      masterKeyProvider: providerRef,
      extraContext: ({ db, registry }) => ({
        configResolver: resolver,
        configEncryption: encryption,
        configAccessorFactory: createConfigAccessorFactory(registry, resolver),
        secrets: createSecretsContext({ db, registry, masterKeyProvider: providerRef }),
      }),
    },
  );
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, aiAgentTurnEntity);
  await unsafeCreateEntityTable(stack.db, aiAgentConversationEntity);
  await unsafeCreateEntityTable(stack.db, aiAgentToolCallEntity);
  await unsafeCreateEntityTable(stack.db, aiAgentPermissionEntity);
  await unsafeCreateEntityTable(stack.db, widgetEntity);
  await unsafeCreateEntityTable(stack.db, promptTemplateVersionEntity, "prompt-template-version");
  await unsafePushTables(stack.db, { configValuesTable, tenant_secrets: tenantSecretsTable });
});

afterAll(async () => {
  await stack?.cleanup();
  resetPiiSubjectKmsForTests();
});

beforeEach(() => {
  mockProvider.reset();
});

function adminOf(tenantNumber: number) {
  return createTestUser({
    id: 1,
    tenantId: testTenantId(tenantNumber),
    roles: ["User", "TenantAdmin"],
  });
}

type TestUser = ReturnType<typeof adminOf>;

async function prepareTenant(user: TestUser) {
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
  const created = await stack.http.writeOk<{ id: string }>(
    WIDGET_CREATE_QN,
    { name: "Widget", status: "idle" },
    user,
  );
  return created.id;
}

async function widgetStatus(user: TestUser, id: string): Promise<string> {
  const detail = await stack.http.queryOk<{ status: string }>(WIDGET_DETAIL_QN, { id }, user);
  return detail.status;
}

function scriptReply(text: string) {
  mockProvider.script({
    text,
    toolCalls: [],
    usage: { inputTokens: 0, outputTokens: 0 },
    stopReason: "end_turn",
  });
}

async function streamActivateProposal(user: TestUser, widgetId: string, conversationId: string) {
  mockProvider.script({
    text: "",
    toolCalls: [
      {
        id: `toolu_${randomUUID()}`,
        name: WIDGET_ACTIVATE_TOOL_NAME,
        input: { id: widgetId, version: 1 },
      },
    ],
    usage: { inputTokens: 0, outputTokens: 0 },
    stopReason: "tool_use",
  });
  const turns = await streamTurnsOn(stack, user, {
    conversationId,
    prompt: "Activate the widget",
    context: { workspaceId: "ws-1", locale: "en" },
  });
  const proposalTurn = turns.find((turn) => turn.payload.kind === "proposal");
  if (!proposalTurn) throw new Error("expected a proposal turn");
  return proposalTurn.id;
}

type RawTurn = { readonly id: string; readonly payload: string; readonly authorId: string | null };

async function rawTurns(tenantNumber: number, conversationId: string): Promise<readonly RawTurn[]> {
  const tenantId: TenantId = testTenantId(tenantNumber);
  return selectMany<RawTurn>(
    createTenantDb({ db: stack.db, tenantId, mode: "tenant" }),
    aiAgentTurnTableFromRegistry(stack.registry),
    { conversationId },
  );
}

async function expectPayloadsEncryptedAtRest(tenantNumber: number, conversationId: string) {
  const rows = await rawTurns(tenantNumber, conversationId);
  expect(rows.length).toBeGreaterThan(0);
  for (const row of rows) expect(row.payload.startsWith("kumiko-pii:")).toBe(true);
}

describe("ai-agent turn history under a configured subject KMS", () => {
  test("a second stream in the same conversation replays the first prompt as plaintext", async () => {
    const TENANT = 74001;
    const user = adminOf(TENANT);
    await prepareTenant(user);
    const conversationId = randomUUID();

    scriptReply("First answer.");
    await streamTurnsOn(stack, user, {
      conversationId,
      prompt: "first question about invoices",
      context: { workspaceId: "ws-1", locale: "en" },
    });
    await expectPayloadsEncryptedAtRest(TENANT, conversationId);

    scriptReply("Second answer.");
    await streamTurnsOn(stack, user, {
      conversationId,
      prompt: "second question",
      context: { workspaceId: "ws-1", locale: "en" },
    });

    const sent = JSON.stringify(sentTurns(mockProvider.requests.at(-1)));
    expect(sent).toContain("first question about invoices");
    expect(sent).toContain("First answer.");
    expect(sent).not.toContain("kumiko-pii:");
  });

  test("a stream turn reads the stored conversation once, not again for every appended turn", async () => {
    const TENANT = 74006;
    const user = adminOf(TENANT);
    await prepareTenant(user);
    const conversationId = randomUUID();
    const context = { workspaceId: "ws-1", locale: "en" };

    scriptReply("First answer.");
    await streamTurnsOn(stack, user, { conversationId, prompt: "first question", context });
    const turnsAfterFirst = (await rawTurns(TENANT, conversationId)).length;

    scriptReply("Second answer.");
    const beforeSecond = PII_KMS.keyLookups;
    await streamTurnsOn(stack, user, { conversationId, prompt: "second question", context });
    const lookupsSecond = PII_KMS.keyLookups - beforeSecond;
    const turnsAfterSecond = (await rawTurns(TENANT, conversationId)).length;

    scriptReply("Third answer.");
    const beforeThird = PII_KMS.keyLookups;
    await streamTurnsOn(stack, user, { conversationId, prompt: "third question", context });
    const lookupsThird = PII_KMS.keyLookups - beforeThird;

    expect(lookupsThird - lookupsSecond).toBe(turnsAfterSecond - turnsAfterFirst);
  });

  test("approve of a proposal runs the tool", async () => {
    const TENANT = 74002;
    const user = adminOf(TENANT);
    const widgetId = await prepareTenant(user);
    const conversationId = randomUUID();

    const proposalTurnId = await streamActivateProposal(user, widgetId, conversationId);
    await expectPayloadsEncryptedAtRest(TENANT, conversationId);
    await stack.http.writeOk(APPROVE_QN, { conversationId, proposalTurnId }, user);

    expect(await widgetStatus(user, widgetId)).toBe("activated");
  });

  test("approve-always of a proposal runs the tool", async () => {
    const TENANT = 74003;
    const user = adminOf(TENANT);
    const widgetId = await prepareTenant(user);
    const conversationId = randomUUID();

    const proposalTurnId = await streamActivateProposal(user, widgetId, conversationId);
    await stack.http.writeOk(APPROVE_ALWAYS_QN, { conversationId, proposalTurnId }, user);

    expect(await widgetStatus(user, widgetId)).toBe("activated");
  });

  test("conversation-turns returns plaintext payloads", async () => {
    const TENANT = 74004;
    const user = adminOf(TENANT);
    await prepareTenant(user);
    const conversationId = randomUUID();

    scriptReply("Plain answer.");
    await streamTurnsOn(stack, user, {
      conversationId,
      prompt: "question for the history view",
      context: { workspaceId: "ws-1", locale: "en" },
    });
    await expectPayloadsEncryptedAtRest(TENANT, conversationId);

    const result = await stack.http.queryOk<{ turns: readonly AgentTurn[] }>(
      CONVERSATION_TURNS_QN,
      { conversationId },
      user,
    );
    const texts = result.turns.flatMap((turn) =>
      turn.payload.kind === "text" ? [turn.payload.text] : [],
    );
    expect(texts).toContain("question for the history view");
    expect(texts).toContain("Plain answer.");
  });

  test("after the author is anonymized and the user key erased, another user cannot take the conversation over", async () => {
    const TENANT = 74005;
    const user = adminOf(TENANT);
    const widgetId = await prepareTenant(user);
    const conversationId = randomUUID();

    const proposalTurnId = await streamActivateProposal(user, widgetId, conversationId);
    const authorId = (await rawTurns(TENANT, conversationId)).find(
      (row) => row.authorId !== null,
    )?.authorId;
    if (!authorId) throw new Error("expected an authored turn");
    const erasedUserId = authorId;

    const hookCtx: UserDataHookCtx = {
      db: createTenantDb({ db: stack.db, tenantId: testTenantId(TENANT), mode: "tenant" }),
      registry: stack.registry,
      tenantId: testTenantId(TENANT),
      userId: erasedUserId,
    };
    await aiAgentTurnDeleteHook(hookCtx, "anonymize");
    await PII_KMS.eraseKey({ kind: "user", userId: erasedUserId });

    const otherUser = createTestUser({
      id: 2,
      tenantId: testTenantId(TENANT),
      roles: ["User", "TenantAdmin"],
    });
    await expect(
      streamTurnsOn(stack, otherUser, {
        conversationId,
        prompt: "question from the other user",
        context: { workspaceId: "ws-1", locale: "en" },
      }),
    ).rejects.toMatchObject({ details: { reason: AGENT_REASONS.conversationForbidden } });

    const result = await stack.http.queryOk<{ turns: readonly AgentTurn[] }>(
      CONVERSATION_TURNS_QN,
      { conversationId },
      otherUser,
    );
    expect(result.turns).toEqual([]);

    const error = await stack.http.writeErr(
      APPROVE_QN,
      { conversationId, proposalTurnId },
      otherUser,
    );
    expect(error.details).toMatchObject({ reason: AGENT_REASONS.conversationForbidden });
    expect(await widgetStatus(otherUser, widgetId)).toBe("idle");
  });
});
