// Integration test: drives
// `ai-agent:write:transcribe` through the REAL HTTP surface
// (setupTestStack + createLiveDispatcher, never createTestDispatcher). The
// only stub is the transcription provider, mounted as the
// `transcribeProvider` extension exactly like ai-agent's LLM mock.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  AGENT_REASONS,
  createAiAgentFeature,
  MAX_AUDIO_BASE64_CHARS,
  SEND_AFTER_DICTATION_CONFIG_KEY,
  TRANSCRIBE_POLICY_QN,
  TRANSCRIBE_QN,
} from "@cosmicdrift/kumiko-ai-agent";
import {
  aiFoundationFeature,
  createMockTranscribeProvider,
  type MockTranscribeProvider,
  singleModelTranscribePlugin,
  type TranscribeProvider,
  type TranscribeProviderPlugin,
} from "@cosmicdrift/kumiko-ai-foundation";
import { ConfigHandlers } from "@cosmicdrift/kumiko-bundled-features/config";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { setupAiAgentTestStack } from "./ai-agent-test-stack.ts";

// Config keys are registered kebab-cased (`qualify()` in registry-ingest).
const TRANSCRIBE_CONFIG_KEY = "ai-foundation:config:transcription-connection";

const mockTranscribe: MockTranscribeProvider = createMockTranscribeProvider();

const PROVIDER_SECRET_IN_ERROR = "sk-secret-abc";

const throwingTranscribe: TranscribeProvider = {
  id: "throwing",
  displayName: "Throwing Transcribe Provider",
  transcribe: async () => {
    throw new Error(`upstream 401 for key ${PROVIDER_SECRET_IN_ERROR}`);
  },
};

const mockTranscribeFeature = defineFeature("test-transcribe-mock", (r) => {
  r.requires({ features: ["ai-foundation"] });
  const plugin: TranscribeProviderPlugin = singleModelTranscribePlugin(mockTranscribe);
  r.applyExtension({ name: "transcribeProvider", entity: "mock", ...plugin });
  const throwingPlugin: TranscribeProviderPlugin = singleModelTranscribePlugin(throwingTranscribe);
  r.applyExtension({ name: "transcribeProvider", entity: "throwing", ...throwingPlugin });
});

let stack: TestStack;

beforeAll(async () => {
  stack = await setupAiAgentTestStack([
    aiFoundationFeature,
    createAiAgentFeature(),
    mockTranscribeFeature,
  ]);
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(() => {
  mockTranscribe.reset();
});

function admin(tenantNumber: number) {
  return createTestUser({
    id: 1,
    tenantId: testTenantId(tenantNumber),
    roles: ["User", "TenantAdmin"],
  });
}

function base64Audio(bytes: readonly number[]): string {
  return Buffer.from(Uint8Array.from(bytes)).toString("base64");
}

const WEBM_BYTES = [0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x02, 0x03] as const;

describe("ai-agent:write:transcribe", () => {
  test("mock provider configured → transcript in the response, audio reaches the provider", async () => {
    const user = admin(1);
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: TRANSCRIBE_CONFIG_KEY, value: "mock" },
      user,
    );
    mockTranscribe.scriptText("cancel the acme contract");

    const data = await stack.http.writeOk<{ text: string }>(
      TRANSCRIBE_QN,
      { audio: base64Audio([...WEBM_BYTES]), mimeType: "audio/webm;codecs=opus" },
      user,
    );

    expect(data.text).toBe("cancel the acme contract");
    const request = mockTranscribe.requests.at(-1);
    expect(request?.mimeType).toBe("audio/webm;codecs=opus");
    expect(Array.from(request?.audio ?? [])).toEqual([...WEBM_BYTES]);
  });

  test("no provider configured for the tenant → 422 with the transcribe-unavailable reason", async () => {
    const user = admin(2);

    const error = await stack.http.writeErr(
      TRANSCRIBE_QN,
      { audio: base64Audio([...WEBM_BYTES]), mimeType: "audio/webm" },
      user,
    );

    expect(error.httpStatus).toBe(422);
    expect(error.details).toMatchObject({ reason: AGENT_REASONS.transcribeUnavailable });
  });

  test("provider throws → transcribe-failed reason, provider message never relayed", async () => {
    const user = admin(3);
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: TRANSCRIBE_CONFIG_KEY, value: "throwing" },
      user,
    );

    const error = await stack.http.writeErr(
      TRANSCRIBE_QN,
      { audio: base64Audio([...WEBM_BYTES]), mimeType: "audio/webm" },
      user,
    );

    expect(error.details).toMatchObject({ reason: AGENT_REASONS.transcribeFailed });
    expect(JSON.stringify(error)).not.toContain(PROVIDER_SECRET_IN_ERROR);
  });

  test("non-audio mime type is rejected before the provider is ever built", async () => {
    const user = admin(4);
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: TRANSCRIBE_CONFIG_KEY, value: "mock" },
      user,
    );

    const error = await stack.http.writeErr(
      TRANSCRIBE_QN,
      { audio: base64Audio([...WEBM_BYTES]), mimeType: "application/json" },
      user,
    );

    expect(error.httpStatus).toBe(400);
    expect(mockTranscribe.requests).toHaveLength(0);
  });

  test("a mime type with header-injecting parameters is rejected before the provider is called", async () => {
    const user = admin(6);
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: TRANSCRIBE_CONFIG_KEY, value: "mock" },
      user,
    );
    const requestsBefore = mockTranscribe.requests.length;

    const error = await stack.http.writeErr(
      TRANSCRIBE_QN,
      { audio: base64Audio([...WEBM_BYTES]), mimeType: "audio/webm;\r\nX-Evil: 1" },
      user,
    );

    expect(error.httpStatus).toBe(400);
    expect(mockTranscribe.requests).toHaveLength(requestsBefore);
  });

  test("oversized audio is rejected by the schema, keeping the request under the body limit", async () => {
    const user = admin(5);
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: TRANSCRIBE_CONFIG_KEY, value: "mock" },
      user,
    );

    const error = await stack.http.writeErr(
      TRANSCRIBE_QN,
      { audio: "A".repeat(MAX_AUDIO_BASE64_CHARS + 4), mimeType: "audio/webm" },
      user,
    );

    expect(error.httpStatus).toBe(400);
    expect(mockTranscribe.requests).toHaveLength(0);
  });

  test("transcribe-policy reports enabled only while a provider resolves for the tenant", async () => {
    const withProvider = admin(7401);
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: TRANSCRIBE_CONFIG_KEY, value: "mock" },
      withProvider,
    );

    const enabled = await stack.http.queryOk<{ enabled: boolean; streaming: boolean }>(
      TRANSCRIBE_POLICY_QN,
      {},
      withProvider,
    );
    const disabled = await stack.http.queryOk<{ enabled: boolean; streaming: boolean }>(
      TRANSCRIBE_POLICY_QN,
      {},
      admin(7402),
    );

    expect(enabled.enabled).toBe(true);
    expect(disabled.enabled).toBe(false);
    // the mock profile declares no streaming, and a tenant without a provider has none either
    expect(enabled.streaming).toBe(false);
    expect(disabled.streaming).toBe(false);
  });

  test("sendAfterDictation is a user-scope config a plain User can set and read back", async () => {
    const user = createTestUser({ id: 5, tenantId: testTenantId(7403), roles: ["User"] });
    const read = async () =>
      (
        await stack.http.queryOk<Record<string, { value: unknown }>>(
          "config:query:values",
          {},
          user,
        )
      )[SEND_AFTER_DICTATION_CONFIG_KEY]?.value;

    expect(await read()).toBe(false);
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: SEND_AFTER_DICTATION_CONFIG_KEY, value: true, scope: "user" },
      user,
    );
    expect(await read()).toBe(true);
  });
});
