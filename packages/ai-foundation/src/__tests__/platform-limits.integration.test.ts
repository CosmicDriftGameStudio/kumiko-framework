// The monthly limits a SystemAdmin sets for the platform key, end to end over HTTP: the platform
// key is a real platform connection, the limits are real system config, only the STT/TTS/LLM
// providers are mocks. Tenants never see or change the limits; a tenant's own key ignores them.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  CapCounterQueries,
  createCapCounterFeature,
  currentCalendarMonthStartIso,
} from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import {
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
import { defineFeature, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser, TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import {
  createAiFoundationFeature,
  createSpeechProviderForTenant,
  createStreamingTranscribeProviderForTenant,
  createTranscribeProviderForTenant,
  singleModelSpeechPlugin,
  singleModelTranscribePlugin,
} from "../feature.ts";
import { PLATFORM_TOKENS_CAP_NAME } from "../providers/platform-metering.ts";
import { SPEAK_CAP_NAME } from "../providers/speech-metering.ts";
import { createMockSpeechProvider } from "../providers/speech-mock.ts";
import { createMockTranscribeProvider } from "../providers/transcribe-mock.ts";
import {
  TRANSCRIPTION_SECONDS_CAP_NAME,
  type TranscriptionBudget,
} from "../providers/transcription-metering.ts";
import { useLoopbackEndpointOptIn } from "../testing.ts";
import {
  meteredProviderFeature,
  PLATFORM_ANTHROPIC,
  PLATFORM_ANTHROPIC_KEY_QN,
  PLATFORM_KEY,
  PLATFORM_OPENAI_COMPAT,
  PLATFORM_OPENAI_COMPAT_KEY_QN,
  probeFeature,
  providerState,
  resetProviderState,
  TENANT_KEY,
  TEXT_CONNECTION_QN,
  wavSeconds,
} from "./metering-test-fixtures.ts";

const PERIOD_START_ISO = currentCalendarMonthStartIso();

const TRANSCRIBE = "test-platform-limits-probe:write:transcribe";
const SPEAK = "test-platform-limits-probe:write:speak";
const OPEN_STREAM = "test-platform-limits-probe:write:open-stream";
const BOOK = "test-platform-limits-probe:write:book";
const CHAT = "test-metering-probe:write:chat";

const TRANSCRIPTION_CONNECTION_QN = "ai-foundation:config:transcription-connection";
const SPEECH_CONNECTION_QN = "ai-foundation:config:speech-connection";
const TENANT_TRANSCRIPTION_LIMIT_QN = "ai-foundation:config:monthly-transcription-seconds";
const PLATFORM_LIMIT_QNS = {
  tokens: "ai-foundation:config:platform-monthly-tokens",
  transcription: "ai-foundation:config:platform-monthly-transcription-seconds",
  speech: "ai-foundation:config:platform-monthly-speech-characters",
} as const;

const systemAdmin = TestUsers.systemAdmin;
const userOf = (n: number) => createTestUser({ id: n, tenantId: testTenantId(n), roles: ["User"] });
const adminOf = (n: number) =>
  createTestUser({ id: n + 1000, tenantId: testTenantId(n), roles: ["TenantAdmin"] });

const stt = createMockTranscribeProvider({ defaultResponse: { text: "hello" } });
const tts = createMockSpeechProvider();

let streamBooking:
  | Awaited<ReturnType<typeof createStreamingTranscribeProviderForTenant>>["bookSeconds"]
  | undefined;
let appTranscriptionBudget: TranscriptionBudget | undefined;

// Both kinds, so a call can use the platform connection ("openai") or a tenant's own key ("openai-compatible").
const limitsProbeFeature = defineFeature("test-platform-limits-probe", (r) => {
  r.requires({ features: ["ai-foundation"] });
  for (const kind of ["openai", "openai-compatible"]) {
    r.applyExtension({
      name: "transcribeProvider",
      entity: kind,
      ...singleModelTranscribePlugin(stt, {
        capabilities: { inputMimeTypes: ["audio/wav"], streaming: true },
      }),
    });
    r.applyExtension({ name: "speechProvider", entity: kind, ...singleModelSpeechPlugin(tts) });
  }
  r.writeHandler({
    name: "transcribe",
    schema: z.object({ seconds: z.number() }),
    handler: async (event, ctx) => {
      const provider = await createTranscribeProviderForTenant(ctx, ctx.user.tenantId);
      await provider.transcribe({
        audio: new Uint8Array(Buffer.from(wavSeconds(event.payload.seconds), "base64")),
        mimeType: "audio/wav",
      });
      return { isSuccess: true as const, data: {} };
    },
    access: { roles: ["User"] },
  });
  r.writeHandler({
    name: "speak",
    schema: z.object({ characters: z.number() }),
    handler: async (event, ctx) => {
      const provider = await createSpeechProviderForTenant(ctx, ctx.user.tenantId);
      await provider.speak({ text: "x".repeat(event.payload.characters) });
      return { isSuccess: true as const, data: {} };
    },
    access: { roles: ["User"] },
  });
  r.writeHandler({
    name: "open-stream",
    schema: z.object({}),
    handler: async (_event, ctx) => {
      const { provider, bookSeconds } = await createStreamingTranscribeProviderForTenant(
        ctx,
        ctx.user.tenantId,
      );
      streamBooking = bookSeconds;
      const session = await provider.openStream({
        signal: new AbortController().signal,
        onPartial: () => {},
        onError: () => {},
      });
      session.close();
      return { isSuccess: true as const, data: {} };
    },
    access: { roles: ["User"] },
  });
  // A later request books through the closure the start request got, like live dictation does.
  r.writeHandler({
    name: "book",
    schema: z.object({ seconds: z.number() }),
    handler: async (event, ctx) => {
      if (streamBooking === undefined) throw new Error("open a stream before booking");
      return {
        isSuccess: true as const,
        data: await streamBooking(ctx, event.payload.seconds),
      };
    },
    access: { roles: ["User"] },
  });
});

let stack: TestStack;

async function setSystem(key: string, value: string | number): Promise<void> {
  await stack.http.writeOk(ConfigHandlers.set, { key, value, scope: "system" }, systemAdmin);
}

async function setTenant(admin: SessionUser, key: string, value: string | number): Promise<void> {
  await stack.http.writeOk(ConfigHandlers.set, { key, value }, admin);
}

async function counter(capName: string, n: number): Promise<number | null> {
  const row = await stack.http.queryOk<{ value: number } | null>(
    CapCounterQueries.getCounter,
    { capName, periodStartIso: PERIOD_START_ISO },
    adminOf(n),
  );
  return row === null ? null : row.value;
}

// The tenant brings its own transcription/speech key (a tenant connection never falls back to the platform key).
async function useOwnKey(n: number): Promise<void> {
  const created = await stack.http.writeOk<{ id: string }>(
    "ai-foundation:write:ai-connection:create",
    {
      name: "Own connection",
      kind: "openai-compatible",
      endpoint: "http://127.0.0.1:9/v1",
      apiKey: TENANT_KEY,
    },
    adminOf(n),
  );
  await setTenant(adminOf(n), TRANSCRIPTION_CONNECTION_QN, created.id);
  await setTenant(adminOf(n), SPEECH_CONNECTION_QN, created.id);
}

useLoopbackEndpointOptIn();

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
      // Only transcription has an app resolver (for the "app wins" tests); tokens and speech run without.
      createAiFoundationFeature({ resolveTranscriptionBudget: () => appTranscriptionBudget }),
      meteredProviderFeature,
      probeFeature,
      limitsProbeFeature,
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
  await setSystem(TEXT_CONNECTION_QN, PLATFORM_ANTHROPIC);
  await setSystem(TRANSCRIPTION_CONNECTION_QN, PLATFORM_OPENAI_COMPAT);
  await setSystem(SPEECH_CONNECTION_QN, PLATFORM_OPENAI_COMPAT);
  for (const key of [PLATFORM_ANTHROPIC_KEY_QN, PLATFORM_OPENAI_COMPAT_KEY_QN]) {
    await setSystem(key, PLATFORM_KEY);
  }
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  resetProviderState();
  stt.reset();
  tts.reset();
  streamBooking = undefined;
  appTranscriptionBudget = undefined;
  for (const key of Object.values(PLATFORM_LIMIT_QNS)) {
    await stack.http.writeOk(ConfigHandlers.reset, { key, scope: "system" }, systemAdmin);
  }
});

describe("transcription on the platform key", () => {
  test("a tenant raising its own limit above the platform limit has no effect", async () => {
    await setSystem(PLATFORM_LIMIT_QNS.transcription, 10);
    await setTenant(adminOf(1), TENANT_TRANSCRIPTION_LIMIT_QN, 1000);
    await stack.http.writeOk(TRANSCRIBE, { seconds: 6 }, userOf(1));
    const err = await stack.http.writeErr(TRANSCRIBE, { seconds: 6 }, userOf(1));
    expect(err.httpStatus).toBe(429);
    expect(stt.requests).toHaveLength(1);
    expect(await counter(TRANSCRIPTION_SECONDS_CAP_NAME, 1)).toBe(6);
  });

  test("a tenant lowering its own limit below the platform limit applies", async () => {
    await setSystem(PLATFORM_LIMIT_QNS.transcription, 1000);
    await setTenant(adminOf(2), TENANT_TRANSCRIPTION_LIMIT_QN, 7);
    await stack.http.writeOk(TRANSCRIBE, { seconds: 6 }, userOf(2));
    const err = await stack.http.writeErr(TRANSCRIBE, { seconds: 6 }, userOf(2));
    expect(err.httpStatus).toBe(429);
  });

  test("without a resolver budget the platform limit applies from the first call", async () => {
    await setSystem(PLATFORM_LIMIT_QNS.transcription, 5);
    const err = await stack.http.writeErr(TRANSCRIBE, { seconds: 6 }, userOf(3));
    expect(err.httpStatus).toBe(429);
    expect(stt.requests).toHaveLength(0);
  });

  test("an app resolver's budget wins over the platform limit", async () => {
    await setSystem(PLATFORM_LIMIT_QNS.transcription, 5);
    appTranscriptionBudget = { limit: 100, periodStartIso: PERIOD_START_ISO };
    await stack.http.writeOk(TRANSCRIBE, { seconds: 6 }, userOf(4));
    expect(await counter(TRANSCRIPTION_SECONDS_CAP_NAME, 4)).toBe(6);
  });

  test("an app resolver returning undefined falls back to the platform limit", async () => {
    await setSystem(PLATFORM_LIMIT_QNS.transcription, 5);
    appTranscriptionBudget = undefined;
    const err = await stack.http.writeErr(TRANSCRIBE, { seconds: 6 }, userOf(5));
    expect(err.httpStatus).toBe(429);
  });

  test("a streaming session books through bookSeconds against the platform limit", async () => {
    await setSystem(PLATFORM_LIMIT_QNS.transcription, 10);
    await stack.http.writeOk(OPEN_STREAM, {}, userOf(6));
    expect(
      await stack.http.writeOk<{ exhausted: boolean }>(BOOK, { seconds: 4.2 }, userOf(6)),
    ).toEqual({ exhausted: false });
    expect(await counter(TRANSCRIPTION_SECONDS_CAP_NAME, 6)).toBe(5);
    expect(
      await stack.http.writeOk<{ exhausted: boolean }>(BOOK, { seconds: 5 }, userOf(6)),
    ).toEqual({ exhausted: true });
  });

  test("a streaming session books against the budget of the booking, not of the stream start", async () => {
    const previousPeriodIso = "2000-01-01T00:00:00.000Z";
    appTranscriptionBudget = { limit: 100, periodStartIso: previousPeriodIso };
    await stack.http.writeOk(OPEN_STREAM, {}, userOf(12));
    appTranscriptionBudget = { limit: 100, periodStartIso: PERIOD_START_ISO };
    await stack.http.writeOk(BOOK, { seconds: 5 }, userOf(12));
    expect(await counter(TRANSCRIPTION_SECONDS_CAP_NAME, 12)).toBe(5);
  });
});

describe("speech and tokens on the platform key", () => {
  test("speech is capped without any resolver", async () => {
    await setSystem(PLATFORM_LIMIT_QNS.speech, 15);
    await stack.http.writeOk(SPEAK, { characters: 10 }, userOf(7));
    const err = await stack.http.writeErr(SPEAK, { characters: 10 }, userOf(7));
    expect(err.httpStatus).toBe(429);
    expect(await counter(SPEAK_CAP_NAME, 7)).toBe(10);
  });

  test("tokens are capped without any resolver", async () => {
    await setSystem(PLATFORM_LIMIT_QNS.tokens, 400);
    await stack.http.writeOk(CHAT, {}, userOf(8));
    const err = await stack.http.writeErr(CHAT, {}, userOf(8));
    expect(err.httpStatus).toBe(429);
    expect(providerState.chatCalls).toBe(1);
    expect(await counter(PLATFORM_TOKENS_CAP_NAME, 8)).toBe(500);
  });
});

describe("a tenant's own key", () => {
  test("ignores the platform limits and is only counted", async () => {
    await setSystem(PLATFORM_LIMIT_QNS.transcription, 5);
    await setSystem(PLATFORM_LIMIT_QNS.speech, 5);
    await useOwnKey(9);
    await stack.http.writeOk(TRANSCRIBE, { seconds: 6 }, userOf(9));
    await stack.http.writeOk(TRANSCRIBE, { seconds: 6 }, userOf(9));
    await stack.http.writeOk(SPEAK, { characters: 10 }, userOf(9));
    await stack.http.writeOk(SPEAK, { characters: 10 }, userOf(9));
    expect(await counter(TRANSCRIPTION_SECONDS_CAP_NAME, 9)).toBe(12);
    expect(await counter(SPEAK_CAP_NAME, 9)).toBeNull();
  });
});

describe("who may see and change the limits", () => {
  const readable = async (user: SessionUser) =>
    stack.http.queryOk<Record<string, { value: unknown }>>(ConfigQueries.values, {}, user);

  test("a TenantAdmin can neither read nor write them", async () => {
    await setSystem(PLATFORM_LIMIT_QNS.tokens, 400);
    const values = await readable(adminOf(10));
    for (const key of Object.values(PLATFORM_LIMIT_QNS)) expect(values).not.toHaveProperty(key);
    for (const key of Object.values(PLATFORM_LIMIT_QNS)) {
      const err = await stack.http.writeErr(
        ConfigHandlers.set,
        { key, value: 999_999_999, scope: "system" },
        adminOf(10),
      );
      expect(err.httpStatus).toBe(403);
    }
    expect((await readable(systemAdmin))[PLATFORM_LIMIT_QNS.tokens]?.value).toBe(400);
  });

  test("a SystemAdmin reads the defaults and the values it set", async () => {
    const before = await readable(systemAdmin);
    expect(before[PLATFORM_LIMIT_QNS.tokens]?.value).toBe(2_000_000);
    expect(before[PLATFORM_LIMIT_QNS.transcription]?.value).toBe(15_000);
    expect(before[PLATFORM_LIMIT_QNS.speech]?.value).toBe(500_000);
    await setSystem(PLATFORM_LIMIT_QNS.speech, 123);
    expect((await readable(systemAdmin))[PLATFORM_LIMIT_QNS.speech]?.value).toBe(123);
  });
});
