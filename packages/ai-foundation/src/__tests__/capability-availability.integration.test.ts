// Availability query, platform-key model allow-list and the modality catalog end
// to end: real HTTP, real config + secrets state. The allow-list must hold on
// every entry path (tenant default and a prompt naming its own providerId).

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { createCapCounterFeature } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import {
  ConfigHandlers,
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
import * as z from "zod";
import {
  createAiFoundationFeature,
  type LLMProviderPlugin,
  resolveProviderForModelSettings,
  type TranscribeProviderPlugin,
} from "../feature.ts";
import type {
  ChatRequest,
  LLMProvider,
  ModelCapabilities,
  TranscribeProvider,
} from "../providers/types.ts";

const CHAT_REQUEST: ChatRequest = { cacheable: [], messages: [{ role: "user", content: "hi" }] };
const PLATFORM_KEY = "sk-avail-platform";
const TENANT_KEY = "sk-avail-tenant";
const LLM_ID = "anthropic";
const STT_ID = "openai";
const PLATFORM_LLM = "platform:anthropic";
const PLATFORM_STT = "platform:openai-compat";
const KEY = (slot: string) => `ai-foundation:config:platform-${slot}-api-key`;
const CONNECTION_KEY = (cap: string) => `ai-foundation:config:${cap}-connection`;
const LLM_ALLOWED = "m-allowed";
const LLM_BLOCKED = "m-blocked";
const STT_ALLOWED = "stt-allowed";
const STT_BLOCKED = "stt-blocked";
const STT_CAPABILITIES = { inputMimeTypes: ["audio/webm"], streaming: false };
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
  resolvePlatformModels: (_ctx, { modality }) =>
    modality === "transcription" ? [STT_ALLOWED] : [LLM_ALLOWED],
});

const llmFeature = defineFeature("test-avail-llm", (r) => {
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
      model === LLM_ALLOWED || model === LLM_BLOCKED ? LLM_CAPABILITIES : undefined,
    modelsFor: async () => [LLM_ALLOWED, LLM_BLOCKED],
    defaultModel: LLM_BLOCKED,
  };
  r.applyExtension({ name: "llmProvider", entity: LLM_ID, ...plugin });
});

const sttFeature = defineFeature("test-avail-stt", (r) => {
  r.requires({ features: ["config"] });
  r.requires({ features: ["secrets"] });
  r.requires({ features: ["ai-foundation"] });
  const provider: TranscribeProvider = {
    id: STT_ID,
    displayName: STT_ID,
    transcribe: async () => ({ text: "ok" }),
  };
  const plugin: TranscribeProviderPlugin = {
    build: async () => provider,
    capabilitiesFor: async (_c, _scope, model) =>
      model === STT_ALLOWED || model === STT_BLOCKED ? STT_CAPABILITIES : undefined,
    modelsFor: async () => [STT_ALLOWED, STT_BLOCKED],
    defaultModel: STT_BLOCKED,
  };
  r.applyExtension({ name: "transcribeProvider", entity: STT_ID, ...plugin });
});

const probeFeature = defineFeature("test-avail-probe", (r) => {
  r.requires({ features: ["ai-foundation"] });
  r.writeHandler({
    name: "chat",
    schema: z.object({ connection: z.string(), model: z.string().optional() }),
    handler: async (event, ctx) => {
      const provider = await resolveProviderForModelSettings(ctx, ctx.user.tenantId, {
        providerId: event.payload.connection,
        ...(event.payload.model !== undefined && { model: event.payload.model }),
      });
      await provider.chat(CHAT_REQUEST);
      return { isSuccess: true as const, data: {} };
    },
    access: { roles: ["User"] },
  });
});

type Availability = {
  capabilities: Record<
    string,
    { available: boolean; reason?: string; isPlatform?: boolean; hasConnection?: boolean }
  >;
};
type Catalog = {
  modality: string;
  writeScope: string;
  providers: { id: string; models: string[]; isPlatform: boolean }[];
};

let stack: TestStack;
let ownConnectionOfTenant4: string;
const systemAdmin = TestUsers.systemAdmin;
const AVAILABILITY = "ai-foundation:query:capability-availability";
const CATALOG = "ai-foundation:query:provider-catalog";
const userOf = (n: number) => createTestUser({ id: n, tenantId: testTenantId(n), roles: ["User"] });
const adminOf = (n: number) =>
  createTestUser({ id: n + 1000, tenantId: testTenantId(n), roles: ["TenantAdmin"] });

const setSystem = (key: string, value: string) =>
  stack.http.writeOk(ConfigHandlers.set, { key, value, scope: "system" }, systemAdmin);

/** The tenant brings its own key for a kind and makes the connection its standard for a capability. */
async function connectTenant(
  n: number,
  kind: "anthropic" | "openai",
  capability: "text" | "transcription",
): Promise<string> {
  const created = await stack.http.writeOk<{ id: string }>(
    "ai-foundation:write:ai-connection:create",
    { name: `Own ${kind}`, kind, apiKey: TENANT_KEY },
    adminOf(n),
  );
  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: CONNECTION_KEY(capability), value: created.id, scope: "tenant" },
    adminOf(n),
  );
  return created.id;
}
const availability = (n: number, admin: boolean, payload: unknown = {}) =>
  stack.http.queryOk<Availability>(AVAILABILITY, payload, admin ? adminOf(n) : userOf(n));
const catalog = (n: number, payload: unknown = {}) =>
  stack.http.queryOk<Catalog>(CATALOG, payload, adminOf(n));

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
      sttFeature,
      probeFeature,
    ],
    extraContext: ({ db, registry }) => {
      const resolver = createConfigResolver();
      return {
        configResolver: resolver,
        configAccessorFactory: createConfigAccessorFactory(registry, resolver),
        secrets: createSecretsContext({ db, registry, masterKeyProvider }),
      };
    },
  });
});

afterAll(async () => {
  await stack.cleanup();
});

// System-wide state (selection, platform keys) accumulates, so the order is part of the scenario.
describe("capability availability", () => {
  test("no provider selected: a User gets only the boolean, an admin the reason", async () => {
    const asUser = await availability(1, false);
    expect(asUser.capabilities["text"]).toEqual({ available: false });
    expect("reason" in (asUser.capabilities["text"] ?? {})).toBe(false);
    const asAdmin = await availability(1, true);
    expect(asAdmin.capabilities["text"]).toEqual({
      available: false,
      reason: "noModelSelected",
      hasConnection: false,
    });
  });

  test("an admin with a connection but no chosen model is told there is one", async () => {
    await stack.http.writeOk(
      "ai-foundation:write:ai-connection:create",
      { name: "Unused", kind: "anthropic", apiKey: TENANT_KEY },
      adminOf(21),
    );
    const asAdmin = await availability(21, true);
    expect(asAdmin.capabilities["text"]).toEqual({
      available: false,
      reason: "noModelSelected",
      hasConnection: true,
    });
  });

  test("a modality without any mounted plugin is not provider-capable", async () => {
    const asAdmin = await availability(1, true);
    expect(asAdmin.capabilities["speech"]).toEqual({
      available: false,
      reason: "noProviderCapable",
    });
  });

  test("platform key with a default model outside the allow-list: unavailable, reason model not allowed", async () => {
    await setSystem(KEY("anthropic"), PLATFORM_KEY);
    await setSystem(KEY("openai-compat"), PLATFORM_KEY);
    await setSystem(CONNECTION_KEY("text"), PLATFORM_LLM);
    await setSystem(CONNECTION_KEY("transcription"), PLATFORM_STT);
    const asAdmin = await availability(3, true);
    expect(asAdmin.capabilities["text"]?.reason).toBe("modelNotAllowed");
    expect(asAdmin.capabilities["transcription"]?.reason).toBe("modelNotAllowed");
  });

  test("a tenant key lifts the allow-list: available for both roles", async () => {
    ownConnectionOfTenant4 = await connectTenant(4, "anthropic", "text");
    await connectTenant(4, "openai", "transcription");
    expect((await availability(4, false)).capabilities["text"]).toEqual({ available: true });
    expect((await availability(4, true)).capabilities["transcription"]).toEqual({
      available: true,
    });
  });

  test("a missing key says whether the operator or the tenant has to fix it", async () => {
    const own = await stack.http.writeOk<{ id: string }>(
      "ai-foundation:write:ai-connection:create",
      { name: "Own keyless", kind: "anthropic" },
      adminOf(8),
    );
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: CONNECTION_KEY("text"), value: own.id, scope: "tenant" },
      adminOf(8),
    );
    expect((await availability(8, true)).capabilities["text"]).toEqual({
      available: false,
      reason: "noKey",
      isPlatform: false,
    });

    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: CONNECTION_KEY("text"), value: "platform:openrouter", scope: "tenant" },
      adminOf(9),
    );
    expect((await availability(9, true)).capabilities["text"]).toEqual({
      available: false,
      reason: "noKey",
      isPlatform: true,
    });
    expect("isPlatform" in ((await availability(9, false)).capabilities["text"] ?? {})).toBe(false);
  });

  test("a user with only the Member role gets the answer too, without a reason", async () => {
    const member = createTestUser({ id: 77, tenantId: testTenantId(3), roles: ["Member"] });
    const answer = await stack.http.queryOk<Availability>(AVAILABILITY, {}, member);
    expect(answer.capabilities["text"]).toEqual({ available: false });
    expect("reason" in (answer.capabilities["transcription"] ?? {})).toBe(false);
  });

  test("a tenantId in the payload is ignored: the answer is for the caller's own tenant", async () => {
    const answer = await availability(4, false, { tenantId: testTenantId(3) });
    expect(answer.capabilities["text"]).toEqual({ available: true });
  });
});

describe("resolvePlatformModels", () => {
  test("prompt path naming the platform connection: the prompt's model is ignored, the platform default is checked", async () => {
    for (const model of [LLM_BLOCKED, LLM_ALLOWED]) {
      const err = await stack.http.writeErr(
        "test-avail-probe:write:chat",
        { connection: PLATFORM_LLM, model },
        userOf(5),
      );
      expect(err.httpStatus).toBe(422);
      expect(err.message).toContain(LLM_BLOCKED);
    }
  });

  test("the same blocked model runs on the tenant's own connection", async () => {
    await stack.http.writeOk(
      "test-avail-probe:write:chat",
      { connection: ownConnectionOfTenant4, model: LLM_BLOCKED },
      userOf(4),
    );
  });

  test("the catalog lists only allowed models on the platform connection, all on an own one", async () => {
    const onPlatform = await catalog(6);
    expect(onPlatform.providers.find((p) => p.id === PLATFORM_LLM)?.models).toEqual([LLM_ALLOWED]);
    const onTenantKey = await catalog(4);
    expect(onTenantKey.providers.find((p) => p.id === ownConnectionOfTenant4)?.models).toEqual([
      LLM_ALLOWED,
      LLM_BLOCKED,
    ]);
    const stt = await catalog(6, { modality: "transcription" });
    expect(stt.modality).toBe("transcription");
    expect(stt.providers.find((p) => p.id === PLATFORM_STT)?.models).toEqual([STT_ALLOWED]);
  });
});

describe("provider-catalog modality", () => {
  test("without a modality it returns the text catalog", async () => {
    const answer = await catalog(6);
    expect(answer.modality).toBe("text");
    expect(answer.providers.map((p) => p.id)).toEqual([PLATFORM_LLM]);
    expect(answer.providers[0]?.isPlatform).toBe(true);
  });

  test("tells the model screen the write scope", async () => {
    expect((await catalog(6)).writeScope).toBe("tenant");
  });
});

describe("a platform connection named by a prompt runs on the operator's text model", () => {
  test("operator text connection is platform:anthropic with an allowed model: another platform slot and a blocked model still run", async () => {
    await setSystem("ai-foundation:config:text-model", LLM_ALLOWED);
    for (const connection of [PLATFORM_STT, PLATFORM_LLM]) {
      await stack.http.writeOk(
        "test-avail-probe:write:chat",
        { connection, model: LLM_BLOCKED },
        userOf(5),
      );
    }
  });
});
