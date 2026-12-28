// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// Transcription metering and the streaming factory, end to end: real HTTP write handlers call
// the factories, the cap-counter row is read back over HTTP, only the STT provider is a mock.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  CapCounterQueries,
  createCapCounterFeature,
  currentCalendarMonthStartIso,
} from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import {
  ConfigHandlers,
  createConfigAccessorFactory,
  createConfigFeature,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createSecretsContext,
  createSecretsFeature,
} from "@cosmicdrift/kumiko-bundled-features/secrets";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { type Barrier, burst, createBarrier } from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import {
  aiFoundationFeature,
  createAiFoundationFeature,
  createStreamingTranscribeProviderForTenant,
  createTranscribeProviderForTenant,
  singleModelTranscribePlugin,
  transcriptionBudgetFromConfig,
} from "../feature.ts";
import { SPEAK_CAP_NAME, withSpeechMetering } from "../providers/speech-metering.ts";
import { createMockSpeechProvider } from "../providers/speech-mock.ts";
import { createMockTranscribeProvider } from "../providers/transcribe-mock.ts";
import {
  bookTranscriptionSecondsOnBudget,
  TRANSCRIPTION_SECONDS_CAP_NAME,
  type TranscriptionBudget,
} from "../providers/transcription-metering.ts";
import { wavSeconds } from "./metering-test-fixtures.ts";

const PERIOD_START_ISO = currentCalendarMonthStartIso();
const TRANSCRIBE = "test-transcription-probe:write:transcribe";
const OPEN_STREAM = "test-transcription-probe:write:open-stream";
const BOOK = "test-transcription-probe:write:book";
const PREFILL = "test-transcription-probe:write:prefill";
const SPEAK_THEN_FAIL = "test-transcription-probe:write:speak-then-fail";
const CONFIG_KEY = "ai-foundation:config:transcription-connection";

const batchStt = createMockTranscribeProvider({ defaultResponse: { text: "hello" } });
const streamingStt = createMockTranscribeProvider();

// Holds every transcribe() until all parallel calls have reached it or been refused before it.
let sttBarrier: Barrier | undefined;
const gatedStt = {
  ...createMockTranscribeProvider({ defaultResponse: { text: "hello" } }),
  id: "gated",
  transcribe: async () => {
    await sttBarrier?.arrive();
    return { text: "hello" };
  },
};

const probeFeature = defineFeature("test-transcription-probe", (r) => {
  r.requires({ features: ["ai-foundation"] });
  r.applyExtension({
    name: "transcribeProvider",
    entity: "batch",
    ...singleModelTranscribePlugin(batchStt, {
      capabilities: { inputMimeTypes: ["audio/wav", "audio/webm", "audio/ogg"], streaming: false },
    }),
  });
  r.applyExtension({
    name: "transcribeProvider",
    entity: "gated",
    ...singleModelTranscribePlugin(gatedStt, {
      capabilities: { inputMimeTypes: ["audio/wav"], streaming: false },
    }),
  });
  r.applyExtension({
    name: "transcribeProvider",
    entity: "streaming",
    ...singleModelTranscribePlugin(streamingStt, {
      capabilities: { inputMimeTypes: ["audio/wav"], streaming: true },
    }),
  });
  r.writeHandler({
    name: "transcribe",
    schema: z.object({ audioBase64: z.string(), mimeType: z.string() }),
    handler: async (event, ctx) => {
      const provider = await createTranscribeProviderForTenant(ctx, ctx.user.tenantId);
      const response = await provider.transcribe({
        audio: new Uint8Array(Buffer.from(event.payload.audioBase64, "base64")),
        mimeType: event.payload.mimeType,
      });
      return { isSuccess: true as const, data: { text: response.text } };
    },
    access: { roles: ["User"] },
  });
  r.writeHandler({
    name: "open-stream",
    schema: z.object({}),
    handler: async (_event, ctx) => {
      const { provider, maxSeconds, bookSeconds } =
        await createStreamingTranscribeProviderForTenant(ctx, ctx.user.tenantId);
      streamBooking = bookSeconds;
      const session = await provider.openStream({
        signal: new AbortController().signal,
        onPartial: () => {},
        onError: () => {},
      });
      session.close();
      return { isSuccess: true as const, data: { maxSeconds } };
    },
    access: { roles: ["User"] },
  });
  r.writeHandler({
    name: "release-while-reserving",
    schema: z.object({}),
    handler: async (_event, ctx) => {
      const { reserveSeconds, releaseReservation } =
        await createStreamingTranscribeProviderForTenant(ctx, ctx.user.tenantId);
      const reserving = reserveSeconds(ctx, 5);
      await releaseReservation(ctx);
      return { isSuccess: true as const, data: { reserved: await reserving } };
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
  r.writeHandler({
    name: "speak-then-fail",
    schema: z.object({ text: z.string() }),
    handler: async (event, ctx) => {
      const speech = withSpeechMetering(createMockSpeechProvider(), ctx, () => ({
        limit: null,
        periodStartIso: PERIOD_START_ISO,
      }));
      await speech.speak({ text: event.payload.text });
      throw new Error("handler fails after the audio was bought");
    },
    access: { roles: ["User"] },
  });
  r.writeHandler({
    name: "prefill",
    schema: z.object({ seconds: z.number() }),
    handler: async (event, ctx) => {
      await bookTranscriptionSecondsOnBudget(
        ctx,
        { limit: null, periodStartIso: PERIOD_START_ISO },
        event.payload.seconds,
      );
      return { isSuccess: true as const, data: {} };
    },
    access: { roles: ["User"] },
  });
});

const PARALLEL_CALLS = 8;

let stack: TestStack;
let streamBooking:
  | Awaited<ReturnType<typeof createStreamingTranscribeProviderForTenant>>["bookSeconds"]
  | undefined;
let budget: TranscriptionBudget | undefined;
let budgetFromConfig = false;

const userOf = (n: number) => createTestUser({ id: n, tenantId: testTenantId(n), roles: ["User"] });
const adminOf = (n: number) =>
  createTestUser({ id: n + 1000, tenantId: testTenantId(n), roles: ["TenantAdmin"] });

async function select(n: number, provider: "batch" | "streaming" | "gated"): Promise<void> {
  await stack.http.writeOk(ConfigHandlers.set, { key: CONFIG_KEY, value: provider }, adminOf(n));
}

async function bookedSeconds(n: number): Promise<number | null> {
  const row = await stack.http.queryOk<{ value: number } | null>(
    CapCounterQueries.getCounter,
    { capName: TRANSCRIPTION_SECONDS_CAP_NAME, periodStartIso: PERIOD_START_ISO },
    adminOf(n),
  );
  return row === null ? null : row.value;
}

beforeAll(async () => {
  const masterKeyProvider = createEnvMasterKeyProvider({
    env: {
      KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
      KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
    },
  });
  stack = await setupTestStack({
    dbPoolMax: PARALLEL_CALLS,
    features: [
      createConfigFeature(),
      createSecretsFeature(),
      createCapCounterFeature(),
      createAiFoundationFeature({
        resolveTranscriptionBudget: (ctx) =>
          budgetFromConfig ? transcriptionBudgetFromConfig(ctx) : budget,
      }),
      probeFeature,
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

beforeEach(() => {
  batchStt.reset();
  streamingStt.reset();
  budget = undefined;
  budgetFromConfig = false;
  sttBarrier = undefined;
});

describe("transcribe metering", () => {
  test("no app budget on a tenant's own key: the call runs uncapped and is counted", async () => {
    await select(1, "batch");
    await stack.http.writeOk(
      TRANSCRIBE,
      { audioBase64: wavSeconds(3), mimeType: "audio/wav" },
      userOf(1),
    );
    expect(batchStt.requests).toHaveLength(1);
    expect(await bookedSeconds(1)).toBe(3);
  });

  test("the seconds are read from the container header and booked after the call", async () => {
    await select(2, "batch");
    budget = { limit: null, periodStartIso: PERIOD_START_ISO };
    await stack.http.writeOk(
      TRANSCRIBE,
      { audioBase64: wavSeconds(3), mimeType: "audio/wav" },
      userOf(2),
    );
    expect(await bookedSeconds(2)).toBe(3);
    await stack.http.writeOk(
      TRANSCRIBE,
      { audioBase64: wavSeconds(2), mimeType: "audio/x-wav; charset=binary" },
      userOf(2),
    );
    expect(await bookedSeconds(2)).toBe(5);
  });

  test("a used-up budget is a 429 and the provider is never called", async () => {
    await select(3, "batch");
    budget = { limit: 10, periodStartIso: PERIOD_START_ISO };
    await stack.http.writeOk(PREFILL, { seconds: 50 }, userOf(3));

    const error = await stack.http.writeErr(
      TRANSCRIBE,
      { audioBase64: wavSeconds(1), mimeType: "audio/wav" },
      userOf(3),
    );
    expect(error.httpStatus).toBe(429);
    expect(error.i18nKey).toBe("ai-foundation:errors.transcription-budget-exceeded");
    expect(batchStt.requests).toHaveLength(0);
  });

  test("a batch call stops at exactly the configured limit, without a tolerance buffer", async () => {
    await select(90, "batch");
    budget = { limit: 10, periodStartIso: PERIOD_START_ISO };
    await stack.http.writeOk(PREFILL, { seconds: 11 }, userOf(90));

    const error = await stack.http.writeErr(
      TRANSCRIBE,
      { audioBase64: wavSeconds(1), mimeType: "audio/wav" },
      userOf(90),
    );
    expect(error.httpStatus).toBe(429);
    expect(batchStt.requests).toHaveLength(0);
  });

  test("a failed provider call books nothing", async () => {
    await select(4, "batch");
    budget = { limit: null, periodStartIso: PERIOD_START_ISO };
    const original = batchStt.transcribe;
    Object.defineProperty(batchStt, "transcribe", {
      value: async () => {
        throw new Error("upstream down");
      },
      configurable: true,
    });
    try {
      const error = await stack.http.writeErr(
        TRANSCRIBE,
        { audioBase64: wavSeconds(2), mimeType: "audio/wav" },
        userOf(4),
      );
      expect(error.httpStatus).toBeGreaterThanOrEqual(500);
    } finally {
      Object.defineProperty(batchStt, "transcribe", {
        value: original,
        configurable: true,
      });
    }
    expect(await bookedSeconds(4)).toBeNull();
  });
});

describe("booking after the provider was paid", () => {
  test("count-only speech characters stay booked when the handler rolls back", async () => {
    await stack.http.writeErr(SPEAK_THEN_FAIL, { text: "hello" }, userOf(91));

    const counter = await stack.http.queryOk<{ value: number } | null>(
      CapCounterQueries.getCounter,
      { capName: SPEAK_CAP_NAME, periodStartIso: PERIOD_START_ISO },
      adminOf(91),
    );
    expect(counter?.value).toBe(5);
  });

  test("a booking that throws still returns the transcript", async () => {
    await select(92, "batch");
    budget = { limit: null, periodStartIso: "not-a-period" };
    const result = await stack.http.writeOk<{ text: string }>(
      TRANSCRIBE,
      { audioBase64: wavSeconds(2), mimeType: "audio/wav" },
      userOf(92),
    );
    expect(result.text).toBe("hello");
  });

  test("audio of unknown length near the limit is clamped, not refused", async () => {
    await select(93, "batch");
    budget = { limit: 10, periodStartIso: PERIOD_START_ISO };
    await stack.http.writeOk(PREFILL, { seconds: 5 }, userOf(93));
    const ebmlWithoutDuration = Uint8Array.of(0x1a, 0x45, 0xdf, 0xa3, 0x80);
    const audio = new Uint8Array(100_000);
    audio.set(ebmlWithoutDuration);

    await stack.http.writeOk(
      TRANSCRIBE,
      { audioBase64: Buffer.from(audio).toString("base64"), mimeType: "audio/webm" },
      userOf(93),
    );
    expect(batchStt.requests).toHaveLength(1);
  });
});

describe("input format enforcement", () => {
  test("a format the selected model does not list is a 422 before the provider", async () => {
    await select(5, "batch");
    const error = await stack.http.writeErr(
      TRANSCRIBE,
      { audioBase64: wavSeconds(1), mimeType: "audio/flac" },
      userOf(5),
    );
    expect(error.httpStatus).toBe(422);
    expect(error.details).toMatchObject({ reason: "ai_foundation.input_mime_type_not_supported" });
    expect(batchStt.requests).toHaveLength(0);
  });
});

describe("streaming factory", () => {
  test("a model without streaming is refused", async () => {
    await select(6, "batch");
    const error = await stack.http.writeErr(OPEN_STREAM, {}, userOf(6));
    expect(error.httpStatus).toBe(422);
    expect(error.details).toMatchObject({ reason: "ai_foundation.streaming_not_supported" });
  });

  test("a streaming model opens a session; maxSeconds is what is left of the budget", async () => {
    await select(7, "streaming");
    budget = { limit: 100, periodStartIso: PERIOD_START_ISO };
    await stack.http.writeOk(PREFILL, { seconds: 30 }, userOf(7));

    const result = await stack.http.writeOk<{ maxSeconds: number | null }>(
      OPEN_STREAM,
      {},
      userOf(7),
    );
    expect(result.maxSeconds).toBe(70);
    expect(streamingStt.streamSessions).toHaveLength(1);
  });

  test("no budget or a count-only budget leaves the stream uncapped", async () => {
    await select(8, "streaming");
    expect(
      (await stack.http.writeOk<{ maxSeconds: number | null }>(OPEN_STREAM, {}, userOf(8)))
        .maxSeconds,
    ).toBeNull();
    budget = { limit: null, periodStartIso: PERIOD_START_ISO };
    expect(
      (await stack.http.writeOk<{ maxSeconds: number | null }>(OPEN_STREAM, {}, userOf(8)))
        .maxSeconds,
    ).toBeNull();
  });

  test("an exhausted budget refuses to open a stream", async () => {
    await select(9, "streaming");
    budget = { limit: 10, periodStartIso: PERIOD_START_ISO };
    await stack.http.writeOk(PREFILL, { seconds: 50 }, userOf(9));
    const error = await stack.http.writeErr(OPEN_STREAM, {}, userOf(9));
    expect(error.httpStatus).toBe(429);
    expect(streamingStt.streamSessions).toHaveLength(0);
  });
});

describe("streaming bookSeconds", () => {
  test("books rounded-up seconds and reports when the limit is reached", async () => {
    await select(10, "streaming");
    budget = { limit: 10, periodStartIso: PERIOD_START_ISO };
    await stack.http.writeOk(OPEN_STREAM, {}, userOf(10));
    expect(
      await stack.http.writeOk<{ exhausted: boolean }>(BOOK, { seconds: 4.2 }, userOf(10)),
    ).toEqual({
      exhausted: false,
    });
    expect(await bookedSeconds(10)).toBe(5);
    expect(
      await stack.http.writeOk<{ exhausted: boolean }>(BOOK, { seconds: 5 }, userOf(10)),
    ).toEqual({
      exhausted: true,
    });
  });

  test("on a tenant's own key without an app budget it counts and is never exhausted", async () => {
    await select(11, "streaming");
    budget = undefined;
    await stack.http.writeOk(OPEN_STREAM, {}, userOf(11));
    expect(
      await stack.http.writeOk<{ exhausted: boolean }>(BOOK, { seconds: 999 }, userOf(11)),
    ).toEqual({
      exhausted: false,
    });
    expect(await bookedSeconds(11)).toBe(999);
  });
});

// Forged headers: what is booked must never fall below what the size of the audio allows.
function padded(bytes: Uint8Array, totalLength: number): string {
  const out = new Uint8Array(totalLength);
  out.set(bytes);
  return Buffer.from(out).toString("base64");
}

describe("metering does not trust the client's header", () => {
  test("a wav whose data chunk claims 8 bytes but carries 300 kB books the byte floor", async () => {
    await select(20, "batch");
    budget = { limit: null, periodStartIso: PERIOD_START_ISO };
    const header = Buffer.from(wavSeconds(0), "base64");
    // data chunk size lives at byte 40: claim 8 bytes (0.001 s at 8 kB/s)
    new DataView(header.buffer, header.byteOffset).setUint32(40, 8, true);
    const total = 300_044;
    await stack.http.writeOk(
      TRANSCRIBE,
      { audioBase64: padded(header, total), mimeType: "audio/wav" },
      userOf(20),
    );
    // 288 kB/s is the fastest a wav plausibly runs: 300044 / 288000 rounded up
    expect(await bookedSeconds(20)).toBe(Math.ceil(total / 288_000));
  });

  test("a wav with a forged byte rate is not measured from it", async () => {
    await select(21, "batch");
    budget = { limit: null, periodStartIso: PERIOD_START_ISO };
    const header = Buffer.from(wavSeconds(0), "base64");
    new DataView(header.buffer, header.byteOffset).setUint32(28, 8_000_000, true);
    const total = 300_044;
    await stack.http.writeOk(
      TRANSCRIBE,
      { audioBase64: padded(header, total), mimeType: "audio/wav" },
      userOf(21),
    );
    expect(await bookedSeconds(21)).toBeGreaterThanOrEqual(Math.ceil(total / 288_000));
  });

  test("a webm claiming 0.001 s over 100 kB books at least the 40 kB/s floor", async () => {
    await select(22, "batch");
    budget = { limit: null, periodStartIso: PERIOD_START_ISO };
    const ebmlHeader = Uint8Array.of(0x1a, 0x45, 0xdf, 0xa3, 0x80);
    const duration = new Uint8Array(new Float64Array([0.001]).buffer).reverse();
    const info = Uint8Array.of(0x15, 0x49, 0xa9, 0x66, 0x8a, 0x44, 0x89, 0x88, ...duration);
    const segment = Uint8Array.of(0x18, 0x53, 0x80, 0x67, 0x80 | info.length, ...info);
    const bytes = new Uint8Array(ebmlHeader.length + segment.length);
    bytes.set(ebmlHeader);
    bytes.set(segment, ebmlHeader.length);
    await stack.http.writeOk(
      TRANSCRIBE,
      { audioBase64: padded(bytes, 100_000), mimeType: "audio/webm" },
      userOf(22),
    );
    expect(await bookedSeconds(22)).toBeGreaterThanOrEqual(Math.ceil(100_000 / 40_000));
  });

  test("an ogg with granule 0 over 100 kB books at least the 40 kB/s floor", async () => {
    await select(23, "batch");
    budget = { limit: null, periodStartIso: PERIOD_START_ISO };
    const opusHead = Uint8Array.of(
      ...new TextEncoder().encode("OpusHead"),
      1,
      1,
      0,
      0,
      0x80,
      0xbb,
      0,
      0,
      0,
      0,
      0,
    );
    const page = Uint8Array.of(
      ...new TextEncoder().encode("OggS"),
      0,
      0,
      ...new Array(8).fill(0),
      1,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      1,
      opusHead.length,
      ...opusHead,
    );
    await stack.http.writeOk(
      TRANSCRIBE,
      { audioBase64: padded(page, 100_000), mimeType: "audio/ogg" },
      userOf(23),
    );
    expect(await bookedSeconds(23)).toBeGreaterThanOrEqual(Math.ceil(100_000 / 40_000));
  });
});

describe("transcriptionBudgetFromConfig", () => {
  const LIMIT_KEY = aiFoundationFeature.exports.configKeys.monthlyTranscriptionSeconds.name;

  test("a limit set by the tenant admin caps the month in audio seconds", async () => {
    await select(24, "batch");
    budgetFromConfig = true;
    await stack.http.writeOk(ConfigHandlers.set, { key: LIMIT_KEY, value: 2 }, adminOf(24));

    await stack.http.writeOk(
      TRANSCRIBE,
      { audioBase64: wavSeconds(2), mimeType: "audio/wav" },
      userOf(24),
    );
    const error = await stack.http.writeErr(
      TRANSCRIBE,
      { audioBase64: wavSeconds(1), mimeType: "audio/wav" },
      userOf(24),
    );

    expect(error.httpStatus).toBe(429);
    expect(await bookedSeconds(24)).toBe(2);
  });

  test("no limit set: transcription runs uncapped and is still counted", async () => {
    await select(25, "batch");
    budgetFromConfig = true;
    for (let call = 0; call < 3; call++) {
      await stack.http.writeOk(
        TRANSCRIBE,
        { audioBase64: wavSeconds(3), mimeType: "audio/wav" },
        userOf(25),
      );
    }
    expect(await bookedSeconds(25)).toBe(9);
  });

  test("a limit below 1 is refused by the key's bounds", async () => {
    const error = await stack.http.writeErr(
      ConfigHandlers.set,
      { key: LIMIT_KEY, value: 0 },
      adminOf(26),
    );
    expect(error.httpStatus).toBeGreaterThanOrEqual(400);
  });
});

describe("streaming seconds reservation", () => {
  test("a release that overtakes the running reservation still gives the seconds back", async () => {
    await select(32, "streaming");
    budget = { limit: 10, periodStartIso: PERIOD_START_ISO };

    const data = await stack.http.writeOk<{ reserved: number }>(
      "test-transcription-probe:write:release-while-reserving",
      {},
      userOf(32),
    );

    expect(data.reserved).toBe(5);
    expect((await bookedSeconds(32)) ?? 0).toBe(0);
  });
});

describe("transcription budget under concurrency", () => {
  test("parallel transcriptions cannot pass the budget", async () => {
    const SECONDS_PER_CALL = 3;
    const LIMIT_SECONDS = 10;
    // hardSlot with this call's seconds: 0+3, 3+3, 6+3 pass, 9+3 >= 10 is refused.
    const CALLS_ADMITTED_SEQUENTIALLY = 3;
    await select(31, "gated");
    budget = { limit: LIMIT_SECONDS, periodStartIso: PERIOD_START_ISO };
    const gate = createBarrier({ expected: PARALLEL_CALLS });
    sttBarrier = gate;

    const { statuses } = await burst(stack, PARALLEL_CALLS, async () => {
      const res = await stack.http.write(
        TRANSCRIBE,
        { audioBase64: wavSeconds(SECONDS_PER_CALL), mimeType: "audio/wav" },
        userOf(31),
      );
      if (!res.ok) gate.skip();
      return res;
    });

    const booked = await bookedSeconds(31);
    expect(statuses[200]).toBeGreaterThan(0);
    expect(Object.keys(statuses).filter((status) => status !== "200" && status !== "429")).toEqual(
      [],
    );
    expect(gate.arrived).toBeLessThanOrEqual(CALLS_ADMITTED_SEQUENTIALLY);
    expect(booked).toBe(gate.arrived * SECONDS_PER_CALL);
  });
});
