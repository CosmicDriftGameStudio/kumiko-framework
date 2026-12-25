// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// approve-always claims the proposal before it writes the permission rule, so a failing rule write must
// leave an error turn that answers the proposal instead of a dangling one. The rule write is made to
// fail the real way: the caller has used up the set-permission rate limit (30 per minute and user).
// Real HTTP + SSE over setupAppTestStack, never createTestDispatcher.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import {
  AGENT_REASONS,
  AI_AGENT_MODE_CONFIG_KEY,
  AI_AGENT_MONTHLY_TOKEN_LIMIT_CONFIG_KEY,
  APPROVE_ALWAYS_QN,
  aiAgentConversationEntity,
  aiAgentPermissionEntity,
  aiAgentToolCallEntity,
  aiAgentTurnEntity,
  createAiAgentFeature,
  PERMISSION_LIST_QN,
  SET_PERMISSION_QN,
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
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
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

const NOTE_FEATURE = "approvefailtest";
const NOTE_QN = `${NOTE_FEATURE}:write:note-down`;
const NOTE_TOOL_NAME = toolNameForQn(NOTE_QN);
const SET_PERMISSION_CALLS_UNTIL_LIMIT = 30;
// The limiter is a token bucket that refills one token every 2 s: a slow run would earn a token
// back and the rule write would pass.
const RATE_LIMIT_NOW_MS = Date.now();
const TENANT = 74101;

const noteFeature = defineFeature(NOTE_FEATURE, (r) => {
  r.writeHandler({
    name: "note-down",
    schema: z.object({ text: z.string() }),
    handler: async () => ({ isSuccess: true as const, data: { ok: true } }),
    access: { roles: ["TenantAdmin"] },
    description: "Note something down.",
  });
});

const mockProvider: MockProvider = createMockProvider();
const mockProviderFeature = defineFeature("test-llm-mock", (r) => {
  r.requires({ features: ["ai-foundation"] });
  const plugin: LLMProviderPlugin = singleModelPlugin(mockProvider);
  r.applyExtension({ name: "llmProvider", entity: "mock", ...plugin });
});

let stack: TestStack;
let failTokenLimitRead = false;

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  const configResolver = createConfigResolver({ cipher: encryption });
  const resolver: typeof configResolver = {
    ...configResolver,
    get: (...args: Parameters<typeof configResolver.get>) =>
      failTokenLimitRead && args[0] === AI_AGENT_MONTHLY_TOKEN_LIMIT_CONFIG_KEY
        ? Promise.reject(new Error("config store unavailable"))
        : configResolver.get(...args),
  };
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
      noteFeature,
      mockProviderFeature,
      promptStoreFeature,
    ],
    {
      includeBundled: false,
      masterKeyProvider,
      rateLimitNowMs: () => RATE_LIMIT_NOW_MS,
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
  await unsafeCreateEntityTable(stack.db, promptTemplateVersionEntity, "prompt-template-version");
  await unsafePushTables(stack.db, { configValuesTable, tenant_secrets: tenantSecretsTable });
});

afterAll(async () => {
  await stack.cleanup();
});

const user = createTestUser({
  id: 1,
  tenantId: testTenantId(TENANT),
  roles: ["User", "TenantAdmin"],
});

async function proposeNote(
  caller: typeof user = user,
): Promise<{ conversationId: string; proposalTurnId: string }> {
  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: "ai-foundation:config:text-connection", value: "mock" },
    caller,
  );
  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: AI_AGENT_MODE_CONFIG_KEY, value: "approval" },
    caller,
  );
  mockProvider.scriptToolCall(NOTE_TOOL_NAME, { text: "remember the milk" });
  const csrfToken = generateToken();
  const authJwt = await stack.jwt.sign(caller);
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
    prompt: "Note this down",
    context: { workspaceId: "ws-1", locale: "en" },
  })) {
    if (isAgentTurnFrame(frame) && frame.payload.kind === "proposal") {
      return { conversationId, proposalTurnId: frame.id };
    }
  }
  throw new Error("the agent did not propose the note");
}

// Own user: the rate limit test below counts on a fresh bucket of its user.
const partialSelectionUser = createTestUser({
  id: 2,
  tenantId: testTenantId(TENANT),
  roles: ["User", "TenantAdmin"],
});

describe("approve-always with a partial selection", () => {
  test("it is refused and the proposal stays open, so a deselected step never runs", async () => {
    const { conversationId, proposalTurnId } = await proposeNote(partialSelectionUser);

    const failure = await stack.http.writeErr(
      APPROVE_ALWAYS_QN,
      { conversationId, proposalTurnId, toolCallIds: ["any-step"] },
      partialSelectionUser,
    );
    expect(failure.httpStatus).toBe(400);

    const { rows } = await stack.http.queryOk<{
      rows: readonly { conversationId: string; answersTurnId: string | null }[];
    }>(TURN_LIST_QN, {}, partialSelectionUser);
    expect(
      rows.filter(
        (row) => row.conversationId === conversationId && row.answersTurnId === proposalTurnId,
      ),
    ).toEqual([]);
  });
});

describe("approve-always when the permission rule cannot be written", () => {
  test("the proposal is answered by an error turn and the call is not dispatched", async () => {
    const { conversationId, proposalTurnId } = await proposeNote();
    for (let call = 0; call < SET_PERMISSION_CALLS_UNTIL_LIMIT; call++) {
      await stack.http.writeOk(
        SET_PERMISSION_QN,
        { handlerQn: NOTE_QN, scope: "user", decision: "ask" },
        user,
      );
    }

    const failure = await stack.http.writeErr(
      APPROVE_ALWAYS_QN,
      { conversationId, proposalTurnId },
      user,
    );
    expect(failure.httpStatus).toBe(429);

    const { rows } = await stack.http.queryOk<{
      rows: readonly {
        conversationId: string;
        kind: string;
        answersTurnId: string | null;
        payload: string;
      }[];
    }>(TURN_LIST_QN, {}, user);
    const answers = rows.filter(
      (row) => row.conversationId === conversationId && row.answersTurnId === proposalTurnId,
    );
    expect(answers.filter((row) => row.kind === "tool")).toEqual([]);
    const errorTurn = answers.find((row) => row.kind === "error");
    expect(JSON.parse(errorTurn?.payload ?? "{}")).toEqual({
      kind: "error",
      reason: AGENT_REASONS.toolFailed,
      message: "The permission rule could not be saved.",
    });
    const rules = await stack.http.queryOk<{
      rows: readonly { handlerQn: string; decision: string }[];
    }>(PERMISSION_LIST_QN, {}, user);
    expect(rules.rows.find((rule) => rule.handlerQn === NOTE_QN)?.decision).toBe("ask");
  });
});

const capReadFailureUser = createTestUser({
  id: 3,
  tenantId: testTenantId(TENANT),
  roles: ["User", "TenantAdmin"],
});

describe("approve-always when the token budget cannot be read", () => {
  test("it fails before the claim: no rule is written and the proposal can still be approved", async () => {
    const { conversationId, proposalTurnId } = await proposeNote(capReadFailureUser);

    failTokenLimitRead = true;
    try {
      await stack.http.writeErr(
        APPROVE_ALWAYS_QN,
        { conversationId, proposalTurnId },
        capReadFailureUser,
      );
    } finally {
      failTokenLimitRead = false;
    }

    const rules = await stack.http.queryOk<{
      rows: readonly { handlerQn: string; decision: string }[];
    }>(PERMISSION_LIST_QN, {}, capReadFailureUser);
    expect(
      rules.rows.filter((rule) => rule.handlerQn === NOTE_QN && rule.decision === "always"),
    ).toEqual([]);

    mockProvider.script({
      text: "Noted.",
      toolCalls: [],
      usage: { inputTokens: 5, outputTokens: 5 },
      stopReason: "end_turn",
    });
    await stack.http.writeOk(
      APPROVE_ALWAYS_QN,
      { conversationId, proposalTurnId },
      capReadFailureUser,
    );
  });
});
