// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// A subject-KMS outage that starts while an approved write is committing must not turn the approve
// into a 503: the record exists, so the approve reports it; the audit row is finished and no tool turn is saved.
// Real HTTP + SSE over setupAppTestStack; only the LLM provider is mocked.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import {
  AGENT_REASONS,
  AI_AGENT_MODE_CONFIG_KEY,
  APPROVE_QN,
  aiAgentConversationEntity,
  aiAgentPermissionEntity,
  aiAgentToolCallEntity,
  aiAgentTurnEntity,
  createAiAgentFeature,
  TOOL_CALL_LIST_QN,
  TURN_LIST_QN,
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
import {
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
  type LocalKeyKmsAdapter,
} from "@cosmicdrift/kumiko-framework/crypto";
import {
  createEventStoreExecutor,
  entityTableFromRegistry,
} from "@cosmicdrift/kumiko-framework/db";
import { createEntity, createTextField, defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { promptStoreFeature, promptTemplateVersionEntity } from "@cosmicdrift/kumiko-prompt-store";
import { createLiveDispatcher } from "@cosmicdrift/kumiko-renderer/live";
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
import { type AgentStreamFrame, isAgentTurnFrame } from "../types.ts";

const FEATURE = "stepnotsavedtest";
const TENANT = 74201;
const PLAIN_ENTITY = "gadget";
const GADGET_LIST_QN = `${FEATURE}:query:${PLAIN_ENTITY}:list`;
const BUILD_QN = `${FEATURE}:write:build-gadget`;
const BUILD_TOOL_NAME = toolNameForQn(BUILD_QN);

const gadgetEntity = createEntity({
  name: PLAIN_ENTITY,
  table: "ai_agent_step_not_saved_gadgets",
  fields: {
    name: createTextField({ required: true, personal: false, reason: "test_fixture" }),
  },
});

// The adapter throws the way an unreachable key store does, so the framework classifies it as an outage.
class SwitchableKmsAdapter implements LocalKeyKmsAdapter {
  readonly capabilities = { mode: "local-key" } as const;
  down = false;
  private readonly inner = new InMemoryKmsAdapter();

  private assertUp(): void {
    if (this.down) throw new Error("key store unreachable");
  }
  async createKey(...args: Parameters<InMemoryKmsAdapter["createKey"]>) {
    this.assertUp();
    return this.inner.createKey(...args);
  }
  async getKey(...args: Parameters<InMemoryKmsAdapter["getKey"]>) {
    this.assertUp();
    return this.inner.getKey(...args);
  }
  async eraseKey(...args: Parameters<InMemoryKmsAdapter["eraseKey"]>) {
    return this.inner.eraseKey(...args);
  }
  async health() {
    this.assertUp();
    return this.inner.health();
  }
}

const kms = new SwitchableKmsAdapter();

const gadgetFeature = defineFeature(FEATURE, (r) => {
  r.crud(gadgetEntity, {
    write: { access: { roles: ["TenantAdmin"] } },
    read: { access: { roles: ["User", "TenantAdmin"] } },
    verbs: {
      create: false,
      update: false,
      delete: false,
      restore: false,
      list: true,
      detail: true,
    },
  });
  r.writeHandler({
    name: "build-gadget",
    schema: z.object({ name: z.string() }),
    handler: async (event, ctx) => {
      const table = entityTableFromRegistry(ctx.registry, PLAIN_ENTITY, gadgetEntity);
      const exec = createEventStoreExecutor(table, gadgetEntity, { entityName: PLAIN_ENTITY });
      const created = await exec.create({ name: event.payload.name }, event.user, ctx.db);
      // The outage starts right after the record is written, before the turn history is saved.
      kms.down = true;
      return created;
    },
    access: { roles: ["TenantAdmin"] },
    description: "Build a gadget.",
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
  configurePiiSubjectKms(kms);
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  const resolver = createConfigResolver({ cipher: encryption });
  const masterKeyProvider = createMutableMasterKeyProvider(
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
      gadgetFeature,
      mockProviderFeature,
      promptStoreFeature,
    ],
    {
      includeBundled: false,
      masterKeyProvider,
      extraContext: ({ db, registry }) => ({
        configResolver: resolver,
        configEncryption: encryption,
        configAccessorFactory: createConfigAccessorFactory(registry, resolver),
        secrets: createSecretsContext({ db, registry, masterKeyProvider }),
      }),
    },
  );
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, aiAgentTurnEntity);
  await unsafeCreateEntityTable(stack.db, aiAgentConversationEntity);
  await unsafeCreateEntityTable(stack.db, aiAgentToolCallEntity);
  await unsafeCreateEntityTable(stack.db, aiAgentPermissionEntity);
  await unsafeCreateEntityTable(stack.db, gadgetEntity);
  await unsafeCreateEntityTable(stack.db, promptTemplateVersionEntity, "prompt-template-version");
  await unsafePushTables(stack.db, { configValuesTable, tenant_secrets: tenantSecretsTable });
});

afterAll(async () => {
  await stack?.cleanup();
  resetPiiSubjectKmsForTests();
});

beforeEach(() => {
  mockProvider.reset();
  kms.down = false;
});

afterEach(() => {
  kms.down = false;
});

const user = createTestUser({
  id: 1,
  tenantId: testTenantId(TENANT),
  roles: ["User", "TenantAdmin"],
});

async function proposeGadget(): Promise<{ conversationId: string; proposalTurnId: string }> {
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
  mockProvider.scriptToolCall(BUILD_TOOL_NAME, { name: "sprocket" });
  const csrfToken = generateToken();
  const authJwt = await stack.jwt.sign(user);
  const fetchImpl = (async (url: unknown, init?: RequestInit) =>
    stack.app.request(String(url), {
      ...(init ?? {}),
      headers: {
        ...(init?.headers ?? {}),
        Cookie: `kumiko_auth=${authJwt}; kumiko_csrf=${csrfToken}`,
      },
    })) as unknown as typeof fetch;
  const dispatcher = createLiveDispatcher({ fetch: fetchImpl, readCsrf: () => csrfToken });
  const conversationId = randomUUID();
  for await (const frame of dispatcher.stream<AgentStreamFrame>(TURN_STREAM_QN, {
    conversationId,
    prompt: "Build a gadget",
    context: { workspaceId: "ws-1", locale: "en" },
  })) {
    if (isAgentTurnFrame(frame) && frame.payload.kind === "proposal") {
      return { conversationId, proposalTurnId: frame.id };
    }
  }
  throw new Error("the agent did not propose the gadget");
}

async function gadgetNames(): Promise<readonly string[]> {
  const { rows } = await stack.http.queryOk<{ rows: readonly { name: string }[] }>(
    GADGET_LIST_QN,
    {},
    user,
  );
  return rows.map((row) => row.name);
}

describe("approve when the key store fails right after the write committed", () => {
  test("reports the record, saves no tool turn and rejects a second approve", async () => {
    const { conversationId, proposalTurnId } = await proposeGadget();

    const approved = await stack.http.writeOk<{
      results: readonly { ok: boolean; recordId?: string }[];
    }>(APPROVE_QN, { conversationId, proposalTurnId }, user);

    expect(approved.results).toHaveLength(1);
    expect(approved.results[0]?.ok).toBe(true);
    expect(approved.results[0]?.recordId).toEqual(expect.any(String));
    expect(kms.down).toBe(true);

    kms.down = false;
    expect(await gadgetNames()).toEqual(["sprocket"]);

    const { rows: turns } = await stack.http.queryOk<{
      rows: readonly { conversationId: string; kind: string; answersTurnId: string | null }[];
    }>(TURN_LIST_QN, {}, user);
    const answers = turns.filter(
      (row) => row.conversationId === conversationId && row.answersTurnId === proposalTurnId,
    );
    expect(answers.filter((row) => row.kind === "tool")).toEqual([]);

    const { rows: audits } = await stack.http.queryOk<{
      rows: readonly { conversationId: string; outcome: string }[];
    }>(TOOL_CALL_LIST_QN, {}, user);
    expect(
      audits.filter((row) => row.conversationId === conversationId).map((row) => row.outcome),
    ).toEqual(["ok"]);

    const second = await stack.http.writeErr(APPROVE_QN, { conversationId, proposalTurnId }, user);
    expect(second.details).toMatchObject({ reason: AGENT_REASONS.proposalAlreadyResolved });
    expect(await gadgetNames()).toEqual(["sprocket"]);
  });
});
