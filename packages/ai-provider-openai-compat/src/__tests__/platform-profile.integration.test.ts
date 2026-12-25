import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { aiFoundationFeature } from "@cosmicdrift/kumiko-ai-foundation";
import { useLoopbackEndpointOptIn } from "@cosmicdrift/kumiko-ai-foundation/testing";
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
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { aiProviderOpenAICompatFeature } from "../feature.ts";
import { MODEL_PROFILE_ENTITY_NAME } from "../model-profile.ts";

const CREATE_PROFILE = `ai-provider-openai-compat:write:${MODEL_PROFILE_ENTITY_NAME}:create`;
const CATALOG = "ai-foundation:query:provider-catalog";
const PLATFORM_ID = "platform:openai-compat";

const profile = {
  efforts: [],
  maxOutputTokens: 4000,
  inputMimeTypes: [],
  toolUse: true,
  forcedToolChoice: false,
  reasoningApi: false,
};

let stack: TestStack;
const adminOf = (n: number) =>
  createTestUser({ id: n, tenantId: testTenantId(n), roles: ["TenantAdmin"] });
const systemAdmin = createTestUser({ id: 99, tenantId: testTenantId(99), roles: ["SystemAdmin"] });

async function platformModels(tenant: number): Promise<string[]> {
  const answer = await stack.http.queryOk<{ providers: { id: string; models: string[] }[] }>(
    CATALOG,
    { modality: "text" },
    adminOf(tenant),
  );
  return answer.providers.find((provider) => provider.id === PLATFORM_ID)?.models ?? [];
}

useLoopbackEndpointOptIn();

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
      aiFoundationFeature,
      aiProviderOpenAICompatFeature,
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
  for (const [key, value] of [
    ["ai-foundation:config:platform-openai-compat-api-key", "sk-platform"],
    ["ai-foundation:config:platform-openai-compat-endpoint", "http://localhost:11434/v1"],
  ] as const) {
    await stack.http.writeOk(ConfigHandlers.set, { key, value, scope: "system" }, systemAdmin);
  }
});

afterAll(async () => {
  await stack.cleanup();
});

describe("model profiles and platform connections", () => {
  test("a tenant-wide profile unlocks no model on a platform connection", async () => {
    await stack.http.writeOk(
      CREATE_PROFILE,
      { ...profile, modality: "text", model: "catalog-foreign-model" },
      adminOf(1),
    );
    expect(await platformModels(1)).not.toContain("catalog-foreign-model");
  });

  test("nobody can point a profile at a platform connection, so no profile row ever targets one", async () => {
    for (const [user, model] of [
      [adminOf(2), "aimed-by-tenant"],
      [systemAdmin, "aimed-by-system"],
    ] as const) {
      const response = await stack.http.write(
        CREATE_PROFILE,
        { ...profile, modality: "text", model, connectionId: PLATFORM_ID },
        user,
      );
      expect(response.status).toBe(400);
      expect(await platformModels(2)).not.toContain(model);
    }
  });
});
