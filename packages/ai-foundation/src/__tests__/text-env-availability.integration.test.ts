// Text standard model supplied only by app env plus a platform key: the capability is available
// and the config readiness does not list the text connection as missing. No tenant config rows.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { createCapCounterFeature } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import {
  buildEnvConfigOverrides,
  ConfigHandlers,
  ConfigQueries,
  createConfigAccessorFactory,
  createConfigFeature,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createSecretsContext,
  createSecretsFeature,
} from "@cosmicdrift/kumiko-bundled-features/secrets";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser, TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { createAiFoundationFeature, type LLMProviderPlugin } from "../feature.ts";
import type { LLMProvider, ModelCapabilities } from "../providers/types.ts";

const LLM_ID = "anthropic";
const ALLOWED_MODEL = "m-allowed";
const PLATFORM_KEY = "sk-env-platform";
const TEXT_CONNECTION_KEY = "ai-foundation:config:text-connection";
const AVAILABILITY = "ai-foundation:query:capability-availability";
const LLM_CAPABILITIES: ModelCapabilities = {
  efforts: [],
  maxOutputTokens: 1000,
  maxNonStreamingOutputTokens: 1000,
  inputMimeTypes: [],
  toolUse: false,
  forcedToolChoice: false,
  streaming: false,
};

const foundation = createAiFoundationFeature({
  resolvePlatformModels: () => [ALLOWED_MODEL],
});

const llmFeature = defineFeature("test-env-llm", (r) => {
  r.requires({ features: ["config"] });
  r.requires({ features: ["secrets"] });
  r.requires({ features: ["ai-foundation"] });
  const provider: LLMProvider = {
    id: LLM_ID,
    displayName: LLM_ID,
    capabilities: LLM_CAPABILITIES,
    chat: async () => ({
      text: "ok",
      toolCalls: [],
      usage: { inputTokens: 1, outputTokens: 1 },
      stopReason: "end_turn",
    }),
  };
  const plugin: LLMProviderPlugin = {
    build: async () => provider,
    capabilitiesFor: async (_c, _scope, model) =>
      model === ALLOWED_MODEL ? LLM_CAPABILITIES : undefined,
    modelsFor: async () => [ALLOWED_MODEL],
    defaultModel: ALLOWED_MODEL,
  };
  r.applyExtension({ name: "llmProvider", entity: LLM_ID, ...plugin });
});

let stack: TestStack;
const adminOf = (n: number) =>
  createTestUser({ id: n + 1000, tenantId: testTenantId(n), roles: ["TenantAdmin"] });

beforeAll(async () => {
  const masterKeyProvider = createEnvMasterKeyProvider({
    env: {
      KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
      KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
    },
  });
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createSecretsFeature(),
      createCapCounterFeature(),
      foundation,
      llmFeature,
    ],
    extraContext: ({ db, registry }) => {
      const resolver = createConfigResolver({
        appOverrides: buildEnvConfigOverrides(registry, {
          AI_TEXT_CONNECTION: `platform:${LLM_ID}`,
          AI_TEXT_MODEL: ALLOWED_MODEL,
        }),
      });
      return {
        configResolver: resolver,
        configAccessorFactory: createConfigAccessorFactory(registry, resolver),
        secrets: createSecretsContext({ db, registry, masterKeyProvider }),
      };
    },
  });
  await stack.http.writeOk(
    ConfigHandlers.set,
    {
      key: `ai-foundation:config:platform-${LLM_ID}-api-key`,
      value: PLATFORM_KEY,
      scope: "system",
    },
    TestUsers.systemAdmin,
  );
});

afterAll(async () => {
  await stack.cleanup();
});

describe("text standard model from env and platform key", () => {
  test("the text capability is available without any tenant config row", async () => {
    const answer = await stack.http.queryOk<{
      capabilities: Record<string, { available: boolean; reason?: string }>;
    }>(AVAILABILITY, {}, adminOf(1));
    expect(answer.capabilities["text"]).toEqual({ available: true });
  });

  test("the config readiness does not list the text connection as missing", async () => {
    const readiness = await stack.http.queryOk<{ missing: { key: string }[] }>(
      ConfigQueries.readiness,
      {},
      adminOf(1),
    );
    expect(readiness.missing.map((m) => m.key)).not.toContain(TEXT_CONNECTION_KEY);
  });
});
