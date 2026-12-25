// The Anthropic platform key and endpoint supplied only by the app env (what a provisioner sets):
// the platform connection resolves and a call goes out with them, without any config:write, and
// no read API reveals the env key. A stored secret still wins over the env. Real HTTP.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { createCapCounterFeature } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import {
  buildEnvConfigOverrides,
  ConfigHandlers,
  ConfigQueries,
  createConfigAccessorFactory,
  createConfigFeature,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createSecretsContext,
  createSecretsFeature,
} from "@cosmicdrift/kumiko-bundled-features/secrets";
import {
  createEnvMasterKeyProvider,
  type SecretsContext,
} from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser, TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import {
  PLATFORM_ANTHROPIC_API_KEY_ENV,
  PLATFORM_ANTHROPIC_ENDPOINT_ENV,
  platformSlotById,
  readPlatformKey,
} from "../connections/platform.ts";
import { createAiFoundationFeature } from "../feature.ts";
import {
  meteredProviderFeature,
  PLATFORM_ANTHROPIC,
  PLATFORM_ANTHROPIC_KEY_QN,
  probeFeature,
  providerState,
  resetProviderState,
} from "./metering-test-fixtures.ts";

const ENV_KEY = "sk-env-platform-key";
const ENV_ENDPOINT = "https://93.184.216.34/v1";
const STORED_KEY = "sk-stored-platform-key";
const CHAT = "test-metering-probe:write:chat";
const LIST_CONNECTIONS = "ai-foundation:query:list-connections";
const MASKED = "••••••";

let stack: TestStack;
let secrets: SecretsContext;
const systemAdmin = TestUsers.systemAdmin;
const adminOf = (n: number) =>
  createTestUser({ id: n + 1000, tenantId: testTenantId(n), roles: ["TenantAdmin"] });
const userOf = (n: number) => createTestUser({ id: n, tenantId: testTenantId(n), roles: ["User"] });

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
      createAiFoundationFeature(),
      meteredProviderFeature,
      probeFeature,
    ],
    extraContext: ({ db, registry }) => {
      secrets = createSecretsContext({ db, registry, masterKeyProvider });
      const resolver = createConfigResolver({
        appOverrides: buildEnvConfigOverrides(registry, {
          [PLATFORM_ANTHROPIC_API_KEY_ENV]: ENV_KEY,
          [PLATFORM_ANTHROPIC_ENDPOINT_ENV]: ENV_ENDPOINT,
          AI_TEXT_CONNECTION: PLATFORM_ANTHROPIC,
        }),
      });
      return {
        configResolver: resolver,
        configAccessorFactory: createConfigAccessorFactory(registry, resolver),
        secrets,
      };
    },
  });
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(() => {
  resetProviderState();
});

describe("Anthropic platform connection from the app env", () => {
  test("a platform call goes out with the env key and the env endpoint, no config:write", async () => {
    await stack.http.writeOk(CHAT, {}, userOf(1));
    expect(providerState.lastApiKey).toBe(ENV_KEY);
    expect(providerState.lastEndpoint).toBe(ENV_ENDPOINT);
  });

  test("the platform connection is listed for a tenant with only the env key", async () => {
    const { rows } = await stack.http.queryOk<{ rows: { id: string; isPlatform: boolean }[] }>(
      LIST_CONNECTIONS,
      {},
      adminOf(2),
    );
    expect(rows.some((row) => row.isPlatform && row.id === PLATFORM_ANTHROPIC)).toBe(true);
  });

  test("config:query:values and config:query:cascade never reveal the env key", async () => {
    const values = await stack.http.queryOk<Record<string, { value: unknown }>>(
      ConfigQueries.values,
      {},
      systemAdmin,
    );
    expect(values[PLATFORM_ANTHROPIC_KEY_QN]?.value).toBe(MASKED);
    const cascade = await stack.http.queryOk<
      Record<string, { value: unknown; levels: { value: unknown }[] }>
    >(ConfigQueries.cascade, { keys: [PLATFORM_ANTHROPIC_KEY_QN] }, systemAdmin);
    const entry = cascade[PLATFORM_ANTHROPIC_KEY_QN];
    expect(entry?.value).toBe(MASKED);
    expect(entry?.levels.some((level) => level.value === MASKED)).toBe(true);
    for (const body of [values, cascade]) expect(JSON.stringify(body)).not.toContain(ENV_KEY);
  });

  test("a stored secret wins over the env key", async () => {
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: PLATFORM_ANTHROPIC_KEY_QN, value: STORED_KEY, scope: "system" },
      systemAdmin,
    );
    const slot = platformSlotById(PLATFORM_ANTHROPIC);
    if (slot === undefined) throw new Error("platform:anthropic slot missing");
    expect(await readPlatformKey({ config: undefined, services: { secrets } }, slot)).toBe(
      STORED_KEY,
    );
    await stack.http.writeOk(CHAT, {}, userOf(3));
    expect(providerState.lastApiKey).toBe(STORED_KEY);
  });
});
