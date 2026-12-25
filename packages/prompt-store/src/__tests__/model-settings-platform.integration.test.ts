// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// A prompt's model and effort do not decide anything while the connection is a platform one:
// the operator values apply. On an own connection they still do.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  type AiEffort,
  createAiFoundationFeature,
  type LLMProvider,
  type LLMProviderPlugin,
  type ModelCapabilities,
  PLATFORM_CONNECTION_IDS,
  resolveProviderForModelSettings,
} from "@cosmicdrift/kumiko-ai-foundation";
import {
  buildEnvConfigOverrides,
  ConfigHandlers,
  configValuesTable,
  createConfigAccessorFactory,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createSecretsContext,
  tenantSecretsTable,
} from "@cosmicdrift/kumiko-bundled-features/secrets";
import { tenantMembershipsTable, tenantTable } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { userTable } from "@cosmicdrift/kumiko-bundled-features/user";
import { setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import { buildEntityTable } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser, TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { composeFeatures } from "@cosmicdrift/kumiko-server-runtime/compose-features";
import { clearTables } from "@cosmicdrift/kumiko-testing/helpers";
import { type TestStack, unsafePushTables } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import {
  promptStoreFeature,
  promptTemplateVersionEntity,
  resolveActivePromptWithRevision,
} from "../index.ts";

const LLM_ID = "anthropic";
const PLATFORM_REF = PLATFORM_CONNECTION_IDS.anthropic;
const OPERATOR_MODEL = "m-operator";
const PROMPT_MODEL = "m-prompt";
const MODELS = [OPERATOR_MODEL, PROMPT_MODEL];
const PROBE = "test-platform-probe:query:probe";
const CAPABILITIES: ModelCapabilities = {
  efforts: ["low", "medium", "high"],
  maxOutputTokens: 1000,
  maxNonStreamingOutputTokens: 1000,
  inputMimeTypes: [],
  toolUse: false,
  forcedToolChoice: false,
  streaming: false,
};

const builtModels: string[] = [];
const chatEfforts: (AiEffort | undefined)[] = [];

const llmFeature = defineFeature("test-platform-llm", (r) => {
  r.requires({ features: ["ai-foundation"] });
  const provider: LLMProvider = {
    id: LLM_ID,
    displayName: LLM_ID,
    capabilities: CAPABILITIES,
    chat: async (request) => {
      chatEfforts.push(request.effort);
      return {
        text: "ok",
        toolCalls: [],
        usage: { inputTokens: 1, outputTokens: 1 },
        stopReason: "end_turn",
      };
    },
  };
  const plugin: LLMProviderPlugin = {
    build: async (_ctx, _tenantId, overrides) => {
      builtModels.push(overrides.model);
      return provider;
    },
    capabilitiesFor: async (_ctx, _scope, model) =>
      MODELS.includes(model) ? CAPABILITIES : undefined,
    modelsFor: async () => MODELS,
    defaultModel: OPERATOR_MODEL,
  };
  r.applyExtension({ name: "llmProvider", entity: LLM_ID, ...plugin });
});

const probeFeature = defineFeature("test-platform-probe", (r) => {
  r.requires({ features: ["prompt-store"] });
  r.requires({ features: ["ai-foundation"] });
  r.queryHandler({
    name: "probe",
    schema: z.object({ promptKey: z.string() }),
    access: { roles: ["TenantAdmin"] },
    handler: async (event, ctx) => {
      const { modelSettings } = await resolveActivePromptWithRevision(
        ctx,
        ctx.user.tenantId,
        event.payload.promptKey,
        { fallback: "CODE DEFAULT" },
      );
      const provider = await resolveProviderForModelSettings(
        ctx,
        ctx.user.tenantId,
        modelSettings,
        PROBE,
      );
      await provider.chat({ cacheable: [], messages: [] });
      return {};
    },
  });
});

const versionTable = buildEntityTable(promptTemplateVersionEntity);

let stack: TestStack;
let tenantAdmin: SessionUser;

beforeAll(async () => {
  const masterKeyProvider = createEnvMasterKeyProvider({
    env: {
      KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
      KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
    },
  });
  const features = composeFeatures(
    [
      createAiFoundationFeature({ resolvePlatformModels: () => MODELS }),
      llmFeature,
      promptStoreFeature,
      probeFeature,
    ] as unknown as Parameters<typeof composeFeatures>[0],
    { includeBundled: true },
  );
  stack = await setupAppTestStack(features, {
    includeBundled: false,
    extraContext: ({ db, registry }) => {
      const resolver = createConfigResolver({
        appOverrides: buildEnvConfigOverrides(registry, { AI_TEXT_CONNECTION: PLATFORM_REF }),
      });
      return {
        configResolver: resolver,
        configAccessorFactory: createConfigAccessorFactory(registry, resolver),
        secrets: createSecretsContext({ db, registry, masterKeyProvider }),
      };
    },
  });
  await unsafePushTables(stack.db, {
    config_values: configValuesTable,
    users: userTable,
    tenants: tenantTable,
    tenant_memberships: tenantMembershipsTable,
    tenant_secrets: tenantSecretsTable,
    ai_prompt_template_versions: versionTable,
  });
  tenantAdmin = createTestUser({ roles: ["TenantAdmin"] });
  const systemWrites = [
    [`ai-foundation:config:platform-${LLM_ID}-api-key`, "sk-platform"],
    ["ai-foundation:config:text-model", OPERATOR_MODEL],
    ["ai-foundation:config:default-effort", "high"],
  ] as const;
  for (const [key, value] of systemWrites) {
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key, value, scope: "system" },
      TestUsers.systemAdmin,
    );
  }
});

afterAll(async () => {
  await stack?.cleanup();
});

beforeEach(async () => {
  await clearTables(stack.db, [versionTable]);
  builtModels.length = 0;
  chatEfforts.length = 0;
});

const edit = (payload: Record<string, unknown>) =>
  stack.http.writeOk("prompt-store:write:edit", payload, tenantAdmin);

async function probe(promptKey: string) {
  builtModels.length = 0;
  chatEfforts.length = 0;
  await stack.http.queryOk(PROBE, { promptKey }, tenantAdmin);
  return { model: builtModels.at(-1), effort: chatEfforts.at(-1) };
}

describe("prompt-store — model settings on a platform connection", () => {
  test("a revision that only sets an effort runs on the operator effort", async () => {
    await edit({ promptKey: "pf:effort", content: "T", effort: "low" });

    expect(await probe("pf:effort")).toEqual({ model: OPERATOR_MODEL, effort: "high" });
  });

  test("a revision naming the platform connection with model and effort runs on the operator values", async () => {
    await edit({
      promptKey: "pf:named",
      content: "T",
      providerId: PLATFORM_REF,
      model: PROMPT_MODEL,
      effort: "medium",
    });

    expect(await probe("pf:named")).toEqual({ model: OPERATOR_MODEL, effort: "high" });
  });
});

describe("prompt-store — model settings on an own connection", () => {
  test("a revision naming an own connection keeps its model and effort", async () => {
    const own = await stack.http.writeOk<{ id: string }>(
      "ai-foundation:write:ai-connection:create",
      { name: "Own", kind: "anthropic", apiKey: "sk-test-placeholder" },
      tenantAdmin,
    );
    await edit({
      promptKey: "own:named",
      content: "T",
      providerId: own.id,
      model: PROMPT_MODEL,
      effort: "medium",
    });

    expect(await probe("own:named")).toEqual({ model: PROMPT_MODEL, effort: "medium" });
  });
});
