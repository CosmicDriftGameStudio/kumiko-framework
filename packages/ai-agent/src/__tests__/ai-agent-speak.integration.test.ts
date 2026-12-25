// Integration test for ai-agent:write:speak without a budget resolver — drives
// the REAL HTTP surface (setupTestStack + createLiveDispatcher, never
// createTestDispatcher). The only stub is the speech provider, mounted as the
// `speechProvider` extension exactly like the transcribe test does.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  AGENT_REASONS,
  createAiAgentFeature,
  MAX_SPEAK_TEXT_CHARS,
  SPEAK_QN,
  SPEECH_POLICY_QN,
} from "@cosmicdrift/kumiko-ai-agent";
import {
  aiFoundationFeature,
  createMockSpeechProvider,
  type MockSpeechProvider,
  SPEAK_CAP_NAME,
  type SpeechProvider,
  type SpeechProviderPlugin,
  singleModelSpeechPlugin,
} from "@cosmicdrift/kumiko-ai-foundation";
import {
  CapCounterQueries,
  currentCalendarMonthStartIso,
} from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import { ConfigHandlers } from "@cosmicdrift/kumiko-bundled-features/config";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { setupAiAgentTestStack } from "./ai-agent-test-stack.ts";

const SPEECH_CONFIG_KEY = "ai-foundation:config:speech-connection";
const PROVIDER_SECRET_IN_ERROR = "sk-secret-abc";

const mockSpeech: MockSpeechProvider = createMockSpeechProvider();

const throwingSpeech: SpeechProvider = {
  id: "throwing",
  displayName: "Throwing Speech Provider",
  speak: async () => {
    throw new Error(`upstream 401 for key ${PROVIDER_SECRET_IN_ERROR}`);
  },
};

const mockSpeechFeature = defineFeature("test-speech-mock", (r) => {
  r.requires({ features: ["ai-foundation"] });
  const plugin: SpeechProviderPlugin = singleModelSpeechPlugin(mockSpeech);
  r.applyExtension({ name: "speechProvider", entity: "mock", ...plugin });
  const throwingPlugin: SpeechProviderPlugin = singleModelSpeechPlugin(throwingSpeech);
  r.applyExtension({ name: "speechProvider", entity: "throwing", ...throwingPlugin });
  // An adapter that rejects its own options: a 422 that is no tenant setup gap.
  r.applyExtension({
    name: "speechProvider",
    entity: "misconfigured",
    ...({
      ...singleModelSpeechPlugin(mockSpeech),
      build: async () => {
        throw new UnprocessableError("adapterOptionsInvalid");
      },
    } satisfies SpeechProviderPlugin),
  });
});

let stack: TestStack;

beforeAll(async () => {
  stack = await setupAiAgentTestStack([
    aiFoundationFeature,
    createAiAgentFeature(),
    mockSpeechFeature,
  ]);
});

afterAll(async () => {
  await stack.cleanup();
});

function admin(tenantNumber: number) {
  return createTestUser({
    id: 1,
    tenantId: testTenantId(tenantNumber),
    roles: ["User", "TenantAdmin"],
  });
}

async function selectMockSpeech(user: ReturnType<typeof admin>) {
  await stack.http.writeOk(ConfigHandlers.set, { key: SPEECH_CONFIG_KEY, value: "mock" }, user);
}

function counterOf(user: ReturnType<typeof admin>, periodStartIso: string) {
  return stack.http.queryOk(
    CapCounterQueries.getCounter,
    { capName: SPEAK_CAP_NAME, periodStartIso },
    user,
  ) as Promise<{ value: number } | null>;
}

beforeEach(() => {
  mockSpeech.reset();
});

describe("ai-agent:write:speak", () => {
  test("mock provider configured → base64 audio in the response, text reaches the provider", async () => {
    const user = admin(1);
    await selectMockSpeech(user);
    mockSpeech.script({ audio: Uint8Array.from([1, 2, 3, 4]), mimeType: "audio/mpeg" });

    const data = await stack.http.writeOk<{ audio: string; mimeType: string }>(
      SPEAK_QN,
      { text: "Guten Tag." },
      user,
    );

    expect(data.mimeType).toBe("audio/mpeg");
    expect(Array.from(Buffer.from(data.audio, "base64"))).toEqual([1, 2, 3, 4]);
    expect(mockSpeech.requests.at(-1)?.text).toBe("Guten Tag.");
  });

  test("no provider configured for the tenant → 422 with the speak-unavailable reason", async () => {
    const error = await stack.http.writeErr(SPEAK_QN, { text: "Hallo" }, admin(2));

    expect(error.httpStatus).toBe(422);
    expect(error.details).toMatchObject({ reason: AGENT_REASONS.speakUnavailable });
  });

  test("provider throws → speak-failed reason, provider message never relayed", async () => {
    const user = admin(3);
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: SPEECH_CONFIG_KEY, value: "throwing" },
      user,
    );

    const error = await stack.http.writeErr(SPEAK_QN, { text: "Hallo" }, user);

    expect(error.details).toMatchObject({ reason: AGENT_REASONS.speakFailed });
    expect(JSON.stringify(error)).not.toContain(PROVIDER_SECRET_IN_ERROR);
  });

  test("text above the chunk limit is rejected by the schema before the provider is built", async () => {
    const user = admin(4);
    await selectMockSpeech(user);

    const error = await stack.http.writeErr(
      SPEAK_QN,
      { text: "a".repeat(MAX_SPEAK_TEXT_CHARS + 1) },
      user,
    );

    expect(error.httpStatus).toBe(400);
    expect(mockSpeech.requests).toHaveLength(0);
  });

  test("without a budget resolver there is no limit and nothing is booked", async () => {
    const user = admin(5);
    await selectMockSpeech(user);

    for (let call = 0; call < 3; call++) {
      await stack.http.writeOk(SPEAK_QN, { text: "a".repeat(MAX_SPEAK_TEXT_CHARS) }, user);
    }

    expect(mockSpeech.requests).toHaveLength(3);
    expect(await counterOf(user, currentCalendarMonthStartIso())).toBeNull();
  });

  test("speech-policy reports enabled only while a provider resolves for the tenant", async () => {
    const withProvider = admin(6);
    await selectMockSpeech(withProvider);

    const enabled = await stack.http.queryOk<{ enabled: boolean }>(
      SPEECH_POLICY_QN,
      {},
      withProvider,
    );
    const disabled = await stack.http.queryOk<{ enabled: boolean }>(SPEECH_POLICY_QN, {}, admin(7));

    expect(enabled.enabled).toBe(true);
    expect(disabled.enabled).toBe(false);
  });

  test("speech-policy fails on a 422 that is no tenant setup gap instead of hiding the button", async () => {
    const user = admin(8);
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: SPEECH_CONFIG_KEY, value: "misconfigured" },
      user,
    );

    const failure = await stack.http.queryErr(SPEECH_POLICY_QN, {}, user);

    expect(failure.httpStatus).toBe(422);
  });
});
