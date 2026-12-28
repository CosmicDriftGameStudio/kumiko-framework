// The mock provider carries a transcribe plugin, so a stack that selects it shows the dictation mic.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  createAiAgentFeature,
  TRANSCRIBE_POLICY_QN,
  TRANSCRIBE_QN,
} from "@cosmicdrift/kumiko-ai-agent";
import { aiFoundationFeature } from "@cosmicdrift/kumiko-ai-foundation";
import {
  createAiProviderMockFeature,
  DEFAULT_MOCK_TRANSCRIPTION_TEXT,
} from "@cosmicdrift/kumiko-ai-foundation/testing";
import { ConfigHandlers } from "@cosmicdrift/kumiko-bundled-features/config";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { setupAiAgentTestStack } from "./ai-agent-test-stack.ts";

const CONNECTION_KEY = "ai-foundation:config:transcription-connection";
const AUDIO_BASE64 = Buffer.from(Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3])).toString("base64");
const caller = createTestUser({ id: 1, tenantId: testTenantId(1), roles: ["User", "TenantAdmin"] });

function buildStack(): Promise<TestStack> {
  return setupAiAgentTestStack([
    aiFoundationFeature,
    createAiAgentFeature({}),
    createAiProviderMockFeature(),
  ]);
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
