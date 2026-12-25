// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// Full-stack DoD integration test — `createAiAgentFeature({
// denyQns })` must reach both `buildAgentManifest` and `buildToolCatalog` at
// every builder that constructs them, not just the stream-turn path. Drives
// `ai-agent:stream:turn` and `ai-agent:write:set-permission` through the REAL
// HTTP + SSE surface (setupTestStack, createLiveDispatcher), never
// createTestDispatcher. Mirrors ai-agent-permissions.integration.test.ts's
// harness. A hand-built "denytest" feature provides two agent-exposed query
// handlers: one denied via `denyQns`, one left alone as a control.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import {
  AGENT_REASONS,
  type AgentTurn,
  APPROVE_ALWAYS_QN,
  APPROVE_QN,
  aiAgentConversationEntity,
  aiAgentPermissionEntity,
  aiAgentToolCallEntity,
  aiAgentTurnAggregateId,
  aiAgentTurnEntity,
  aiAgentTurnTableFromRegistry,
  createAiAgentFeature,
  PERMISSION_LIST_QN,
  SET_PERMISSION_QN,
  TURN_STREAM_QN,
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
import { generateToken } from "@cosmicdrift/kumiko-framework/api";
import { createEventStoreExecutor, createTenantDb } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createSystemUser,
  createTextField,
  defineFeature,
} from "@cosmicdrift/kumiko-framework/engine";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { promptStoreFeature, promptTemplateVersionEntity } from "@cosmicdrift/kumiko-prompt-store";
import { createLiveDispatcher } from "@cosmicdrift/kumiko-renderer/live";
import {
  createMutableMasterKeyProvider,
  createTestEnvelopeCipher,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { createAiAgentEditFeature } from "../edit/index.ts";
import { type AgentStreamFrame, isAgentTurnFrame } from "../types.ts";
import { sentActionNames } from "./sent-turns.ts";

const DENYTEST_FEATURE = "denytest";
const KEPT_PING_QN = `${DENYTEST_FEATURE}:query:kept-ping`;
const DENIED_PING_QN = `${DENYTEST_FEATURE}:query:denied-ping`;
const DENIED_ADMIN_PING_QN = `${DENYTEST_FEATURE}:query:denied-admin-ping`;
const DENIED_GADGET_LIST_QN = `${DENYTEST_FEATURE}:query:denied-gadget:list`;
const KEPT_PING_TOOL_NAME = toolNameForQn(KEPT_PING_QN);
const DENIED_PING_TOOL_NAME = toolNameForQn(DENIED_PING_QN);
const DENIED_TENANT_QN = "tenant:write:update-member-roles";
const KEPT_TENANT_QN = "tenant:write:cancel-invitation";

let deniedPingRuns = 0;

const gadgetFields = {
  name: createTextField({ required: true, personal: false, reason: "test_fixture" }),
};
const deniedGadgetEntity = createEntity({
  name: "denied-gadget",
  table: "deny_test_denied_gadgets",
  fields: gadgetFields,
});
const keptGadgetEntity = createEntity({
  name: "kept-gadget",
  table: "deny_test_kept_gadgets",
  fields: gadgetFields,
});
const gadgetCrudOptions = {
  write: { access: { roles: ["TenantAdmin"] } },
  read: { access: { roles: ["User", "TenantAdmin"] } },
  verbs: { create: true, update: false, delete: false, restore: false, list: true, detail: false },
} as const;

const denytestFeature = defineFeature(DENYTEST_FEATURE, (r) => {
  r.queryHandler({
    name: "kept-ping",
    schema: z.object({}),
    handler: async () => ({ ok: true }),
    access: { roles: ["User", "TenantAdmin"] },
    description: "Kept ping — not in denyQns.",
  });
  r.queryHandler({
    name: "denied-ping",
    schema: z.object({}),
    handler: async () => {
      deniedPingRuns++;
      return { ok: true };
    },
    access: { roles: ["User", "TenantAdmin"] },
    description: "Denied ping — opted out via denyQns.",
  });
  r.queryHandler({
    name: "denied-admin-ping",
    schema: z.object({}),
    handler: async () => ({ ok: true }),
    access: { roles: ["TenantAdmin"] },
    description: "Admin-only reserved action.",
  });
  r.crud(deniedGadgetEntity, gadgetCrudOptions);
  r.crud(keptGadgetEntity, gadgetCrudOptions);
});

const mockProvider: MockProvider = createMockProvider();

const mockProviderFeature = defineFeature("test-llm-mock", (r) => {
  r.requires({ features: ["ai-foundation"] });
  const plugin: LLMProviderPlugin = singleModelPlugin(mockProvider);
  r.applyExtension({ name: "llmProvider", entity: "mock", ...plugin });
});

async function buildDenyQnsTestStack(): Promise<TestStack> {
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  const resolver = createConfigResolver({ cipher: encryption });

  const initialKp = createEnvMasterKeyProvider({
    env: {
      KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
      KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
    },
  });
  const providerRef = createMutableMasterKeyProvider(initialKp);

  const built = await setupAppTestStack(
    [
      createConfigFeature(),
      createTenantFeature(),
      createSecretsFeature(),
      createCapCounterFeature(),
      aiFoundationFeature,
      promptStoreFeature,
      createAiAgentFeature({
        editEnabled: true,
        denyQns: [DENIED_PING_QN, DENIED_ADMIN_PING_QN, DENIED_GADGET_LIST_QN, DENIED_TENANT_QN],
      }),
      createAiAgentEditFeature(),
      denytestFeature,
      mockProviderFeature,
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

  await unsafeCreateEntityTable(built.db, tenantEntity);
  await unsafeCreateEntityTable(built.db, aiAgentTurnEntity);
  await unsafeCreateEntityTable(built.db, aiAgentConversationEntity);
  await unsafeCreateEntityTable(built.db, aiAgentToolCallEntity);
  await unsafeCreateEntityTable(built.db, aiAgentPermissionEntity);
  await unsafeCreateEntityTable(built.db, deniedGadgetEntity);
  await unsafeCreateEntityTable(built.db, keptGadgetEntity);
  await unsafeCreateEntityTable(built.db, promptTemplateVersionEntity, "prompt-template-version");
  await unsafePushTables(built.db, {
    configValuesTable,
    tenant_secrets: tenantSecretsTable,
  });
  return built;
}

let stack: TestStack;

beforeAll(async () => {
  stack = await buildDenyQnsTestStack();
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(() => {
  mockProvider.reset();
  deniedPingRuns = 0;
});

function tenantUser(tenantNumber: number, userNumber: number, roles: readonly string[]) {
  return createTestUser({ id: userNumber, tenantId: testTenantId(tenantNumber), roles });
}

function admin(tenantNumber: number) {
  return tenantUser(tenantNumber, 1, ["User", "TenantAdmin"]);
}

async function selectMockProvider(forUser: ReturnType<typeof admin>) {
  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: "ai-foundation:config:text-connection", value: "mock" },
    forUser,
  );
}

async function dispatcherFor(user: ReturnType<typeof admin>) {
  const authJwt = await stack.jwt.sign(user);
  const csrfToken = generateToken();
  const cookieHeader = `kumiko_auth=${authJwt}; kumiko_csrf=${csrfToken}`;
  const fetchImpl = (async (url: unknown, init?: RequestInit) => {
    return stack.app.request(String(url), {
      ...(init ?? {}),
      headers: { ...(init?.headers ?? {}), Cookie: cookieHeader },
    });
  }) as unknown as typeof fetch;
  return createLiveDispatcher({ fetch: fetchImpl, readCsrf: () => csrfToken });
}

async function streamTurns(
  user: ReturnType<typeof admin>,
  payload: Readonly<Record<string, unknown>>,
): Promise<readonly AgentTurn[]> {
  const dispatcher = await dispatcherFor(user);
  const turns: AgentTurn[] = [];
  for await (const turn of dispatcher.stream<AgentStreamFrame>(TURN_STREAM_QN, payload)) {
    if (isAgentTurnFrame(turn)) turns.push(turn);
  }
  return turns;
}

describe("ai-agent denyQns — DoD via real HTTP + SSE", () => {
  test("stream path: buildStreamTurnHandler's manifest+catalog withhold the denied handler, keep the other", async () => {
    const TENANT = 48601;
    const user = admin(TENANT);
    await selectMockProvider(user);

    mockProvider.script({
      text: "hi",
      toolCalls: [],
      usage: { inputTokens: 5, outputTokens: 5 },
      stopReason: "end_turn",
    });

    await streamTurns(user, {
      conversationId: randomUUID(),
      prompt: "hello",
      context: { workspaceId: "ws-1", locale: "en" },
    });

    const lastRequest = mockProvider.requests.at(-1);
    const sentToolNames = sentActionNames(lastRequest);

    expect(sentToolNames).toContain(KEPT_PING_TOOL_NAME);
    expect(sentToolNames).not.toContain(DENIED_PING_TOOL_NAME);
  });

  test("reserved actions: the denied handler's description reaches the model only for callers who may run it", async () => {
    const TENANT = 48620;
    const adminUser = admin(TENANT);
    const plainUser = tenantUser(TENANT, 2, ["User"]);
    await selectMockProvider(adminUser);
    const script = {
      text: "hi",
      toolCalls: [],
      usage: { inputTokens: 5, outputTokens: 5 },
      stopReason: "end_turn",
    } as const;

    mockProvider.script(script);
    await streamTurns(adminUser, {
      conversationId: randomUUID(),
      prompt: "hello",
      context: { workspaceId: "ws-1", locale: "en" },
    });
    const adminPrefix = (mockProvider.requests.at(-1)?.cacheable ?? []).map((m) =>
      String(m.content),
    );
    const adminReserved = adminPrefix.find((c) => c.startsWith("ACTIONS RESERVED FOR THE USER"));
    expect(adminReserved).toContain("Denied ping — opted out via denyQns.");
    expect(adminReserved).toContain("Admin-only reserved action.");
    expect(adminReserved).not.toContain(DENIED_PING_QN);

    mockProvider.script(script);
    await streamTurns(plainUser, {
      conversationId: randomUUID(),
      prompt: "hello",
      context: { workspaceId: "ws-1", locale: "en" },
    });
    const plainPrefix = (mockProvider.requests.at(-1)?.cacheable ?? []).map((m) =>
      String(m.content),
    );
    const plainReserved = plainPrefix.find((c) => c.startsWith("ACTIONS RESERVED FOR THE USER"));
    expect(plainReserved).toContain("Denied ping — opted out via denyQns.");
    expect(plainReserved).not.toContain("Admin-only reserved action.");
  });

  test("permission path: buildSetPermissionHandler's manifest refuses a rule on the denied handler, allows the other", async () => {
    const TENANT = 48602;
    const user = admin(TENANT);

    await stack.http.writeOk(
      SET_PERMISSION_QN,
      { handlerQn: KEPT_PING_QN, scope: "user", decision: "ask" },
      user,
    );

    const rejection = await stack.http.writeErr(
      SET_PERMISSION_QN,
      { handlerQn: DENIED_PING_QN, scope: "user", decision: "ask" },
      user,
    );
    expect(rejection.details).toMatchObject({ reason: AGENT_REASONS.toolNotAllowed });
  });

  test("entity CRUD path: a denied list verb is withheld from the tool list, its sibling entity is kept", async () => {
    const user = admin(48603);
    await selectMockProvider(user);
    mockProvider.script({
      text: "hi",
      toolCalls: [],
      usage: { inputTokens: 5, outputTokens: 5 },
      stopReason: "end_turn",
    });

    await streamTurns(user, {
      conversationId: randomUUID(),
      prompt: "hello",
      context: { workspaceId: "ws-1", locale: "en" },
    });

    const sentToolNames = sentActionNames(mockProvider.requests.at(-1));
    expect(sentToolNames.filter((name) => name.includes("kept-gadget"))).not.toHaveLength(0);
    expect(sentToolNames.filter((name) => name.includes("denied-gadget"))).toHaveLength(0);
  });

  test("camelCase-registered handler: the kebab denyQns entry withholds it, its undenied sibling is kept", async () => {
    const user = admin(48610);
    await selectMockProvider(user);
    mockProvider.script({
      text: "hi",
      toolCalls: [],
      usage: { inputTokens: 5, outputTokens: 5 },
      stopReason: "end_turn",
    });

    await streamTurns(user, {
      conversationId: randomUUID(),
      prompt: "hello",
      context: { workspaceId: "ws-1", locale: "en" },
    });

    const sentToolNames = sentActionNames(mockProvider.requests.at(-1));
    expect(sentToolNames).toContain(toolNameForQn(KEPT_TENANT_QN));
    expect(sentToolNames).not.toContain(toolNameForQn(DENIED_TENANT_QN));
  });

  test("camelCase-registered handler: set-permission refuses a rule on the denied tenant handler", async () => {
    const rejection = await stack.http.writeErr(
      SET_PERMISSION_QN,
      { handlerQn: DENIED_TENANT_QN, scope: "user", decision: "ask" },
      admin(48611),
    );
    expect(rejection.details).toMatchObject({ reason: AGENT_REASONS.toolNotAllowed });
  });

  // A proposal persisted before the handler was opted out (or an older deploy's) can still name
  // it; approving must neither dispatch it nor write a permanent rule for it.
  async function seedProposalFor(
    user: ReturnType<typeof admin>,
    tenantNumber: number,
    handlerQn: string,
  ): Promise<{ readonly conversationId: string; readonly proposalTurnId: string }> {
    const tenantId = testTenantId(tenantNumber);
    const conversationId = randomUUID();
    const proposalTurnId = aiAgentTurnAggregateId(tenantId, conversationId, 1);
    const created = await createEventStoreExecutor(
      aiAgentTurnTableFromRegistry(stack.registry),
      aiAgentTurnEntity,
      { entityName: "ai-agent-turn" },
    ).create(
      {
        id: proposalTurnId,
        conversationId,
        seq: 1,
        role: "assistant",
        kind: "proposal",
        payload: JSON.stringify({
          kind: "proposal",
          calls: [
            {
              toolCallId: "call-1",
              toolName: toolNameForQn(handlerQn),
              handlerQn,
              risk: "low",
              input: {},
              label: "Denied ping",
            },
          ],
        }),
        authorId: user.id,
      },
      createSystemUser(tenantId),
      createTenantDb({ db: stack.db, tenantId, mode: "tenant" }),
    );
    expect(created.isSuccess).toBe(true);
    return { conversationId, proposalTurnId };
  }

  test("approve path: a proposal naming the denied handler is not dispatched", async () => {
    const user = admin(48604);
    await selectMockProvider(user);
    const { conversationId, proposalTurnId } = await seedProposalFor(user, 48604, DENIED_PING_QN);

    const result = await stack.http.writeOk<{
      readonly results: readonly { readonly ok: boolean }[];
    }>(APPROVE_QN, { conversationId, proposalTurnId }, user);

    expect(result.results.map((entry) => entry.ok)).toEqual([false]);
    expect(deniedPingRuns).toBe(0);
  });

  test("approve-always path: refuses a rule for the denied handler, writes no rule and dispatches nothing", async () => {
    const user = admin(48605);
    await selectMockProvider(user);
    const { conversationId, proposalTurnId } = await seedProposalFor(user, 48605, DENIED_PING_QN);

    const rejection = await stack.http.writeErr(
      APPROVE_ALWAYS_QN,
      { conversationId, proposalTurnId },
      user,
    );

    expect(rejection.details).toMatchObject({ reason: AGENT_REASONS.toolNotAllowed });
    expect(deniedPingRuns).toBe(0);
    const rules = await stack.http.queryOk<{
      readonly rows: readonly { readonly handlerQn: string }[];
    }>(PERMISSION_LIST_QN, {}, user);
    expect(rules.rows.find((row) => row.handlerQn === DENIED_PING_QN)).toBeUndefined();
  });
});
