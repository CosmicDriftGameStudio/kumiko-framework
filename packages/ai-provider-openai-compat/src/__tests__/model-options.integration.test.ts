// The model selects in the Settings-Hub read their options from
// ai-foundation:query:model-options: the models one connection offers one
// capability, as { value, label } rows. Real HTTP against the real config feature.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { aiFoundationFeature, MODEL_OPTIONS_QUERY } from "@cosmicdrift/kumiko-ai-foundation";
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

useLoopbackEndpointOptIn();

const CREATE_PROFILE = `ai-provider-openai-compat:write:${MODEL_PROFILE_ENTITY_NAME}:create`;
const TEXT_MODEL = "chat-model";
const TRANSCRIBE_MODEL = "whisper-model";

type Options = { rows: { value: string; label: string }[] };

let stack: TestStack;
let ownConnectionId: string;
const admin = createTestUser({ id: 1001, tenantId: testTenantId(1), roles: ["TenantAdmin"] });
const plainUser = createTestUser({ id: 1002, tenantId: testTenantId(1), roles: ["User"] });

function optionsFor(capability: "text" | "transcription" | "speech", connectionId: string) {
  return stack.http.queryOk<Options>(MODEL_OPTIONS_QUERY, { capability, connectionId }, admin);
}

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
    ["ai-foundation:config:platform-openai-compat-endpoint", "http://localhost:1/v1"],
  ] as const) {
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key, value, scope: "system" },
      createTestUser({ id: 1, tenantId: testTenantId(1), roles: ["SystemAdmin"] }),
    );
  }
  // Tenant-wide profiles apply to the tenant's own connections only, never to a platform one.
  const created = await stack.http.writeOk<{ id: string }>(
    "ai-foundation:write:ai-connection:create",
    {
      name: "Own server",
      kind: "openai-compatible",
      endpoint: "http://localhost:1/v1",
      apiKey: "sk-tenant",
    },
    admin,
  );
  ownConnectionId = created.id;
  await stack.http.writeOk(
    CREATE_PROFILE,
    {
      modality: "text",
      model: TEXT_MODEL,
      efforts: [],
      maxOutputTokens: 4000,
      inputMimeTypes: [],
      toolUse: false,
      forcedToolChoice: false,
      reasoningApi: false,
    },
    admin,
  );
  await stack.http.writeOk(
    CREATE_PROFILE,
    {
      modality: "transcription",
      model: TRANSCRIBE_MODEL,
      audioInputMimeTypes: ["audio/wav"],
      streaming: false,
    },
    admin,
  );
});

afterAll(async () => {
  await stack.cleanup();
});

describe("ai-foundation:query:model-options", () => {
  test("the modality separates a provider's text and transcription models", async () => {
    expect((await optionsFor("text", ownConnectionId)).rows).toEqual([
      { value: TEXT_MODEL, label: TEXT_MODEL },
    ]);
    expect((await optionsFor("transcription", ownConnectionId)).rows).toEqual([
      { value: TRANSCRIBE_MODEL, label: TRANSCRIBE_MODEL },
    ]);
    expect((await optionsFor("speech", ownConnectionId)).rows).toEqual([]);
  });

  test("an unknown connection has no options", async () => {
    expect(await optionsFor("text", "no-such-connection")).toEqual({ rows: [] });
  });

  test("a plain User is refused", async () => {
    const error = await stack.http.queryErr(
      MODEL_OPTIONS_QUERY,
      { modality: "text", provider: "openai-compat" },
      plainUser,
    );
    expect(error.httpStatus).toBe(403);
  });
});
