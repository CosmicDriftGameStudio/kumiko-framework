// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// Live dictation end to end: a real Bun.serve socket with the framework's upgrade wiring, real
// write handlers, real cap-counter rows. Only the STT provider is a mock, mounted as a
// `transcribeProvider` plugin whose model profile says whether it streams.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  AGENT_REASONS,
  aiAgentConversationEntity,
  aiAgentPermissionEntity,
  aiAgentToolCallEntity,
  aiAgentTurnEntity,
  createAiAgentFeature,
  LIVE_TRANSCRIBE_BOOK_QN,
  LIVE_TRANSCRIBE_RESERVE_QN,
  LIVE_TRANSCRIBE_START_QN,
  LIVE_TRANSCRIBE_WS_PATH,
  TRANSCRIBE_POLICY_QN,
  TRANSCRIBE_QN,
} from "@cosmicdrift/kumiko-ai-agent";
import {
  createAiFoundationFeature,
  createMockTranscribeProvider,
  type MockTranscribeProvider,
  singleModelTranscribePlugin,
  TRANSCRIPTION_SECONDS_CAP_NAME,
  type TranscriptionBudget,
} from "@cosmicdrift/kumiko-ai-foundation";
import { AiFoundationI18nKeys } from "@cosmicdrift/kumiko-ai-foundation/web";
import {
  CapCounterQueries,
  createCapCounterFeature,
  currentCalendarMonthStartIso,
} from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import {
  ConfigHandlers,
  type ConfigResolver,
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
import {
  AUTH_COOKIE_BASE,
  type KumikoWebSocketData,
  sessionCookieName,
} from "@cosmicdrift/kumiko-framework/api";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import type { WebSocketConnection } from "@cosmicdrift/kumiko-framework/engine/types";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { promptStoreFeature, promptTemplateVersionEntity } from "@cosmicdrift/kumiko-prompt-store";
import { buildBunServeOptions } from "@cosmicdrift/kumiko-server-runtime/bun-serve-options";
import {
  createMutableMasterKeyProvider,
  createTestEnvelopeCipher,
  type MutableMasterKeyProvider,
  waitFor,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { liveTranscriptionSessionCount } from "../live-transcription.ts";
import { buildLiveTranscriptionRoute } from "../live-transcription-route.ts";

const TRANSCRIBE_CONFIG_KEY = "ai-foundation:config:transcription-connection";
const PERIOD_START_ISO = currentCalendarMonthStartIso();
const PCM_CHUNK_BYTES = 4_800; // 100 ms of 24 kHz PCM16
const CHUNKS_PER_SECOND = 10;

const streamingStt: MockTranscribeProvider = createMockTranscribeProvider();
const batchStt: MockTranscribeProvider = createMockTranscribeProvider();

const mockTranscribeFeature = defineFeature("test-live-transcribe-mock", (r) => {
  r.requires({ features: ["ai-foundation"] });
  r.applyExtension({
    name: "transcribeProvider",
    entity: "streaming",
    ...singleModelTranscribePlugin(streamingStt, {
      capabilities: { inputMimeTypes: ["audio/wav"], streaming: true },
    }),
  });
  r.applyExtension({
    name: "transcribeProvider",
    entity: "batch",
    ...singleModelTranscribePlugin(batchStt, {
      capabilities: { inputMimeTypes: ["audio/wav", "audio/webm"], streaming: false },
    }),
  });
  r.applyExtension({
    name: "transcribeProvider",
    entity: "wav-only",
    ...singleModelTranscribePlugin(createMockTranscribeProvider(), {
      capabilities: { inputMimeTypes: ["audio/wav"], streaming: false },
    }),
  });
});

let budget: TranscriptionBudget | undefined;
let stack: TestStack;
let server: Bun.Server<KumikoWebSocketData>;
let resolver: ConfigResolver;
let providerRef: MutableMasterKeyProvider;

const testEncryptionKey = randomBytes(32).toString("base64");

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher(testEncryptionKey);
  resolver = createConfigResolver({ cipher: encryption });
  providerRef = createMutableMasterKeyProvider(
    createEnvMasterKeyProvider({
      env: {
        KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
        KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
      },
    }),
  );

  stack = await setupAppTestStack(
    [
      createConfigFeature(),
      createTenantFeature(),
      createSecretsFeature(),
      createCapCounterFeature(),
      createAiFoundationFeature({ resolveTranscriptionBudget: () => budget }),
      promptStoreFeature,
      createAiAgentFeature(),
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
  const { db } = stack;
  await unsafeCreateEntityTable(db, tenantEntity);
  await unsafeCreateEntityTable(db, aiAgentTurnEntity);
  await unsafeCreateEntityTable(db, aiAgentConversationEntity);
  await unsafeCreateEntityTable(db, aiAgentToolCallEntity);
  await unsafeCreateEntityTable(db, aiAgentPermissionEntity);
  await unsafeCreateEntityTable(db, promptTemplateVersionEntity, "prompt-template-version");
  await unsafePushTables(db, { configValuesTable, tenant_secrets: tenantSecretsTable });

  const options = buildBunServeOptions(
    0,
    (req, socketAddress) => stack.app.fetch(req, socketAddress),
    undefined,
    { upgradeFetch: (req, serveEnv) => stack.app.fetch(req, serveEnv) },
  );
  server = Bun.serve<KumikoWebSocketData>({ ...options });
});

afterAll(async () => {
  await server.stop(true);
  await stack.cleanup();
});

beforeEach(() => {
  streamingStt.reset();
  batchStt.reset();
  budget = undefined;
});

const httpOrigin = () => `http://localhost:${server.port}`;

// A fresh user id per call keeps the per-user rate-limit bucket of one test from leaking into the next.
let nextUserId = 0;
function userOf(tenantNumber: number, id = ++nextUserId) {
  return createTestUser({
    id,
    tenantId: testTenantId(tenantNumber),
    roles: ["User", "TenantAdmin"],
  });
}

async function select(
  user: ReturnType<typeof userOf>,
  provider: "streaming" | "batch" | "wav-only",
) {
  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: TRANSCRIBE_CONFIG_KEY, value: provider },
    user,
  );
}

async function bookedSeconds(user: ReturnType<typeof userOf>): Promise<number | null> {
  const row = (await stack.http.queryOk(
    CapCounterQueries.getCounter,
    { capName: TRANSCRIPTION_SECONDS_CAP_NAME, periodStartIso: PERIOD_START_ISO },
    user,
  )) as { value: number } | null;
  return row === null ? null : row.value;
}

// Bun's WebSocket takes request headers (Cookie, Origin); lib.dom's typing omits them.
const BunWebSocket = WebSocket as unknown as new (
  url: string,
  options: { headers: Record<string, string> },
) => WebSocket; // @cast-boundary Bun-only constructor overload hidden by lib.dom

type TranscribePolicy = { enabled: boolean; streaming: boolean };

type LiveEvent = {
  readonly type: string;
  readonly text?: string;
  readonly reason?: string;
  readonly maxSeconds?: number;
  readonly durationSeconds?: number;
  readonly language?: string;
};

type LiveClient = {
  readonly next: () => Promise<LiveEvent>;
  readonly send: (data: string | Uint8Array<ArrayBuffer>) => void;
  readonly sendSeconds: (seconds: number) => void;
  readonly closed: Promise<CloseEvent>;
  readonly close: () => void;
};

const authCookieName = sessionCookieName(AUTH_COOKIE_BASE, { secure: false });

async function connectLive(user: ReturnType<typeof userOf>, query = ""): Promise<LiveClient> {
  const cookie = `${authCookieName}=${await stack.jwt.sign(user)}`;
  const ws = new BunWebSocket(`ws://localhost:${server.port}${LIVE_TRANSCRIBE_WS_PATH}${query}`, {
    headers: { Cookie: cookie, Origin: httpOrigin() },
  });
  const inbox: LiveEvent[] = [];
  const waiters: ((event: LiveEvent) => void)[] = [];
  ws.addEventListener("message", (message) => {
    const event = JSON.parse(String(message.data)) as LiveEvent; // @cast-boundary test peer
    const waiter = waiters.shift();
    if (waiter) waiter(event);
    else inbox.push(event);
  });
  const closed = new Promise<CloseEvent>((resolve) => ws.addEventListener("close", resolve));
  await new Promise<void>((resolve, reject) => {
    ws.addEventListener("open", () => resolve());
    ws.addEventListener("error", () => reject(new Error("live socket failed to open")));
  });
  return {
    next: () => {
      const queued = inbox.shift();
      return queued ? Promise.resolve(queued) : new Promise((resolve) => waiters.push(resolve));
    },
    send: (data) => ws.send(data),
    sendSeconds: (seconds) => {
      for (let chunk = 0; chunk < seconds * CHUNKS_PER_SECOND; chunk++) {
        ws.send(new Uint8Array(PCM_CHUNK_BYTES));
      }
    },
    closed,
    close: () => ws.close(),
  };
}

function wavBase64(seconds: number): string {
  const dataBytes = seconds * 8000;
  const header = new DataView(new ArrayBuffer(44));
  const ascii = (offset: number, text: string) => {
    for (let index = 0; index < text.length; index++) {
      header.setUint8(offset + index, text.charCodeAt(index));
    }
  };
  ascii(0, "RIFF");
  header.setUint32(4, 36 + dataBytes, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, 4000, true);
  header.setUint32(28, 8000, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  ascii(36, "data");
  header.setUint32(40, dataBytes, true);
  const bytes = new Uint8Array(44 + dataBytes);
  bytes.set(new Uint8Array(header.buffer));
  return Buffer.from(bytes).toString("base64");
}

describe("live dictation socket", () => {
  test("partials while audio flows, one final on stop, close 1000, seconds booked rounded up", async () => {
    const user = userOf(1);
    await select(user, "streaming");
    budget = { limit: null, periodStartIso: PERIOD_START_ISO };
    streamingStt.scriptStream({
      partials: ["die", "die Heizung"],
      final: { text: "die Heizung ist kaputt", language: "de" },
    });

    const client = await connectLive(user, "?language=de");
    expect(await client.next()).toEqual({ type: "ready", maxSeconds: 300 });
    client.send(new Uint8Array(PCM_CHUNK_BYTES));
    expect(await client.next()).toEqual({ type: "partial", text: "die" });
    client.send(new Uint8Array(PCM_CHUNK_BYTES));
    expect(await client.next()).toEqual({ type: "partial", text: "die Heizung" });
    client.send(JSON.stringify({ type: "stop" }));

    const final = await client.next();
    expect(final).toMatchObject({
      type: "final",
      text: "die Heizung ist kaputt",
      language: "de",
    });
    expect(final.durationSeconds).toBeCloseTo(0.2, 5);
    expect(final.reason).toBeUndefined();
    expect((await client.closed).code).toBe(1000);
    expect(streamingStt.streamSessions[0]).toEqual({
      appendedBytes: 2 * PCM_CHUNK_BYTES,
      finished: true,
      closed: true,
    });
    // 0.2 s of audio is one billed second
    expect(await bookedSeconds(user)).toBe(1);
  });

  test("stop without audio ends with an empty final and books nothing", async () => {
    const user = userOf(2);
    await select(user, "streaming");
    budget = { limit: null, periodStartIso: PERIOD_START_ISO };
    streamingStt.scriptStream({ partials: [], final: { text: "" } });

    const client = await connectLive(user);
    await client.next();
    client.send(JSON.stringify({ type: "stop" }));

    expect(await client.next()).toMatchObject({ type: "final", text: "", durationSeconds: 0 });
    expect((await client.closed).code).toBe(1000);
    expect(await bookedSeconds(user)).toBeNull();
  });

  test("a model that does not stream is refused with an error message, and no ticket is left behind", async () => {
    const user = userOf(3);
    await select(user, "batch");
    const before = liveTranscriptionSessionCount();

    for (let attempt = 0; attempt < 3; attempt++) {
      const client = await connectLive(user);
      expect(await client.next()).toEqual({
        type: "error",
        reason: AGENT_REASONS.liveTranscribeUnavailable,
      });
      expect((await client.closed).code).toBe(4000);
    }
    expect(liveTranscriptionSessionCount()).toBe(before);
  });

  test("a used-up seconds budget is refused on open", async () => {
    const user = userOf(4);
    await select(user, "streaming");
    budget = { limit: 5, periodStartIso: PERIOD_START_ISO };
    const first = await connectLive(user);
    await first.next();
    first.sendSeconds(10);
    // the session is capped at the 5 s left; its final booking uses the budget up
    expect(await first.next()).toMatchObject({ type: "final", reason: "max-duration" });
    await first.closed;

    const second = await connectLive(user);
    expect(await second.next()).toEqual({
      type: "error",
      reason: AGENT_REASONS.transcriptionQuotaExhausted,
    });
    expect((await second.closed).code).toBe(4000);
  });

  test("hitting the budget mid-stream ends with reason limit and books the seconds", async () => {
    const user = userOf(5);
    await select(user, "streaming");
    budget = { limit: 10, periodStartIso: PERIOD_START_ISO };
    streamingStt.scriptStream({ partials: [], final: { text: "so weit" } });

    const client = await connectLive(user);
    expect(await client.next()).toEqual({ type: "ready", maxSeconds: 10 });
    client.sendSeconds(10);

    const final = await client.next();
    expect(final).toMatchObject({ type: "final", text: "so weit", reason: "limit" });
    expect((await client.closed).code).toBe(1000);
    expect(await bookedSeconds(user)).toBe(10);
  });

  test("the session length is capped by what the budget has left", async () => {
    const user = userOf(6);
    await select(user, "streaming");
    budget = { limit: 25, periodStartIso: PERIOD_START_ISO };
    streamingStt.scriptStream({ partials: [], final: { text: "lang" } });

    const client = await connectLive(user);
    expect(await client.next()).toEqual({ type: "ready", maxSeconds: 25 });
    client.sendSeconds(26);

    expect(await client.next()).toMatchObject({ type: "final", reason: "max-duration" });
    await client.closed;
    expect(await bookedSeconds(user)).toBe(25);
  });

  test("the client hanging up mid-dictation still books the seconds it spoke and releases the session", async () => {
    const user = userOf(7);
    await select(user, "streaming");
    budget = { limit: null, periodStartIso: PERIOD_START_ISO };
    const before = liveTranscriptionSessionCount();

    const client = await connectLive(user);
    await client.next();
    client.sendSeconds(3);
    client.close();
    await client.closed;
    // onClose books first and releases the session ticket only after the booking returned, so the
    // release is awaited together with the booking.
    await waitFor(async () => {
      expect(await bookedSeconds(user)).toBe(3);
      expect(liveTranscriptionSessionCount()).toBe(before);
    });

    expect(streamingStt.streamSessions[0]?.closed).toBe(true);
  });

  test("a bad message ends the session with a generic error", async () => {
    const user = userOf(8);
    await select(user, "streaming");
    const client = await connectLive(user);
    await client.next();
    client.send(new Uint8Array(3));
    expect(await client.next()).toEqual({ type: "error", reason: AGENT_REASONS.transcribeFailed });
    expect((await client.closed).code).toBe(4000);
  });

  test("an invalid language parameter is a 400 before the upgrade", async () => {
    const user = userOf(9);
    const response = await fetch(`${httpOrigin()}${LIVE_TRANSCRIBE_WS_PATH}?language=de_DE!`, {
      headers: {
        Connection: "Upgrade",
        Upgrade: "websocket",
        "Sec-WebSocket-Version": "13",
        "Sec-WebSocket-Key": Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString(
          "base64",
        ),
        Cookie: `${authCookieName}=${await stack.jwt.sign(user)}`,
        Origin: httpOrigin(),
      },
    });
    expect(response.status).toBe(400);
  });

  test("the third parallel socket of one user is refused", async () => {
    const user = userOf(10);
    await select(user, "streaming");
    const first = await connectLive(user);
    const second = await connectLive(user);
    await first.next();
    await second.next();
    await expect(connectLive(user)).rejects.toThrow();
    first.close();
    second.close();
  });
});

describe("idle timeout", () => {
  // The route's idle timer is 10 s in the feature. The transport here is a stand-in connection
  // object, the handlers, registry, provider and cap-counter are the real ones.
  test("no audio for the idle period finalizes and keeps what was said", async () => {
    const user = userOf(11);
    await select(user, "streaming");
    budget = { limit: null, periodStartIso: PERIOD_START_ISO };
    streamingStt.scriptStream({ partials: ["hallo"], final: { text: "hallo" } });

    const sent: Record<string, unknown>[] = [];
    let closedWith: number | undefined;
    const aborter = new AbortController();
    const connection: WebSocketConnection = {
      send: (data) => sent.push(JSON.parse(String(data))),
      close: (code) => {
        closedWith = code;
        aborter.abort();
      },
      signal: aborter.signal,
    };
    const route = buildLiveTranscriptionRoute({ idleTimeoutMs: 50 });
    const handlers = await route.connect(
      { req: { query: () => undefined } } as never, // @cast-boundary Hono context stand-in: connect only reads the query string
      {
        user,
        query: async () => undefined,
        write: (type, payload) => stack.dispatcher.write(type, payload, user),
        clientIp: "127.0.0.1",
      },
    );
    if (handlers instanceof Response) throw new Error("connect refused");
    await handlers.onOpen?.(connection);
    await handlers.onMessage?.(new Uint8Array(PCM_CHUNK_BYTES), connection);
    await waitFor(() => {
      expect(closedWith).toBe(1000);
    });

    expect(sent.map((event) => event["type"])).toEqual(["ready", "partial", "final"]);
    expect(sent.at(-1)).toMatchObject({ text: "hallo" });
    expect(closedWith).toBe(1000);
  });
});

describe("live-transcription write handlers over HTTP", () => {
  test("another user's ticket cannot be booked, an unknown one neither", async () => {
    const owner = userOf(12, 1);
    const stranger = userOf(12, 2);
    await select(owner, "streaming");
    budget = { limit: null, periodStartIso: PERIOD_START_ISO };
    const { ticket } = await stack.http.writeOk<{ ticket: string }>(
      LIVE_TRANSCRIBE_START_QN,
      {},
      owner,
    );

    for (const attempt of [
      { user: stranger, ticket },
      { user: owner, ticket: "not-a-ticket" },
    ]) {
      const error = await stack.http.writeErr(
        LIVE_TRANSCRIBE_BOOK_QN,
        { ticket: attempt.ticket },
        attempt.user,
      );
      expect(error.httpStatus).toBe(422);
      expect(error.details).toMatchObject({ reason: AGENT_REASONS.liveTranscribeUnavailable });
    }
  });

  test("an amount in the book payload is ignored: nothing is booked for audio the socket never counted", async () => {
    const user = userOf(13);
    await select(user, "streaming");
    budget = { limit: null, periodStartIso: PERIOD_START_ISO };
    const { ticket } = await stack.http.writeOk<{ ticket: string }>(
      LIVE_TRANSCRIBE_START_QN,
      {},
      user,
    );

    await stack.http.writeOk(
      LIVE_TRANSCRIBE_BOOK_QN,
      { ticket, amount: 9_999, seconds: 9_999, final: true },
      user,
    );

    expect(await bookedSeconds(user)).toBeNull();
  });

  test("start on a model that does not stream is a 422 with the live-unavailable reason", async () => {
    const user = userOf(14);
    await select(user, "batch");
    const error = await stack.http.writeErr(LIVE_TRANSCRIBE_START_QN, {}, user);
    expect(error.httpStatus).toBe(422);
    expect(error.details).toMatchObject({ reason: AGENT_REASONS.liveTranscribeUnavailable });
  });

  test("start with an exhausted budget is a 429", async () => {
    const user = userOf(15);
    await select(user, "streaming");
    budget = { limit: 5, periodStartIso: PERIOD_START_ISO };
    // a socket session that counted its 5 s books them; the next start meets the used-up budget
    const client = await connectLive(user);
    await client.next();
    client.sendSeconds(10);
    await client.next();
    await client.closed;

    const error = await stack.http.writeErr(LIVE_TRANSCRIBE_START_QN, {}, user);
    expect(error.httpStatus).toBe(429);
    expect(error.i18nKey).toBe(AiFoundationI18nKeys.transcriptionBudgetExceeded);
  });
});

describe("live dictation budget reservation", () => {
  test("two parallel sessions of one tenant share the budget instead of each seeing all of it", async () => {
    const tenant = 90;
    const first = userOf(tenant);
    const second = userOf(tenant);
    await select(first, "streaming");
    budget = { limit: 15, periodStartIso: PERIOD_START_ISO };

    const [a, b] = await Promise.all([connectLive(first), connectLive(second)]);
    const events = await Promise.all([a.next(), b.next()]);

    const ready = events.filter((event) => event.type === "ready");
    expect(ready.length).toBeGreaterThanOrEqual(1);
    const reservedSeconds = ready.reduce((sum, event) => sum + (event.maxSeconds ?? 0), 0);
    expect(reservedSeconds).toBeLessThanOrEqual(15);
    for (const refused of events.filter((event) => event.type !== "ready")) {
      expect(refused).toEqual({ type: "error", reason: AGENT_REASONS.transcriptionQuotaExhausted });
    }
    a.close();
    b.close();
    await Promise.all([a.closed, b.closed]);
    await waitFor(async () => {
      expect((await bookedSeconds(first)) ?? 0).toBe(0);
    });
  });

  test("a start without a socket holds no reservation and its ticket cannot reserve", async () => {
    const user = userOf(91);
    await select(user, "streaming");
    budget = { limit: 15, periodStartIso: PERIOD_START_ISO };

    const started = await stack.http.writeOk<{ ticket: string; maxSeconds: number }>(
      LIVE_TRANSCRIBE_START_QN,
      {},
      user,
    );

    expect(started.maxSeconds).toBe(15);
    expect((await bookedSeconds(user)) ?? 0).toBe(0);
    const refused = await stack.http.writeErr(
      LIVE_TRANSCRIBE_RESERVE_QN,
      { ticket: started.ticket },
      user,
    );
    expect(refused.httpStatus).toBe(422);
    expect((await bookedSeconds(user)) ?? 0).toBe(0);
  });

  test("a socket closed after ready without audio gives the whole reservation back", async () => {
    const user = userOf(92);
    await select(user, "streaming");
    budget = { limit: 15, periodStartIso: PERIOD_START_ISO };

    const client = await connectLive(user);
    expect(await client.next()).toEqual({ type: "ready", maxSeconds: 15 });
    expect(await bookedSeconds(user)).toBe(15);
    client.close();
    await client.closed;

    await waitFor(async () => {
      expect((await bookedSeconds(user)) ?? 0).toBe(0);
    });
  });

  test("a session that spoke keeps only its consumed seconds booked after the rest is returned", async () => {
    const user = userOf(93);
    await select(user, "streaming");
    budget = { limit: 15, periodStartIso: PERIOD_START_ISO };

    const client = await connectLive(user);
    await client.next();
    client.sendSeconds(4);
    client.send(JSON.stringify({ type: "stop" }));
    expect(await client.next()).toMatchObject({ type: "final" });
    await client.closed;

    await waitFor(async () => {
      expect(await bookedSeconds(user)).toBe(4);
    });
  });

  test("a long dictation under a roomy limit books exactly the seconds spoken, not the reservation", async () => {
    const user = userOf(94);
    await select(user, "streaming");
    budget = { limit: 60, periodStartIso: PERIOD_START_ISO };

    const client = await connectLive(user);
    await client.next();
    client.sendSeconds(12);
    for (let chunk = 0; chunk < CHUNKS_PER_SECOND / 2; chunk++) {
      client.send(new Uint8Array(PCM_CHUNK_BYTES));
    }
    client.send(JSON.stringify({ type: "stop" }));
    expect(await client.next()).toMatchObject({ type: "final" });
    await client.closed;

    await waitFor(async () => {
      expect(await bookedSeconds(user)).toBe(13);
    });
  });
});

describe("transcribe-policy", () => {
  test("reports streaming from the model profile", async () => {
    const streaming = userOf(16);
    const batch = userOf(17);
    await select(streaming, "streaming");
    await select(batch, "batch");
    expect(await stack.http.queryOk<TranscribePolicy>(TRANSCRIBE_POLICY_QN, {}, streaming)).toEqual(
      {
        enabled: true,
        streaming: true,
      },
    );
    expect(await stack.http.queryOk<TranscribePolicy>(TRANSCRIBE_POLICY_QN, {}, batch)).toEqual({
      enabled: true,
      streaming: false,
    });
    expect(
      await stack.http.queryOk<TranscribePolicy>(TRANSCRIBE_POLICY_QN, {}, userOf(18)),
    ).toEqual({
      enabled: false,
      streaming: false,
    });
  });

  test("an exhausted seconds budget does not turn the policy query into a 429", async () => {
    const user = userOf(19);
    await select(user, "streaming");
    budget = { limit: 3, periodStartIso: PERIOD_START_ISO };
    const client = await connectLive(user);
    await client.next();
    client.sendSeconds(10);
    await client.next();
    await client.closed;

    expect(await stack.http.queryOk<TranscribePolicy>(TRANSCRIBE_POLICY_QN, {}, user)).toEqual({
      enabled: true,
      streaming: true,
    });
  });
});

describe("ai-agent:write:transcribe (batch path)", () => {
  test("books the seconds of a real wav and passes the transcript on", async () => {
    const user = userOf(20);
    await select(user, "batch");
    budget = { limit: null, periodStartIso: PERIOD_START_ISO };
    batchStt.scriptText("hallo welt");

    const data = await stack.http.writeOk<{ text: string }>(
      TRANSCRIBE_QN,
      { audio: wavBase64(3), mimeType: "audio/wav" },
      user,
    );

    expect(data.text).toBe("hallo welt");
    expect(await bookedSeconds(user)).toBe(3);
  });

  test("a format outside the model profile gets its own reason and never reaches the provider", async () => {
    const user = userOf(21);
    await select(user, "wav-only");
    const error = await stack.http.writeErr(
      TRANSCRIBE_QN,
      { audio: wavBase64(1), mimeType: "audio/webm" },
      user,
    );
    expect(error.httpStatus).toBe(422);
    expect(error.details).toMatchObject({ reason: AGENT_REASONS.transcribeFormatUnsupported });
  });

  test("a used-up seconds budget is a 429 and the provider is not called", async () => {
    const user = userOf(22);
    await select(user, "batch");
    budget = { limit: 2, periodStartIso: PERIOD_START_ISO };
    // enforce checks booked + this request against the burstable hard stop (1.2x limit), so 2s fits once and a second 2s does not
    await stack.http.writeOk(TRANSCRIBE_QN, { audio: wavBase64(2), mimeType: "audio/wav" }, user);
    const requestsBefore = batchStt.requests.length;

    const error = await stack.http.writeErr(
      TRANSCRIBE_QN,
      { audio: wavBase64(2), mimeType: "audio/wav" },
      user,
    );

    expect(error.httpStatus).toBe(429);
    expect(error.i18nKey).toBe(AiFoundationI18nKeys.transcriptionBudgetExceeded);
    expect(batchStt.requests).toHaveLength(requestsBefore);
  });
});

describe("removed request-count cap", () => {
  test("the old tenant config key no longer exists", async () => {
    const user = userOf(23);
    const values = await stack.http.queryOk<Record<string, unknown>>(
      "config:query:values",
      {},
      user,
    );
    expect(Object.keys(values)).not.toContain("ai-agent:config:monthly-transcription-limit");
    const error = await stack.http.writeErr(
      ConfigHandlers.set,
      { key: "ai-agent:config:monthly-transcription-limit", value: 5 },
      user,
    );
    expect(error.httpStatus).toBeGreaterThanOrEqual(400);
  });
});

type FakeSession = {
  readonly sent: Record<string, unknown>[];
  readonly closedWith: () => number | undefined;
  readonly open: () => Promise<void>;
  readonly feed: (bytes: number) => Promise<void>;
  readonly stop: () => Promise<void>;
  readonly dropSocket: () => Promise<void>;
};

// Stand-in transport around the real route, handlers, registry and cap-counter. `write` lets a
// test intercept what the route dispatches (the booking calls).
async function fakeSession(
  user: ReturnType<typeof userOf>,
  routeOptions: Parameters<typeof buildLiveTranscriptionRoute>[0],
  write: (type: string, payload: Record<string, unknown>) => Promise<unknown> = (type, payload) =>
    stack.dispatcher.write(type, payload, user),
): Promise<FakeSession> {
  const sent: Record<string, unknown>[] = [];
  let closedWith: number | undefined;
  const aborter = new AbortController();
  const connection: WebSocketConnection = {
    send: (data) => sent.push(JSON.parse(String(data))),
    close: (code) => {
      closedWith = code;
      aborter.abort();
    },
    signal: aborter.signal,
  };
  const handlers = await buildLiveTranscriptionRoute(routeOptions).connect(
    { req: { query: () => undefined } } as never, // @cast-boundary Hono context stand-in: connect only reads the query string
    {
      user,
      query: async () => undefined,
      write: write as never, // @cast-boundary test interceptor returns the dispatcher's result untouched
      clientIp: "127.0.0.1",
    },
  );
  if (handlers instanceof Response) throw new Error("connect refused");
  return {
    sent,
    closedWith: () => closedWith,
    open: async () => {
      await handlers.onOpen?.(connection);
    },
    feed: async (bytes) => {
      await handlers.onMessage?.(new Uint8Array(bytes), connection);
    },
    stop: async () => {
      await handlers.onMessage?.(JSON.stringify({ type: "stop" }), connection);
    },
    dropSocket: async () => {
      aborter.abort();
      await handlers.onClose?.(1006, "socket dropped", connection);
    },
  };
}

describe("live socket hardening", () => {
  test("a flood of rejected book calls does not block the running session's own booking", async () => {
    const user = userOf(30);
    await select(user, "streaming");
    budget = { limit: null, periodStartIso: PERIOD_START_ISO };
    streamingStt.scriptStream({ partials: [], final: { text: "ok" } });
    const client = await connectLive(user);
    expect((await client.next()).type).toBe("ready");

    for (let attempt = 0; attempt < 121; attempt++) {
      const error = await stack.http.writeErr(
        LIVE_TRANSCRIBE_BOOK_QN,
        { ticket: "not-a-ticket" },
        user,
      );
      expect(error.httpStatus).toBe(422);
    }
    client.sendSeconds(12);
    client.send(JSON.stringify({ type: "stop" }));

    expect(await client.next()).toMatchObject({ type: "final", text: "ok" });
    await client.closed;
    expect(await bookedSeconds(user)).toBe(12);
  });

  test("a booking the server refuses ends the session as limit", async () => {
    const user = userOf(31);
    await select(user, "streaming");
    budget = { limit: null, periodStartIso: PERIOD_START_ISO };
    streamingStt.scriptStream({ partials: [], final: { text: "x" } });
    const session = await fakeSession(user, {}, async (type, payload) =>
      type === LIVE_TRANSCRIBE_BOOK_QN
        ? { isSuccess: false }
        : stack.dispatcher.write(type, payload, user),
    );
    await session.open();
    for (let chunk = 0; chunk < 10 * CHUNKS_PER_SECOND; chunk++)
      await session.feed(PCM_CHUNK_BYTES);

    expect(session.sent.at(-1)).toMatchObject({ type: "final", reason: "limit" });
  });

  test("two book calls in parallel book the measured seconds once", async () => {
    const user = userOf(32);
    await select(user, "streaming");
    budget = { limit: null, periodStartIso: PERIOD_START_ISO };
    streamingStt.scriptStream({ partials: [], final: { text: "x" } });
    const session = await fakeSession(user, {}, async (type, payload) => {
      if (type !== LIVE_TRANSCRIBE_BOOK_QN) return stack.dispatcher.write(type, payload, user);
      const [first] = await Promise.all([
        stack.dispatcher.write(type, payload, user),
        stack.dispatcher.write(type, payload, user),
      ]);
      return first;
    });
    await session.open();
    for (let chunk = 0; chunk < 10 * CHUNKS_PER_SECOND; chunk++)
      await session.feed(PCM_CHUNK_BYTES);
    await session.feed(0);

    expect(await bookedSeconds(user)).toBe(10);
  });

  test("a socket dropped right after stop still gets its seconds booked", async () => {
    const user = userOf(34);
    await select(user, "streaming");
    budget = { limit: null, periodStartIso: PERIOD_START_ISO };
    streamingStt.scriptStream({ partials: [], final: { text: "x" } });
    let finalBookReached: () => void = () => {};
    const reached = new Promise<void>((resolve) => {
      finalBookReached = resolve;
    });
    let releaseFinalBook: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      releaseFinalBook = resolve;
    });
    const session = await fakeSession(user, {}, async (type, payload) => {
      if (type === LIVE_TRANSCRIBE_BOOK_QN && payload["final"] === true) {
        finalBookReached();
        await gate;
      }
      return stack.dispatcher.write(type, payload, user);
    });
    await session.open();
    for (let chunk = 0; chunk < 5 * CHUNKS_PER_SECOND; chunk++) await session.feed(PCM_CHUNK_BYTES);

    const stopped = session.stop();
    await reached;
    const dropped = session.dropSocket();
    releaseFinalBook();
    await Promise.all([stopped, dropped]);

    expect(await bookedSeconds(user)).toBe(5);
  });

  test("a final booking that failed is made again when the socket closes", async () => {
    const user = userOf(35);
    await select(user, "streaming");
    budget = { limit: null, periodStartIso: PERIOD_START_ISO };
    streamingStt.scriptStream({ partials: [], final: { text: "x" } });
    let failedOnce = false;
    const session = await fakeSession(user, {}, async (type, payload) => {
      if (type === LIVE_TRANSCRIBE_BOOK_QN && payload["final"] === true && !failedOnce) {
        failedOnce = true;
        throw new Error("database gone");
      }
      return stack.dispatcher.write(type, payload, user);
    });
    await session.open();
    for (let chunk = 0; chunk < 5 * CHUNKS_PER_SECOND; chunk++) await session.feed(PCM_CHUNK_BYTES);
    await session.stop();
    await session.dropSocket();

    expect(failedOnce).toBe(true);
    expect(await bookedSeconds(user)).toBe(5);
  });

  test("a trickle of tiny chunks is cut off by the wall-clock deadline", async () => {
    const user = userOf(33);
    await select(user, "streaming");
    budget = { limit: 1, periodStartIso: PERIOD_START_ISO };
    streamingStt.scriptStream({ partials: [], final: { text: "slow" } });
    const session = await fakeSession(user, { deadlineGraceMs: 50 });
    await session.open();

    const trickle = setInterval(() => void session.feed(2), 20);
    try {
      await waitFor(() => {
        expect(session.closedWith()).toBe(1000);
      });
    } finally {
      clearInterval(trickle);
    }

    expect(session.sent.at(-1)).toMatchObject({ type: "final", reason: "max-duration" });
  });
});
