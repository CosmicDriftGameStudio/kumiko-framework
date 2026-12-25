// Under an app-wide AI lock (createAiFoundationFeature({ tenantConfigurable: false }))
// only a SystemAdmin may change a prompt's model settings, and settings that no
// SystemAdmin set do not apply at resolve time.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  createAiFoundationFeature,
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
import { userTable } from "@cosmicdrift/kumiko-bundled-features/user";
import { setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import { buildEntityTable, createEventStoreExecutor } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { composeFeatures } from "@cosmicdrift/kumiko-server-runtime/compose-features";
import { clearTables } from "@cosmicdrift/kumiko-testing/helpers";
import { type TestStack, unsafePushTables } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import {
  promptRevisionAggregateId,
  promptStoreFeature,
  promptTemplateVersionEntity,
  promptVersionTableFromRegistry,
  resolveActivePromptWithRevision,
} from "../index.ts";

const FALLBACK_SETTINGS: ModelSettings = {
  providerId: "alpha",
  model: "alpha-1",
  effort: "low",
  maxTokens: 2000,
};

const testProvider = (id: string): LLMProvider => ({
  id,
  displayName: id,
  capabilities: {
    efforts: ["low", "high"],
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

const versionTable = buildEntityTable(promptTemplateVersionEntity);

const settingsProbeFeature = defineFeature("test-lock-probe", (r) => {
  r.requires({ features: ["prompt-store"] });
  r.requires({ features: ["ai-foundation"] });
  r.queryHandler({
    name: "probe",
    schema: z.object({ promptKey: z.string() }),
    access: { roles: ["TenantAdmin", "SystemAdmin"] },
    handler: async (event, ctx) => {
      const { modelSettings } = await resolveActivePromptWithRevision(
        ctx,
        ctx.user.tenantId,
        event.payload.promptKey,
        { fallback: "CODE DEFAULT", fallbackSettings: FALLBACK_SETTINGS },
      );
      const provider = await resolveProviderForModelSettings(
        ctx,
        ctx.user.tenantId,
        modelSettings,
        "test-lock-probe:query:probe",
      );
      return { modelSettings, providerId: provider.id };
    },
  });
  // A revision as written before the lock existed: settings, no SystemAdmin flag.
  r.writeHandler({
    name: "write-unflagged-revision",
    agent: { risk: "high" },
    schema: z.object({ promptKey: z.string() }),
    access: { roles: ["TenantAdmin"] },
    handler: async (event, ctx) => {
      const exec = createEventStoreExecutor(
        promptVersionTableFromRegistry(ctx.registry),
        promptTemplateVersionEntity,
        { entityName: "prompt-template-version" },
      );
      return exec.create(
        {
          id: promptRevisionAggregateId(ctx.user.tenantId, event.payload.promptKey, 1),
          promptKey: event.payload.promptKey,
          revision: 1,
          content: "LEGACY",
          providerId: "beta",
          model: "beta-1",
        },
        ctx.user,
        ctx.db,
      );
    },
  });
});

type ProbeResult = { readonly modelSettings: ModelSettings; readonly providerId: string };
type DetailRow = {
  readonly revision: number;
  readonly providerId: string | null;
  readonly content: string;
};

let stack: TestStack;
let tenantAdmin: SessionUser;
let systemAdmin: SessionUser;

beforeAll(async () => {
  const features = composeFeatures(
    [
      createAiFoundationFeature({ tenantConfigurable: false }),
      providerFeature("alpha", "alpha-1"),
      providerFeature("beta", "beta-1"),
      promptStoreFeature,
      settingsProbeFeature,
    ] as unknown as Parameters<typeof composeFeatures>[0],
    { includeBundled: true },
  );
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
  tenantAdmin = createTestUser({ roles: ["TenantAdmin"] });
  systemAdmin = createTestUser({
    id: 9001,
    tenantId: tenantAdmin.tenantId,
    roles: ["SystemAdmin"],
  });
});

afterAll(async () => {
  await stack?.cleanup();
});

beforeEach(async () => {
  await clearTables(stack.db, [versionTable]);
});

const edit = (payload: Record<string, unknown>, user: SessionUser) =>
  stack.http.writeOk("prompt-store:write:edit", payload, user);
const editErr = (payload: Record<string, unknown>, user: SessionUser) =>
  stack.http.writeErr("prompt-store:write:edit", payload, user);
const revert = (promptKey: string, toRevision: number, user: SessionUser) =>
  stack.http.writeOk("prompt-store:write:revert", { promptKey, toRevision }, user);
const revertErr = (promptKey: string, toRevision: number, user: SessionUser) =>
  stack.http.writeErr("prompt-store:write:revert", { promptKey, toRevision }, user);
const probe = (promptKey: string) =>
  stack.http.queryOk<ProbeResult>("test-lock-probe:query:probe", { promptKey }, tenantAdmin);
const detail = (promptKey: string) =>
  stack.http.queryOk<DetailRow | null>("prompt-store:query:detail", { promptKey }, tenantAdmin);

const BETA = { providerId: "beta", model: "beta-1" } as const;
const REASON = "prompt_store.model_settings_locked";

describe("prompt-store — model settings under an AI lock", () => {
  test("a TenantAdmin cannot set model settings on edit", async () => {
    const err = await editErr({ promptKey: "lock:edit", content: "T", ...BETA }, tenantAdmin);
    expect(err.httpStatus).toBe(422);
    expect(err.details).toMatchObject({ reason: REASON });
    expect((await probe("lock:edit")).providerId).toBe("alpha");
  });

  test("a SystemAdmin's settings apply for the tenant", async () => {
    await edit({ promptKey: "lock:sys", content: "T", ...BETA }, systemAdmin);
    expect(await probe("lock:sys")).toMatchObject({ providerId: "beta" });
  });

  test("a TenantAdmin text edit keeps the SystemAdmin's settings and they still apply", async () => {
    const key = "lock:text-edit";
    await edit({ promptKey: key, content: "V1", ...BETA }, systemAdmin);
    await edit({ promptKey: key, content: "V2" }, tenantAdmin);
    expect(await detail(key)).toMatchObject({ revision: 2, content: "V2", providerId: "beta" });
    expect((await probe(key)).providerId).toBe("beta");
  });

  test("a TenantAdmin resubmitting the active settings is not a change", async () => {
    const key = "lock:same";
    await edit({ promptKey: key, content: "V1", ...BETA }, systemAdmin);
    await edit({ promptKey: key, content: "V2", ...BETA }, tenantAdmin);
    expect((await probe(key)).providerId).toBe("beta");
  });

  test("a TenantAdmin can neither change nor clear the settings", async () => {
    const key = "lock:change";
    await edit({ promptKey: key, content: "V1", ...BETA }, systemAdmin);
    const changed = await editErr(
      { promptKey: key, content: "V2", providerId: "alpha", model: "alpha-1" },
      tenantAdmin,
    );
    const cleared = await editErr(
      { promptKey: key, content: "V2", clearModelSettings: true },
      tenantAdmin,
    );
    expect(changed.details).toMatchObject({ reason: REASON });
    expect(cleared.details).toMatchObject({ reason: REASON });
    expect((await probe(key)).providerId).toBe("beta");
  });

  test("settings without a SystemAdmin flag are ignored at resolve, the foundation fallback applies", async () => {
    const key = "lock:legacy";
    await stack.http.writeOk(
      "test-lock-probe:write:write-unflagged-revision",
      { promptKey: key },
      tenantAdmin,
    );
    expect(await detail(key)).toMatchObject({ providerId: "beta" });
    expect(await probe(key)).toEqual({ modelSettings: FALLBACK_SETTINGS, providerId: "alpha" });
  });

  test("a TenantAdmin text edit on top of unflagged settings does not launder them", async () => {
    const key = "lock:legacy-edit";
    await stack.http.writeOk(
      "test-lock-probe:write:write-unflagged-revision",
      { promptKey: key },
      tenantAdmin,
    );
    await edit({ promptKey: key, content: "V2" }, tenantAdmin);
    expect((await probe(key)).providerId).toBe("alpha");
  });

  test("a SystemAdmin confirming the unflagged settings makes them apply under the lock", async () => {
    const key = "lock:legacy-confirm";
    await stack.http.writeOk(
      "test-lock-probe:write:write-unflagged-revision",
      { promptKey: key },
      tenantAdmin,
    );
    await edit({ promptKey: key, content: "LEGACY", ...BETA }, systemAdmin);
    expect(await detail(key)).toMatchObject({ revision: 2, providerId: "beta" });
    expect(await probe(key)).toMatchObject({ providerId: "beta" });
  });

  test("a SystemAdmin reverting to an unflagged revision with the same settings makes them apply", async () => {
    const key = "lock:legacy-revert";
    await stack.http.writeOk(
      "test-lock-probe:write:write-unflagged-revision",
      { promptKey: key },
      tenantAdmin,
    );
    await edit({ promptKey: key, content: "V2", ...BETA }, systemAdmin);
    await edit({ promptKey: key, content: "V3" }, tenantAdmin);
    await revert(key, 1, systemAdmin);
    expect((await probe(key)).providerId).toBe("beta");
  });

  test("a TenantAdmin cannot revert to a revision with different settings, but can when they match", async () => {
    const key = "lock:revert";
    await edit({ promptKey: key, content: "V1", ...BETA }, systemAdmin);
    await edit({ promptKey: key, content: "V2", clearModelSettings: true }, systemAdmin);
    const err = await revertErr(key, 1, tenantAdmin);
    expect(err.details).toMatchObject({ reason: REASON });

    await edit({ promptKey: key, content: "V3", ...BETA }, systemAdmin);
    await revert(key, 1, tenantAdmin);
    expect(await detail(key)).toMatchObject({ revision: 4, content: "V1", providerId: "beta" });
    expect((await probe(key)).providerId).toBe("beta");
  });

  test("a SystemAdmin can revert to a revision with different settings", async () => {
    const key = "lock:revert-sys";
    await edit({ promptKey: key, content: "V1", ...BETA }, systemAdmin);
    await edit({ promptKey: key, content: "V2", clearModelSettings: true }, systemAdmin);
    await revert(key, 1, systemAdmin);
    expect((await probe(key)).providerId).toBe("beta");
  });
});
