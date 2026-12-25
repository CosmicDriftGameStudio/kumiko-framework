// A stack with config, secrets and ai-foundation plus fake openai-compatible and anthropic
// adapters (and a keyless-model transcription adapter), for tests of how platform connections,
// standard models and the connection list behave. The fake chat provider reports the model and
// key source it was built with as its id.

import { randomBytes } from "node:crypto";
import { createCapCounterFeature } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import {
  buildEnvConfigOverrides,
  ConfigHandlers,
  createConfigAccessorFactory,
  createConfigFeature,
  createConfigResolver,
  validateAppOverrides,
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
import type { CatalogModelRecord } from "../connections/types.ts";
import {
  type AiFoundationFeatureOptions,
  createAiFoundationFeature,
  type LLMProviderPlugin,
  resolveProviderForModelSettings,
  type TranscribeProviderPlugin,
} from "../feature.ts";
import type { LLMProvider, ModelCapabilities } from "../providers/types.ts";

export const LISTED_MODEL = "listed-model";
export const AVAILABILITY = "ai-foundation:query:capability-availability";
export const LIST_CONNECTIONS = "ai-foundation:query:list-connections";
export const CONNECTION_OPTIONS = "ai-foundation:query:connection-options";
export const REFRESH = "ai-foundation:write:refresh-models";
export const CREATE = "ai-foundation:write:ai-connection:create";
export const PROBE = "test-wiring-probe:write:resolve";
export const TEXT_CONNECTION_QN = "ai-foundation:config:text-connection";
export const TEXT_MODEL_QN = "ai-foundation:config:text-model";

const CAPABILITIES: ModelCapabilities = {
  efforts: [],
  maxOutputTokens: 1000,
  maxNonStreamingOutputTokens: 1000,
  inputMimeTypes: [],
  toolUse: false,
  forcedToolChoice: false,
  streaming: false,
};

/** What the fake adapters' model listing does next; tests flip it between calls. */
export const listing: { next: () => Promise<readonly CatalogModelRecord[]> } = {
  next: async () => [{ id: LISTED_MODEL }],
};

function fakeLlmPlugin(): LLMProviderPlugin {
  return {
    build: async (_ctx, _tenantId, overrides, route) => {
      const provider: LLMProvider = {
        id: `${overrides.model}|${route.source}|${route.endpoint ?? ""}`,
        displayName: overrides.model,
        capabilities: CAPABILITIES,
        chat: async () => ({
          text: "ok",
          toolCalls: [],
          usage: { inputTokens: 1, outputTokens: 1 },
          stopReason: "end_turn",
        }),
      };
      return provider;
    },
    capabilitiesFor: async () => CAPABILITIES,
    modelsFor: async () => [LISTED_MODEL],
    defaultModel: LISTED_MODEL,
    defaultEndpoint: "https://provider.invalid/v1",
    listModels: () => listing.next(),
  };
}

// Serves dictation for no model until a listing proves one, like the real compatible adapter.
const emptyTranscribePlugin: TranscribeProviderPlugin = {
  build: async () => {
    throw new Error("the wiring tests never transcribe");
  },
  capabilitiesFor: async () => undefined,
  modelsFor: async () => [],
};

const adaptersFeature = defineFeature("test-wiring-adapters", (r) => {
  r.requires({ features: ["config"] });
  r.requires({ features: ["secrets"] });
  r.requires({ features: ["ai-foundation"] });
  r.applyExtension({ name: "llmProvider", entity: "openai-compatible", ...fakeLlmPlugin() });
  r.applyExtension({ name: "llmProvider", entity: "anthropic", ...fakeLlmPlugin() });
  r.applyExtension({
    name: "transcribeProvider",
    entity: "openai-compatible",
    ...emptyTranscribePlugin,
  });
});

const probeFeature = defineFeature("test-wiring-probe", (r) => {
  r.requires({ features: ["ai-foundation"] });
  r.writeHandler({
    name: "resolve",
    schema: z.object({}),
    handler: async (_event, ctx) => {
      const provider = await resolveProviderForModelSettings(ctx, ctx.user.tenantId, {});
      return { isSuccess: true as const, data: { built: provider.id } };
    },
    access: { roles: ["User"] },
  });
});

export const adminOf = (n: number) =>
  createTestUser({ id: n + 1000, tenantId: testTenantId(n), roles: ["TenantAdmin"] });
export const userOf = (n: number) =>
  createTestUser({ id: n, tenantId: testTenantId(n), roles: ["User"] });

export const platformKeyQn = (slot: string) => `ai-foundation:config:platform-${slot}-api-key`;
export const platformEndpointQn = (slot: string) =>
  `ai-foundation:config:platform-${slot}-endpoint`;

export function setSystem(stack: TestStack, key: string, value: string) {
  return stack.http.writeOk(
    ConfigHandlers.set,
    { key, value, scope: "system" },
    TestUsers.systemAdmin,
  );
}

export async function setupWiringStack(options: {
  readonly foundation?: AiFoundationFeatureOptions;
  readonly env?: Record<string, string>;
  /** Qualified config key to value, as an app boot override (bypasses the write-time validators). */
  readonly bootOverrides?: Record<string, string>;
}): Promise<TestStack> {
  const masterKeyProvider = createEnvMasterKeyProvider({
    env: {
      KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
      KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
    },
  });
  return setupTestStack({
    features: [
      createConfigFeature(),
      createSecretsFeature(),
      createCapCounterFeature(),
      createAiFoundationFeature(options.foundation),
      adaptersFeature,
      probeFeature,
    ],
    extraContext: ({ db, registry }) => {
      const resolver = createConfigResolver({
        appOverrides: new Map([
          ...buildEnvConfigOverrides(registry, options.env ?? {}),
          ...validateAppOverrides(registry, options.bootOverrides ?? {}),
        ]),
      });
      return {
        configResolver: resolver,
        configAccessorFactory: createConfigAccessorFactory(registry, resolver),
        secrets: createSecretsContext({ db, registry, masterKeyProvider }),
      };
    },
  });
}

export type ListedConnection = {
  id: string;
  endpoint: string | null;
  status: string;
  errorReason: string | null;
  errorDisplay: string | null;
  canRefresh: boolean;
  canManagePlatform: boolean;
};

export async function listedConnection(
  stack: TestStack,
  user: ReturnType<typeof adminOf>,
  id: string,
): Promise<ListedConnection | undefined> {
  const { rows } = await stack.http.queryOk<{ rows: ListedConnection[] }>(
    LIST_CONNECTIONS,
    {},
    user,
  );
  return rows.find((row) => row.id === id);
}
