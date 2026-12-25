// The prompt editor's Modell tab: a save with only the model, a cleared override, and the platform tier allow-list when saving.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  createAiFoundationFeature,
  type LLMProvider,
  singleModelPlugin,
} from "@cosmicdrift/kumiko-ai-foundation";
import {
  configValuesTable,
  createConfigAccessorFactory,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import { tenantSecretsTable } from "@cosmicdrift/kumiko-bundled-features/secrets";
import { tenantMembershipsTable, tenantTable } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { seedTenantMembership } from "@cosmicdrift/kumiko-bundled-features/tenant/seeding";
import { userTable } from "@cosmicdrift/kumiko-bundled-features/user";
import { seedUser } from "@cosmicdrift/kumiko-bundled-features/user/seeding";
import { setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import { buildEntityTable } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { composeFeatures } from "@cosmicdrift/kumiko-server-runtime/compose-features";
import { clearTables } from "@cosmicdrift/kumiko-testing/helpers";
import { type TestStack, unsafePushTables } from "@cosmicdrift/kumiko-testing/stack";
import { promptStoreFeature, promptTemplateVersionEntity } from "../index.ts";

let platformAllowList: readonly string[] | undefined;

const testProvider = (id: string): LLMProvider => ({
  id,
  displayName: id,
  capabilities: {
    efforts: [],
    maxOutputTokens: 8000,
    maxNonStreamingOutputTokens: 8000,
    inputMimeTypes: [],
    toolUse: false,
    forcedToolChoice: false,
    streaming: false,
  },
  chat: async () => ({
    text: "ok",
    toolCalls: [],
    usage: { inputTokens: 1, outputTokens: 1 },
    stopReason: "end_turn",
  }),
});

const providerFeature = (id: string, model: string) =>
  defineFeature(`test-llm-${id}`, (r) => {
    r.requires({ features: ["ai-foundation"] });
    r.applyExtension({
      name: "llmProvider",
      entity: id,
      ...singleModelPlugin(testProvider(id), { model }),
    });
  });

const features = composeFeatures(
  [
    createAiFoundationFeature({ resolvePlatformModels: () => platformAllowList }),
    providerFeature("alpha", "alpha-1"),
    providerFeature("anthropic", "claude-test"),
    promptStoreFeature,
  ] as unknown as Parameters<typeof composeFeatures>[0],
  { includeBundled: true },
);

type DetailRow = {
  readonly revision: number;
  readonly content: string;
  readonly providerId: string | null;
  readonly model: string | null;
  readonly modelSettingsLocked: boolean;
};

let stack: TestStack;
let tenantAdmin: SessionUser;
const versionTable = buildEntityTable(promptTemplateVersionEntity);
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
    ai_prompt_template_versions: versionTable,
  });
  const { id: adminUserId } = await seedUser(stack.db, {
    email: "model-settings-admin@example.com",
    displayName: "Model Settings Admin",
    emailVerified: true,
  });
  tenantAdmin = createTestUser({ id: adminUserId, roles: ["TenantAdmin"] });
  await seedTenantMembership(stack.db, {
    userId: adminUserId,
    tenantId: tenantAdmin.tenantId,
    roles: ["TenantAdmin"],
  });
});

afterAll(async () => {
  await stack?.cleanup();
});

beforeEach(async () => {
  await clearTables(stack.db, [versionTable]);
});

const edit = (payload: Record<string, unknown>, user: SessionUser = tenantAdmin) =>
  stack.http.writeOk("prompt-store:write:edit", payload, user);
const editErr = (payload: Record<string, unknown>) =>
  stack.http.writeErr("prompt-store:write:edit", payload, tenantAdmin);
const detail = (promptKey: string) =>
  stack.http.queryOk<DetailRow | null>("prompt-store:query:detail", { promptKey }, tenantAdmin);

beforeEach(() => {
  platformAllowList = undefined;
});

describe("prompt-store — Modell tab", () => {
  test("a save with only the model keeps the active revision's content", async () => {
    const key = "mt:model-only";
    await edit({ promptKey: key, content: "KEEP ME" });
    await edit({ promptKey: key, providerId: "alpha", model: "alpha-1" });

    expect(await detail(key)).toMatchObject({
      revision: 2,
      content: "KEEP ME",
      providerId: "alpha",
      model: "alpha-1",
    });
  });

  test("a model-only save on a key without any revision or default is a 422", async () => {
    const err = await editErr({ promptKey: "mt:nothing", providerId: "alpha", model: "alpha-1" });
    expect(err.httpStatus).toBe(422);
  });

  test("clearing both selects removes the override", async () => {
    const key = "mt:clear";
    await edit({ promptKey: key, content: "T", providerId: "alpha", model: "alpha-1" });
    await edit({ promptKey: key, providerId: "", model: "" });

    expect(await detail(key)).toMatchObject({
      revision: 2,
      content: "T",
      providerId: null,
      model: null,
    });
  });

  test("a connection without a model saves when the unset model arrives as null", async () => {
    const key = "mt:null-model";
    await edit({ promptKey: key, content: "T" });
    await edit({ promptKey: key, providerId: "alpha", model: null });

    expect(await detail(key)).toMatchObject({ revision: 2, providerId: "alpha", model: null });
  });

  test("null for both selects keeps the override", async () => {
    const key = "mt:null-both";
    await edit({ promptKey: key, content: "T", providerId: "alpha", model: "alpha-1" });
    await edit({ promptKey: key, content: "T2", providerId: null, model: null });

    expect(await detail(key)).toMatchObject({ providerId: "alpha", model: "alpha-1" });
  });

  test("a model without a connection is a 422", async () => {
    const key = "mt:no-connection";
    await edit({ promptKey: key, content: "T" });
    const err = await editErr({ promptKey: key, providerId: "", model: "alpha-1" });
    expect(err.httpStatus).toBe(422);
  });

  test("the platform tier allow-list applies when saving a prompt override", async () => {
    platformAllowList = ["some-other-model"];
    const err = await editErr({
      promptKey: "mt:allow-list",
      content: "T",
      providerId: "platform:anthropic",
      model: "claude-test",
    });
    expect(err.httpStatus).toBe(422);
    expect(err.details).toMatchObject({
      reason: "ai_foundation.model_not_allowed_on_platform_key",
    });

    platformAllowList = ["claude-test"];
    await edit({
      promptKey: "mt:allow-list",
      content: "T",
      providerId: "platform:anthropic",
      model: "claude-test",
    });
  });

  test("detail reports the lock state of the caller", async () => {
    await edit({ promptKey: "mt:lock", content: "T" });
    expect(await detail("mt:lock")).toMatchObject({ modelSettingsLocked: false });
  });
});
