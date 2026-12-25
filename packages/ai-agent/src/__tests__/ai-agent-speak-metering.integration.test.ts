// Integration test for ai-agent:write:speak metering: the app's
// `resolveSpeechBudget` on ai-foundation decides no-limit / count-only / capped. Real HTTP
// surface, only the speech provider is stubbed.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createAiAgentFeature, MAX_SPEAK_TEXT_CHARS, SPEAK_QN } from "@cosmicdrift/kumiko-ai-agent";
import {
  createAiFoundationFeature,
  createMockSpeechProvider,
  type MockSpeechProvider,
  SPEAK_CAP_NAME,
  type SpeechBudget,
  type SpeechProvider,
  singleModelSpeechPlugin,
} from "@cosmicdrift/kumiko-ai-foundation";
import {
  CapCounterQueries,
  currentCalendarMonthStartIso,
} from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import { ConfigHandlers } from "@cosmicdrift/kumiko-bundled-features/config";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { type Barrier, burst, createBarrier } from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { setupAiAgentTestStack } from "./ai-agent-test-stack.ts";

const SPEECH_CONFIG_KEY = "ai-foundation:config:speech-connection";

const mockSpeech: MockSpeechProvider = createMockSpeechProvider();

// Holds every speak() until all parallel calls have reached it or been refused before it.
let speakBarrier: Barrier | undefined;
const gatedSpeechBase = createMockSpeechProvider();
const gatedSpeech: SpeechProvider = {
  ...gatedSpeechBase,
  id: "gated",
  speak: async (request) => {
    await speakBarrier?.arrive();
    return gatedSpeechBase.speak(request);
  },
};

const mockSpeechFeature = defineFeature("test-speech-mock", (r) => {
  r.requires({ features: ["ai-foundation"] });
  r.applyExtension({
    name: "speechProvider",
    entity: "mock",
    ...singleModelSpeechPlugin(mockSpeech),
  });
  r.applyExtension({
    name: "speechProvider",
    entity: "gated",
    ...singleModelSpeechPlugin(gatedSpeech),
  });
});

const PERIOD_START_ISO = currentCalendarMonthStartIso();
let budget: SpeechBudget | undefined;

const PARALLEL_CALLS = 8;

let stack: TestStack;

beforeAll(async () => {
  stack = await setupAiAgentTestStack(
    [
      createAiFoundationFeature({ resolveSpeechBudget: () => budget }),
      createAiAgentFeature(),
      mockSpeechFeature,
    ],
    { dbPoolMax: PARALLEL_CALLS },
  );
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
  speakBarrier = undefined;
});

test("the cap name is unchanged by the move to ai-foundation", () => {
  expect(SPEAK_CAP_NAME).toBe("ai-agent.speech-characters");
});

describe("ai-agent:write:speak — budget resolver", () => {
  test("resolver returning undefined → no limit, nothing booked", async () => {
    const user = admin(1);
    await selectMockSpeech(user);
    budget = undefined;

    for (let call = 0; call < 3; call++) {
      await stack.http.writeOk(SPEAK_QN, { text: "a".repeat(MAX_SPEAK_TEXT_CHARS) }, user);
    }

    expect(await counterOf(user, PERIOD_START_ISO)).toBeNull();
  });

  test("limit null → characters are booked, never capped", async () => {
    const user = admin(2);
    await selectMockSpeech(user);
    budget = { limit: null, periodStartIso: PERIOD_START_ISO };

    for (let call = 0; call < 3; call++) {
      await stack.http.writeOk(SPEAK_QN, { text: "a".repeat(100) }, user);
    }

    expect((await counterOf(user, PERIOD_START_ISO))?.value).toBe(300);
  });

  test("numeric limit → 429 once the booked characters pass the burstable hard stop", async () => {
    const user = admin(3);
    await selectMockSpeech(user);
    budget = { limit: 10, periodStartIso: PERIOD_START_ISO };

    // The "burstable" profile hard-stops at 1.2x: 15 booked characters exceed 12.
    await stack.http.writeOk(SPEAK_QN, { text: "a".repeat(5) }, user);
    await stack.http.writeOk(SPEAK_QN, { text: "a".repeat(7) }, user);
    const error = await stack.http.writeErr(SPEAK_QN, { text: "b" }, user);

    expect(error.httpStatus).toBe(429);
    expect(mockSpeech.requests).toHaveLength(2);
  });

  test("a call whose own characters would pass the hard stop is refused before the provider runs", async () => {
    const user = admin(5);
    await selectMockSpeech(user);
    budget = { limit: 10, periodStartIso: PERIOD_START_ISO };

    await stack.http.writeOk(SPEAK_QN, { text: "a".repeat(5) }, user);
    const error = await stack.http.writeErr(SPEAK_QN, { text: "b".repeat(10) }, user);

    expect(error.httpStatus).toBe(429);
    expect(mockSpeech.requests).toHaveLength(1);
    expect((await counterOf(user, PERIOD_START_ISO))?.value).toBe(5);
  });

  test("the booking carries the calling user's identity, not a SYSTEM one", async () => {
    const tenantAdmin = admin(4);
    const plainUser = createTestUser({ id: 42, tenantId: testTenantId(4), roles: ["User"] });
    await selectMockSpeech(tenantAdmin);
    budget = { limit: null, periodStartIso: PERIOD_START_ISO };

    await stack.http.writeOk(SPEAK_QN, { text: "hello" }, plainUser);

    const capRow = (await stack.http.queryOk(
      CapCounterQueries.getCounter,
      { capName: SPEAK_CAP_NAME, periodStartIso: PERIOD_START_ISO },
      tenantAdmin,
    )) as { value: number; insertedById: string | null } | null;
    expect(capRow?.value).toBe(5);
    expect(capRow?.insertedById).toBe(String(plainUser.id));
  });
});

describe("read-aloud budget under concurrency", () => {
  test("parallel speak calls cannot pass the burstable hard stop", async () => {
    const CHARS_PER_CALL = 5;
    const LIMIT_CHARS = 10;
    // burstable hard stop 12 with this call's characters: 0+5, 5+5 pass, 10+5 >= 12 is refused.
    const CALLS_ADMITTED_SEQUENTIALLY = 2;
    const user = admin(6);
    await stack.http.writeOk(ConfigHandlers.set, { key: SPEECH_CONFIG_KEY, value: "gated" }, user);
    budget = { limit: LIMIT_CHARS, periodStartIso: PERIOD_START_ISO };
    const gate = createBarrier({ expected: PARALLEL_CALLS });
    speakBarrier = gate;

    const { statuses } = await burst(stack, PARALLEL_CALLS, async () => {
      const res = await stack.http.write(SPEAK_QN, { text: "a".repeat(CHARS_PER_CALL) }, user);
      if (!res.ok) gate.skip();
      return res;
    });

    const booked = (await counterOf(user, PERIOD_START_ISO))?.value ?? 0;
    expect(Object.keys(statuses).filter((status) => status !== "200" && status !== "429")).toEqual(
      [],
    );
    expect(statuses[200]).toBeGreaterThan(0);
    expect(booked).toBe((statuses[200] ?? 0) * CHARS_PER_CALL);
    expect(gate.arrived).toBeLessThanOrEqual(CALLS_ADMITTED_SEQUENTIALLY);
    expect(booked).toBeLessThanOrEqual(LIMIT_CHARS * 1.2);
  });
});
