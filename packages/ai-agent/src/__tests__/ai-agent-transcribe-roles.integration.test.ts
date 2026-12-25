// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// `additionalTranscribeRoles` opens voice input (transcribe + transcribe-policy) to a role that has
// no caller access, and nothing else. Real HTTP surface; the only stub is the transcription provider.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import {
  type AgentTurn,
  aiAgentConversationEntity,
  aiAgentPermissionEntity,
  aiAgentToolCallEntity,
  aiAgentTurnEntity,
  CONVERSATION_LIST_QN,
  createAiAgentFeature,
  LIVE_TRANSCRIBE_START_QN,
  TRANSCRIBE_POLICY_QN,
  TRANSCRIBE_QN,
  TURN_STREAM_QN,
} from "@cosmicdrift/kumiko-ai-agent";
import {
  aiFoundationFeature,
  createMockTranscribeProvider,
  type MockTranscribeProvider,
  singleModelTranscribePlugin,
} from "@cosmicdrift/kumiko-ai-foundation";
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
import { generateToken } from "@cosmicdrift/kumiko-framework/api";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { promptStoreFeature, promptTemplateVersionEntity } from "@cosmicdrift/kumiko-prompt-store";
import { createLiveDispatcher } from "@cosmicdrift/kumiko-renderer/live";
import {
  createMutableMasterKeyProvider,
  createTestEnvelopeCipher,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";

const PROPERTY_MANAGER = "PropertyManager";
const TRANSCRIBE_CONFIG_KEY = "ai-foundation:config:transcription-connection";
const AUDIO_BASE64 = Buffer.from(Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3])).toString("base64");

const mockTranscribe: MockTranscribeProvider = createMockTranscribeProvider();
const mockTranscribeFeature = defineFeature("test-transcribe-mock", (r) => {
  r.requires({ features: ["ai-foundation"] });
  r.applyExtension({
    name: "transcribeProvider",
    entity: "mock",
    ...singleModelTranscribePlugin(mockTranscribe),
  });
});

async function buildStack(options: Parameters<typeof createAiAgentFeature>[0]): Promise<TestStack> {
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  const resolver = createConfigResolver({ cipher: encryption });
  const providerRef = createMutableMasterKeyProvider(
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
      createAiAgentFeature(options),
      mockTranscribeFeature,
    ],
    {
      includeBundled: false,
      masterKeyProvider: providerRef,
      extraContext: ({ db, registry }) => ({
        configResolver: resolver,
        configEncryption: encryption,
        configAccessorFactory: createConfigAccessorFactory(registry, resolver),
        secrets: createSecretsContext({ db, registry, masterKeyProvider: providerRef }),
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

let withRole: TestStack;
let withoutRole: TestStack;

beforeAll(async () => {
  withRole = await buildStack({ additionalTranscribeRoles: [PROPERTY_MANAGER] });
  withoutRole = await buildStack({});
});

afterAll(async () => {
  await withRole.cleanup();
  await withoutRole.cleanup();
});

const tenantNumber = 1;
const manager = createTestUser({
  id: 7,
  tenantId: testTenantId(tenantNumber),
  roles: [PROPERTY_MANAGER],
});
const tenantAdmin = createTestUser({
  id: 1,
  tenantId: testTenantId(tenantNumber),
  roles: ["User", "TenantAdmin"],
});

async function selectMockTranscription(stack: TestStack) {
  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: TRANSCRIBE_CONFIG_KEY, value: "mock" },
    tenantAdmin,
  );
}

describe("additionalTranscribeRoles", () => {
  test("the role reads the policy and transcribes", async () => {
    await selectMockTranscription(withRole);
    mockTranscribe.scriptText("heizung defekt");

    expect(
      await withRole.http.queryOk<{ enabled: boolean }>(TRANSCRIBE_POLICY_QN, {}, manager),
    ).toMatchObject({ enabled: true });
    const answer = await withRole.http.writeOk<{ text: string }>(
      TRANSCRIBE_QN,
      { audio: AUDIO_BASE64, mimeType: "audio/webm" },
      manager,
    );
    expect(answer.text).toBe("heizung defekt");
  });

  test("the role stays out of turns, conversations and live dictation", async () => {
    const authJwt = await withRole.jwt.sign(manager);
    const csrfToken = generateToken();
    const dispatcher = createLiveDispatcher({
      fetch: (async (url: unknown, init?: RequestInit) =>
        withRole.app.request(String(url), {
          ...(init ?? {}),
          headers: {
            ...(init?.headers ?? {}),
            Cookie: `kumiko_auth=${authJwt}; kumiko_csrf=${csrfToken}`,
          },
        })) as unknown as typeof fetch,
      readCsrf: () => csrfToken,
    });
    const consume = async () => {
      for await (const _turn of dispatcher.stream<AgentTurn>(TURN_STREAM_QN, {
        conversationId: randomUUID(),
        prompt: "Hi",
        context: { workspaceId: "ws-1", locale: "en" },
      })) {
        // drained until the refusal throws
      }
    };

    const refusal = await consume().then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(refusal).toMatchObject({
      code: "access_denied",
      httpStatus: 403,
      details: { handler: TURN_STREAM_QN },
    });
    expect((await withRole.http.queryErr(CONVERSATION_LIST_QN, {}, manager)).httpStatus).toBe(403);
    expect((await withRole.http.writeErr(LIVE_TRANSCRIBE_START_QN, {}, manager)).httpStatus).toBe(
      403,
    );
  });

  test("without the option the same role is refused transcribe and policy", async () => {
    const policy = await withoutRole.http.queryErr(TRANSCRIBE_POLICY_QN, {}, manager);
    expect(policy.httpStatus).toBe(403);
    const transcribe = await withoutRole.http.writeErr(
      TRANSCRIBE_QN,
      { audio: AUDIO_BASE64, mimeType: "audio/webm" },
      manager,
    );
    expect(transcribe.httpStatus).toBe(403);
  });
});
