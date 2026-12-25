// The mock provider carries a transcribe plugin, so a stack that selects it shows the dictation mic.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  aiAgentConversationEntity,
  aiAgentPermissionEntity,
  aiAgentToolCallEntity,
  aiAgentTurnEntity,
  createAiAgentFeature,
  TRANSCRIBE_POLICY_QN,
  TRANSCRIBE_QN,
} from "@cosmicdrift/kumiko-ai-agent";
import { aiFoundationFeature } from "@cosmicdrift/kumiko-ai-foundation";
import {
  createAiProviderMockFeature,
  DEFAULT_MOCK_TRANSCRIPTION_TEXT,
} from "@cosmicdrift/kumiko-ai-foundation/testing";
import { createCapCounterFeature } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import {
  ConfigHandlers,
  configValuesTable,
  createConfigAccessorFactory,
  createConfigFeature,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createSecretsContext,
  createSecretsFeature,
  tenantSecretsTable,
} from "@cosmicdrift/kumiko-bundled-features/secrets";
import { createTenantFeature, tenantEntity } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { promptStoreFeature, promptTemplateVersionEntity } from "@cosmicdrift/kumiko-prompt-store";
import {
  createMutableMasterKeyProvider,
  createTestEnvelopeCipher,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";

const CONNECTION_KEY = "ai-foundation:config:transcription-connection";
const AUDIO_BASE64 = Buffer.from(Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3])).toString("base64");
const caller = createTestUser({ id: 1, tenantId: testTenantId(1), roles: ["User", "TenantAdmin"] });

async function buildStack(): Promise<TestStack> {
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  const resolver = createConfigResolver({ cipher: encryption });
  const masterKeyProvider = createMutableMasterKeyProvider(
    createEnvMasterKeyProvider({
      env: {
        KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
        KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
      },
    }),
  );
  const built = await setupAppTestStack(
    [
      createConfigFeature(),
      createTenantFeature(),
      createSecretsFeature(),
      createCapCounterFeature(),
      aiFoundationFeature,
      promptStoreFeature,
      createAiAgentFeature({}),
      createAiProviderMockFeature(),
    ],
    {
      includeBundled: false,
      masterKeyProvider,
      extraContext: ({ db, registry }) => ({
        configResolver: resolver,
        configEncryption: encryption,
        configAccessorFactory: createConfigAccessorFactory(registry, resolver),
        secrets: createSecretsContext({ db, registry, masterKeyProvider }),
      }),
    },
  );
  await unsafeCreateEntityTable(built.db, tenantEntity);
  await unsafeCreateEntityTable(built.db, aiAgentTurnEntity);
  await unsafeCreateEntityTable(built.db, aiAgentConversationEntity);
  await unsafeCreateEntityTable(built.db, aiAgentToolCallEntity);
  await unsafeCreateEntityTable(built.db, aiAgentPermissionEntity);
  await unsafeCreateEntityTable(built.db, promptTemplateVersionEntity, "prompt-template-version");
  await unsafePushTables(built.db, { configValuesTable, tenant_secrets: tenantSecretsTable });
  return built;
}

describe("transcribe-policy with the mock provider", () => {
  let stack: TestStack;
  beforeAll(async () => {
    stack = await buildStack();
  });
  afterAll(async () => {
    await stack.cleanup();
  });

  test("without a transcription choice the policy is disabled", async () => {
    expect(
      await stack.http.queryOk<{ enabled: boolean }>(TRANSCRIBE_POLICY_QN, {}, caller),
    ).toMatchObject({ enabled: false });
  });

  test("choosing the mock enables it and transcribes the fixed text", async () => {
    await stack.http.writeOk(ConfigHandlers.set, { key: CONNECTION_KEY, value: "mock" }, caller);
    expect(
      await stack.http.queryOk<{ enabled: boolean }>(TRANSCRIBE_POLICY_QN, {}, caller),
    ).toMatchObject({ enabled: true });
    const answer = await stack.http.writeOk<{ text: string }>(
      TRANSCRIBE_QN,
      { audio: AUDIO_BASE64, mimeType: "audio/webm" },
      caller,
    );
    expect(answer.text).toBe(DEFAULT_MOCK_TRANSCRIPTION_TEXT);
  });
});
