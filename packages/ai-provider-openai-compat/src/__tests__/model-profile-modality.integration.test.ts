// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// A model profile belongs to one modality: the same model id can be profiled
// for text, transcription and speech, each read only for its own modality.
// Profiles written before the modality existed (no `modality` in the payload)
// are text on the live and on the rebuild path.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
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
import type { DbConnection, DbTx } from "@cosmicdrift/kumiko-framework/db";
import { append } from "@cosmicdrift/kumiko-framework/event-store";
import { rebuildProjection } from "@cosmicdrift/kumiko-framework/pipeline";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { aiProviderOpenAICompatFeature } from "../feature.ts";
import { MODEL_PROFILE_ENTITY_NAME } from "../model-profile.ts";

const CREATE_PROFILE = `ai-provider-openai-compat:write:${MODEL_PROFILE_ENTITY_NAME}:create`;
const CATALOG = "ai-foundation:query:provider-catalog";
const PROJECTION = `ai-provider-openai-compat:projection:${MODEL_PROFILE_ENTITY_NAME}-entity`;
const SHARED_MODEL = "shared-model";
const ownConnections = new Map<number, string>();

const textProfile = {
  model: SHARED_MODEL,
  efforts: ["low"],
  maxOutputTokens: 8000,
  inputMimeTypes: [],
  toolUse: true,
  forcedToolChoice: false,
  reasoningApi: false,
};

type CatalogEntry = {
  id: string;
  models: string[];
  capabilities: Record<string, Record<string, unknown>>;
};

let stack: TestStack;
const adminOf = (n: number) =>
  createTestUser({ id: n, tenantId: testTenantId(n), roles: ["TenantAdmin"] });

// Tenant-wide profiles apply to the tenant's own connections only, never to a platform one.
async function ownConnectionOf(tenant: number): Promise<string> {
  const known = ownConnections.get(tenant);
  if (known !== undefined) return known;
  const created = await stack.http.writeOk<{ id: string }>(
    "ai-foundation:write:ai-connection:create",
    {
      name: "Own server",
      kind: "openai-compatible",
      endpoint: "http://localhost:1/v1",
      apiKey: "sk-tenant",
    },
    adminOf(tenant),
  );
  ownConnections.set(tenant, created.id);
  return created.id;
}

async function catalogEntry(tenant: number, modality: "text" | "transcription" | "speech") {
  const ownId = await ownConnectionOf(tenant);
  const answer = await stack.http.queryOk<{ providers: CatalogEntry[] }>(
    CATALOG,
    { modality },
    adminOf(tenant),
  );
  const entry = answer.providers.find((provider) => provider.id === ownId);
  // A connection that serves nothing for the modality is not listed at all.
  return entry ?? { id: ownId, models: [], capabilities: {} };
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
    ["ai-foundation:config:platform-openai-compat-endpoint", "http://localhost:1/v1"],
  ] as const) {
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key, value, scope: "system" },
      createTestUser({ id: 1, tenantId: testTenantId(1), roles: ["SystemAdmin"] }),
    );
  }
});

afterAll(async () => {
  await stack.cleanup();
});

describe("model profiles per modality", () => {
  test("the same model id is profiled once per modality, and each catalog reads only its own", async () => {
    const tenant = 1;
    await stack.http.writeOk(CREATE_PROFILE, { ...textProfile, modality: "text" }, adminOf(tenant));
    await stack.http.writeOk(
      CREATE_PROFILE,
      {
        modality: "transcription",
        model: SHARED_MODEL,
        audioInputMimeTypes: ["audio/wav"],
        streaming: true,
      },
      adminOf(tenant),
    );
    await stack.http.writeOk(
      CREATE_PROFILE,
      {
        modality: "speech",
        model: "tts-only",
        voices: "alloy, nova",
        outputFormats: ["mp3"],
      },
      adminOf(tenant),
    );

    const text = await catalogEntry(tenant, "text");
    expect(text.models).toEqual([SHARED_MODEL]);
    expect(text.capabilities[SHARED_MODEL]).toMatchObject({
      efforts: ["low"],
      maxOutputTokens: 8000,
    });

    const transcription = await catalogEntry(tenant, "transcription");
    expect(transcription.models).toEqual([SHARED_MODEL]);
    expect(transcription.capabilities[SHARED_MODEL]).toEqual({
      inputMimeTypes: ["audio/wav"],
      streaming: true,
    });

    const speech = await catalogEntry(tenant, "speech");
    expect(speech.models).toEqual(["tts-only"]);
    expect(speech.capabilities["tts-only"]).toEqual({
      voices: ["alloy", "nova"],
      outputFormats: ["mp3"],
    });
  });

  test("a second profile for the same model and modality is rejected", async () => {
    await stack.http.writeOk(
      CREATE_PROFILE,
      { modality: "transcription", model: "dup", audioInputMimeTypes: [] },
      adminOf(2),
    );
    const response = await stack.http.write(
      CREATE_PROFILE,
      { modality: "transcription", model: "dup", audioInputMimeTypes: [] },
      adminOf(2),
    );
    expect(response.status).toBeGreaterThanOrEqual(400);
  });

  test("a tenant-wide and a connection's own profile for the same model coexist, neither twice", async () => {
    const profile = { modality: "transcription", model: "both-scopes", audioInputMimeTypes: [] };
    const connectionId = await ownConnectionOf(6);
    await stack.http.writeOk(CREATE_PROFILE, profile, adminOf(6));
    await stack.http.writeOk(CREATE_PROFILE, { ...profile, connectionId }, adminOf(6));

    for (const duplicate of [profile, { ...profile, connectionId }]) {
      const response = await stack.http.write(CREATE_PROFILE, duplicate, adminOf(6));
      expect(response.status).toBeGreaterThanOrEqual(400);
    }
  });

  test("a transcription profile does not make its model known for text", async () => {
    await stack.http.writeOk(
      CREATE_PROFILE,
      { modality: "transcription", model: "whisper-x", audioInputMimeTypes: ["audio/wav"] },
      adminOf(3),
    );
    expect((await catalogEntry(3, "text")).models).toEqual([]);
    expect((await catalogEntry(3, "transcription")).models).toEqual(["whisper-x"]);
  });

  test("a transcription profile without a streaming flag does not stream", async () => {
    await stack.http.writeOk(
      CREATE_PROFILE,
      { modality: "transcription", model: "plain-stt", audioInputMimeTypes: ["audio/wav"] },
      adminOf(4),
    );
    const entry = await catalogEntry(4, "transcription");
    expect(entry.capabilities["plain-stt"]).toMatchObject({ streaming: false });
  });
});

describe("profiles written before the modality existed", () => {
  test("a create without modality is a text profile, live and after a projection rebuild", async () => {
    const tenant = 5;
    await stack.http.writeOk(
      CREATE_PROFILE,
      { ...textProfile, model: "legacy-model" },
      adminOf(tenant),
    );

    expect((await catalogEntry(tenant, "text")).models).toEqual(["legacy-model"]);
    expect((await catalogEntry(tenant, "transcription")).models).toEqual([]);

    await rebuildProjection(PROJECTION, { db: stack.db, registry: stack.registry });

    const afterRebuild = await catalogEntry(tenant, "text");
    expect(afterRebuild.models).toEqual(["legacy-model"]);
    expect(afterRebuild.capabilities["legacy-model"]).toMatchObject({ maxOutputTokens: 8000 });
    expect((await catalogEntry(tenant, "transcription")).models).toEqual([]);
    expect((await catalogEntry(tenant, "speech")).models).toEqual([]);
  });

  // The event log is immutable: an event from before the modality existed
  // carries none. It goes in through the event store's own append API, the
  // rest (rebuild, read) runs through the real stack and HTTP.
  test("an event without modality replays as a text profile", async () => {
    const tenant = 6;
    const id = randomUUID();
    await (stack.db as DbConnection).begin(async (tx: DbTx) => {
      await append(tx, {
        aggregateId: id,
        aggregateType: MODEL_PROFILE_ENTITY_NAME,
        tenantId: testTenantId(tenant),
        expectedVersion: 0,
        type: `${MODEL_PROFILE_ENTITY_NAME}.created`,
        payload: {
          id,
          model: "pre-modality-model",
          efforts: [],
          maxOutputTokens: 4000,
          inputMimeTypes: [],
          toolUse: true,
          forcedToolChoice: false,
          reasoningApi: false,
        },
        metadata: { userId: adminOf(tenant).id },
      });
    });

    await rebuildProjection(PROJECTION, { db: stack.db, registry: stack.registry });

    const text = await catalogEntry(tenant, "text");
    expect(text.models).toEqual(["pre-modality-model"]);
    expect(text.capabilities["pre-modality-model"]).toMatchObject({ maxOutputTokens: 4000 });
    expect((await catalogEntry(tenant, "transcription")).models).toEqual([]);
    expect((await catalogEntry(tenant, "speech")).models).toEqual([]);
  });
});

describe("profiles written while the entity still had structuredOutput", () => {
  test("a created event that carries the dropped field replays", async () => {
    const tenant = 7;
    const id = randomUUID();
    await (stack.db as DbConnection).begin(async (tx: DbTx) => {
      await append(tx, {
        aggregateId: id,
        aggregateType: MODEL_PROFILE_ENTITY_NAME,
        tenantId: testTenantId(tenant),
        expectedVersion: 0,
        type: `${MODEL_PROFILE_ENTITY_NAME}.created`,
        payload: {
          id,
          modality: "text",
          model: "with-structured-output",
          efforts: [],
          maxOutputTokens: 4000,
          inputMimeTypes: [],
          toolUse: true,
          forcedToolChoice: true,
          structuredOutput: true,
          reasoningApi: false,
        },
        metadata: { userId: adminOf(tenant).id },
      });
    });

    await rebuildProjection(PROJECTION, { db: stack.db, registry: stack.registry });

    const text = await catalogEntry(tenant, "text");
    expect(text.models).toEqual(["with-structured-output"]);
    expect(text.capabilities["with-structured-output"]).toMatchObject({ maxOutputTokens: 4000 });
  });
});
