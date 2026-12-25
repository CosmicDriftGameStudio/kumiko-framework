// Env bridge of the text and image standard models: a real stack with the config feature, the
// resolver fed by buildEnvConfigOverrides, tenant rows written over HTTP.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  buildEnvConfigOverrides,
  ConfigHandlers,
  type ConfigResolver,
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
import { createAiFoundationFeature } from "../feature.ts";

const CONNECTION_KEY = "ai-foundation:config:text-connection";
const MODEL_KEY = "ai-foundation:config:text-model";
const IMAGE_CONNECTION_KEY = "ai-foundation:config:image-connection";
const IMAGE_MODEL_KEY = "ai-foundation:config:image-model";
const ENV_CONNECTION = "platform:openrouter";
const ENV_MODEL = "anthropic/claude-sonnet-4.5";
const ENV_IMAGE_CONNECTION = "platform:openai-compat";
const ENV_IMAGE_MODEL = "gpt-image-1";

let stack: TestStack;
let envResolver: ConfigResolver;
let plainResolver: ConfigResolver;

const adminOf = (n: number) =>
  createTestUser({ id: n + 1000, tenantId: testTenantId(n), roles: ["TenantAdmin"] });

function resolve(resolver: ConfigResolver, key: string, tenantN: number) {
  const keyDef = stack.registry.getConfigKey(key);
  if (!keyDef) throw new Error(`config key ${key} is not registered`);
  const tenantId = testTenantId(tenantN);
  return resolver.getWithSource(key, keyDef, tenantId, adminOf(tenantN).id, stack.db);
}

beforeAll(async () => {
  const masterKeyProvider = createEnvMasterKeyProvider({
    env: {
      KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
      KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
    },
  });
  plainResolver = createConfigResolver();
  stack = await setupTestStack({
    features: [createConfigFeature(), createSecretsFeature(), createAiFoundationFeature()],
    extraContext: ({ db, registry }) => {
      envResolver = createConfigResolver({
        appOverrides: buildEnvConfigOverrides(registry, {
          AI_TEXT_CONNECTION: ENV_CONNECTION,
          AI_TEXT_MODEL: ENV_MODEL,
          AI_IMAGE_CONNECTION: ENV_IMAGE_CONNECTION,
          AI_IMAGE_MODEL: ENV_IMAGE_MODEL,
        }),
      });
      return {
        configResolver: envResolver,
        configAccessorFactory: createConfigAccessorFactory(registry, envResolver),
        secrets: createSecretsContext({ db, registry, masterKeyProvider }),
      };
    },
  });
});

afterAll(async () => {
  await stack.cleanup();
});

describe("text and image standard models from environment", () => {
  test("without a stored row the env values apply as app-override", async () => {
    const connection = await resolve(envResolver, CONNECTION_KEY, 1);
    const model = await resolve(envResolver, MODEL_KEY, 1);

    expect(connection).toMatchObject({ value: ENV_CONNECTION, source: "app-override" });
    expect(model).toMatchObject({ value: ENV_MODEL, source: "app-override" });
  });

  test("the image models take their own env values", async () => {
    const connection = await resolve(envResolver, IMAGE_CONNECTION_KEY, 1);
    const model = await resolve(envResolver, IMAGE_MODEL_KEY, 1);

    expect(connection).toMatchObject({ value: ENV_IMAGE_CONNECTION, source: "app-override" });
    expect(model).toMatchObject({ value: ENV_IMAGE_MODEL, source: "app-override" });
  });

  test("a stored tenant row wins over the env value", async () => {
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: CONNECTION_KEY, value: "tenant-own-connection" },
      adminOf(2),
    );

    const own = await resolve(envResolver, CONNECTION_KEY, 2);
    const other = await resolve(envResolver, CONNECTION_KEY, 3);

    expect(own).toMatchObject({ value: "tenant-own-connection", source: "tenant-row" });
    expect(other).toMatchObject({ value: ENV_CONNECTION, source: "app-override" });
  });

  test("without env the default stays empty", async () => {
    const connection = await resolve(plainResolver, CONNECTION_KEY, 4);
    const model = await resolve(plainResolver, MODEL_KEY, 4);
    const imageConnection = await resolve(plainResolver, IMAGE_CONNECTION_KEY, 4);

    expect(connection).toMatchObject({ value: "", source: "default" });
    expect(model).toMatchObject({ value: "", source: "default" });
    expect(imageConnection).toMatchObject({ value: "", source: "default" });
  });
});
