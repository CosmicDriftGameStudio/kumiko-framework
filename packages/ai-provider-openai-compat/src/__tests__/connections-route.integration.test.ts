// Every endpoint is loopback: a public host would need real DNS under the egress guard.
// Which key goes to which address, end to end with the real openai-compat adapter and a mocked
// global fetch: the platform key must never reach an address a tenant can change, on every path
// that resolves a connection (standard model, a prompt naming its own connection, a pre-connection
// provider id, the model listing). Real HTTP against a real config + secrets store.

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  aiFoundationFeature,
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
import {
  type FetchMock,
  installFetchMock,
  minimalChatRequest,
  okCompletion,
} from "./mock-fetch.ts";

const PLATFORM_KEY = "sk-platform-secret-key";
const TENANT_KEY = "sk-tenant-secret-key";
const PLATFORM_ENDPOINT = "http://localhost:8080/v1";
const TENANT_ENDPOINT = "http://localhost:1/v1";
const MODEL = "some-model";
const PLATFORM_OPENAI_COMPAT = "platform:openai-compat";

const probeFeature = defineFeature("test-route-probe", (r) => {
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
});

let stack: TestStack;
let fetchMock: FetchMock | null = null;
const CHAT = "test-route-probe:write:chat";
const systemAdmin = TestUsers.systemAdmin;

const userOf = (n: number) => createTestUser({ id: n, tenantId: testTenantId(n), roles: ["User"] });
const adminOf = (n: number) =>
  createTestUser({ id: n + 1000, tenantId: testTenantId(n), roles: ["TenantAdmin"] });

const setSystem = (key: string, value: string) =>
  stack.http.writeOk(ConfigHandlers.set, { key, value, scope: "system" }, systemAdmin);
const setTenant = (n: number, key: string, value: string) =>
  stack.http.writeOk(ConfigHandlers.set, { key, value, scope: "tenant" }, adminOf(n));

async function ownConnection(
  n: number,
  fields: { endpoint?: string; apiKey?: string; name?: string },
): Promise<string> {
  const created = await stack.http.writeOk<{ id: string }>(
    "ai-foundation:write:ai-connection:create",
    { name: fields.name ?? "Own", kind: "openai-compatible", ...fields },
    adminOf(n),
  );
  return created.id;
}

/** Runs the chat probe and returns the one request that reached the (mocked) network. */
async function chatRequest(n: number, settings: Record<string, unknown>) {
  fetchMock = installFetchMock(() => okCompletion());
  await stack.http.writeOk(CHAT, { model: MODEL, ...settings }, userOf(n));
  expect(fetchMock.captured).toHaveLength(1);
  const request = fetchMock.captured[0];
  if (!request) throw new Error("no request captured");
  return request;
}

const sentTo = (request: { url: string }, endpoint: string) => request.url.startsWith(endpoint);

afterEach(() => {
  fetchMock?.restore();
  fetchMock = null;
});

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
  await setSystem("ai-foundation:config:platform-openai-compat-api-key", PLATFORM_KEY);
  await setSystem("ai-foundation:config:platform-openai-compat-endpoint", PLATFORM_ENDPOINT);
  // The platform connection runs on the operator model; a model in the call is ignored.
  await setSystem("ai-foundation:config:text-connection", PLATFORM_OPENAI_COMPAT);
  await setSystem("ai-foundation:config:text-model", MODEL);
});

afterAll(async () => {
  await stack.cleanup();
});

describe("the platform key never reaches a tenant-changeable address", () => {
  test("standard model on the tenant's own keyless connection: tenant address, no key", async () => {
    const id = await ownConnection(1, { endpoint: TENANT_ENDPOINT });
    await setTenant(1, "ai-foundation:config:text-connection", id);
    const request = await chatRequest(1, {});
    expect(sentTo(request, TENANT_ENDPOINT)).toBe(true);
    expect(request.headers["authorization"]).toBeUndefined();
    expect(JSON.stringify(request)).not.toContain(PLATFORM_KEY);
  });

  test("a prompt naming the own connection sends the tenant key to the tenant address", async () => {
    const id = await ownConnection(2, { endpoint: TENANT_ENDPOINT, apiKey: TENANT_KEY });
    const request = await chatRequest(2, { providerId: id });
    expect(sentTo(request, TENANT_ENDPOINT)).toBe(true);
    expect(request.headers["authorization"]).toBe(`Bearer ${TENANT_KEY}`);
  });

  test("the platform connection goes to the platform address with the platform key", async () => {
    const request = await chatRequest(3, { providerId: PLATFORM_OPENAI_COMPAT });
    expect(sentTo(request, PLATFORM_ENDPOINT)).toBe(true);
    expect(request.headers["authorization"]).toBe(`Bearer ${PLATFORM_KEY}`);
  });

  test("a tenant with its own connection naming the platform connection gets the platform address, never its own", async () => {
    await ownConnection(4, { endpoint: TENANT_ENDPOINT, apiKey: TENANT_KEY });
    const request = await chatRequest(4, { providerId: PLATFORM_OPENAI_COMPAT });
    expect(sentTo(request, PLATFORM_ENDPOINT)).toBe(true);
    expect(request.headers["authorization"]).toBe(`Bearer ${PLATFORM_KEY}`);
    expect(JSON.stringify(request)).not.toContain(TENANT_KEY);
  });

  test("a tenant changing its connection's address afterwards keeps the platform key out of it", async () => {
    const id = await ownConnection(5, { endpoint: TENANT_ENDPOINT });
    // The refresh after the save already moved the row's version.
    const current = await stack.http.queryOk<{ version: number }>(
      "ai-foundation:query:ai-connection:detail",
      { id },
      adminOf(5),
    );
    await stack.http.writeOk(
      "ai-foundation:write:ai-connection:update",
      { id, version: current.version, changes: { endpoint: "http://localhost:9000/v1" } },
      adminOf(5),
    );
    const request = await chatRequest(5, { providerId: id });
    expect(sentTo(request, "http://localhost:9000/v1")).toBe(true);
    expect(request.headers["authorization"]).toBeUndefined();
  });

  test("another tenant's connection id is unknown to the caller", async () => {
    const foreign = await ownConnection(6, { endpoint: TENANT_ENDPOINT, apiKey: TENANT_KEY });
    fetchMock = installFetchMock(() => okCompletion());
    const err = await stack.http.writeErr(CHAT, { model: MODEL, providerId: foreign }, userOf(7));
    expect(err.httpStatus).toBe(422);
    expect(fetchMock.captured).toHaveLength(0);
  });
});

describe("the model listing", () => {
  const MODELS_RESPONSE = () => Response.json({ data: [{ id: "listed-model" }] });

  test("a tenant connection lists from its own address with its own key", async () => {
    const id = await ownConnection(8, { endpoint: TENANT_ENDPOINT, apiKey: TENANT_KEY });
    fetchMock = installFetchMock(MODELS_RESPONSE);
    const outcome = await stack.http.writeOk<{ status: string; modelCount: number }>(
      "ai-foundation:write:refresh-models",
      { connectionId: id },
      adminOf(8),
    );
    expect(outcome.status).toBe("connected");
    expect(outcome.modelCount).toBe(1);
    const request = fetchMock.captured[0];
    expect(request?.url).toBe(`${TENANT_ENDPOINT}/models`);
    expect(request?.headers["authorization"]).toBe(`Bearer ${TENANT_KEY}`);
  });

  test("the platform connection's listing is fetched from the platform address with the platform key", async () => {
    fetchMock = installFetchMock(MODELS_RESPONSE);
    await stack.http.writeOk(
      "ai-foundation:write:refresh-models",
      { connectionId: PLATFORM_OPENAI_COMPAT },
      systemAdmin,
    );
    expect(fetchMock.captured.map((request) => request.url)).toEqual([
      `${PLATFORM_ENDPOINT}/models`,
    ]);
    expect(fetchMock.captured[0]?.headers["authorization"]).toBe(`Bearer ${PLATFORM_KEY}`);
  });

  test("a failed listing is reported as an error without the key in the text", async () => {
    const id = await ownConnection(10, { endpoint: TENANT_ENDPOINT, apiKey: TENANT_KEY });
    fetchMock = installFetchMock(() => new Response(`bad key ${TENANT_KEY}`, { status: 401 }));
    const outcome = await stack.http.writeOk<{ status: string; error: string }>(
      "ai-foundation:write:refresh-models",
      { connectionId: id },
      adminOf(10),
    );
    expect(outcome.status).toBe("error");
    expect(JSON.stringify(outcome)).not.toContain(TENANT_KEY);
  });

  test("the stored listing feeds the model options of the connection", async () => {
    const id = await ownConnection(11, { endpoint: TENANT_ENDPOINT, apiKey: TENANT_KEY });
    fetchMock = installFetchMock(MODELS_RESPONSE);
    await stack.http.writeOk(
      "ai-foundation:write:refresh-models",
      { connectionId: id },
      adminOf(11),
    );
    const options = await stack.http.queryOk<{ rows: { value: string }[] }>(
      "ai-foundation:query:model-options",
      { capability: "text", connectionId: id },
      adminOf(11),
    );
    expect(options.rows.map((row) => row.value)).toEqual(["listed-model"]);
  });

  test("an empty connection id offers no model, even when a standard connection is set", async () => {
    const id = await ownConnection(12, { endpoint: TENANT_ENDPOINT, apiKey: TENANT_KEY });
    await setTenant(12, "ai-foundation:config:text-connection", id);
    fetchMock = installFetchMock(MODELS_RESPONSE);
    await stack.http.writeOk(
      "ai-foundation:write:refresh-models",
      { connectionId: id },
      adminOf(12),
    );
    const options = await stack.http.queryOk<{ rows: { value: string }[] }>(
      "ai-foundation:query:model-options",
      { capability: "text", connectionId: "" },
      adminOf(12),
    );
    expect(options.rows).toEqual([]);
  });
});
