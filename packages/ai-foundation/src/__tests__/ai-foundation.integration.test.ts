// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// Full-stack integration test for ai-foundation's Plugin-API.
// Mirrors the mail-foundation + file-foundation integration tests:
// drives the provider-factory through the dispatcher so the real
// config-resolver + secrets-context + tenant-scoped reads are
// exercised — only the LLMProvider's `chat` is stubbed (no Anthropic
// API call, no network).
//
// **Mock-plugins, no kumiko-ai-provider-anthropic import:** the
// concrete provider-plugins live in workspace-sibling packages
// (kumiko-ai-provider-anthropic, kumiko-ai-provider-openai-compat).
// Importing those here would create a workspace-cycle (foundation →
// plugin → foundation). Each provider-plugin owns its own
// feature.test.ts that pins its plugin-registration shape; this test
// covers the foundation's lookup-mechanic with two inline mock-
// plugins so we get the Plugin-API roundtrip without the cycle.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createConfigAndSecretsTestContext } from "@cosmicdrift/kumiko-ai-foundation/testing";
import {
  ConfigHandlers,
  configValuesTable,
  createConfigFeature,
} from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createSecretsFeature,
  requireSecretsContext,
  tenantSecretsTable,
} from "@cosmicdrift/kumiko-bundled-features/secrets";
import { createTenantFeature, tenantEntity } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import type { DbConnection } from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  createSystemUser,
  createTenantConfig,
  defineFeature,
  defineWriteHandler,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import {
  aiFoundationFeature,
  assertKnownModelSettings,
  createLLMProviderForTenant,
  createSpeechProviderForTenant,
  type LLMProviderCatalogEntry,
  type LLMProviderPlugin,
  resolveProviderForModelSettings,
  singleModelSpeechPlugin,
} from "../feature.ts";
import {
  type LLMProvider,
  type ModelCapabilities,
  modelSettingsSchema,
  type SpeechProvider,
} from "../providers/types.ts";

// =============================================================================
// Mock provider-plugins — register against the foundation's "llmProvider"
// extension-point. Each owns its own secret + config-key, exactly like the
// real ai-provider-* plugins in their dedicated packages.
// =============================================================================

/** Echo-provider that returns the secret it was built with — lets the
 *  test verify the plugin actually got tenant-scoped config + secret. */
const ECHO_CAPABILITIES: ModelCapabilities = {
  efforts: [],
  maxOutputTokens: 64_000,
  maxNonStreamingOutputTokens: 64_000,
  inputMimeTypes: [],
  toolUse: false,
  forcedToolChoice: false,
  streaming: false,
};

function buildEchoProvider(id: string, label: string, payload: string): LLMProvider {
  return {
    id,
    displayName: label,
    capabilities: ECHO_CAPABILITIES,
    chat: async () => ({
      text: payload,
      toolCalls: [],
      usage: { inputTokens: 0, outputTokens: 0 },
      stopReason: "end_turn",
    }),
  };
}

const mockAlphaFeature = defineFeature("test-llm-alpha", (r) => {
  r.requires({ features: ["config"] });
  r.requires({ features: ["secrets"] });
  r.requires({ features: ["ai-foundation"] });
  const apiKey = r.secret({
    name: "alpha.apiKey",
    label: { de: "Alpha-Key", en: "Alpha key" },
    scope: "tenant",
  });
  const configKeys = r.config({
    keys: {
      label: createTenantConfig("text", {
        default: "alpha-default",
        write: access.roles("TenantAdmin", "SystemAdmin"),
      }),
    },
  });
  const plugin: LLMProviderPlugin = {
    build: async (ctx, tenantId) => {
      const secrets = requireSecretsContext(
        {
          secrets: ctx.services.secrets,
          auditUserId: createSystemUser(tenantId).id,
        },
        "test-llm-alpha",
      );
      const branded = await secrets.get(tenantId, apiKey);
      const labelVal = (await ctx.config?.(configKeys.label)) ?? "no-config";
      return buildEchoProvider(
        "alpha",
        "Alpha",
        `alpha:${labelVal}:${branded?.reveal() ?? "no-secret"}`,
      );
    },
    capabilitiesFor: async (_ctx, _tenantId, model) =>
      model === "alpha" ? ECHO_CAPABILITIES : undefined,
    modelsFor: async () => ["alpha"],
    defaultModel: "alpha",
  };
  r.applyExtension({ name: "llmProvider", entity: "alpha", ...plugin });
  return { apiKey, configKeys };
});
const ALPHA_API_KEY = mockAlphaFeature.exports.apiKey;

// Beta declares a closed model-set and echoes the model it was built with —
// that's what the per-step override and the provider-catalog assert against.
const BETA_MODELS = ["beta-mini", "beta-max"] as const;
const isBetaModel = (model: string) => (BETA_MODELS as readonly string[]).includes(model);
const mockBetaFeature = defineFeature("test-llm-beta", (r) => {
  r.requires({ features: ["ai-foundation"] });
  const plugin: LLMProviderPlugin = {
    build: async (_ctx, _tenantId, overrides) =>
      buildEchoProvider("beta", "Beta", `beta:${overrides.model}`),
    capabilitiesFor: async (_ctx, _tenantId, model) =>
      isBetaModel(model) ? ECHO_CAPABILITIES : undefined,
    modelsFor: async () => [...BETA_MODELS],
    defaultModel: BETA_MODELS[0],
  };
  r.applyExtension({ name: "llmProvider", entity: "beta", ...plugin });
});

const echoSpeaker: SpeechProvider = {
  id: "gamma",
  displayName: "Gamma TTS",
  speak: async (req) => ({ audio: new TextEncoder().encode(req.text), mimeType: "audio/mpeg" }),
};
const mockGammaFeature = defineFeature("test-speech-gamma", (r) => {
  r.requires({ features: ["ai-foundation"] });
  r.applyExtension({
    name: "speechProvider",
    entity: "gamma",
    ...singleModelSpeechPlugin(echoSpeaker),
  });
});

// =============================================================================
// Test-Handler that exercises the factory end-to-end via dispatcher
// =============================================================================

const TEST_HANDLER_QN = "ai-test:write:build-and-chat";
const STEP_HANDLER_QN = "ai-test:write:step-chat";
const DOCUMENT_HANDLER_QN = "ai-test:write:document-chat";
const CAPABILITIES_QN = "ai-foundation:query:model-capabilities";
const SPEAK_HANDLER_QN = "ai-test:write:speak";
const VALIDATE_HANDLER_QN = "ai-test:write:validate-settings";
const CATALOG_QN = "ai-foundation:query:provider-catalog";
const testProbeFeature = defineFeature("ai-test", (r) => {
  r.requires({ features: ["config"] });
  r.requires({ features: ["secrets"] });
  r.writeHandler(
    defineWriteHandler({
      name: "build-and-chat",
      schema: z.object({}),
      access: { roles: ["TenantAdmin", "SystemAdmin"] },
      handler: async (event, ctx) => {
        const provider = await createLLMProviderForTenant(
          ctx,
          event.user.tenantId,
          TEST_HANDLER_QN,
        );
        // Drive a chat call so the test sees what the plugin actually built.
        const response = await provider.chat({ cacheable: [], messages: [] });
        return {
          isSuccess: true,
          data: { id: provider.id, text: response.text },
        };
      },
    }),
  );
  r.writeHandler(
    defineWriteHandler({
      name: "speak",
      schema: z.object({ text: z.string() }),
      access: { roles: ["TenantAdmin", "SystemAdmin"] },
      handler: async (event, ctx) => {
        const speech = await createSpeechProviderForTenant(
          ctx,
          event.user.tenantId,
          SPEAK_HANDLER_QN,
        );
        const result = await speech.speak({ text: event.payload.text });
        return {
          isSuccess: true,
          data: { id: speech.id, text: new TextDecoder().decode(result.audio) },
        };
      },
    }),
  );
  r.writeHandler(
    defineWriteHandler({
      name: "step-chat",
      schema: z.object({
        providerId: z.string().optional(),
        model: z.string().optional(),
      }),
      access: { roles: ["TenantAdmin", "SystemAdmin"] },
      handler: async (event, ctx) => {
        const provider = await resolveProviderForModelSettings(
          ctx,
          event.user.tenantId,
          event.payload,
          STEP_HANDLER_QN,
        );
        const response = await provider.chat({ cacheable: [], messages: [] });
        return { isSuccess: true, data: { id: provider.id, text: response.text } };
      },
    }),
  );
  r.writeHandler(
    defineWriteHandler({
      name: "document-chat",
      schema: z.object({}),
      access: { roles: ["TenantAdmin", "SystemAdmin"] },
      handler: async (event, ctx) => {
        const provider = await resolveProviderForModelSettings(
          ctx,
          event.user.tenantId,
          { providerId: "beta", model: "beta-max" },
          DOCUMENT_HANDLER_QN,
        );
        await provider.chat({
          cacheable: [],
          messages: [
            {
              role: "user",
              content: [{ type: "document", mimeType: "application/pdf", data: "AAAA" }],
            },
          ],
        });
        return { isSuccess: true, data: {} };
      },
    }),
  );
  r.writeHandler(
    defineWriteHandler({
      name: "validate-settings",
      schema: modelSettingsSchema,
      access: { roles: ["TenantAdmin", "SystemAdmin"] },
      handler: async (event, ctx) => {
        await assertKnownModelSettings(ctx, event.user.tenantId, event.payload);
        return { isSuccess: true, data: {} };
      },
    }),
  );
});

// =============================================================================
// Setup
// =============================================================================

let stack: TestStack;
let db: DbConnection;

beforeAll(async () => {
  stack = await setupAppTestStack(
    [
      createConfigFeature(),
      createTenantFeature(),
      createSecretsFeature(),
      aiFoundationFeature,
      mockAlphaFeature,
      mockBetaFeature,
      mockGammaFeature,
      testProbeFeature,
    ],
    createConfigAndSecretsTestContext().stackOptions,
  );
  db = stack.db;

  // setupAppTestStack auto-pushes implicit r.entity() projections; bundled-
  // feature raw tables (configValues, tenantSecrets, tenantEntity) are
  // separate exports and still need an explicit push.
  await unsafeCreateEntityTable(db, tenantEntity);
  await unsafePushTables(db, {
    configValuesTable,
    tenant_secrets: tenantSecretsTable,
  });
});

afterAll(async () => {
  await stack.cleanup();
});

function adminFor(tenantNumber: number) {
  return createTestUser({
    id: tenantNumber,
    tenantId: testTenantId(tenantNumber),
    roles: ["TenantAdmin", "SystemAdmin"],
  });
}

async function setConfig(admin: ReturnType<typeof adminFor>, key: string, value: unknown) {
  await stack.http.writeOk(ConfigHandlers.set, { key, value }, admin);
}

// --- Scenario 1: tenant picks alpha → factory builds alpha-plugin ---

describe("scenario 1: provider 'alpha' selected", () => {
  test("admin picks alpha, sets secret + label → factory builds alpha provider with tenant config", async () => {
    const admin = adminFor(601);
    await setConfig(admin, "ai-foundation:config:text-connection", "alpha");
    await setConfig(admin, "test-llm-alpha:config:label", "tenant-601-label");
    await stack.http.writeOk(
      "secrets:write:set",
      { key: ALPHA_API_KEY.name, value: "secret-alpha" },
      admin,
    );

    const result = (await stack.http.writeOk(TEST_HANDLER_QN, {}, admin)) as Record<
      string,
      unknown
    >;
    expect(result["id"]).toBe("alpha");
    // Verify tenant-config + tenant-secret threaded through the plugin.
    expect(result["text"]).toBe("alpha:tenant-601-label:secret-alpha");
  });
});

// --- Scenario 2: tenant picks beta → different plugin gets called ---

describe("scenario 2: provider 'beta' selected", () => {
  test("admin picks beta → factory builds beta provider, alpha plugin is NOT called", async () => {
    const admin = adminFor(602);
    await setConfig(admin, "ai-foundation:config:text-connection", "beta");

    const result = (await stack.http.writeOk(TEST_HANDLER_QN, {}, admin)) as Record<
      string,
      unknown
    >;
    expect(result["id"]).toBe("beta");
    expect(result["text"]).toBe("beta:beta-mini");
  });
});

// --- Scenario 3: error paths ---

describe("scenario 3: error paths", () => {
  test("unset provider-selector → 422 unconfigured naming the registered plugins", async () => {
    const admin = adminFor(603);
    // No setConfig → provider stays at default "" (empty).
    const error = await stack.http.writeErr(TEST_HANDLER_QN, {}, admin);
    const msg = JSON.stringify(error);
    expect(msg).toMatch(/textConnection/);
    expect(error.httpStatus).toBe(422);
    expect(error.code).toBe("unconfigured");
    // Error names the actually-registered plugins so the admin knows
    // what they CAN pick — drift-pin against losing this hint.
    expect(msg).toMatch(/alpha/);
    expect(msg).toMatch(/beta/);
  });

  test("a standard connection naming nothing is a 422 at use, not a silent fallback", async () => {
    const admin = adminFor(604);
    await setConfig(admin, "ai-foundation:config:text-connection", "ghost");
    const error = await stack.http.writeErr(TEST_HANDLER_QN, {}, admin);
    expect(error.httpStatus).toBe(422);
    expect(JSON.stringify(error)).toMatch(/ghost/);
  });
});

// --- Scenario 4: tenant isolation ---

describe("scenario 4: tenant isolation", () => {
  test("tenant A picks alpha + secret-A, tenant B picks alpha + secret-B → each sees their own", async () => {
    const adminA = adminFor(605);
    const adminB = adminFor(606);

    await setConfig(adminA, "ai-foundation:config:text-connection", "alpha");
    await setConfig(adminA, "test-llm-alpha:config:label", "label-a");
    await stack.http.writeOk(
      "secrets:write:set",
      { key: ALPHA_API_KEY.name, value: "secret-a" },
      adminA,
    );

    await setConfig(adminB, "ai-foundation:config:text-connection", "alpha");
    await setConfig(adminB, "test-llm-alpha:config:label", "label-b");
    await stack.http.writeOk(
      "secrets:write:set",
      { key: ALPHA_API_KEY.name, value: "secret-b" },
      adminB,
    );

    const a = (await stack.http.writeOk(TEST_HANDLER_QN, {}, adminA)) as Record<string, unknown>;
    const b = (await stack.http.writeOk(TEST_HANDLER_QN, {}, adminB)) as Record<string, unknown>;
    expect(a["text"]).toBe("alpha:label-a:secret-a");
    expect(b["text"]).toBe("alpha:label-b:secret-b");
  });
});

// --- Scenario 5: dynamic provider-switching ---
//
// Same tenant switches provider on the fly. Verifies the factory does
// NOT cache by tenant — each call re-reads the current config so an
// admin's provider-flip is effective on the very next handler call.
// (Without that property, a flip would take effect only after process
// restart — silent UX-bug.)

describe("scenario 5: dynamic provider-switching within a tenant", () => {
  test("admin switches alpha → beta → alpha — each call sees the current selection", async () => {
    const a = adminFor(607);

    // Start: alpha + secret
    await setConfig(a, "ai-foundation:config:text-connection", "alpha");
    await setConfig(a, "test-llm-alpha:config:label", "round-1");
    await stack.http.writeOk(
      "secrets:write:set",
      { key: ALPHA_API_KEY.name, value: "alpha-secret" },
      a,
    );
    const r1 = (await stack.http.writeOk(TEST_HANDLER_QN, {}, a)) as Record<string, unknown>;
    expect(r1["id"]).toBe("alpha");
    expect(r1["text"]).toBe("alpha:round-1:alpha-secret");

    // Flip to beta — same tenant, no app restart
    await setConfig(a, "ai-foundation:config:text-connection", "beta");
    const r2 = (await stack.http.writeOk(TEST_HANDLER_QN, {}, a)) as Record<string, unknown>;
    expect(r2["id"]).toBe("beta");
    expect(r2["text"]).toBe("beta:beta-mini");

    // Flip BACK to alpha + change label → must re-read fresh config
    await setConfig(a, "ai-foundation:config:text-connection", "alpha");
    await setConfig(a, "test-llm-alpha:config:label", "round-3");
    const r3 = (await stack.http.writeOk(TEST_HANDLER_QN, {}, a)) as Record<string, unknown>;
    expect(r3["id"]).toBe("alpha");
    // Critical: the NEW label "round-3", not the cached "round-1"
    expect(r3["text"]).toBe("alpha:round-3:alpha-secret");
  });
});

// --- Scenario 6: per-step provider/model override ---
//
// A pipeline step names its own provider/model; the tenant default applies
// only where the step stays silent.

describe("scenario 6: per-step override", () => {
  test("step providerId wins over the tenant selection", async () => {
    const admin = adminFor(608);
    await setConfig(admin, "ai-foundation:config:text-connection", "alpha");
    await setConfig(admin, "test-llm-alpha:config:label", "l");
    await stack.http.writeOk("secrets:write:set", { key: ALPHA_API_KEY.name, value: "s" }, admin);

    const stepResult = (await stack.http.writeOk(
      STEP_HANDLER_QN,
      { providerId: "beta", model: "beta-max" },
      admin,
    )) as Record<string, unknown>;
    expect(stepResult["id"]).toBe("beta");
    expect(stepResult["text"]).toBe("beta:beta-max");

    // The tenant default is untouched by the step's choice.
    const defaultResult = (await stack.http.writeOk(TEST_HANDLER_QN, {}, admin)) as Record<
      string,
      unknown
    >;
    expect(defaultResult["id"]).toBe("alpha");
  });

  test("no step override → the tenant default provider, no model override", async () => {
    const admin = adminFor(609);
    await setConfig(admin, "ai-foundation:config:text-connection", "beta");

    const result = (await stack.http.writeOk(STEP_HANDLER_QN, {}, admin)) as Record<
      string,
      unknown
    >;
    expect(result["id"]).toBe("beta");
    expect(result["text"]).toBe("beta:beta-mini");
  });

  test("step model without providerId reaches the tenant default provider", async () => {
    const admin = adminFor(610);
    await setConfig(admin, "ai-foundation:config:text-connection", "beta");

    const result = (await stack.http.writeOk(
      STEP_HANDLER_QN,
      { model: "beta-mini" },
      admin,
    )) as Record<string, unknown>;
    expect(result["text"]).toBe("beta:beta-mini");
  });

  test("step providerId resolves even when the tenant never picked a default", async () => {
    const admin = adminFor(611);
    // No `provider` config-key set — createLLMProviderForTenant would 422 here.
    const result = (await stack.http.writeOk(
      STEP_HANDLER_QN,
      { providerId: "beta" },
      admin,
    )) as Record<string, unknown>;
    expect(result["id"]).toBe("beta");
  });

  test("unknown step providerId → 422 naming the reference", async () => {
    const admin = adminFor(612);
    const error = await stack.http.writeErr(STEP_HANDLER_QN, { providerId: "ghost" }, admin);
    const msg = JSON.stringify(error);
    expect(msg).toMatch(/unknown ai connection .{1,4}ghost/);
  });
});

// --- Scenario 7: provider-catalog + override validation ---

describe("scenario 7: provider-catalog", () => {
  test("query lists the mounted plugins and their declared models", async () => {
    const admin = adminFor(613);
    const result = (await stack.http.queryOk(CATALOG_QN, {}, admin)) as {
      readonly providers: readonly LLMProviderCatalogEntry[];
    };
    const byId = new Map(result.providers.map((p) => [p.id, p.models]));
    expect([...byId.keys()].sort()).toEqual(["alpha", "beta"]);
    expect(byId.get("beta")).toEqual([...BETA_MODELS]);
    expect(byId.get("alpha")).toEqual(["alpha"]);
  });

  test("plain User is denied the catalog", async () => {
    const user = createTestUser({ id: 614, tenantId: testTenantId(614), roles: ["User"] });
    const res = await stack.http.query(CATALOG_QN, {}, user);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
  });

  test("model-capabilities returns the plugin's capabilities, null for unknown providers and models", async () => {
    const admin = adminFor(615);
    const known = (await stack.http.queryOk(
      CAPABILITIES_QN,
      { providerId: "beta", model: "beta-max" },
      admin,
    )) as { providerId: string; model: string; capabilities: ModelCapabilities };
    expect(known).toMatchObject({ providerId: "beta", model: "beta-max" });
    expect(known.capabilities).toEqual(ECHO_CAPABILITIES);

    const byDefault = (await stack.http.queryOk(
      CAPABILITIES_QN,
      { providerId: "beta" },
      admin,
    )) as {
      model: string;
    };
    expect(byDefault.model).toBe("beta-mini");

    expect(await stack.http.queryOk(CAPABILITIES_QN, { providerId: "ghost" }, admin)).toBeNull();
    expect(
      await stack.http.queryOk(CAPABILITIES_QN, { providerId: "beta", model: "beta-xl" }, admin),
    ).toBeNull();
  });

  test("plain User is denied model-capabilities", async () => {
    const user = createTestUser({ id: 616, tenantId: testTenantId(616), roles: ["User"] });
    const res = await stack.http.query(CAPABILITIES_QN, { providerId: "beta" }, user);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
  });

  test("a document the model cannot read is rejected with 422 before the provider is called", async () => {
    const err = await stack.http.writeErr(DOCUMENT_HANDLER_QN, {}, adminFor(617));
    expect(err.httpStatus).toBe(422);
  });

  test("assertKnownModelSettings accepts what the catalog offers and rejects the rest", async () => {
    const admin = adminFor(613);
    const validate = (payload: Record<string, unknown>) =>
      stack.http.write(VALIDATE_HANDLER_QN, payload, admin);
    for (const ok of [
      {},
      { providerId: "beta", model: "beta-max" },
      { providerId: "beta", effort: "high" },
    ]) {
      expect((await validate(ok)).status).toBe(200);
    }
    for (const bad of [
      { model: "ghost-model" },
      { providerId: "ghost" },
      { providerId: "beta", model: "beta-xl" },
      { providerId: "beta", model: "beta-max", maxTokens: 999_999 },
    ]) {
      expect((await validate(bad)).status).toBe(422);
    }
  });
});

// --- Scenario 8: read-aloud resolves from its own standard connection ---

describe("scenario 8: speech standard connection", () => {
  test("an unset speech connection is a 422, a set one builds the speech adapter", async () => {
    const admin = adminFor(618);
    const unset = await stack.http.writeErr(SPEAK_HANDLER_QN, { text: "hallo" }, admin);
    expect(unset.httpStatus).toBe(422);
    expect(JSON.stringify(unset)).toMatch(/speechConnection/);

    await setConfig(admin, "ai-foundation:config:speech-connection", "gamma");
    const spoken = (await stack.http.writeOk(SPEAK_HANDLER_QN, { text: "hallo" }, admin)) as Record<
      string,
      unknown
    >;
    expect(spoken["text"]).toBe("hallo");
  });
});
