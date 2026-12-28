// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// `additionalTranscribeRoles` opens voice input (transcribe + transcribe-policy) to a role that has
// no caller access, and nothing else. Real HTTP surface; the only stub is the transcription provider.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  type AgentTurn,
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
import { ConfigHandlers } from "@cosmicdrift/kumiko-bundled-features/config";
import { generateToken } from "@cosmicdrift/kumiko-framework/api";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { createLiveDispatcher } from "@cosmicdrift/kumiko-renderer/live";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { setupAiAgentTestStack } from "./ai-agent-test-stack.ts";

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
  r.applyExtension({
    name: "transcribeProvider",
    entity: "streaming",
    ...singleModelTranscribePlugin(createMockTranscribeProvider(), {
      capabilities: { inputMimeTypes: ["audio/wav"], streaming: true },
    }),
  });
});

function buildStack(options: Parameters<typeof createAiAgentFeature>[0]): Promise<TestStack> {
  return setupAiAgentTestStack([
    aiFoundationFeature,
    createAiAgentFeature(options),
    mockTranscribeFeature,
  ]);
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

  test("the policy offers live dictation only to roles that may start it", async () => {
    await withRole.http.writeOk(
      ConfigHandlers.set,
      { key: TRANSCRIBE_CONFIG_KEY, value: "streaming" },
      tenantAdmin,
    );

    expect(
      await withRole.http.queryOk<{ enabled: boolean; streaming: boolean }>(
        TRANSCRIBE_POLICY_QN,
        {},
        tenantAdmin,
      ),
    ).toEqual({ enabled: true, streaming: true });
    expect(
      await withRole.http.queryOk<{ enabled: boolean; streaming: boolean }>(
        TRANSCRIBE_POLICY_QN,
        {},
        manager,
      ),
    ).toEqual({ enabled: true, streaming: false });
    await selectMockTranscription(withRole);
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
