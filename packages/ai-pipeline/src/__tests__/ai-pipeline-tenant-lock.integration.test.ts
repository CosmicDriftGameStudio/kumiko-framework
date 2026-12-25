// Under an app-wide AI lock a prompt's model settings drive the pipeline's
// provider only when a SystemAdmin set them.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  createAiFoundationFeature,
  type LLMProvider,
  resolveProviderForModelSettings,
  singleModelPlugin,
} from "@cosmicdrift/kumiko-ai-foundation";
import {
  configValuesTable,
  createConfigAccessorFactory,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import { tenantSecretsTable } from "@cosmicdrift/kumiko-bundled-features/secrets";
import { tenantMembershipsTable, tenantTable } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { userTable } from "@cosmicdrift/kumiko-bundled-features/user";
import { setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import { buildEntityTable } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { promptStoreFeature, promptTemplateVersionEntity } from "@cosmicdrift/kumiko-prompt-store";
import { composeFeatures } from "@cosmicdrift/kumiko-server-runtime/compose-features";
import { type TestStack, unsafePushTables } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import {
  type AiStepSpec,
  aiGoldenEntity,
  aiStepPolicyRevisionEntity,
  createAiPipelineFeature,
  defineAiStep,
} from "../index.ts";

const echoProvider = (id: string): LLMProvider => ({
  id,
  displayName: id,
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
    usage: { inputTokens: 0, outputTokens: 0 },
    stopReason: "end_turn",
  }),
});

const providerFeature = (id: string) =>
  defineFeature(`test-lock-llm-${id}`, (r) => {
    r.requires({ features: ["ai-foundation"] });
    r.applyExtension({ name: "llmProvider", entity: id, ...singleModelPlugin(echoProvider(id)) });
  });

const RUN_ID = randomUUID().slice(0, 8);
const dryRunStep = (stepKey: string): AiStepSpec =>
  defineAiStep({
    stepKey,
    paramsSchema: z.object({}),
    defaults: { enabled: true, params: {} },
    promptKey: `ai-pipeline-lock:${RUN_ID}:${stepKey}`,
    promptFallbackSettings: { providerId: "alpha" },
    dryRun: async (ctx, tenantId, _input, _policy, modelSettings) => {
      const provider = await resolveProviderForModelSettings(
        ctx,
        tenantId,
        modelSettings,
        "test:lock-dry-run",
      );
      return { output: { providerId: provider.id }, usage: { inputTokens: 0, outputTokens: 0 } };
    },
  });

const tenantSets = dryRunStep("lock:tenant-sets");
const systemSets = dryRunStep("lock:system-sets");

const features = composeFeatures(
  [
    createAiPipelineFeature([tenantSets, systemSets], {
      dryRunAccess: { roles: ["TenantAdmin", "SystemAdmin"] },
    }),
    createAiFoundationFeature({ tenantConfigurable: false }),
    promptStoreFeature,
    providerFeature("alpha"),
    providerFeature("beta"),
  ] as unknown as Parameters<typeof composeFeatures>[0],
  { includeBundled: true },
);

let stack: TestStack;
const tenantAdmin = createTestUser({ roles: ["TenantAdmin"] });
const systemAdmin = createTestUser({
  id: 9001,
  tenantId: tenantAdmin.tenantId,
  roles: ["SystemAdmin"],
});

beforeAll(async () => {
  stack = await setupAppTestStack(features, {
    includeBundled: false,
    extraContext: ({ registry }) => {
      const resolver = createConfigResolver();
      return {
        configResolver: resolver,
        configAccessorFactory: createConfigAccessorFactory(registry, resolver),
      };
    },
  });
  await unsafePushTables(stack.db, {
    config_values: configValuesTable,
    users: userTable,
    tenants: tenantTable,
    tenant_memberships: tenantMembershipsTable,
    tenant_secrets: tenantSecretsTable,
    ai_step_policy_revisions: buildEntityTable(aiStepPolicyRevisionEntity),
    ai_goldens: buildEntityTable(aiGoldenEntity),
    ai_prompt_template_versions: buildEntityTable(promptTemplateVersionEntity),
  });
});

afterAll(async () => stack?.cleanup());

async function dryRunProvider(step: AiStepSpec): Promise<string> {
  const golden = await stack.http.writeOk<{ readonly id: string }>(
    "ai-pipeline:write:create-golden",
    { stepKey: step.stepKey, input: "hello", expectedOutput: {} },
    tenantAdmin,
  );
  const result = await stack.http.queryOk<{ readonly output: { readonly providerId: string } }>(
    "ai-pipeline:query:dry-run",
    { goldenId: golden.id },
    tenantAdmin,
  );
  return result.output.providerId;
}

describe("ai-pipeline — prompt model settings under an AI lock", () => {
  test("a TenantAdmin cannot switch the step's provider through its prompt", async () => {
    const err = await stack.http.writeErr(
      "prompt-store:write:edit",
      { promptKey: tenantSets.promptKey, content: "p", providerId: "beta" },
      tenantAdmin,
    );
    expect(err.details).toMatchObject({ reason: "prompt_store.model_settings_locked" });
    expect(await dryRunProvider(tenantSets)).toBe("alpha");
  });

  test("a SystemAdmin's prompt settings switch the step's provider", async () => {
    await stack.http.writeOk(
      "prompt-store:write:edit",
      { promptKey: systemSets.promptKey, content: "p", providerId: "beta" },
      systemAdmin,
    );
    expect(await dryRunProvider(systemSets)).toBe("beta");
  });

  test("ad-hoc dry-run model settings are refused for a TenantAdmin and accepted for a SystemAdmin", async () => {
    const golden = await stack.http.writeOk<{ readonly id: string }>(
      "ai-pipeline:write:create-golden",
      { stepKey: tenantSets.stepKey, input: "hello", expectedOutput: {} },
      tenantAdmin,
    );
    const payload = { goldenId: golden.id, modelSettings: { providerId: "beta" } };
    const err = await stack.http.queryErr("ai-pipeline:query:dry-run", payload, tenantAdmin);
    expect(err.details).toMatchObject({ reason: "prompt_store.model_settings_locked" });

    const result = await stack.http.queryOk<{ readonly output: { readonly providerId: string } }>(
      "ai-pipeline:query:dry-run",
      payload,
      systemAdmin,
    );
    expect(result.output.providerId).toBe("beta");
  });

  test("an empty ad-hoc modelSettings object is no change and passes the lock for a TenantAdmin", async () => {
    const golden = await stack.http.writeOk<{ readonly id: string }>(
      "ai-pipeline:write:create-golden",
      { stepKey: tenantSets.stepKey, input: "hello", expectedOutput: {} },
      tenantAdmin,
    );
    const result = await stack.http.queryOk<{ readonly output: { readonly providerId: string } }>(
      "ai-pipeline:query:dry-run",
      { goldenId: golden.id, modelSettings: {} },
      tenantAdmin,
    );
    expect(result.output.providerId).toBe("alpha");
  });
});
