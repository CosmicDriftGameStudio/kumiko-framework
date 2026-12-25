// tenantConfigurable: false, end to end over real HTTP: a TenantAdmin can no
// longer declare model profiles; a SystemAdmin can.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { createAiFoundationFeature } from "@cosmicdrift/kumiko-ai-foundation";
import { createCapCounterFeature } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import {
  createConfigAccessorFactory,
  createConfigFeature,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createSecretsContext,
  createSecretsFeature,
} from "@cosmicdrift/kumiko-bundled-features/secrets";
import { SYSTEM_ROLE } from "@cosmicdrift/kumiko-framework/engine";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { createAiProviderOpenAICompatFeature } from "../feature.ts";
import { MODEL_PROFILE_ENTITY_NAME } from "../model-profile.ts";

const lockedFoundation = createAiFoundationFeature({ tenantConfigurable: false });
const lockedOpenAICompat = createAiProviderOpenAICompatFeature({ tenantConfigurable: false });
const CREATE_PROFILE = `ai-provider-openai-compat:write:${MODEL_PROFILE_ENTITY_NAME}:create`;
const UPDATE_PROFILE = `ai-provider-openai-compat:write:${MODEL_PROFILE_ENTITY_NAME}:update`;

const tenantAdmin = createTestUser({ id: 1, tenantId: testTenantId(1), roles: ["TenantAdmin"] });
const tenantAdminInTwo = createTestUser({
  id: 3,
  tenantId: testTenantId(2),
  roles: ["TenantAdmin"],
});
const systemActor = createTestUser({ id: 4, tenantId: testTenantId(2), roles: [SYSTEM_ROLE] });
const systemAdmin = createTestUser({
  id: 2,
  tenantId: testTenantId(2),
  roles: ["SystemAdmin"],
});

const profile = {
  model: "gpt-4o",
  efforts: [],
  maxOutputTokens: 4000,
  inputMimeTypes: [],
  toolUse: true,
  forcedToolChoice: false,
  reasoningApi: false,
};

let stack: TestStack;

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
      lockedFoundation,
      lockedOpenAICompat,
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
});

afterAll(async () => {
  await stack.cleanup();
});

describe("tenantConfigurable: false", () => {
  test("a TenantAdmin cannot create a model profile, a SystemAdmin can", async () => {
    const err = await stack.http.writeErr(CREATE_PROFILE, profile, tenantAdmin);
    expect(err.httpStatus).toBe(403);
    await stack.http.writeOk(CREATE_PROFILE, profile, systemAdmin);
  });

  test("a TenantAdmin cannot update a profile a SystemAdmin created in the tenant", async () => {
    const created = await stack.http.writeOk<{ id: string; data: { version: number } }>(
      CREATE_PROFILE,
      { ...profile, model: "set-by-system-admin" },
      systemAdmin,
    );
    const err = await stack.http.writeErr(
      UPDATE_PROFILE,
      { id: created.id, version: created.data.version, changes: { maxOutputTokens: 5000 } },
      tenantAdminInTwo,
    );
    expect(err.httpStatus).toBe(403);
  });

  test("the system actor cannot create a profile", async () => {
    const result = await stack.dispatcher.write(
      CREATE_PROFILE,
      { ...profile, model: "by-a-job" },
      systemActor,
    );
    expect(result.isSuccess).toBe(false);
    if (result.isSuccess) return;
    expect(result.error.code).toBe("access_denied");
  });
});
