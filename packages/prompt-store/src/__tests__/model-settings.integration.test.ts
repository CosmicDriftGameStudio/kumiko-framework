// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// Model settings on prompt revisions: real HTTP writes against a real event
// store, validated by the mounted provider plugins, resolved through the same
// path ai-pipeline steps use.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  aiFoundationFeature,
  type LLMProvider,
  type ModelSettings,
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
import { seedTenantMembership } from "@cosmicdrift/kumiko-bundled-features/tenant/seeding";
import { userTable } from "@cosmicdrift/kumiko-bundled-features/user";
import { seedUser } from "@cosmicdrift/kumiko-bundled-features/user/seeding";
import { setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import { buildEntityTable } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { composeFeatures } from "@cosmicdrift/kumiko-server-runtime/compose-features";
import { clearTables } from "@cosmicdrift/kumiko-testing/helpers";
import {
  drainEventConsumers,
  type TestStack,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import {
  promptStoreFeature,
  promptTemplateVersionEntity,
  resolveActivePromptWithRevision,
  resolvePromptAndProvider,
} from "../index.ts";

const FALLBACK_SETTINGS: ModelSettings = {
  providerId: "alpha",
  model: "alpha-1",
  effort: "low",
  maxTokens: 2000,
};

const testProvider = (
  id: string,
  capabilities: Pick<LLMProvider["capabilities"], "efforts" | "maxOutputTokens">,
): LLMProvider => ({
  id,
  displayName: id,
  capabilities: {
    ...capabilities,
    maxNonStreamingOutputTokens: capabilities.maxOutputTokens,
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

const providerFeature = (id: string, model: string, provider: LLMProvider) =>
  defineFeature(`test-llm-${id}`, (r) => {
    r.requires({ features: ["ai-foundation"] });
    r.applyExtension({
      name: "llmProvider",
      entity: id,
      ...singleModelPlugin(provider, { model }),
    });
  });

const PROBE_HANDLER = "test-settings-probe:query:probe";
const OVERRIDE_PROBE_HANDLER = "test-settings-probe:query:probe-override";

const OVERRIDES = {
  none: undefined,
  alphaPair: { providerId: "alpha", model: "alpha-1" },
  highEffort: { effort: "high" },
} as const satisfies Record<string, ModelSettings | undefined>;

const settingsProbeFeature = defineFeature("test-settings-probe", (r) => {
  r.requires({ features: ["prompt-store"] });
  r.requires({ features: ["ai-foundation"] });
  r.queryHandler({
    name: "probe",
    schema: z.object({ promptKey: z.string() }),
    access: { roles: ["TenantAdmin", "SystemAdmin"] },
    handler: async (event, ctx) => {
      const { revision, modelSettings } = await resolveActivePromptWithRevision(
        ctx,
        ctx.user.tenantId,
        event.payload.promptKey,
        { fallback: "CODE DEFAULT", fallbackSettings: FALLBACK_SETTINGS },
      );
      const provider = await resolveProviderForModelSettings(
        ctx,
        ctx.user.tenantId,
        modelSettings,
        PROBE_HANDLER,
      );
      await provider.chat({ cacheable: [], messages: [{ role: "user", content: "ping" }] });
      return { revision: revision ?? null, modelSettings, providerId: provider.id };
    },
  });
  r.queryHandler({
    name: "probe-override",
    schema: z.object({
      promptKey: z.string(),
      override: z.enum(["none", "alphaPair", "highEffort"]),
    }),
    access: { roles: ["TenantAdmin", "SystemAdmin"] },
    handler: async (event, ctx) => {
      const override = OVERRIDES[event.payload.override];
      const { revision, modelSettings, provider } = await resolvePromptAndProvider(
        ctx,
        ctx.user.tenantId,
        event.payload.promptKey,
        {
          fallback: "CODE DEFAULT",
          fallbackSettings: FALLBACK_SETTINGS,
          handlerName: OVERRIDE_PROBE_HANDLER,
          ...(override !== undefined && { modelSettingsOverride: override }),
        },
      );
      return { revision: revision ?? null, modelSettings, providerId: provider.id };
    },
  });
});

const features = composeFeatures(
  [
    aiFoundationFeature,
    providerFeature(
      "alpha",
      "alpha-1",
      testProvider("alpha", { efforts: ["low", "high"], maxOutputTokens: 8000 }),
    ),
    providerFeature("beta", "beta-1", testProvider("beta", { efforts: [], maxOutputTokens: 4000 })),
    promptStoreFeature,
    settingsProbeFeature,
  ] as unknown as Parameters<typeof composeFeatures>[0],
  { includeBundled: true },
);

type DetailRow = {
  readonly revision: number;
  readonly content: string;
  readonly providerId: string | null;
  readonly model: string | null;
  readonly effort: string | null;
  readonly maxTokens: number | null;
};

type ProbeResult = {
  readonly revision: number | null;
  readonly modelSettings: ModelSettings;
  readonly providerId: string;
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
const probe = (promptKey: string, user: SessionUser = tenantAdmin) =>
  stack.http.queryOk<ProbeResult>("test-settings-probe:query:probe", { promptKey }, user);
const probeOverride = (promptKey: string, override: keyof typeof OVERRIDES) =>
  stack.http.queryOk<ProbeResult>(
    "test-settings-probe:query:probe-override",
    { promptKey, override },
    tenantAdmin,
  );

describe("prompt-store — model settings on a revision", () => {
  test("valid settings are stored and returned by detail and revisions", async () => {
    const key = "ms:valid";
    await edit({
      promptKey: key,
      content: "TEXT",
      providerId: "alpha",
      model: "alpha-1",
      effort: "high",
      maxTokens: 4000,
    });

    const row = await detail(key);
    expect(row).toMatchObject({
      providerId: "alpha",
      model: "alpha-1",
      effort: "high",
      maxTokens: 4000,
    });
    const history = await stack.http.queryOk<{ readonly rows: readonly DetailRow[] }>(
      "prompt-store:query:revisions",
      { promptKey: key },
      tenantAdmin,
    );
    expect(history.rows[0]).toMatchObject({
      providerId: "alpha",
      model: "alpha-1",
      effort: "high",
    });
  });

  test("a model without providerId is rejected with 422", async () => {
    const err = await editErr({ promptKey: "ms:no-provider", content: "T", model: "alpha-1" });
    expect(err.httpStatus).toBe(422);
  });

  test("a model the provider does not offer is rejected with 422", async () => {
    const err = await editErr({
      promptKey: "ms:unknown-model",
      content: "T",
      providerId: "alpha",
      model: "alpha-does-not-exist",
    });
    expect(err.httpStatus).toBe(422);
    expect(err.details).toMatchObject({
      reason: "ai_foundation.unknown_model",
      model: "alpha-does-not-exist",
      providerId: "alpha",
    });
  });

  test("an unknown provider is rejected with 422", async () => {
    const err = await editErr({
      promptKey: "ms:unknown-provider",
      content: "T",
      providerId: "nope",
    });
    expect(err.httpStatus).toBe(422);
  });

  test("an effort the model does not support is rejected with 422", async () => {
    const unsupportedLevel = await editErr({
      promptKey: "ms:effort",
      content: "T",
      providerId: "alpha",
      model: "alpha-1",
      effort: "medium",
    });
    expect(unsupportedLevel.httpStatus).toBe(422);
    expect(unsupportedLevel.details).toMatchObject({
      reason: "ai_foundation.effort_not_supported",
      model: "alpha-1",
      effort: "medium",
    });
    const modelWithoutEffort = await editErr({
      promptKey: "ms:effort-none",
      content: "T",
      providerId: "beta",
      model: "beta-1",
      effort: "low",
    });
    expect(modelWithoutEffort.httpStatus).toBe(422);
    expect(modelWithoutEffort.details).toMatchObject({
      reason: "ai_foundation.effort_not_supported",
      supported: [],
    });
  });

  test("maxTokens above the model's output limit is rejected with 422", async () => {
    const err = await editErr({
      promptKey: "ms:max-tokens",
      content: "T",
      providerId: "alpha",
      model: "alpha-1",
      maxTokens: 8001,
    });
    expect(err.httpStatus).toBe(422);
  });

  test("maxTokens above the global upper bound is rejected by schema validation (400), not 500", async () => {
    const err = await editErr({
      promptKey: "ms:max-tokens-global",
      content: "T",
      providerId: "alpha",
      model: "alpha-1",
      maxTokens: 1_000_001,
    });
    expect(err.httpStatus).toBe(400);
  });

  test("a model longer than 200 characters is rejected by schema validation (400)", async () => {
    const err = await editErr({
      promptKey: "ms:model-too-long",
      content: "T",
      providerId: "alpha",
      model: "m".repeat(201),
    });
    expect(err.httpStatus).toBe(400);
  });

  test("a settings-only change appends a revision with the same text", async () => {
    const key = "ms:settings-only";
    await edit({ promptKey: key, content: "SAME TEXT", providerId: "alpha", model: "alpha-1" });
    await edit({
      promptKey: key,
      content: "SAME TEXT",
      providerId: "alpha",
      model: "alpha-1",
      effort: "high",
    });

    const row = await detail(key);
    expect(row).toMatchObject({ revision: 2, content: "SAME TEXT", effort: "high" });
  });

  test("a text edit without settings keeps the active revision's settings", async () => {
    const key = "ms:inherit";
    await edit({
      promptKey: key,
      content: "V1",
      providerId: "alpha",
      model: "alpha-1",
      effort: "high",
      maxTokens: 3000,
    });
    await edit({ promptKey: key, content: "V2" });

    const row = await detail(key);
    expect(row).toMatchObject({
      revision: 2,
      content: "V2",
      providerId: "alpha",
      model: "alpha-1",
      effort: "high",
      maxTokens: 3000,
    });
  });

  test("clearModelSettings drops the settings; combined with settings it is a 422", async () => {
    const key = "ms:clear";
    await edit({ promptKey: key, content: "V1", providerId: "alpha", model: "alpha-1" });
    const conflicting = await editErr({
      promptKey: key,
      content: "V2",
      providerId: "alpha",
      clearModelSettings: true,
    });
    expect(conflicting.httpStatus).toBe(422);

    await edit({ promptKey: key, content: "V2", clearModelSettings: true });
    const row = await detail(key);
    expect(row).toMatchObject({
      revision: 2,
      providerId: null,
      model: null,
      effort: null,
      maxTokens: null,
    });
    await edit({ promptKey: key, content: "V3" });
    expect(await detail(key)).toMatchObject({ revision: 3, providerId: null });
  });

  test("revert copies the target revision's text and settings", async () => {
    const key = "ms:revert";
    await edit({
      promptKey: key,
      content: "V1",
      providerId: "alpha",
      model: "alpha-1",
      effort: "high",
      maxTokens: 5000,
    });
    await edit({ promptKey: key, content: "V2", clearModelSettings: true });
    await stack.http.writeOk(
      "prompt-store:write:revert",
      { promptKey: key, toRevision: 1 },
      tenantAdmin,
    );

    expect(await detail(key)).toMatchObject({
      revision: 3,
      content: "V1",
      providerId: "alpha",
      model: "alpha-1",
      effort: "high",
      maxTokens: 5000,
    });
  });
});

// The event store outlives a test run, so the recorded calls are compared before/after.
async function betaProbeCallCount(): Promise<number> {
  await drainEventConsumers(stack, ["ai-foundation:projection:ai-calls"]);
  const now = Date.now();
  const calls = await stack.http.queryOk<{
    readonly rows: readonly { readonly providerId: string }[];
  }>(
    "ai-foundation:query:ai-calls",
    {
      from: new Date(now - 86_400_000).toISOString(),
      to: new Date(now + 86_400_000).toISOString(),
      handlerName: PROBE_HANDLER,
    },
    tenantAdmin,
  );
  return calls.rows.filter((call) => call.providerId === "beta").length;
}

describe("prompt-store — resolving model settings", () => {
  test("without a revision the fallback settings apply and run on the fallback provider", async () => {
    const result = await probe("ms:resolve-none");
    expect(result).toEqual({
      revision: null,
      modelSettings: FALLBACK_SETTINGS,
      providerId: "alpha",
    });
  });

  test("a revision naming another provider switches the call to that provider", async () => {
    const key = "ms:resolve-switch";
    const betaCallsBefore = await betaProbeCallCount();
    await edit({ promptKey: key, content: "T", providerId: "beta", model: "beta-1" });

    const result = await probe(key);
    // The fallback's alpha model must not leak into beta's pair; effort and
    // maxTokens are per field, so the fallback's effort/maxTokens still fill in.
    expect(result.modelSettings).toEqual({
      providerId: "beta",
      model: "beta-1",
      effort: "low",
      maxTokens: 2000,
    });
    expect(result.providerId).toBe("beta");

    const betaCallsAfter = await betaProbeCallCount();
    expect(betaCallsAfter).toBe(betaCallsBefore + 1);
  });

  test("another tenant does not see or use a tenant's settings", async () => {
    const key = "ms:resolve-tenant";
    await edit({ promptKey: key, content: "A ONLY", providerId: "beta", model: "beta-1" });
    const tenantB = createTestUser({ id: 2, tenantId: testTenantId(2), roles: ["TenantAdmin"] });

    const result = await probe(key, tenantB);
    expect(result).toEqual({
      revision: null,
      modelSettings: FALLBACK_SETTINGS,
      providerId: "alpha",
    });
  });
});

describe("prompt-store — resolvePromptAndProvider with a dry-run override", () => {
  test("without an override a revision naming another provider runs on that provider", async () => {
    const key = "ms:pp-none";
    await edit({ promptKey: key, content: "T", providerId: "beta", model: "beta-1" });

    const result = await probeOverride(key, "none");
    expect(result.revision).toBe(1);
    expect(result.modelSettings).toEqual({
      providerId: "beta",
      model: "beta-1",
      effort: "low",
      maxTokens: 2000,
    });
    expect(result.providerId).toBe("beta");
  });

  test("an override naming a provider beats the revision's provider", async () => {
    const key = "ms:pp-pair";
    await edit({ promptKey: key, content: "T", providerId: "beta", model: "beta-1" });

    const result = await probeOverride(key, "alphaPair");
    expect(result.modelSettings).toEqual({
      providerId: "alpha",
      model: "alpha-1",
      effort: "low",
      maxTokens: 2000,
    });
    expect(result.providerId).toBe("alpha");
    expect(result.revision).toBe(1);
  });

  test("an override with only an effort keeps the resolved provider pair", async () => {
    const result = await probeOverride("ms:pp-effort", "highEffort");
    expect(result.modelSettings).toEqual({
      providerId: "alpha",
      model: "alpha-1",
      effort: "high",
      maxTokens: 2000,
    });
    expect(result.providerId).toBe("alpha");
    expect(result.revision).toBeNull();
  });
});
