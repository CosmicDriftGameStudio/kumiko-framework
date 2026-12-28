// The anthropic model select reads its options from
// ai-foundation:query:model-options. Real HTTP against the real config feature.
// The app env names a standard model the anthropic adapter does not know.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  AiFoundationReasons,
  aiFoundationFeature,
  createLLMProviderForTenant,
  MODEL_OPTIONS_QUERY,
} from "@cosmicdrift/kumiko-ai-foundation";
import { createCapCounterFeature } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import {
  buildEnvConfigOverrides,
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
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { resolveModelCapabilities } from "../anthropic.ts";
import { aiProviderAnthropicFeature } from "../feature.ts";

const APP_DEFAULT_MODEL = "gpt-4o";
// Its capabilities differ from those of the adapter default, so they tell which of the two was built.
const SYSTEM_MODEL = "claude-haiku-4-5";
const ADAPTER_DEFAULT_MODEL = "claude-sonnet-4-6";
const TEXT_MODEL = "ai-foundation:config:text-model";
const RESOLVE_TEXT_PROVIDER = "test-text-probe:write:resolve";

const textProbeFeature = defineFeature("test-text-probe", (r) => {
  r.requires({ features: ["ai-foundation"] });
  r.writeHandler({
    name: "resolve",
    schema: z.object({}),
    access: { roles: ["TenantAdmin"] },
    handler: async (_event, ctx) => {
      const provider = await createLLMProviderForTenant(ctx, ctx.user.tenantId);
      return { isSuccess: true as const, data: { capabilities: provider.capabilities } };
    },
  });
});

type Options = { rows: { value: string; label: string }[] };

let stack: TestStack;
const admin = createTestUser({ id: 1001, tenantId: testTenantId(1), roles: ["TenantAdmin"] });

const systemAdmin = createTestUser({ id: 1, tenantId: testTenantId(1), roles: ["SystemAdmin"] });

function optionsFor(capability: "text" | "transcription" | "speech") {
  return stack.http.queryOk<Options>(
    MODEL_OPTIONS_QUERY,
    { capability, connectionId: "platform:anthropic" },
    admin,
  );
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
      aiProviderAnthropicFeature,
      textProbeFeature,
    ],
    extraContext: ({ db, registry }) => {
      const resolver = createConfigResolver({
        appOverrides: buildEnvConfigOverrides(registry, { AI_TEXT_MODEL: APP_DEFAULT_MODEL }),
      });
      return {
        configResolver: resolver,
        configAccessorFactory: createConfigAccessorFactory(registry, resolver),
        secrets: createSecretsContext({ db, registry, masterKeyProvider }),
      };
    },
  });
  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: "ai-foundation:config:platform-anthropic-api-key", value: "sk-ant-x", scope: "system" },
    systemAdmin,
  );
});

afterAll(async () => {
  await stack.cleanup();
});

describe("ai-foundation:query:model-options for anthropic", () => {
  test("lists the text models, value and label both the model id", async () => {
    const { rows } = await optionsFor("text");
    expect(rows).toContainEqual({ value: "claude-sonnet-4-6", label: "claude-sonnet-4-6" });
    expect(rows.every((row) => row.value === row.label)).toBe(true);
  });

  test("offers nothing for a modality the plugin does not serve", async () => {
    expect(await optionsFor("transcription")).toEqual({ rows: [] });
    expect(await optionsFor("speech")).toEqual({ rows: [] });
  });
});

async function tenantWithOwnConnection(userId: number, tenant: number) {
  const user = createTestUser({
    id: userId,
    tenantId: testTenantId(tenant),
    roles: ["TenantAdmin"],
  });
  const own = await stack.http.writeOk<{ id: string }>(
    "ai-foundation:write:ai-connection:create",
    { name: "Own", kind: "anthropic", apiKey: "sk-ant-own" },
    user,
  );
  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: "ai-foundation:config:text-connection", value: own.id },
    user,
  );
  return { user, connectionId: own.id };
}

// Builds the provider as the tenant; no request leaves.
async function capabilitiesFor(tenant: Awaited<ReturnType<typeof tenantWithOwnConnection>>) {
  const built = await stack.http.writeOk<{ capabilities: unknown }>(
    RESOLVE_TEXT_PROVIDER,
    {},
    tenant.user,
  );
  return built.capabilities;
}

describe("own connection and the standard text model", () => {
  test("an inherited model the adapter does not know falls back to the adapter's default", async () => {
    const tenant = await tenantWithOwnConnection(1002, 2);

    expect(await capabilitiesFor(tenant)).toEqual(resolveModelCapabilities(ADAPTER_DEFAULT_MODEL));
  });

  test("an inherited model the adapter knows is used", async () => {
    const tenant = await tenantWithOwnConnection(1003, 3);
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: TEXT_MODEL, value: SYSTEM_MODEL, scope: "system" },
      systemAdmin,
    );
    try {
      expect(await capabilitiesFor(tenant)).toEqual(resolveModelCapabilities(SYSTEM_MODEL));
    } finally {
      await stack.http.writeOk(
        ConfigHandlers.reset,
        { key: TEXT_MODEL, scope: "system" },
        systemAdmin,
      );
    }
  });

  test("the tenant's own model that the adapter does not know is still rejected", async () => {
    const tenant = await tenantWithOwnConnection(1004, 4);
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: TEXT_MODEL, value: APP_DEFAULT_MODEL },
      tenant.user,
    );

    const err = await stack.http.writeErr(RESOLVE_TEXT_PROVIDER, {}, tenant.user);

    expect(err.httpStatus).toBe(422);
    expect(err.details).toMatchObject({
      reason: AiFoundationReasons.unknownModel,
      model: APP_DEFAULT_MODEL,
      providerId: tenant.connectionId,
    });
  });
});
