// Model profiles are the tenant-declared capabilities of models behind an
// OpenAI-compatible endpoint. Real HTTP dispatch against a real stack: the
// profile is written through the generated CRUD handler, read back through
// ai-foundation's capabilities query, and shapes the request body the
// transport finally sends.

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  aiFoundationFeature,
  type ModelCapabilities,
  modelSettingsSchema,
  resolveProviderForModelSettings,
} from "@cosmicdrift/kumiko-ai-foundation";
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
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser, TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { aiProviderOpenAICompatFeature } from "../feature.ts";
import { MODEL_PROFILE_ENTITY_NAME } from "../model-profile.ts";
import {
  type FetchMock,
  installFetchMock,
  minimalChatRequest,
  okCompletion,
} from "./mock-fetch.ts";

useLoopbackEndpointOptIn();

const PROBE = "test-openai-compat-profile-probe";
const CHAT = `${PROBE}:write:chat`;
const CREATE_PROFILE = `ai-provider-openai-compat:write:${MODEL_PROFILE_ENTITY_NAME}:create`;
const CAPABILITIES = "ai-foundation:query:model-capabilities";
const DEFAULT_MODEL = "gpt-4o";

const probeFeature = defineFeature(PROBE, (r) => {
  r.requires({ features: ["ai-foundation"] });
  r.writeHandler({
    name: "chat",
    schema: modelSettingsSchema,
    handler: async (event, ctx) => {
      const provider = await resolveProviderForModelSettings(
        ctx,
        ctx.user.tenantId,
        event.payload,
        CHAT,
      );
      await provider.chat(minimalChatRequest);
      return { isSuccess: true as const, data: {} };
    },
    access: { roles: ["TenantAdmin"] },
  });
});

let stack: TestStack;
let fetchMock: FetchMock | null = null;
const listingServer = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: () => Response.json({ data: [{ id: DEFAULT_MODEL }] }),
});
const systemAdmin = TestUsers.systemAdmin;

const adminOf = (n: number) =>
  createTestUser({ id: n, tenantId: testTenantId(n), roles: ["TenantAdmin"] });

const reasoningProfile = {
  model: "o3",
  efforts: ["low", "medium", "high"],
  maxOutputTokens: 8000,
  inputMimeTypes: [],
  toolUse: true,
  forcedToolChoice: false,
  reasoningApi: true,
};

// Tenant-wide profiles apply to the tenant's own connections only, never to a platform one.
const ownConnections = new Map<number, Promise<string>>();
function ownConnectionOf(tenant: number): Promise<string> {
  const known = ownConnections.get(tenant);
  if (known !== undefined) return known;
  const created = stack.http
    .writeOk<{ id: string }>(
      "ai-foundation:write:ai-connection:create",
      {
        name: "Own server",
        kind: "openai-compatible",
        endpoint: `http://localhost:${listingServer.port}/v1`,
        apiKey: "sk-tenant",
      },
      adminOf(tenant),
    )
    .then((echo) => echo.id);
  ownConnections.set(tenant, created);
  return created;
}

// The tenant's listing makes "unknown" a real answer: before the first listing nothing is known.
async function capabilitiesOf(tenant: number, model: string) {
  const providerId = await ownConnectionOf(tenant);
  await stack.http.writeOk(
    "ai-foundation:write:refresh-models",
    { connectionId: providerId },
    adminOf(tenant),
  );
  return stack.http.queryOk<{
    providerId: string;
    model: string;
    capabilities: ModelCapabilities;
  } | null>(CAPABILITIES, { providerId, model }, adminOf(tenant));
}

async function sentBodyFor(tenant: number, settings: Record<string, unknown>) {
  // Created before the mock: saving a connection already lists its models over fetch.
  const providerId = await ownConnectionOf(tenant);
  fetchMock = installFetchMock(() => okCompletion());
  await stack.http.writeOk(CHAT, { providerId, ...settings }, adminOf(tenant));
  return fetchMock.captured[0]?.body;
}

afterEach(() => {
  fetchMock?.restore();
  fetchMock = null;
});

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
  // Loopback endpoint: the default one would need real DNS.
  for (const [key, value] of [
    ["ai-foundation:config:platform-openai-compat-api-key", "sk-platform"],
    [
      "ai-foundation:config:platform-openai-compat-endpoint",
      `http://localhost:${listingServer.port}/v1`,
    ],
  ] as const) {
    await stack.http.writeOk(ConfigHandlers.set, { key, value, scope: "system" }, systemAdmin);
  }
});

afterAll(async () => {
  listingServer.stop(true);
  await stack.cleanup();
});

describe("openai-compat model profiles — capabilities", () => {
  test("a model without a profile and without a listing gets the unprofiled defaults", async () => {
    const result = await capabilitiesOf(1, DEFAULT_MODEL);
    expect(result?.capabilities.efforts).toEqual([]);
    expect(result?.capabilities.streaming).toBe(true);
  });

  test("a model neither profiled nor listed is unknown", async () => {
    expect(await capabilitiesOf(1, "ghost-model")).toBeNull();
  });

  test("a created profile is what the capabilities query returns", async () => {
    await stack.http.writeOk(CREATE_PROFILE, reasoningProfile, adminOf(2));
    const result = await capabilitiesOf(2, "o3");
    expect(result?.capabilities).toMatchObject({
      efforts: ["low", "medium", "high"],
      maxOutputTokens: 8000,
      toolUse: true,
      forcedToolChoice: false,
      streaming: true,
    });
  });

  test("a profile belongs to its tenant only", async () => {
    await stack.http.writeOk(
      CREATE_PROFILE,
      { ...reasoningProfile, model: "tenant-a-only" },
      adminOf(3),
    );
    expect(await capabilitiesOf(3, "tenant-a-only")).not.toBeNull();
    expect(await capabilitiesOf(4, "tenant-a-only")).toBeNull();
  });

  test("an unknown effort value is rejected at the handler boundary", async () => {
    const response = await stack.http.write(
      CREATE_PROFILE,
      { ...reasoningProfile, model: "bad-effort", efforts: ["ultra"] },
      adminOf(5),
    );
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.status).toBeLessThan(500);
    expect(await capabilitiesOf(5, "bad-effort")).toBeNull();
  });

  test("a text document type is rejected as accepted attachment: the adapter sends images and PDFs only", async () => {
    const response = await stack.http.write(
      CREATE_PROFILE,
      { ...reasoningProfile, model: "csv-profile", inputMimeTypes: ["text/csv"] },
      adminOf(8),
    );
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.status).toBeLessThan(500);
    expect(await capabilitiesOf(8, "csv-profile")).toBeNull();
  });

  test("a PDF type is kept as accepted attachment", async () => {
    await stack.http.writeOk(
      CREATE_PROFILE,
      { ...reasoningProfile, model: "pdf-profile", inputMimeTypes: ["application/pdf"] },
      adminOf(10),
    );
    const result = await capabilitiesOf(10, "pdf-profile");
    expect(result?.capabilities.inputMimeTypes).toEqual(["application/pdf"]);
  });

  test("an image type is kept as accepted attachment", async () => {
    await stack.http.writeOk(
      CREATE_PROFILE,
      { ...reasoningProfile, model: "vision-profile", inputMimeTypes: ["image/png"] },
      adminOf(9),
    );
    const result = await capabilitiesOf(9, "vision-profile");
    expect(result?.capabilities.inputMimeTypes).toEqual(["image/png"]);
  });
});

describe("openai-compat model profiles — request body", () => {
  test("a reasoning profile clamps effort and maxTokens and uses the reasoning fields", async () => {
    await stack.http.writeOk(CREATE_PROFILE, reasoningProfile, adminOf(6));
    const body = await sentBodyFor(6, { model: "o3", effort: "max", maxTokens: 999_999 });
    expect(body).toMatchObject({
      model: "o3",
      max_completion_tokens: 8000,
      reasoning_effort: "high",
    });
    expect(body).not.toHaveProperty("max_tokens");
  });

  test("an unprofiled default model drops effort and sends max_tokens", async () => {
    const body = await sentBodyFor(7, { model: DEFAULT_MODEL, effort: "high", maxTokens: 2000 });
    expect(body).toMatchObject({ model: DEFAULT_MODEL, max_tokens: 2000 });
    expect(body).not.toHaveProperty("reasoning_effort");
    expect(body).not.toHaveProperty("max_completion_tokens");
  });
});
