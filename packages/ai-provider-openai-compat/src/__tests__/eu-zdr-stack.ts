import { randomBytes } from "node:crypto";
import {
  type AiFoundationFeatureOptions,
  createAiFoundationFeature,
  createStreamingTranscribeProviderForTenant,
  createTranscribeProviderForTenant,
  modelSettingsSchema,
  resolveProviderForModelSettings,
} from "@cosmicdrift/kumiko-ai-foundation";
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
import { aiProviderOpenAICompatFeature } from "../feature.ts";
import { minimalChatRequest } from "./mock-fetch.ts";

// Loopback stand-in for https://eu.openrouter.ai: a public host would need real DNS under egress.
export const EU_ORIGIN = "http://localhost:1";
export const EU_ENDPOINT = `${EU_ORIGIN}/api/v1`;
export const OTHER_ENDPOINT = "http://localhost:2/api/v1";
export const PLATFORM_ENDPOINT = "http://localhost:8080/v1";
export const MODEL = "some-model";
export const CHAT = "test-eu-zdr-probe:write:chat";
export const TRANSCRIBE = "test-eu-zdr-probe:write:transcribe";
export const OPEN_STREAM = "test-eu-zdr-probe:write:open-stream";
export const CREATE = "ai-foundation:write:ai-connection:create";
export const UPDATE = "ai-foundation:write:ai-connection:update";
export const DETAIL = "ai-foundation:query:ai-connection:detail";
export const DATA_POLICY = "ai-foundation:query:connection-data-policy";

const probeFeature = defineFeature("test-eu-zdr-probe", (r) => {
  r.requires({ features: ["ai-foundation"] });
  r.writeHandler({
    name: "chat",
    schema: modelSettingsSchema,
    handler: async (event, ctx) => {
      const provider = await resolveProviderForModelSettings(ctx, ctx.user.tenantId, event.payload);
      await provider.chat(minimalChatRequest);
      return { isSuccess: true as const, data: {} };
    },
    access: { roles: ["User"] },
  });
  r.writeHandler({
    name: "transcribe",
    schema: z.object({
      audioBase64: z.string(),
      mimeType: z.string(),
      language: z.string().optional(),
    }),
    handler: async (event, ctx) => {
      const provider = await createTranscribeProviderForTenant(ctx, ctx.user.tenantId);
      const { text } = await provider.transcribe({
        audio: new Uint8Array(Buffer.from(event.payload.audioBase64, "base64")),
        mimeType: event.payload.mimeType,
        ...(event.payload.language !== undefined && { language: event.payload.language }),
      });
      return { isSuccess: true as const, data: { text } };
    },
    access: { roles: ["User"] },
  });
  r.writeHandler({
    name: "open-stream",
    schema: z.object({}),
    handler: async (_event, ctx) => {
      await createStreamingTranscribeProviderForTenant(ctx, ctx.user.tenantId);
      return { isSuccess: true as const, data: {} };
    },
    access: { roles: ["User"] },
  });
});

export const userOf = (n: number) =>
  createTestUser({ id: n, tenantId: testTenantId(n), roles: ["User"] });
export const adminOf = (n: number) =>
  createTestUser({ id: n + 1000, tenantId: testTenantId(n), roles: ["TenantAdmin"] });

export const reasonOf = (details: unknown) =>
  z.looseObject({ reason: z.string() }).parse(details).reason;

export async function setupEuZdrStack(
  foundationOptions: AiFoundationFeatureOptions,
): Promise<TestStack> {
  const masterKeyProvider = createEnvMasterKeyProvider({
    env: {
      KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
      KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
    },
  });
  const stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createSecretsFeature(),
      createCapCounterFeature(),
      createAiFoundationFeature(foundationOptions),
      aiProviderOpenAICompatFeature,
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
  const setSystem = (key: string, value: string) =>
    stack.http.writeOk(ConfigHandlers.set, { key, value, scope: "system" }, TestUsers.systemAdmin);
  await setSystem("ai-foundation:config:platform-openai-compat-api-key", "sk-platform-key");
  await setSystem("ai-foundation:config:platform-openai-compat-endpoint", PLATFORM_ENDPOINT);
  return stack;
}
