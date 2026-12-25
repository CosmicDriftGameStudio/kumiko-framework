// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// A dry-run spends real provider budget. When the step's provider runs on the
// platform API key, that spend counts against the tenant's platform token
// budget; BYOK spend does not.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  createAiFoundationFeature,
  currentIsoWeekStartIso,
  type LLMProvider,
  type LLMProviderPlugin,
  resolveProviderForModelSettings,
  singleModelPlugin,
} from "@cosmicdrift/kumiko-ai-foundation";
import {
  CapCounterQueries,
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
import { buildEntityTable } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser, TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { promptStoreFeature, promptTemplateVersionEntity } from "@cosmicdrift/kumiko-prompt-store";
import {
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import {
  aiGoldenEntity,
  aiStepPolicyRevisionEntity,
  createAiPipelineFeature,
  defineAiStep,
} from "../index.ts";

const PLATFORM_CAP_NAME = "ai-foundation.platform-tokens";
const PROVIDER_ID = "anthropic";
const PLATFORM_KEY = "sk-test-platform-key";
const TENANT_KEY = "sk-test-tenant-key";

const dryRunStep = (stepKey: string) =>
  defineAiStep({
    stepKey,
    paramsSchema: z.object({}),
    defaults: { enabled: true, params: {} },
    promptFallbackSettings: {},
    dryRun: async (ctx, tenantId, input, _policy, modelSettings) => {
      const provider = await resolveProviderForModelSettings(
        ctx,
        tenantId,
        modelSettings,
        "test:dry-run",
      );
      const response = await provider.chat({
        cacheable: [],
        messages: [{ role: "user", content: String(input) }],
      });
      return { output: { text: response.text }, usage: response.usage };
    },
  });

const step = dryRunStep("metering:dry-run");

const keyedProviderFeature = defineFeature("test-llm-keyed", (r) => {
  r.requires({ features: ["config"] });
  r.requires({ features: ["secrets"] });
  r.requires({ features: ["ai-foundation"] });
  const provider: LLMProvider = {
    id: PROVIDER_ID,
    displayName: PROVIDER_ID,
    capabilities: {
      efforts: [],
      maxOutputTokens: 64_000,
      maxNonStreamingOutputTokens: 64_000,
      inputMimeTypes: [],
      toolUse: false,
      forcedToolChoice: false,
      streaming: false,
    },
    chat: async () => ({
      text: "",
      toolCalls: [],
      usage: { inputTokens: 300, outputTokens: 200 },
      stopReason: "end_turn",
    }),
  };
  const plugin: LLMProviderPlugin = singleModelPlugin(provider);
  r.applyExtension({ name: "llmProvider", entity: PROVIDER_ID, ...plugin });
});

let stack: TestStack;
const admin = (n: number) =>
  createTestUser({ id: n, tenantId: testTenantId(n), roles: ["TenantAdmin"] });

async function bookedTokens(user: ReturnType<typeof admin>): Promise<number | null> {
  const row = await stack.http.queryOk<{ value: number } | null>(
    CapCounterQueries.getCounter,
    {
      capName: PLATFORM_CAP_NAME,
      periodStartIso: currentIsoWeekStartIso(),
    },
    user,
  );
  return row?.value ?? null;
}

async function dryRunAs(user: ReturnType<typeof admin>): Promise<void> {
  const golden = await stack.http.writeOk<{ readonly id: string }>(
    "ai-pipeline:write:create-golden",
    { stepKey: step.stepKey, input: "hello", expectedOutput: { text: "" } },
    user,
  );
  await stack.http.queryOk("ai-pipeline:query:dry-run", { goldenId: golden.id }, user);
}

beforeAll(async () => {
  const masterKeyProvider = createEnvMasterKeyProvider({
    env: {
      KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
      KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
    },
  });
  stack = await setupAppTestStack(
    [
      createConfigFeature(),
      createTenantFeature(),
      createSecretsFeature(),
      createCapCounterFeature(),
      createAiFoundationFeature({
        resolvePlatformTokenBudget: () => ({
          limit: 50_000,
          periodStartIso: currentIsoWeekStartIso(),
          profile: "burstable",
        }),
      }),
      promptStoreFeature,
      createAiPipelineFeature([step], { dryRunAccess: { roles: ["TenantAdmin", "SystemAdmin"] } }),
      keyedProviderFeature,
    ],
    {
      includeBundled: false,
      masterKeyProvider,
      extraContext: ({ db, registry }) => {
        const resolver = createConfigResolver();
        return {
          configResolver: resolver,
          configAccessorFactory: createConfigAccessorFactory(registry, resolver),
          secrets: createSecretsContext({ db, registry, masterKeyProvider }),
        };
      },
    },
  );
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafePushTables(stack.db, {
    config_values: configValuesTable,
    tenant_secrets: tenantSecretsTable,
    ai_step_policy_revisions: buildEntityTable(aiStepPolicyRevisionEntity),
    ai_goldens: buildEntityTable(aiGoldenEntity),
    ai_prompt_template_versions: buildEntityTable(promptTemplateVersionEntity),
  });
  for (const [key, value] of [
    ["ai-foundation:config:text-connection", "platform:anthropic"],
    ["ai-foundation:config:platform-anthropic-api-key", PLATFORM_KEY],
  ] as const) {
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key, value, scope: "system" },
      TestUsers.systemAdmin,
    );
  }
});

afterAll(async () => stack?.cleanup());

describe("ai-pipeline dry-run — platform token metering", () => {
  test("a dry-run on the platform key books its tokens", async () => {
    const user = admin(1);
    await dryRunAs(user);
    expect(await bookedTokens(user)).toBe(500);
  });

  test("a dry-run on the tenant's own key is not metered", async () => {
    const user = admin(2);
    const created = await stack.http.writeOk<{ id: string }>(
      "ai-foundation:write:ai-connection:create",
      { name: "Own key", kind: "anthropic", apiKey: TENANT_KEY },
      user,
    );
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: "ai-foundation:config:text-connection", value: created.id, scope: "tenant" },
      user,
    );
    await dryRunAs(user);
    expect(await bookedTokens(user)).toBeNull();
  });
});
