// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// A user's share of the monthly token budget: with the tenant switch on, one user who used up their
// part gets a 429 scoped to the subject while a colleague of the same tenant keeps working.
// Real HTTP + SSE over setupAppTestStack, never createTestDispatcher.

import { afterAll, beforeAll, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import {
  AI_AGENT_MONTHLY_TOKEN_LIMIT_CONFIG_KEY,
  aiAgentConversationEntity,
  aiAgentPermissionEntity,
  aiAgentToolCallEntity,
  aiAgentTurnEntity,
  createAiAgentFeature,
} from "@cosmicdrift/kumiko-ai-agent";
import {
  aiFoundationFeature,
  createMockProvider,
  type LLMProviderPlugin,
  type MockProvider,
  singleModelPlugin,
} from "@cosmicdrift/kumiko-ai-foundation";
import {
  capCounterEntity,
  createCapCounterFeature,
} from "@cosmicdrift/kumiko-bundled-features/cap-counter";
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
import { configureBlindIndexKey } from "@cosmicdrift/kumiko-framework/crypto";
import { buildEntityTable, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { promptStoreFeature, promptTemplateVersionEntity } from "@cosmicdrift/kumiko-prompt-store";
import {
  createMutableMasterKeyProvider,
  createTestEnvelopeCipher,
  resetBlindIndexKeyForTests,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import {
  AI_AGENT_USER_CAP_SHARE_ENABLED_CONFIG_KEY,
  AI_AGENT_USER_CAP_SHARE_PERCENT_CONFIG_KEY,
} from "../constants.ts";
import type { AgentTurn } from "../types.ts";
import { streamTurnsOn } from "./attachment-stack-helpers.ts";

const MONTHLY_LIMIT = 100_000;
const SHARE_PERCENT = 25;

const mockProvider: MockProvider = createMockProvider();
const mockProviderFeature = defineFeature("test-llm-mock", (r) => {
  r.requires({ features: ["ai-foundation"] });
  const plugin: LLMProviderPlugin = singleModelPlugin(mockProvider);
  r.applyExtension({ name: "llmProvider", entity: "mock", ...plugin });
});

let stack: TestStack;

beforeAll(async () => {
  // The per-user share is keyed by an HMAC of the user, so without this key it does not limit.
  configureBlindIndexKey(randomBytes(32).toString("base64"));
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
      promptStoreFeature,
      createAiAgentFeature(),
      mockProviderFeature,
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
  await unsafeCreateEntityTable(stack.db, promptTemplateVersionEntity, "prompt-template-version");
  await unsafePushTables(stack.db, { configValuesTable, tenant_secrets: tenantSecretsTable });
});

afterAll(async () => {
  resetBlindIndexKeyForTests();
  await stack.cleanup();
});

beforeEach(() => {
  mockProvider.reset();
});

function tenantUser(tenantNumber: number, userNumber: number) {
  return createTestUser({
    id: userNumber,
    tenantId: testTenantId(tenantNumber),
    roles: ["User", "TenantAdmin"],
  });
}

async function setConfig(forUser: ReturnType<typeof tenantUser>, key: string, value: unknown) {
  await stack.http.writeOk(ConfigHandlers.set, { key, value }, forUser);
}

async function prepareTenant(
  forUser: ReturnType<typeof tenantUser>,
  shareEnabled: boolean,
  sharePercent = SHARE_PERCENT,
) {
  await setConfig(forUser, "ai-foundation:config:text-connection", "mock");
  await setConfig(forUser, AI_AGENT_MONTHLY_TOKEN_LIMIT_CONFIG_KEY, MONTHLY_LIMIT);
  if (shareEnabled) {
    await setConfig(forUser, AI_AGENT_USER_CAP_SHARE_ENABLED_CONFIG_KEY, true);
    await setConfig(forUser, AI_AGENT_USER_CAP_SHARE_PERCENT_CONFIG_KEY, sharePercent);
  }
}

function scriptAnswer(inputTokens: number, outputTokens: number) {
  mockProvider.script({
    text: "Done.",
    toolCalls: [],
    usage: { inputTokens, outputTokens },
    stopReason: "end_turn",
  });
}

async function runTurn(forUser: ReturnType<typeof tenantUser>) {
  return streamTurnsOn(stack, forUser, {
    conversationId: randomUUID(),
    prompt: "Hello",
    context: { workspaceId: "ws-1", locale: "en" },
  });
}

describe("a user's share of the monthly token budget", () => {
  test("with the switch off, a user who used 40% of the budget keeps going", async () => {
    const userA = tenantUser(74201, 1);
    await prepareTenant(userA, false);
    setSystemTime(new Date("2026-10-16T12:00:00Z"));
    try {
      scriptAnswer(40_000, 100);
      await runTurn(userA);

      scriptAnswer(10, 10);
      const second = await runTurn(userA);
      expect(second.some((turn) => turn.payload.kind === "text")).toBe(true);
    } finally {
      setSystemTime();
    }
  });

  test("with the switch on, a user past their share gets a subject 429 while a colleague still works", async () => {
    const userA = tenantUser(74202, 1);
    const userB = tenantUser(74202, 2);
    await prepareTenant(userA, true);
    setSystemTime(new Date("2026-10-16T12:00:00Z"));
    try {
      scriptAnswer(40_000, 100);
      await runTurn(userA);

      let thrown: unknown;
      try {
        await runTurn(userA);
      } catch (e) {
        thrown = e;
      }
      expect(thrown).toMatchObject({
        code: "cap_exceeded",
        httpStatus: 429,
        details: { scope: "subject" },
      });

      scriptAnswer(10, 10);
      const colleague = await runTurn(userB);
      expect(colleague.some((turn) => turn.payload.kind === "text")).toBe(true);
    } finally {
      setSystemTime();
    }
  });
});

// One round reserves ~16k tokens; a 10% share (10k, hard stop 12k) leaves room for a single round at a time.
const SINGLE_ROUND_SHARE_PERCENT = 10;

type TurnOutcome = { readonly ran: true } | { readonly refused: unknown };

function outcomeOf(turn: Promise<readonly AgentTurn[]>): Promise<TurnOutcome> {
  return turn.then(
    () => ({ ran: true }),
    (refused: unknown) => ({ refused }),
  );
}

describe("a user's share is reserved before the provider call", () => {
  test("two parallel turns of one user that fit the share only once: one runs, one is refused", async () => {
    const user = tenantUser(74203, 1);
    await prepareTenant(user, true, SINGLE_ROUND_SHARE_PERCENT);
    setSystemTime(new Date("2026-10-16T12:00:00Z"));
    try {
      scriptAnswer(100, 10);
      scriptAnswer(100, 10);
      mockProvider.holdAnswers();
      const first = outcomeOf(runTurn(user));
      const second = outcomeOf(runTurn(user));

      // The held provider keeps the admitted turn open, so the first to settle is the refused one.
      const refusedOutcome = await Promise.race([first, second]);
      mockProvider.releaseAnswers();
      const outcomes = [await first, await second];

      expect(outcomes.filter((outcome) => "ran" in outcome)).toHaveLength(1);
      expect(refusedOutcome).toMatchObject({
        refused: { code: "cap_exceeded", details: { scope: "subject" } },
      });
      expect(mockProvider.requests).toHaveLength(1);
    } finally {
      mockProvider.releaseAnswers();
      setSystemTime();
    }
  });

  test("a round whose provider call fails gives its reserved share back", async () => {
    const user = tenantUser(74204, 1);
    await prepareTenant(user, true, SINGLE_ROUND_SHARE_PERCENT);
    setSystemTime(new Date("2026-10-16T12:00:00Z"));
    try {
      mockProvider.scriptFailure(500);
      await outcomeOf(runTurn(user));

      scriptAnswer(100, 10);
      const retry = await runTurn(user);
      expect(retry.some((turn) => turn.payload.kind === "text")).toBe(true);
    } finally {
      setSystemTime();
    }
  });
});

describe("the user's counter is named without the user id", () => {
  test("the stored counter names carry the blind index, never the user id", async () => {
    const user = tenantUser(74205, 742_051);
    await prepareTenant(user, true);
    setSystemTime(new Date("2026-10-16T12:00:00Z"));
    try {
      scriptAnswer(100, 10);
      await runTurn(user);
    } finally {
      setSystemTime();
    }

    const counters = await selectMany<{ readonly capName: string }>(
      stack.db,
      buildEntityTable(capCounterEntity),
      { tenantId: user.tenantId },
    );
    const capNames = counters.map((counter) => counter.capName);
    expect(capNames.some((name) => name.startsWith("ai-agent.tokens:kumiko-bidx:v1:"))).toBe(true);
    expect(capNames.filter((name) => name.includes(String(user.id)))).toEqual([]);
  });
});

describe("a round the user's share cannot fit", () => {
  test("is refused as the user's cap, not the tenant's", async () => {
    const user = tenantUser(74206, 1);
    await prepareTenant(user, true, SINGLE_ROUND_SHARE_PERCENT);
    setSystemTime(new Date("2026-10-16T12:00:00Z"));
    try {
      scriptAnswer(11_800, 100);
      await runTurn(user);

      let thrown: unknown;
      try {
        await runTurn(user);
      } catch (e) {
        thrown = e;
      }
      expect(thrown).toMatchObject({
        code: "cap_exceeded",
        details: {
          scope: "subject",
          limit: 10_000,
          capName: expect.stringMatching(/^ai-agent\.tokens:kumiko-bidx:v1:/),
        },
      });
    } finally {
      setSystemTime();
    }
  });
});
